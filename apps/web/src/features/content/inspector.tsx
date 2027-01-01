import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Check, CircleHelp, TriangleAlert } from 'lucide-react';
import { useState } from 'react';
import { type Claim, type ClaimKind, type ClaimSource, content, type Draft, type Flag, type Hook, type Privacy, sq, type Unlisted } from '@/api/content';
import { ApiError } from '@/api/client';
import { useParam } from '@/app/hooks';
import { dateTime } from '@/ui/format';
import { Button, Field, InlineError, Loaded, toastError } from '@/ui/kit';
import { unlistedKey } from './block';
import { Outside, PRIVACY } from './shared';
import type { Text } from './use-text';

const KINDS: Record<ClaimKind, string> = { measured: 'A measured result', experience: 'Something I did', opinion: 'My opinion', hypothesis: 'A guess to test', unsorted: 'Not sorted yet' };
type View = 'check' | 'openings' | 'preview' | 'versions';
type Props = { text: Text; current: string | null; onChoose: (claim: string | null) => void; onRestore: (number: number) => void; busy: boolean };
export function Inspector({ text, current, onChoose, onRestore, busy }: Props) {
  const [view, setView] = useState<View>('check');
  const d = text.draft;
  const left = d.status === 'published' ? 0 : d.blockers.length;
  const views: [View, string][] = [['check', left ? `Check, ${left} left` : 'Check'], ['openings', 'Openings'], ['preview', 'Preview'], ['versions', 'Versions']];
  return (
    <aside className="sg-side" aria-label="About this draft">
      <div className="sg-views" role="group" aria-label="Show">{views.map(([id, label]) => <Button key={id} small variant="plain" aria-pressed={view === id} onClick={() => setView(id)}>{label}</Button>)}</div>
      <div className="sg-panel" data-scroll>
        {view === 'check' ? <CheckList text={text} current={current} onChoose={onChoose} /> : view === 'openings' ? <Openings text={text} /> : view === 'preview' ? <Preview text={text} /> : <Versions draft={d} onRestore={onRestore} busy={busy} />}
      </div>
    </aside>
  );
}

function CheckList({ text, current, onChoose }: Pick<Props, 'text' | 'current' | 'onChoose'>) {
  const d = text.draft;
  const order = { stale: 0, open: 1, reworded: 2, confirmed: 3 };
  const claims = d.claims.toSorted((a, b) => order[a.status] - order[b.status]);
  const flags = d.flags.filter((f) => f.kind !== 'private_source');
  const locked = d.status === 'published';
  // One question at a time: the chosen claim, or the first that waits.
  const open = (claims.find((c) => c.id === current) ?? claims.find((c) => c.status === 'stale' || c.status === 'open'))?.id;
  return (
    <div className="stack loose">
      {text.dirty ? <p className="note warn-edge">{d.status === 'ready' ? 'You changed a text that was ready. ' : ''}This list is for the saved text. Press <kbd>⌘ S</kbd> or leave the text to check the new words.</p>
        : locked ? null : d.status === 'ready' ? <p className="note good-edge">You marked exactly this text as ready. Any change opens the check again.</p> : d.blockers.length ? null : <p className="note good-edge">Every listed point is settled. {d.unlisted.length ? 'Read the other sentences once yourself, then mark it as ready.' : 'Mark it as ready when you are happy with it.'}</p>}
      <PublicChoice draft={d} text={text} locked={locked} />
      <section className="stack"><h2>Claims</h2>
        {claims.length ? <ul className="sg-claims">{claims.map((c) => <ClaimItem key={c.id} claim={c} draft={d} text={text} locked={locked} current={c.id === current} open={c.id === open} onChoose={() => onChoose(c.id)} onDone={() => onChoose(null)} />)}</ul> : <p className="muted">The rules found no number, comparison or statement about your work.</p>}
      </section>
      {d.unlisted.length ? <Others draft={d} text={text} locked={locked} current={current} onChoose={onChoose} /> : null}
      {flags.length ? <section className="stack"><h2>Look at this again</h2><ul className="sg-claims">{flags.map((f) => <FlagItem key={f.id} flag={f} draft={d} text={text} locked={locked} onChoose={() => onChoose(f.id)} />)}</ul></section> : null}
    </div>
  );
}
/** What the rules passed over. It is never shown as verified. */
function Others({ draft: d, text, locked, current, onChoose }: { draft: Draft; text: Text; locked: boolean } & Pick<Props, 'current' | 'onChoose'>) {
  const add = useMutation({ mutationFn: (u: Unlisted) => content.addClaim(d.id, u), onSuccess: (next) => { text.answer(next); onChoose(null); } });
  const words = (u: Unlisted) => Array.from(d.blocks.find((b) => b.id === u.block_id)?.text ?? '').slice(u.start, u.end).join('');
  return (
    <section className="stack"><h2>Not checked by Atlas</h2><p className="muted">Read these yourself. The rules cannot see every statement of fact.</p>
      <ul className="sg-others">{d.unlisted.map((u) => <li key={unlistedKey(u)} aria-current={unlistedKey(u) === current || undefined}><button type="button" className="sg-claim" onClick={() => onChoose(unlistedKey(u))}><span className="wrap-any">{words(u)}</span></button>{locked ? null : <Button small variant="plain" aria-label={`Make it a claim: ${words(u)}`} why={text.dirty ? 'Save the text first' : add.isPending && 'Saving'} onClick={() => add.mutate(u)}>Make it a claim</Button>}</li>)}</ul>
      <InlineError error={add.error} /></section>
  );
}
function PublicChoice({ draft: d, text, locked }: { draft: Draft; text: Text; locked: boolean }) {
  const client = useQueryClient();
  const idea = useQuery({ ...sq.idea(d.idea_id ?? ''), enabled: d.idea_id !== null });
  const kept = idea.data?.sources.filter((s) => s.private) ?? [];
  const save = useMutation({
    mutationFn: async (next: { privacy: Privacy } | { open: string }): Promise<Draft | null> => {
      if ('privacy' in next && !d.idea_id) { const now = await text.save(); return content.patchDraft(d.id, { version: now.version, privacy: next.privacy }); }
      const i = idea.data!;
      const saved = await content.saveIdea(i.id, { version: i.version, ...('privacy' in next ? { privacy: next.privacy } : { sources: i.sources.map((s) => ({ id: s.id, kind: s.kind, title: s.title, artifact_id: s.artifact_id, url: s.url, private: s.id === next.open ? false : s.private })) }) });
      // The next choice needs the new version at once, not after a refetch.
      client.setQueryData(sq.idea(i.id).queryKey, saved);
      return client.fetchQuery({ ...sq.draft(d.id), staleTime: 0 });
    },
    onSuccess: (next) => { if (next) text.answer(next); },
    onSettled: () => { void client.invalidateQueries({ queryKey: ['content', 'idea'] }); void client.invalidateQueries({ queryKey: ['content', 'ideas'] }); },
  });
  const why = save.isPending || (d.idea_id !== null && !idea.data);
  return (
    <section className="stack"><h2>May it be public?</h2>
      <select className="input" aria-label="May it be public?" value={d.privacy} disabled={locked || why} onChange={(e) => save.mutate({ privacy: e.target.value as Privacy })}>{(['unsure', 'ok_to_publish', 'private'] as const).map((p) => <option key={p} value={p}>{PRIVACY[p]}</option>)}</select>
      {kept.map((s) => <div key={s.id} className="note warn-edge stack"><p>The source “{s.title}” is marked private. Is there anything in the text that should stay private?</p>{locked ? null : <div><Button small why={save.isPending && 'Saving'} onClick={() => save.mutate({ open: s.id })}>I may use it publicly</Button></div>}</div>)}
      <InlineError error={save.error ?? idea.error} />
    </section>
  );
}

const sourceKey = (s: ClaimSource | null) => (!s ? '' : s.artifact_id ? `a:${s.artifact_id}` : s.url !== null ? 'url' : 'note');
function ClaimItem({ claim: c, draft: d, text, locked, current, open, onChoose, onDone }: { claim: Claim; draft: Draft; text: Text; locked: boolean; current: boolean; open: boolean; onChoose: () => void; onDone: () => void }) {
  const [, openArtifact] = useParam('artifact');
  const idea = useQuery({ ...sq.idea(d.idea_id ?? ''), enabled: d.idea_id !== null });
  const [from, setFrom] = useState(() => sourceKey(c.source));
  const [words, setWords] = useState(c.source?.note ?? c.source?.url ?? '');
  const [surprise, setSurprise] = useState<string[]>([]);
  const artifacts = idea.data?.sources.filter((s) => s.artifact_id) ?? [];
  const title = (id: string) => artifacts.find((s) => s.artifact_id === id)?.title ?? 'A source';
  const source = (): ClaimSource | null => (from.startsWith('a:') ? { artifact_id: from.slice(2), url: null, note: null } : from === 'url' && words ? { artifact_id: null, url: words, note: null } : from === 'note' && words ? { artifact_id: null, url: null, note: words } : null);
  const save = useMutation({
    mutationFn: (body: Parameters<typeof content.saveClaim>[1]) => content.saveClaim(c.id, body), onSuccess: (next, body) => { text.answer(next); setSurprise([]); if (body.status === 'confirmed') onDone(); },
    onError: (e) => { if (e instanceof ApiError && e.code === 'number_not_in_source') setSurprise((e.details as { numbers?: string[] } | undefined)?.numbers ?? []); },
  });
  const wrong = surprise.length ? surprise : c.mismatch;
  const done = c.status === 'confirmed' || c.status === 'reworded';
  const why = text.dirty ? 'Save the text first' : save.isPending ? 'Saving' : c.kind === 'unsorted' ? 'Say what kind of statement it is' : c.kind === 'measured' && !source() ? 'A measured result needs a source' : null;
  const Icon = done ? Check : c.status === 'stale' || wrong.length ? TriangleAlert : CircleHelp;
  return (
    <li aria-current={current || undefined}>
      <button type="button" className="sg-claim" aria-expanded={done || locked ? undefined : open} onClick={onChoose}><span className={`icon-line ${done ? 'good' : c.status === 'stale' || wrong.length ? 'bad' : 'warn'}`}><Icon aria-hidden />{done ? 'Confirmed by you' : c.status === 'stale' ? 'Changed since you confirmed it' : 'Is this true?'}</span><span className="wrap-any">{c.text}</span></button>
      {done ? <div className="row wrap spread"><span className="muted">{KINDS[c.kind]}{c.source?.artifact_id ? <>, from <button type="button" className="link" onClick={() => openArtifact(c.source!.artifact_id)}>{title(c.source.artifact_id)}</button></> : c.source?.url ? <>, from <Outside url={c.source.url} /></> : c.source?.note ? `: ${c.source.note}` : ''}{c.mismatch.length ? `. You accepted ${c.mismatch.join(', ')}, which the source does not contain` : ''}</span>{locked ? null : <Button small variant="plain" why={save.isPending && 'Saving'} onClick={() => save.mutate({ status: 'open' })}>Open again</Button>}</div> : locked || !open ? null : (
        <form className="stack" onSubmit={(e) => { e.preventDefault(); if (!why) save.mutate({ kind: c.kind, source: source(), status: 'confirmed', ...(wrong.length ? { confirm_mismatch: true as const } : {}) }); }}>
          <Field label="What it is"><select className="input" value={c.kind} onChange={(e) => save.mutate({ kind: e.target.value as ClaimKind })}>{Object.entries(KINDS).map(([k, v]) => <option key={k} value={k} disabled={k === 'unsorted'}>{v}</option>)}</select></Field>
          <Field label="How you know"><select className="input" value={from} onChange={(e) => { const to = e.target.value; setFrom(to); setWords(''); setSurprise([]); save.mutate({ source: to.startsWith('a:') ? { artifact_id: to.slice(2), url: null, note: null } : null }); }}><option value="">{c.kind === 'measured' ? 'Choose a source' : 'No source needed'}</option>{artifacts.map((s) => <option key={s.id} value={`a:${s.artifact_id}`}>{s.title}</option>)}<option value="note">I saw it myself</option><option value="url">A web address</option></select></Field>
          {from === 'note' ? <Field label="What you saw"><input className="input" value={words} onChange={(e) => setWords(e.target.value)} /></Field> : from === 'url' ? <Field label="Address"><input className="input" type="url" placeholder="https://" value={words} onChange={(e) => setWords(e.target.value)} /></Field> : null}
          {wrong.length ? <div className="note bad-edge" role="alert"><p><strong>{wrong.join(', ')}</strong> {wrong.length > 1 ? 'are' : 'is'} not in the source. Correct the text, or confirm it if you know that it is right.</p>{from.startsWith('a:') ? <button type="button" className="link" onClick={() => openArtifact(from.slice(2))}>Read the source</button> : null}</div> : null}
          {save.error && !surprise.length ? <InlineError error={save.error} /> : null}
          <div><Button small type="submit" why={why}>{wrong.length ? 'The number is right, confirm' : 'It is true, confirm'}</Button></div>
        </form>)}
    </li>
  );
}
function FlagItem({ flag: f, draft: d, text, locked, onChoose }: { flag: Flag; draft: Draft; text: Text; locked: boolean; onChoose: () => void }) {
  const save = useMutation({ mutationFn: () => content.resolveFlag(f.id, !f.resolved), onSuccess: (next) => text.answer(next), onError: toastError });
  const post = d.blocks.findIndex((b) => b.id === f.block_id);
  const advice = { secret: 'Delete it from the text. If it was ever public, replace the key too.', contact: 'Should people be able to reach this address?', private_path: 'It shows a name from this computer.', private_source: '', never_word: 'Your voice profile says so.', hype: 'Say what happened instead.', over_limit: 'Shorten it, or split it into two posts.', missing_alt: 'Describe the image for people who cannot see it.' }[f.kind];
  return (
    <li><button type="button" className="sg-claim" onClick={onChoose}><span className={`icon-line ${f.resolved ? 'muted' : f.blocking ? 'bad' : 'warn'}`}>{f.resolved ? <Check aria-hidden /> : <TriangleAlert aria-hidden />}{f.resolved ? 'You said it is fine' : f.blocking ? 'Must be fixed' : 'Your decision'}</span><span>{f.label}{d.blocks.length > 1 && post >= 0 ? ` in post ${post + 1}` : ''}</span></button>
      <div className="row wrap spread"><span className="muted grow">{advice}</span>{f.blocking || locked ? null : <Button small why={text.dirty ? 'Save the text first' : save.isPending && 'Saving'} onClick={() => save.mutate()}>{f.resolved ? 'Look again' : 'It is fine'}</Button>}</div></li>
  );
}

const HOOKS: Record<Hook['kind'], string> = { observation: 'An observation', question: 'A question', result: 'A result' };
function Openings({ text }: { text: Text }) {
  const d = text.draft;
  const choose = useMutation({ mutationFn: async (id: string) => { const now = await text.save(); return content.patchDraft(d.id, { version: now.version, chosen_hook_id: id }); }, onSuccess: text.answer, onError: toastError });
  if (!d.hooks.length) return <p className="muted">Openings are suggested when a draft is written from an idea. You wrote this one yourself.</p>;
  return (
    <div className="stack"><p className="muted">{d.hooks.length < 2 ? 'Only one opening is left. The others said almost the same, so they were removed.' : 'Choosing one puts it at the start of the text.'} {d.is_mock ? 'These come from the mock model.' : ''}</p>
      <ul className="sg-claims">{d.hooks.map((h) => { const on = h.id === d.chosen_hook_id; return <li key={h.id} aria-current={on || undefined}><span className="muted">{HOOKS[h.kind]}</span><p className="sg-hook">{h.text}</p>{on ? <span className="icon-line"><Check aria-hidden />In use</span> : d.status === 'published' ? null : <div><Button small why={choose.isPending && 'Saving'} onClick={() => choose.mutate(h.id)}>Use this opening</Button></div>}</li>; })}</ul></div>
  );
}
function Preview({ text }: { text: Text }) {
  const [wide, setWide] = useState(false);
  return (
    <div className="stack"><div className="row wrap spread"><p className="muted">Length and line breaks only.</p><div className="row" role="group" aria-label="Width"><Button small variant="plain" aria-pressed={!wide} onClick={() => setWide(false)}>Phone</Button><Button small variant="plain" aria-pressed={wide} onClick={() => setWide(true)}>Wide</Button></div></div>
      <ol className="sg-preview" data-wide={wide || undefined}>{text.blocks.map((b, i) => <li key={b.key}>{text.blocks.length > 1 ? <span className="muted">{i + 1} of {text.blocks.length}</span> : null}<p>{b.text || <span className="muted">Empty</span>}</p>{b.alt_text !== null ? <p className="sg-image">Image: {b.alt_text || 'no description yet'}</p> : null}</li>)}</ol></div>
  );
}
function Versions({ draft: d, onRestore, busy }: { draft: Draft; onRestore: (n: number) => void; busy: boolean }) {
  const list = d.versions.toSorted((a, b) => b.number - a.number);
  const [open, setOpen] = useState<number | null>(null);
  const version = useQuery({ ...sq.version(d.id, open ?? 0), enabled: open !== null });
  return (
    <ol className="sg-claims">{list.map((v, i) => <li key={v.number}><div className="row wrap spread"><span><strong>{v.reason}</strong><br /><span className="muted">Version {v.number}, {dateTime(v.created_at)}</span></span>{i === 0 ? <span className="muted">This text</span> : <Button small variant="plain" aria-expanded={open === v.number} onClick={() => setOpen(open === v.number ? null : v.number)}>{open === v.number ? 'Hide' : 'Read'}</Button>}</div>
      {open === v.number ? <Loaded query={version} lines={2}>{({ blocks }) => <div className="stack"><div className="sg-old">{blocks.map((b, n) => <p key={n}>{b.text || 'Empty'}</p>)}</div>{d.status === 'published' ? null : <div><Button small why={busy && 'Saving'} onClick={() => onRestore(v.number)}>Bring this version back</Button></div>}</div>}</Loaded> : null}</li>)}</ol>
  );
}
