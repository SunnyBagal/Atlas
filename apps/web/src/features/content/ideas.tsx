import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Plus, X } from 'lucide-react';
import { useDeferredValue, useEffect, useRef, useState } from 'react';
import { useNavigate, useParams } from 'react-router';
import { content, type Format, type Idea, type InboxItem, type Privacy, type SourceInput, sq } from '@/api/content';
import { ApiError } from '@/api/client';
import { agentName } from '@/app/agents';
import { useHotkeys, useParam, useSubject } from '@/app/hooks';
import { fromNow } from '@/ui/format';
import { FirstVisit } from '@/ui/first-visit';
import { Button, Field, IconButton, InlineError, Loaded, Overlay, Partial, toast, toastError } from '@/ui/kit';
import { DraftState, FORMATS, IDEA_STATUS, left, NO_POSTING, Outside, PRIVACY, PrivacyLine, safeUrl, SaveError, useFull } from './shared';

export default function Ideas() {
  const { id } = useParams();
  const navigate = useNavigate();
  const [adding, setAdding] = useParam('add');
  const [text, setText] = useState('');
  const [status, setStatus] = useState('');
  const filter = { q: useDeferredValue(text.trim()) || undefined, status: status || undefined };
  const ideas = useQuery({ ...sq.ideas(filter), placeholderData: (old) => old });
  const inbox = useQuery(sq.inbox());
  const items = ideas.data?.items ?? [];
  const current = id ?? items[0]?.id;
  const waiting = inbox.data?.items ?? [];
  const list = useRef<HTMLUListElement>(null);
  const step = (by: number) => { const next = items[Math.min(items.length - 1, Math.max(0, items.findIndex((i) => i.id === current) + by))]; if (next) void navigate(`/signal/ideas/${next.id}`, { replace: true }); };
  useHotkeys({ j: () => step(1), k: () => step(-1), n: () => setAdding('1') });
  // oxlint-disable-next-line react/exhaustive-effect-dependencies -- runs when the selection moves
  useEffect(() => { list.current?.querySelector('[aria-current="true"]')?.scrollIntoView({ block: 'nearest' }); }, [current]);
  if (ideas.data && !items.length && !filter.q && !filter.status && !id) {
    return <>{waiting.length ? <div className="sg-first-inbox"><section className="sg-inbox" aria-label="Shared with Signal"><h2>Shared with you</h2><ul>{waiting.map((w) => <Shared key={w.handoff_id} item={w} />)}</ul></section></div> : null}<First /><AddIdea open={adding !== null} onClose={() => setAdding(null)} /></>;
  }
  return (
    <div className="split sg-split">
      <section aria-label="Ideas"><h1 className="sr">Ideas</h1>
        <div className="sg-filter"><div className="row"><input className="input" type="search" aria-label="Search ideas" placeholder="Search ideas" value={text} onChange={(e) => setText(e.target.value)} /><IconButton label="Add an idea" onClick={() => setAdding('1')}><Plus /></IconButton></div>
          <select className="input" aria-label="Status" value={status} onChange={(e) => setStatus(e.target.value)}><option value="">All ideas</option>{Object.entries(IDEA_STATUS).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select></div>
        {waiting.length ? <section className="sg-inbox" aria-label="Shared with Signal"><h2>Shared with you</h2><ul>{waiting.map((w) => <Shared key={w.handoff_id} item={w} />)}</ul></section> : null}
        {inbox.error ? <InlineError error={inbox.error} /> : null}
        <Loaded query={ideas} lines={5}>{({ items: all, next_cursor }) => (all.length ? <><ul ref={list}>{all.map((i) => <li key={i.id}><button type="button" className="pick" aria-current={i.id === current} onClick={() => void navigate(`/signal/ideas/${i.id}`)}><strong>{i.title}</strong><span className="muted">{IDEA_STATUS[i.status]}, {PRIVACY[i.privacy].toLowerCase()}</span></button></li>)}</ul><Partial more={next_cursor} /></>
          : <p className="muted sg-none">{filter.q || filter.status ? 'No idea matches.' : 'No ideas yet.'}</p>)}</Loaded></section>
      <section aria-label="Idea" data-scroll>{current ? <Detail key={current} id={current} /> : null}</section>
      <AddIdea open={adding !== null} onClose={() => setAdding(null)} />
    </div>
  );
}
function First() {
  const voice = useQuery(sq.voice());
  return (
    <FirstVisit title="Start with one thing you learned" action={<AddForm first />}
      steps={[
        { title: 'Describe your voice', text: 'Who you write for, and one text of yours.', to: '/signal/voice', done: voice.data ? !voice.data.completeness.missing.length : false },
        { title: 'Get a draft, or write it', text: 'It keeps its sources.' },
        { title: 'Confirm each claim', text: 'A number needs a source before the text is ready.' },
        { title: 'Post it yourself', text: 'You copy the text. Atlas never posts.' },
      ]}
      example={<div className="stack loose"><div><p className="muted">Your note</p><p>Our test passed for weeks. Then I saw that it never ran the new code.</p></div><div className="sg-ex-post"><p className="muted">A post from it</p><p className="sg-ex-text">A test that cannot fail is not a test.<br /><br />Ours <span className="m-open">passed for weeks</span>. It never ran the new code.</p><p className="warn">Is this true? &ldquo;passed for weeks&rdquo;</p></div></div>}>
      A note from a project is enough. Signal helps you turn it into a post that sounds like you, and asks about the claims it finds before you copy it.
    </FirstVisit>
  );
}
function Shared({ item }: { item: InboxItem }) {
  const client = useQueryClient();
  const navigate = useNavigate();
  const [, openArtifact] = useParam('artifact');
  const first = item.artifacts[0];
  const add = useMutation({
    mutationFn: () => content.addIdea({ title: first?.title ?? 'Shared work', note: item.note, sources: item.artifacts.map((a): SourceInput => ({ kind: 'artifact', title: a.title, artifact_id: a.id })), allow_similar: true }),
    onSuccess: (i) => { client.setQueryData(sq.idea(i.id).queryKey, i); void client.invalidateQueries({ queryKey: ['content'] }); void client.invalidateQueries({ queryKey: ['handoffs'] }); void navigate(`/signal/ideas/${i.id}`); }, onError: toastError,
  });
  return <li><strong>{item.artifacts.map((a) => <button key={a.id} type="button" className="link" onClick={() => openArtifact(a.id)}>{a.title}</button>)}</strong><p className="muted">From {agentName(item.from)}. {item.note}</p><Button small why={!first ? 'The shared work was deleted' : add.isPending && 'Saving'} onClick={() => add.mutate()}>Make it an idea</Button></li>;
}
function AddIdea({ open, onClose }: { open: boolean; onClose: () => void }) {
  return <Overlay title="Add an idea" open={open} onClose={onClose}>{open ? <AddForm onClose={onClose} /> : null}</Overlay>;
}
function AddForm({ onClose, first }: { onClose?: () => void; /** On the first page: the field itself is the first step. */ first?: boolean }) {
  const client = useQueryClient();
  const navigate = useNavigate();
  const [title, setTitle] = useState('');
  const [note, setNote] = useState('');
  const [url, setUrl] = useState('');
  const add = useMutation({
    mutationFn: (allow: boolean) => content.addIdea({ title: title.trim(), note: note.trim(), sources: url ? [{ kind: 'link', title: url, url }] : [], ...(allow ? { allow_similar: true as const } : {}) }),
    onSuccess: async (i) => { client.setQueryData(sq.idea(i.id).queryKey, i); await navigate(`/signal/ideas/${i.id}`); void client.invalidateQueries({ queryKey: ['content'] }); },
  });
  const like = add.error instanceof ApiError && add.error.code === 'similar' ? (add.error.details as { id?: string } | undefined)?.id : undefined;
  const why = !title.trim() ? 'Write a title first' : url && !safeUrl(url) ? 'The address must start with https://' : add.isPending && 'Saving';
  return (
    <form className="stack" onSubmit={(e) => { e.preventDefault(); if (!why) add.mutate(false); }}>
      <Field label={first ? 'What did you learn?' : 'Idea'}><input className={`input ${first ? 'big' : ''}`} required placeholder={first ? 'One sentence' : 'What surprised you?'} value={title} onChange={(e) => { setTitle(e.target.value); add.reset(); }} /></Field>
      <Field label="Note" hint="What you tried, what happened, what you think now."><textarea className="input" rows={first ? 3 : 5} value={note} onChange={(e) => setNote(e.target.value)} /></Field>
      {first ? null : <Field label="Link" hint="Optional. Atlas keeps the address and does not open it."><input className="input" type="url" placeholder="https://" value={url} onChange={(e) => setUrl(e.target.value.trim())} /></Field>}
      {like ? <div className="note warn-edge stack" role="alert"><p>You have an idea with almost the same title.</p><div className="row wrap"><Button small onClick={() => void navigate(`/signal/ideas/${like}`)}>Open that one</Button><Button small why={add.isPending && 'Saving'} onClick={() => add.mutate(true)}>Add this one too</Button></div></div> : <InlineError error={add.error} />}
      <div className="row"><Button type="submit" variant="primary" className={first ? 'lg' : ''} why={why}>{first ? 'Save this idea' : 'Add idea'}</Button>{onClose ? <Button variant="plain" onClick={onClose}>Cancel</Button> : null}</div>
    </form>
  );
}

function Detail({ id }: { id: string }) {
  const idea = useQuery(sq.idea(id));
  useSubject('idea', idea.data?.id, idea.data?.title);
  return <Loaded query={idea} lines={7}>{(i) => <Page idea={i} />}</Loaded>;
}
function Page({ idea: i }: { idea: Idea }) {
  const client = useQueryClient();
  const navigate = useNavigate();
  const [editing, setEditing] = useState(false);
  const drafts = useQuery(sq.drafts());
  const mine = (drafts.data?.items.filter((d) => d.idea_id === i.id) ?? []).toSorted((a, b) => b.updated_at.localeCompare(a.updated_at));
  const latest = mine[0];
  const full = useFull(latest && latest.status === 'editing' ? [latest.id] : []);
  const put = (next: Idea) => { client.setQueryData(sq.idea(i.id).queryKey, next); void client.invalidateQueries({ queryKey: ['content'] }); };
  const save = useMutation({ mutationFn: (body: Omit<Parameters<typeof content.saveIdea>[1], 'version'>) => content.saveIdea(i.id, { version: i.version, ...body }), onSuccess: put });
  const remove = useMutation({ mutationFn: () => content.deleteIdea(i.id), onSuccess: async () => { await navigate('/signal/ideas'); void client.invalidateQueries({ queryKey: ['content'] }); toast('Idea deleted'); }, onError: toastError });
  return (
    <div className="page sg-idea">
      <div className="sg-idea-main">
        <section className="sg-hero">
          {editing ? <EditIdea idea={i} onDone={() => setEditing(false)} /> : <header className="stack">
            <div className="page-head"><h2 className="sg-big">{i.title}</h2><Button small onClick={() => setEditing(true)}>Edit</Button></div>
            {i.note ? <p className="sg-note">{i.note}</p> : <p className="muted">No note yet. Without one, a draft has little to start from.</p>}
            {i.duplicate_of ? <p className="muted">Close to <button type="button" className="link" onClick={() => void navigate(`/signal/ideas/${i.duplicate_of}`)}>another idea</button>.</p> : null}</header>}
          {drafts.isPending ? null : latest ? <div className="sg-now"><div><DraftState value={latest.status} /><p>{FORMATS[latest.format]}{latest.blocks > 1 ? ` of ${latest.blocks}` : ''}<span className="muted">, changed {fromNow(latest.updated_at)}{left(full(latest.id)) ? `. ${left(full(latest.id))}.` : ''}</span></p></div><Button variant="primary" onClick={() => void navigate(`/signal/studio/${latest.id}`)}>{latest.status === 'ready' ? 'Open and copy' : latest.status === 'editing' ? 'Continue the draft' : 'Open the draft'}</Button></div>
            : <WriteDraft idea={i} first />}
        </section>
        {mine.length > 1 ? <section className="stack"><h2>Other versions</h2><ul className="list panel sg-drafts">{mine.slice(1).map((d) => <li key={d.id}><button type="button" onClick={() => void navigate(`/signal/studio/${d.id}`)}><strong>{FORMATS[d.format]}</strong><span className="muted">Changed {fromNow(d.updated_at)}</span><DraftState value={d.status} /></button></li>)}</ul></section> : null}
        {latest ? <WriteDraft idea={i} first={false} /> : null}
      </div>
      <div className="sg-idea-side">
        <section className="stack"><h2>May it be public?</h2><p className="muted">A draft cannot be marked as ready until you say yes.</p>
          <div className="sg-choices" role="group" aria-label="May it be public?">{(['ok_to_publish', 'unsure', 'private'] as Privacy[]).map((p) => <Button key={p} aria-pressed={i.privacy === p} className="sg-choice" why={save.isPending && 'Saving'} onClick={() => save.mutate({ privacy: p })}>{i.privacy === p ? <PrivacyLine value={p} /> : PRIVACY[p]}</Button>)}</div></section>
        <Sources idea={i} busy={save.isPending} onSave={(sources) => save.mutate({ sources })} />
        <section className="stack"><h2>About it</h2><dl className="kv"><dt>For</dt><dd>{i.audience ?? <span className="muted">not set</span>}</dd><dt>Angle</dt><dd>{i.angle ?? <span className="muted">not set</span>}</dd><dt>Topic</dt><dd>{i.topic ?? <span className="muted">not set</span>}</dd><dt>Added</dt><dd>{fromNow(i.created_at)}{i.is_demo ? ', synthetic' : ''}</dd></dl></section>
        <SaveError error={save.error} reload={() => { save.reset(); void client.invalidateQueries({ queryKey: ['content', 'idea', i.id] }); }} />
        <div className="row wrap"><Button small variant="plain" why={save.isPending && 'Saving'} onClick={() => save.mutate({ status: i.status === 'dropped' ? 'inbox' : 'dropped' })}>{i.status === 'dropped' ? 'Take it up again' : 'Drop this idea'}</Button><Button small variant="plain" why={mine.length ? 'It has a draft. Delete the draft first' : remove.isPending && 'Deleting'} onClick={() => remove.mutate()}>Delete</Button></div>
      </div>
    </div>
  );
}
const inputOf = (s: Idea['sources'][number]): SourceInput => ({ id: s.id, kind: s.kind, title: s.title, artifact_id: s.artifact_id, url: s.url, private: s.private });
function Sources({ idea: i, busy, onSave }: { idea: Idea; busy: boolean; onSave: (s: SourceInput[]) => void }) {
  const [, openArtifact] = useParam('artifact');
  return (
    <section className="stack"><h2>Sources</h2>
      {i.sources.length ? <ul className="list">{i.sources.map((s) => <li key={s.id} className="sg-source"><span className="grow">{s.artifact_id ? <button type="button" className="link" onClick={() => openArtifact(s.artifact_id)}>{s.title}</button> : s.url ? <Outside url={s.url}>{s.title}</Outside> : s.title}<span className="muted">{s.from_agent ? `, from ${agentName(s.from_agent)}` : s.kind === 'note' ? ', your note' : ''}</span></span>
        <label className="check"><input type="checkbox" aria-label={`Keep ${s.title} private`} checked={s.private} disabled={busy} onChange={(e) => onSave(i.sources.map((x) => ({ ...inputOf(x), private: x.id === s.id ? e.target.checked : x.private })))} />Private</label>
        <IconButton small label={`Remove ${s.title}`} why={busy && 'Saving'} onClick={() => onSave(i.sources.filter((x) => x.id !== s.id).map(inputOf))}><X /></IconButton></li>)}</ul> : <p className="muted">None. A measured number in a draft needs one.</p>}
      {i.sources.some((s) => s.private) ? <p className="muted">While a source is private, a draft from this idea cannot be marked as ready.</p> : null}</section>
  );
}
function WriteDraft({ idea: i, first }: { idea: Idea; first: boolean }) {
  const client = useQueryClient();
  const navigate = useNavigate();
  const [format, setFormat] = useState<Format>('post');
  const [instructions, setInstructions] = useState('');
  const go = (id: string) => { void client.invalidateQueries({ queryKey: ['content', 'drafts'] }); void client.invalidateQueries({ queryKey: ['content', 'idea', i.id] }); void navigate(`/signal/studio/${id}`); };
  const write = useMutation({ mutationFn: () => content.writeDraft(i.id, { format, ...(instructions.trim() ? { instructions: instructions.trim() } : {}) }), onSuccess: ({ draft }) => { client.setQueryData(sq.draft(draft.id).queryKey, draft); go(draft.id); } });
  const start = useMutation({ mutationFn: () => content.startDraft({ format, idea_id: i.id, blocks: [{ text: '', alt_text: null }] }), onSuccess: (d) => { client.setQueryData(sq.draft(d.id).queryKey, d); go(d.id); } });
  const busy = write.isPending || start.isPending;
  return (
    <form className={`stack sg-write-form ${first ? '' : 'panel'}`} onSubmit={(e) => { e.preventDefault(); if (!busy) write.mutate(); }}><h2>{first ? 'Write it' : 'Write another version'}</h2>
      <div className="sg-two"><Field label="Format"><select className="input" value={format} onChange={(e) => setFormat(e.target.value as Format)}>{Object.entries(FORMATS).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select></Field><Field label="Anything to keep in mind"><input className="input" placeholder="Optional" value={instructions} onChange={(e) => setInstructions(e.target.value)} /></Field></div>
      <InlineError error={write.error ?? start.error} /><div className="row wrap"><Button type="submit" variant={first ? 'primary' : 'default'} why={busy && 'Starting'}>Suggest a draft</Button><Button why={busy && 'Starting'} onClick={() => start.mutate()}>Write it myself</Button></div><p className="muted">A suggestion uses your note, its sources and your approved samples. {NO_POSTING}</p></form>
  );
}
function EditIdea({ idea, onDone }: { idea: Idea; onDone: () => void }) {
  const client = useQueryClient();
  const voice = useQuery(sq.voice());
  const [f, setF] = useState({ title: idea.title, note: idea.note, audience: idea.audience ?? '', angle: idea.angle ?? '', topic: idea.topic ?? '' });
  const [version, setVersion] = useState(idea.version);
  const set = (k: keyof typeof f) => (e: { target: { value: string } }) => setF({ ...f, [k]: e.target.value });
  const save = useMutation({ mutationFn: () => content.saveIdea(idea.id, { version, title: f.title.trim(), note: f.note, audience: f.audience.trim() || null, angle: f.angle.trim() || null, topic: f.topic || null }), onSuccess: (next) => { client.setQueryData(sq.idea(idea.id).queryKey, next); void client.invalidateQueries({ queryKey: ['content'] }); onDone(); } });
  const reload = async () => { const i = await client.fetchQuery({ ...sq.idea(idea.id), staleTime: 0 }); setF({ title: i.title, note: i.note, audience: i.audience ?? '', angle: i.angle ?? '', topic: i.topic ?? '' }); setVersion(i.version); save.reset(); };
  const topics = [...new Set([...(voice.data?.topics ?? []), ...(idea.topic ? [idea.topic] : [])])];
  return (
    <form className="stack" onSubmit={(e) => { e.preventDefault(); if (f.title.trim() && !save.isPending) save.mutate(); }}>
      <Field label="Idea"><input className="input" required value={f.title} onChange={set('title')} /></Field><Field label="Note"><textarea className="input" rows={6} value={f.note} onChange={set('note')} /></Field>
      <div className="sg-two"><Field label="For"><input className="input" placeholder="Who should read it?" value={f.audience} onChange={set('audience')} /></Field><Field label="Topic" hint={topics.length ? undefined : 'Topics come from your voice profile.'}><select className="input" value={f.topic} onChange={set('topic')}><option value="">Not set</option>{topics.map((t) => <option key={t}>{t}</option>)}</select></Field></div>
      <Field label="Angle"><input className="input" placeholder="What makes it interesting?" value={f.angle} onChange={set('angle')} /></Field>
      <SaveError error={save.error} reload={() => void reload().catch(toastError)} /><div className="row"><Button type="submit" variant="primary" why={f.title.trim() ? save.isPending && 'Saving' : 'Write a title first'}>Save idea</Button><Button variant="plain" onClick={onDone}>Cancel</Button></div>
    </form>
  );
}
