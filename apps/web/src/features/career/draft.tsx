import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { ArrowLeft, Check, CircleHelp, TriangleAlert, X } from 'lucide-react';
import { type ReactNode, useEffect, useRef, useState } from 'react';
import { career, type Change, cq, type Draft } from '@/api/career';
import { useHotkeys, useParam } from '@/app/hooks';
import { plural } from '@/ui/format';
import { Button, ErrorState, InlineError, Loaded, Loading, Overlay, toast } from '@/ui/kit';
import { useBase } from './documents';
import { DRAFTS, SaveError } from './shared';

export function DraftReview({ id, onBack }: { id: string; onBack: () => void }) {
  const draft = useQuery(cq.draft(id));
  return (
    <div className="page vc-draft"><h1 className="sr">Draft review</h1><div><Button small variant="plain" onClick={onBack}><ArrowLeft />All documents</Button></div>
      <Loaded query={draft} lines={9}>{(d) => (d.status === 'generating' ? <section className="stack" role="status"><h2 className="vc-title">Writing the draft</h2><p className="muted">You can leave this page. The draft will be under Documents.</p><Loading lines={6} /></section>
        : d.status === 'failed' ? <ErrorState error={new Error('The draft was not written. Your résumé has not changed. Start another draft from the application.')} /> : <Review draft={d} />)}</Loaded></div>
  );
}
/** Marks every changed passage. The position comes from the text itself, so an edited passage simply loses its mark. */
export function marked(text: string, changes: Change[], side: 'before' | 'after', current: string | null): ReactNode[] {
  const spots = changes.flatMap((c) => { const words = side === 'before' ? c.before : c.decision === 'reject' ? c.before : c.after; const at = words ? text.indexOf(words) : -1; return at < 0 ? [] : [{ c, at, end: at + words.length }]; }).toSorted((a, b) => a.at - b.at);
  const out: ReactNode[] = []; let from = 0;
  for (const { c, at, end } of spots) {
    if (at < from) continue;
    out.push(text.slice(from, at), <mark key={c.id} data-change={c.id} data-current={c.id === current || undefined} className={side === 'before' || c.decision === 'reject' ? 'old' : c.claim_status === 'supported' && !c.evidence_ids.length ? 'unproven' : c.claim_status}>{text.slice(at, end)}</mark>);
    from = end;
  }
  return [...out, text.slice(from)];
}
function Review({ draft: d }: { draft: Draft }) {
  const client = useQueryClient();
  const [, openArtifact] = useParam('artifact');
  const base = useBase(d.base_version_id);
  const [at, setAt] = useState(() => Math.max(0, d.changes.findIndex((c) => !c.decision)));
  const [confirming, setConfirming] = useState<Change | null>(null);
  const [text, setText] = useState<string | null>(null);
  const put = (next: Draft) => client.setQueryData(cq.draft(d.id).queryKey, next);
  const refresh = () => client.invalidateQueries({ queryKey: ['career', 'draft', d.id] });
  const open = d.changes.filter((c) => !c.decision).length;
  const current = d.changes[at];
  const final = d.status === 'final';
  const decide = useMutation({
    mutationFn: ({ change, decision, confirmed }: { change: Change; decision: 'accept' | 'reject'; confirmed?: true }) => career.decide(d.id, change.id, { decision, confirm_claim: confirmed }),
    onSuccess: (next, { change }) => { put(next); setConfirming(null); const i = next.changes.findIndex((c) => !c.decision); setAt(i < 0 ? next.changes.findIndex((c) => c.id === change.id) : i); },
  });
  const save = useMutation({ mutationFn: () => career.saveDraft(d.id, { version: d.version, content_md: text! }), onSuccess: (next) => { put(next); setText(null); toast('Text saved'); } });
  const finish = useMutation({ mutationFn: () => career.finalize(d.id), onSuccess: async (a) => { await client.invalidateQueries({ queryKey: ['career'] }); void client.invalidateQueries({ queryKey: ['artifacts'] }); toast('Saved as an artifact'); openArtifact(a.id); } });
  const choose = (change: Change | undefined, decision: 'accept' | 'reject') => {
    if (!change || final || decide.isPending || text !== null) return;
    decide.reset();
    if (decision === 'accept' && change.claim_status === 'unsupported') setConfirming(change); else decide.mutate({ change, decision });
  };
  useHotkeys({ a: () => choose(current, 'accept'), r: () => choose(current, 'reject'), j: () => setAt(Math.min(d.changes.length - 1, at + 1)), k: () => setAt(Math.max(0, at - 1)) });
  const panes = useRef<HTMLDivElement>(null);
  const currentId = current?.id;
  // oxlint-disable-next-line react/exhaustive-effect-dependencies -- runs when another change is current
  useEffect(() => { for (const el of panes.current?.querySelectorAll('[data-current]') ?? []) el.scrollIntoView({ block: 'nearest' }); }, [currentId]);
  return (
    <>
      <header className="page-head"><div><h2 className="vc-title">{DRAFTS[d.kind]} draft</h2><p>{d.is_mock ? 'Written by the mock model, so treat it as a sample. ' : `Written by ${d.model ?? 'an unknown model'}. `}{base.name ? `Based on ${base.name}. ` : ''}{final ? 'Final.' : open ? `${plural(open, 'change')} to decide.` : 'Every change is decided.'}</p></div>
        {final ? <span className="icon-line good"><Check aria-hidden />Final</span> : text === null ? <div className="row wrap"><Button onClick={() => setText(d.content_md)}>Edit the text</Button><Button variant="primary" why={open ? `Decide ${plural(open, 'more change')} first` : finish.isPending && 'Saving'} onClick={() => finish.mutate()}>Finish draft</Button></div> : null}</header>
      <InlineError error={finish.error} />
      <div className="vc-diff" ref={panes} data-two={base.text !== null && d.kind === 'resume' ? true : undefined}>
        {d.kind === 'resume' ? <section aria-label="Original"><h3>Original</h3>{base.text === null ? <p className="muted">{base.pending ? 'Loading the original' : base.newer ? 'Your résumé has a newer version now. Each change on this page still shows the original words.' : 'The original version could not be found.'}</p> : <div className="vc-paper">{marked(base.text, d.changes, 'before', currentId ?? null)}</div>}</section> : null}
        <section aria-label="Draft"><h3>Draft</h3>{text === null ? <div className="vc-paper">{marked(d.content_md, d.changes, 'after', currentId ?? null)}</div> : (
          <form className="stack" onSubmit={(e) => { e.preventDefault(); if (text !== d.content_md && !save.isPending) save.mutate(); }}><textarea className="input" rows={18} aria-label="Draft text" value={text} onChange={(e) => setText(e.target.value)} /><p className="muted">You are responsible for the words you add. They are not checked here.</p>
            <SaveError error={save.error} reload={() => { setText(null); save.reset(); void refresh(); }} /><div className="row"><Button type="submit" variant="primary" why={text === d.content_md ? 'No unsaved changes' : save.isPending && 'Saving'}>Save text</Button><Button variant="plain" onClick={() => setText(null)}>Cancel</Button></div></form>)}</section>
        <section aria-label="Changes" className="vc-changes"><h3>Changes</h3>{d.changes.length ? <ol>{d.changes.map((c, i) => (
          <li key={c.id} aria-current={i === at || undefined}>
            <button type="button" className="vc-change-head" onClick={() => setAt(i)}><Support change={c} />{c.decision ? <span className="muted">{c.decision === 'accept' ? 'Accepted' : 'Rejected'}</span> : null}</button>
            {c.before ? <p><del>{c.before.replace(/^- /, '')}</del></p> : null}<p><ins>{c.after.replace(/^- /, '')}</ins></p><p className="muted">{c.reason}</p>
            {final ? null : <div className="row wrap"><Button small aria-pressed={c.decision === 'accept'} why={text !== null ? 'Save or cancel your text first' : decide.isPending && 'Saving'} onClick={() => { setAt(i); choose(c, 'accept'); }}>Accept</Button><Button small aria-pressed={c.decision === 'reject'} why={text !== null ? 'Save or cancel your text first' : decide.isPending && 'Saving'} onClick={() => { setAt(i); choose(c, 'reject'); }}>Reject</Button></div>}</li>))}</ol> : <p className="muted">The draft makes no changes that need a decision.</p>}
          {confirming ? null : <SaveError error={decide.error} reload={() => { decide.reset(); void refresh(); }} />}{d.changes.length && !final ? <p className="muted vc-keys"><kbd>A</kbd> accept, <kbd>R</kbd> reject, <kbd>J</kbd> and <kbd>K</kbd> move</p> : null}</section>
      </div>
      <Overlay title="Is this true?" open={confirming !== null} onClose={() => setConfirming(null)}>{confirming ? <div className="stack"><blockquote className="note bad-edge">{confirming.after.replace(/^- /, '')}</blockquote><p>{confirming.reason} Accept it only if it is true and you could explain it in an interview.</p><InlineError error={decide.error} />
        <div className="row wrap"><Button variant="primary" why={decide.isPending && 'Saving'} onClick={() => decide.mutate({ change: confirming, decision: 'accept', confirmed: true })}>It is true, accept it</Button><Button onClick={() => decide.mutate({ change: confirming, decision: 'reject' })}>Reject it</Button></div></div> : null}</Overlay>
    </>
  );
}
/** "Supported" without evidence only means that the change adds no new fact, so it must not look proven. */
export function Support({ change }: { change: Change }) {
  if (change.claim_status === 'supported' && !change.evidence_ids.length) return <span className="icon-line muted"><CircleHelp aria-hidden />No new fact, not confirmed</span>;
  return change.claim_status === 'supported' ? <span className="icon-line good"><Check aria-hidden />Supported</span> : <span className="icon-line bad">{change.decision === 'reject' ? <X aria-hidden /> : <TriangleAlert aria-hidden />}Unsupported claim</span>;
}
