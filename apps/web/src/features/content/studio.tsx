import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { ArrowLeft, Check, CircleHelp, Copy, Download, Plus, Trash2, Undo2 } from 'lucide-react';
import { type DragEvent, useEffect, useRef, useState } from 'react';
import { useNavigate, useParams } from 'react-router';
import { content, type Draft, type DraftSummary, type EditAction, type Format, type Proposal, sq } from '@/api/content';
import { useHotkeys, useMedia, useParam, useSubject } from '@/app/hooks';
import { saveFile } from '@/app/overlays';
import { ApiError } from '@/api/client';
import { fromNow, plural } from '@/ui/format';
import { FirstVisit } from '@/ui/first-visit';
import { Lead } from '@/ui/lead';
import { Button, Changed, Empty, errorText, Field, IconButton, InlineError, Loaded, Loading, Overlay, Partial, toast, toastError } from '@/ui/kit';
import { BlockEditor } from './block';
import { Inspector } from './inspector';
import { RecordPost } from './record';
import { checked, DraftState, FORMATS, left, NO_POSTING, Outside, useFull } from './shared';
import { count, fromPoints, toPoints } from './text';
import { newBlock, useText } from './use-text';

const shape = (d: DraftSummary) => `${FORMATS[d.format]}${d.blocks > 1 ? ` of ${d.blocks}` : ''}, changed ${fromNow(d.updated_at)}${d.is_demo ? ', synthetic' : ''}`;

export default function Studio() {
  const { id } = useParams();
  return id ? <Open key={id} id={id} /> : <Drafts />;
}
function Drafts() {
  const navigate = useNavigate();
  const [starting, setStarting] = useParam('new');
  const drafts = useQuery(sq.drafts());
  useHotkeys({ n: () => setStarting('1') });
  const full = useFull((drafts.data?.items ?? []).filter((d) => d.status === 'editing' || d.status === 'ready').map((d) => d.id));
  const go = (d: DraftSummary) => void navigate(`/signal/studio/${d.id}`);
  const fresh = <NewDraft open={starting !== null} onClose={() => setStarting(null)} />;
  return (
    <Loaded query={drafts} lines={6}>{({ items, next_cursor }) => {
      // A finished text only waits to be copied, so it comes first. After that the draft that was changed last.
      const open = items.filter((d) => d.status !== 'published').toSorted((a, b) => Number(b.status === 'ready') - Number(a.status === 'ready') || b.updated_at.localeCompare(a.updated_at));
      const [first, ...rest] = open;
      if (!first) {
        return <><FirstVisit title={items.length ? 'Nothing in progress' : 'A text you can stand behind'} action={<div className="row wrap"><Button variant="primary" className="lg" onClick={() => void navigate('/signal/ideas')}>Start from an idea</Button><Button className="lg" onClick={() => setStarting('1')}>Write something</Button></div>}
          example={<div className="sg-ex-check"><p className="sg-ex-text">We ran <span className="m-open">48 saved cases</span> before the release. <span className="m-open">Two got worse.</span></p><ul><li><span className="good icon-line"><Check aria-hidden />Confirmed</span><span className="muted">48 saved cases, from a report</span></li><li><span className="warn icon-line"><CircleHelp aria-hidden />Is this true?</span><span className="muted">Two got worse</span></li></ul></div>}>
          The Studio marks the claims it finds in your text and asks how you know them. When they are confirmed, you copy the text and post it yourself. {items.length ? 'Everything you wrote so far is posted.' : ''}
        </FirstVisit>{fresh}</>;
      }
      return (
        <div className="page sg-list">
          <header className="page-head"><div><h1>Studio</h1><p>{NO_POSTING}</p></div><Button onClick={() => setStarting('1')}><Plus />Write something</Button></header>
          <Lead agent="signal" when={first.status === 'ready' ? 'Ready to copy' : first.status === 'editing' ? 'Continue here' : <DraftState value={first.status} />} title={first.title}
            why={!full(first.id) ? undefined : first.status === 'ready' ? checked(full(first.id)!) : left(full(first.id)) ? `${left(full(first.id))}.` : first.status === 'editing' ? `${checked(full(first.id)!)} Then mark it as ready.` : undefined}
            actions={<Button variant="primary" className="lg" onClick={() => go(first)}>{first.status === 'ready' ? 'Open and copy' : first.status === 'editing' ? 'Continue writing' : 'Open it'}</Button>}><p className="muted sg-shape">{shape(first)}</p></Lead>
          {rest.length ? <section className="stack"><h2>Also in progress</h2><ul className="list panel sg-drafts">{rest.map((d) => <li key={d.id}><button type="button" onClick={() => go(d)}><strong>{d.title}</strong><span className="muted">{shape(d)}</span><DraftState value={d.status} /><span className="muted">{left(full(d.id))}</span></button></li>)}</ul></section> : null}
          <Partial more={next_cursor} />{fresh}
        </div>);
    }}</Loaded>
  );
}
function NewDraft({ open, onClose }: { open: boolean; onClose: () => void }) {
  const client = useQueryClient();
  const navigate = useNavigate();
  const [format, setFormat] = useState<Format>('post');
  const start = useMutation({ mutationFn: () => content.startDraft({ format, blocks: [{ text: '', alt_text: null }] }), onSuccess: (d) => { client.setQueryData(sq.draft(d.id).queryKey, d); void client.invalidateQueries({ queryKey: ['content', 'drafts'] }); void navigate(`/signal/studio/${d.id}`); } });
  return (
    <Overlay title="Write something" open={open} onClose={onClose}><form className="stack" onSubmit={(e) => { e.preventDefault(); if (!start.isPending) start.mutate(); }}>
      <p>You start with an empty page. No model is used.</p>
      <Field label="Format" hint={format === 'log' || format === 'linkedin' ? 'No length limit is checked.' : 'The length is checked against your limit.'}><select className="input" value={format} onChange={(e) => setFormat(e.target.value as Format)}>{Object.entries(FORMATS).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select></Field>
      <InlineError error={start.error} /><div className="row"><Button type="submit" variant="primary" why={start.isPending && 'Starting'}>Start writing</Button><Button variant="plain" onClick={onClose}>Cancel</Button></div>
    </form></Overlay>
  );
}

function Open({ id }: { id: string }) {
  const navigate = useNavigate();
  const [, openRun] = useParam('run');
  const draft = useQuery(sq.draft(id));
  useSubject('content_draft', draft.data?.id, draft.data?.title);
  const back = <Button small variant="plain" onClick={() => void navigate('/signal/studio')}><ArrowLeft />All drafts</Button>;
  return (
    <Loaded query={draft} lines={9}>{(d) => (d.status === 'generating' ? <section className="page sg-list" role="status"><div>{back}</div><h1>Writing the draft</h1><p className="muted">You can leave this page. The draft stays in the Studio.</p><Loading lines={6} /></section>
      : d.status === 'failed' ? <section className="page sg-list"><div>{back}</div><Empty title="The draft was not written" action={<div className="row wrap">{d.run_id ? <Button onClick={() => openRun(d.run_id)}>See what happened</Button> : null}<Button variant="primary" onClick={() => void navigate(d.idea_id ? `/signal/ideas/${d.idea_id}` : '/signal/studio?new=1')}>{d.idea_id ? 'Back to the idea' : 'Write it yourself'}</Button></div>}>Nothing else changed. Your idea and its sources are still there.</Empty></section>
        : <Composer draft={d} back={back} />)}</Loaded>
  );
}

/** What the text comes from, under the text, so that it can be read while writing. */
function Origin({ id }: { id: string }) {
  const [, openArtifact] = useParam('artifact');
  const idea = useQuery(sq.idea(id));
  const i = idea.data;
  if (!i || (!i.note && !i.sources.length)) return null;
  return (
    <section className="sg-origin" aria-label="Where it comes from">
      {i.note ? <div><h2>Your note</h2><p className="sg-note">{i.note}</p></div> : null}
      {i.sources.length ? <div><h2>Sources</h2><ul>{i.sources.map((s) => <li key={s.id}>{s.artifact_id ? <button type="button" className="link" onClick={() => openArtifact(s.artifact_id)}>{s.title}</button> : s.url ? <Outside url={s.url}>{s.title}</Outside> : s.title}{s.private ? <span className="warn">, private</span> : null}</li>)}</ul></div> : null}
    </section>
  );
}
const field = (key: string) => `[data-text="${CSS.escape(key)}"]`;
type Asking = { key: string; action: EditAction; id: string | null; error: unknown };
function Composer({ draft: loaded, back }: { draft: Draft; back: React.ReactNode }) {
  const client = useQueryClient();
  const navigate = useNavigate();
  const text = useText(loaded);
  const { draft: d, blocks, dirty } = text;
  const voice = useQuery(sq.voice());
  const limit = d.blocks.find((b) => b.count.limit !== null)?.count.limit ?? voice.data?.x_limit ?? 280;
  const [asking, setAsking] = useState<Asking | null>(null);
  const [undoTo, setUndoTo] = useState<{ number: number; version: number; text: string } | null>(null);
  const [current, setCurrent] = useState<string | null>(null);
  const [dragged, setDragged] = useState<string | null>(null);
  const [over, setOver] = useState<number | null>(null);
  const [recording, setRecording] = useParam('posted');
  const [deleting, setDeleting] = useState(false);
  const column = useRef<HTMLDivElement>(null);
  const focusOn = useRef<{ selector: string; at?: [number, number] } | null>(null);
  const proposal = useQuery({ ...sq.proposal(asking?.id ?? ''), enabled: asking?.id != null });
  const shown = asking && proposal.data?.status === 'open' ? proposal.data : null;
  const lost = asking && (proposal.data?.status === 'failed' || proposal.data?.status === 'stale') ? new Error(proposal.data.status === 'failed' ? 'No suggestion was written. Your text has not changed.' : 'The text changed, so the suggestion no longer fits.') : null;
  const published = d.status === 'published';
  const undo = undoTo && !dirty && undoTo.version === d.version ? undoTo : null;

  useEffect(() => {
    const next = focusOn.current;
    const el = next && column.current?.querySelector<HTMLElement>(next.selector);
    if (!next || !el) return;
    focusOn.current = null; el.focus({ preventScroll: true }); el.scrollIntoView({ block: 'nearest' });
    if (next.at && el instanceof HTMLTextAreaElement) el.setSelectionRange(...next.at);
  });
  const saveNow = () => void text.save().catch(() => null);
  const change = (key: string, patch: { text?: string; alt_text?: string | null }) => text.set((old) => old.map((b) => (b.key === key ? { ...b, ...patch } : b)));
  const move = (key: string, to: number) => {
    const from = blocks.findIndex((b) => b.key === key);
    if (to < 0 || to >= blocks.length || from === to || from < 0) return;
    const next = blocks.filter((b) => b.key !== key); next.splice(to, 0, blocks[from]!);
    text.set(next); focusOn.current = { selector: `[data-handle="${CSS.escape(key)}"]` }; saveNow();
  };
  const split = (i: number, at: number) => {
    const b = blocks[i]!; const rest = newBlock(b.text.slice(at).trimStart());
    text.set([...blocks.slice(0, i), { ...b, text: b.text.slice(0, at).trimEnd() }, rest, ...blocks.slice(i + 1)]);
    focusOn.current = { selector: field(rest.key), at: [0, 0] }; saveNow();
  };
  const join = (i: number) => {
    const [a, b] = [blocks[i - 1]!, blocks[i]!]; const glue = a.text && b.text ? '\n\n' : '';
    text.set([...blocks.slice(0, i - 1), { ...a, text: a.text + glue + b.text, alt_text: a.alt_text ?? b.alt_text }, ...blocks.slice(i + 1)]);
    const at = a.text.length + glue.length; focusOn.current = { selector: field(a.key), at: [at, at] }; saveNow();
  };
  const remove = (i: number) => {
    const next = blocks.filter((_, n) => n !== i); text.set(next);
    focusOn.current = { selector: field(next[Math.max(0, i - 1)]!.key) };
    const number = Math.max(...d.versions.map((v) => v.number));
    void text.save().then((res) => setUndoTo({ number: dirty ? number + 1 : number, version: res.version, text: `Post ${i + 1} deleted.` }), () => null);
  };
  const ask = async (key: string, action: EditAction, start: number, end: number) => {
    setAsking({ key, action, id: null, error: null });
    try {
      await text.save();
      const b = text.current().local.find((x) => x.key === key)!;
      const { proposal: p } = await content.edit(d.id, { block_id: b.id!, start: toPoints(b.text, start), end: toPoints(b.text, end), action });
      client.setQueryData(sq.proposal(p.id).queryKey, p);
      setAsking((a) => (a?.key === key ? { ...a, id: p.id } : a));
    } catch (error) { setAsking((a) => (a?.key === key ? { ...a, error } : a)); }
  };
  const decide = useMutation({
    mutationFn: async ({ p, decision }: { p: Proposal; decision: 'accept' | 'reject' }) => { await text.save(); const before = text.current().basis; return { before, next: await text.act(() => content.decide(p.id, decision)) }; },
    onSuccess: ({ before, next }, { p, decision }) => {
      const key = asking!.key;
      setAsking(null);
      const start = fromPoints(next.blocks.find((b) => b.id === p.block_id)?.text ?? '', p.start);
      focusOn.current = { selector: field(key), at: [start, start + (decision === 'accept' ? p.after : p.before).length] };
      if (decision === 'accept') setUndoTo({ number: Math.max(...before.versions.map((v) => v.number)), version: next.version, text: 'Suggestion accepted.' });
    },
  });
  const restore = useMutation({
    mutationFn: async (number: number) => { await text.save(); const before = Math.max(...text.current().basis.versions.map((v) => v.number)); return { before, next: await text.act((version) => content.restore(d.id, { version, number })) }; },
    onSuccess: ({ before, next }, number) => { setUndoTo(undoTo?.number === number ? null : { number: before, version: next.version, text: `Version ${number} is back.` }); }, onError: toastError,
  });
  const check = useMutation({ mutationFn: async () => { await text.save(); return text.act((version) => content.ready(d.id, version)); }, onSuccess: (next) => toast(next.unlisted.length ? `Marked as ready. ${plural(next.unlisted.length, 'sentence')} not checked by Atlas.` : 'Ready. You can copy it now.'), onError: () => void client.invalidateQueries({ queryKey: ['content', 'draft', d.id] }) });
  const goBack = () => { if (undo && !restore.isPending) { focusOn.current = { selector: 'textarea' }; restore.mutate(undo.number); } };
  useHotkeys({ u: goBack });
  // ⌘S belongs to the text, also while you type in it.
  const saveKey = useRef(saveNow);
  useEffect(() => { saveKey.current = saveNow; });
  useEffect(() => { const keys = (e: KeyboardEvent) => { if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 's') { e.preventDefault(); saveKey.current(); } }; window.addEventListener('keydown', keys); return () => window.removeEventListener('keydown', keys); }, []);

  const sha = (d.status === 'ready' || published) && !dirty ? d.ready_sha256 : null;
  const plain = useQuery({ ...sq.exported(d.id, sha ?? '', 'text'), enabled: sha !== null });
  const why = text.saving ? 'Saving' : dirty ? 'You changed the text. Check it again first' : sha === null ? (d.blockers.length ? `${d.blockers[0]!.text}${d.blockers.length > 1 ? `, and ${plural(d.blockers.length - 1, 'more point')}` : ''}` : 'Mark it as ready first') : plain.data === undefined ? (plain.error ? errorText(plain.error) : 'Preparing the text') : null;
  const copy = () => void navigator.clipboard.writeText(plain.data!).then(() => toast('Copied. Post it yourself, then record it here.'), toastError);
  const download = async () => { try { saveFile(`${d.title}.md`, await client.fetchQuery(sq.exported(d.id, sha!, 'md')), 'text/markdown'); } catch (e) { toastError(e); } };
  const conflict = text.error instanceof ApiError && text.error.code === 'version_conflict';
  // On a narrow page the text is above the list, and jumping there would hide the question.
  const beside = useMedia('(min-width: 861px)');
  const choose = (claim: string | null) => { setCurrent(claim); if (claim && beside) requestAnimationFrame(() => column.current?.querySelector(`[data-mark="${CSS.escape(claim)}"]`)?.scrollIntoView({ block: 'center' })); };
  const drop = (i: number) => ({
    onDragOver: (e: DragEvent) => { if (dragged) { e.preventDefault(); setOver(i); } },
    onDrop: (e: DragEvent) => { e.preventDefault(); if (dragged) move(dragged, i); setDragged(null); setOver(null); },
  });
  return (
    <div className="sg-studio">
      <header className="sg-head">
        {back}
        <div className="grow"><h1 className="clip">{d.idea_id ? <button type="button" className="sg-title" onClick={() => void navigate(`/signal/ideas/${d.idea_id}`)} title="Open the idea">{d.title}</button> : d.title}</h1>
          <p className="row wrap"><span className="muted">{FORMATS[d.format]}</span>{dirty && d.status === 'ready' ? <strong className="warn">Changed, so it must be checked again</strong> : <DraftState value={d.status} />}</p></div>
        <div className="row wrap sg-main">
          {published ? null : d.status === 'ready' && !dirty ? <Button onClick={() => setRecording(d.id)}>I posted it</Button> : <Button why={check.isPending ? 'Checking' : d.blockers.length && !dirty ? plural(d.blockers.length, 'point') + ' left, see Check' : blocks.every((b) => !b.text.trim()) && 'There is no text yet'} onClick={() => check.mutate()}>Mark as ready</Button>}
          <Button variant="primary" why={why} onClick={copy}><Copy />Copy text</Button>
          <IconButton label="Download as Markdown" why={why} onClick={() => void download()}><Download /></IconButton>
          {published ? null : <IconButton label="Delete this draft" onClick={() => setDeleting(true)}><Trash2 /></IconButton>}
        </div>
      </header>
      <div className="sg-canvas" data-scroll>
        <div className="sg-column" ref={column} onBlur={(e) => { if (dirty && !text.error && !e.currentTarget.contains(e.relatedTarget)) saveNow(); }}>
          {conflict ? <Changed reload={() => void text.reload().catch(toastError)} /> : text.error ? <div className="note bad-edge row wrap spread" role="alert"><span className="grow">Not saved. {errorText(text.error)} Your text is still here.</span><Button small onClick={saveNow}>Save again</Button></div> : null}
          {check.error ? <InlineError error={check.error} /> : null}
          {published ? <div className="note row wrap spread"><span className="grow">You recorded this as posted, so the text can no longer change here. If that is wrong, delete the record in the Archive.</span><Button small onClick={() => void navigate('/signal/archive')}>Open the Archive</Button></div> : null}
          <ol className="sg-blocks" data-many={blocks.length > 1 || undefined} data-single={blocks.length === 1 || undefined}>{blocks.map((b, i) => {
            const stored = d.blocks.find((x) => x.id === b.id); const clean = stored?.text === b.text; const mine = asking?.key === b.key ? asking : null;
            return <li key={b.key} data-dragged={dragged === b.key || undefined} data-over={over === i && dragged !== b.key ? (blocks.findIndex((x) => x.key === dragged) < i ? 'after' : 'before') : undefined} {...drop(i)}>
              <BlockEditor draft={d} block={b} index={i} total={blocks.length} count={clean && stored ? stored.count : count(b.text, d.format, limit)} locked={published || restore.isPending} clean={clean} current={current} copyable={why === null}
                proposal={mine ? shown : null} asking={mine && !mine.error && !lost ? mine.action : null} editError={mine ? (mine.error ?? lost ?? proposal.error ?? decide.error) : null} deciding={decide.isPending}
                onText={(t) => { change(b.key, { text: t }); if (mine?.error || lost) setAsking(null); }} onAlt={(alt_text) => change(b.key, { alt_text })} onSplit={(at) => split(i, at)} onJoin={() => join(i)} onMove={(by) => move(b.key, i + by)} onRemove={() => remove(i)}
                onAsk={(action, start, end) => void ask(b.key, action, start, end)} onDecide={(decision) => { if (shown) decide.mutate({ p: shown, decision }); }} onDismiss={() => { decide.reset(); setAsking(null); focusOn.current = { selector: field(b.key) }; }} onUndo={undo ? goBack : null}
                drag={{ onDragStart: (e) => { e.dataTransfer.setData('text/plain', b.key); e.dataTransfer.effectAllowed = 'move'; setDragged(b.key); }, onDragEnd: () => { setDragged(null); setOver(null); } }} /></li>;
          })}</ol>
          {d.format === 'thread' && !published ? <div className="sg-more"><Button small variant="plain" onClick={() => { const b = newBlock(); text.set([...blocks, b]); focusOn.current = { selector: field(b.key) }; }}><Plus />Add a post</Button><span className="muted sg-keys"><kbd>⌘ ↵</kbd> splits a post at the cursor</span></div> : null}
          {d.claims.length || d.unlisted.length ? <p className="sg-legend muted">{d.claims.some((c) => c.status === 'open' || c.status === 'stale') ? <span><i className="m-open">Dotted</i> waits for your answer</span> : null}{d.claims.some((c) => c.status === 'confirmed' || c.status === 'reworded') ? <span><i className="m-sure">Line</i> you said it is true</span> : null}<span>No mark: not checked by Atlas</span></p> : null}
        </div>
        {d.idea_id ? <Origin id={d.idea_id} /> : null}
      </div>
      <Inspector text={text} current={current} onChoose={choose} onRestore={(n) => restore.mutate(n)} busy={restore.isPending} />
      <div className="sg-status" role="status">{undo ? <><span>{undo.text}</span><Button small why={restore.isPending && 'Saving'} onClick={goBack}><Undo2 />Undo</Button></> : <span className="muted">{NO_POSTING}</span>}<span className="muted sg-saved">{text.saving ? 'Saving' : text.error ? 'Not saved' : dirty ? 'Unsaved changes' : 'Saved'}</span></div>
      {recording === d.id ? <RecordPost draft={d} onClose={() => setRecording(null)} /> : null}
      <DeleteDraft draft={deleting ? d : null} onClose={() => setDeleting(false)} />
    </div>
  );
}
function DeleteDraft({ draft, onClose }: { draft: Draft | null; onClose: () => void }) {
  const client = useQueryClient();
  const navigate = useNavigate();
  const remove = useMutation({ mutationFn: (id: string) => content.deleteDraft(id), onSuccess: async () => { await navigate('/signal/studio'); void client.invalidateQueries({ queryKey: ['content'] }); toast('Draft deleted'); } });
  return <Overlay title="Delete this draft?" open={draft !== null} onClose={onClose}><div className="stack"><p>The text and all its versions go away. The idea and its sources stay.</p><InlineError error={remove.error} /><div className="row"><Button variant="danger" why={remove.isPending && 'Deleting'} onClick={() => draft && remove.mutate(draft.id)}>Delete draft</Button><Button onClick={onClose}>Keep it</Button></div></div></Overlay>;
}
