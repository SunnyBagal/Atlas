import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { ArrowRight, Download, Pencil, Plus, Trash2 } from 'lucide-react';
import { useEffect, useState } from 'react';
import { Link } from 'react-router';
import { api, q } from '@/api/endpoints';
import type { Activity, AgentSlug, Approval, Memory, MemoryKind } from '@/api/types';
import { bytes, cost, dateTime, fromNow, integer, isFuture, value, words } from '@/ui/format';
import { Button, Empty, Field, IconButton, InlineError, Loaded, Loading, Overlay, Partial, toast, toastError } from '@/ui/kit';
import { FirstVisit, NextStrip } from '@/ui/first-visit';
import { AgentTile } from '@/ui/marks';
import { Status } from '@/ui/status';
import { AGENTS, agentName } from './agents';
import { useParam, useStored } from './hooks';
import { unsaid, useArtifactNames } from './names';
import { saveFile } from './overlays';
import './pages.css';
import { notRead, SharedTexts, useShared } from './shared-text';

export function PlannedAgent({ slug }: { slug: AgentSlug }) {
  const agents = useQuery(q.agents());
  return <Loaded query={agents}>{({ items }) => {
    const a = items.find((x) => x.slug === slug);
    return <div className="state"><h1>{a?.title ?? agentName(slug)}</h1><p>{a?.description}</p><p>{a?.status === 'active' ? 'This agent runs in the backend, but it has no screen yet.' : 'Planned. Nothing runs here yet.'}</p></div>;
  }}</Loaded>;
}
export const NotFound = () => <Empty title="There is no page here" action={<Link className="btn" to="/">Go to Home</Link>}>The address may be from an older version, or mistyped.</Empty>;

export function Approvals() {
  const approvals = useQuery({ ...q.approvals(), refetchInterval: 30_000 });
  // In the address, so that a link can open the request it speaks of.
  const [chosen, setChosen] = useParam('id');
  const name = useArtifactNames();
  return (
    <Loaded query={approvals}>{({ items }) => {
      const sorted = items.toSorted((a, b) => Number(b.status === 'pending') - Number(a.status === 'pending') || b.created_at.localeCompare(a.created_at));
      const current = sorted.find((a) => a.id === chosen) ?? (chosen ? undefined : sorted[0]);
      if (!sorted.length) {
        return <FirstVisit title="Nothing leaves without your yes" action={<Link className="btn primary lg" to="/">Go to Home</Link>}
          steps={[{ title: 'An agent asks', text: 'It names what it wants to share, with whom, and why.' }, { title: 'You read it', text: 'The whole text is on the page, not a summary.' }, { title: 'You decide', text: 'Approve or reject. If the text changes later, it has to ask again.' }]}
          example={<div className="stack loose"><Between from="forge" to="vector" /><strong className="ex-big">Share &ldquo;Centre the columns&rdquo;</strong><p className="muted">To use it as evidence in a job application.</p></div>}>
          Nothing waits for you now. When an agent wants to pass your work on, or to change how another agent runs, the exact content appears here first.
        </FirstVisit>;
      }
      const row = (a: Approval) => <button type="button" key={a.id} className="pick" aria-current={a.id === current?.id} onClick={() => setChosen(a.id)}><span>{a.title}</span>{unsaid(a, name).length ? <span className="clip">{unsaid(a, name).join(', ')}</span> : null}<span className="row spread muted"><Status value={a.status} />{fromNow(a.created_at)}</span></button>;
      const [waiting, decided] = [sorted.filter((a) => a.status === 'pending'), sorted.filter((a) => a.status !== 'pending')];
      return (
        <div className="split">
          <div className="ap-list">{waiting.length ? <><div className="pick-head"><h2>Waiting for you</h2></div>{waiting.map(row)}</> : null}{decided.length ? <><div className="pick-head"><h2>Earlier</h2></div>{decided.map(row)}</> : null}</div>
          {current ? <ApprovalDetail key={current.id} approval={current} /> : approvals.isFetching ? <Loading lines={5} /> : <Empty title="This request is not in the list">It may be older than the requests shown here. Choose one from the list.</Empty>}
        </div>
      );
    }}</Loaded>
  );
}
/** The server keeps no order of these fields. What warns comes first, the ids come last. */
const PROMOTION = ['warning', 'agent', 'from', 'to', 'evaluation', 'permission_changes', 'budget_change', 'applies_to', 'note'];
const place = (key: string) => (PROMOTION.includes(key) ? PROMOTION.indexOf(key) : PROMOTION.length);
/** The same two versions that the request names, also after another one came into use. */
function comparison({ preview: p }: Approval) {
  if (typeof p.revision_id !== 'string' || typeof p.agent !== 'string') return null;
  const against = typeof p.active_id === 'string' ? p.active_id : null;
  return { to: `/loom/versions/${p.revision_id}?${new URLSearchParams({ agent: p.agent.toLowerCase(), ...(against ? { against } : {}) })}`, label: against ? 'Compare the two versions' : 'Open the version' };
}
function ApprovalDetail({ approval: a }: { approval: Approval }) {
  const client = useQueryClient();
  const [note, setNote] = useState('');
  const name = useArtifactNames();
  const decide = useMutation({
    mutationFn: (decision: 'approve' | 'reject') => api.decideApproval(a, decision, note),
    onSuccess: (_, decision) => toast(decision === 'approve' ? 'Approved' : 'Rejected'),
    onSettled: () => { for (const key of ['approvals', 'handoffs', 'home', 'notifications', 'activity', 'career', 'chief', 'content', 'build', 'research', 'intel', 'architect']) void client.invalidateQueries({ queryKey: [key] }); },
  });
  const open = a.status === 'pending' && isFuture(a.expires_at);
  const shared = useShared(a);
  const unread = notRead(shared);
  const promotion = a.agent === 'loom' && a.action === 'promote';
  const fields = promotion ? Object.entries(a.preview).toSorted(([x], [y]) => place(x) - place(y)) : Object.entries(a.preview);
  const compare = promotion ? comparison(a) : null;
  const p = a.preview;
  const said = (key: string) => (typeof p[key] === 'string' ? (p[key] as string).trim() : '');
  const to = agentOf(p.to);
  // A request to share says these in words above. Everything stays in the details at the end, as it was sent.
  const handoff = a.action === 'handoff' && to !== null && !promotion;
  const open_fields = promotion ? fields : fields.filter(([k]) => !TECHNICAL.has(k) && !(handoff && SPOKEN.has(k)));
  const show = (v: unknown) => (Array.isArray(v) ? v.map((x) => (typeof x === 'string' ? name(x) : value(x))).join(', ') : value(v)) || 'None';
  const affected = promotion && typeof p.agent === 'string' ? `The setup of ${agentName(p.agent.toLowerCase())}, for new runs` : a.affected.length ? a.affected.map(name).join('; ') : 'nothing listed';
  return (
    <div className="page ap">
      <div className="ap-main">
        <header className="ap-hero" data-agent={a.agent}>
          <Between from={a.agent} to={to} /><h1>{a.title}</h1>
          <p className="muted">{agentName(a.agent)} asked {fromNow(a.created_at)}. {a.status === 'pending' ? `Expires ${fromNow(a.expires_at)}.` : ''}</p>
          {handoff ? <dl className="ap-why"><div><dt>Why</dt><dd>{said('intent') || <span className="muted">No reason given</span>}</dd></div><div><dt>{agentName(to)} makes from it</dt><dd>{said('expected_output') || <span className="muted">Not said</span>}</dd></div>{said('note') ? <div><dt>Note that goes with it</dt><dd>{said('note')}</dd></div> : null}</dl>
            : <dl className="ap-why"><div><dt>Changes</dt><dd>{affected}</dd></div></dl>}
        </header>
        <section className="stack"><div className="row wrap spread"><h2>{promotion ? 'Exactly what will change' : 'Exactly what will be sent'}</h2>{compare ? <Link className="link" to={compare.to}>{compare.label}</Link> : null}</div>
          {open_fields.length ? <dl className="kv panel pad">{open_fields.map(([k, v]) => <FragmentPair key={k} warn={promotion && k === 'warning'} name={words(k)} text={show(v)} />)}</dl> : shared.length ? null : <p className="muted">Only the words above. No file goes with it.</p>}
          <SharedTexts all={shared} open={open} /></section>
        <details className="ap-details"><summary>Technical details</summary><dl className="kv"><dt>Action</dt><dd><code>{a.action}</code></dd>{handoff ? <><dt>Changes</dt><dd>{affected}</dd></> : null}{fields.filter((f) => !open_fields.includes(f)).map(([k, v]) => <FragmentPair key={k} name={words(k)} text={show(v)} />)}<dt>Content hash</dt><dd><code className="wrap-any">{a.payload_hash}</code></dd></dl></details>
      </div>
      <aside className="ap-side panel" aria-label="Your decision">
        <h2>{open ? 'Your decision' : 'Decision'}</h2>
        <p>Risk: <strong className={a.risk === 'high' ? 'bad' : undefined}>{words(a.risk)}</strong></p>
        {open ? <form className="stack" onSubmit={(e) => { e.preventDefault(); if (!decide.isPending && !unread) decide.mutate('approve'); }}>
          <p className="muted">It covers only what is on this page. If the content changes, a new request is needed.</p>
          <Field label="Note (optional)"><textarea className="input" rows={2} value={note} onChange={(e) => setNote(e.target.value)} /></Field>
          <InlineError error={decide.error} />
          <div className="ap-do"><Button variant="primary" className="lg" type="submit" why={decide.isPending ? 'Saving your decision' : unread}>Approve</Button><Button className="lg" onClick={() => decide.mutate('reject')} why={decide.isPending && 'Saving your decision'}>Reject</Button></div>
        </form> : <Status value={a.status === 'pending' ? 'expired' : a.status} />}
      </aside>
    </div>
  );
}
/** Fields that only a machine reads. They stay in the details. */
const TECHNICAL = new Set(['artifact_ids', 'hashes', 'hop_count']);
/** Fields of a request to share that the page says in words. */
const SPOKEN = new Set(['from', 'to', 'intent', 'note', 'expected_output']);
const agentOf = (v: unknown): AgentSlug | null => AGENTS.find((x) => typeof v === 'string' && x.slug === v.toLowerCase())?.slug ?? null;
function Between({ from, to }: { from: AgentSlug; to: AgentSlug | null }) {
  return <p className="ap-between"><AgentTile agent={from} /><span>{agentName(from)}</span>{to && to !== from ? <><ArrowRight aria-label="to" /><AgentTile agent={to} /><span>{agentName(to)}</span></> : null}</p>;
}
const FragmentPair = ({ name, text, warn }: { name: string; text: string; warn?: boolean }) => <><dt>{name}</dt><dd className={warn ? 'warn' : undefined}>{text}</dd></>;

const newestFirst = (a: { created_at: string }, b: { created_at: string }) => Date.parse(b.created_at) - Date.parse(a.created_at);
export function Artifacts() {
  const [, open] = useParam('artifact');
  const [agent, setAgent] = useState('');
  const artifacts = useQuery(q.artifacts({ agent: agent || undefined }));
  const newest = artifacts.data?.items.toSorted(newestFirst)[0];
  if (artifacts.data && !newest && !agent) {
    return <FirstVisit title="Finished work, kept in one place" action={<Link className="btn primary lg" to="/forge">Start in Forge</Link>} stepsTitle="Where they come from" unordered
      steps={[{ title: 'Forge', text: 'A solution you save as evidence.', to: '/forge/projects' }, { title: 'Lens', text: 'A report of a comparison.', to: '/lens/reports' }, { title: 'Prism', text: 'A finished paper review.', to: '/prism' }]}
      example={<ul className="ar-ex">{([['lens', 'Edit prompt v3 and v4', 'Eval report'], ['forge', 'Centre the columns', 'Learning work'], ['prism', 'Notes on a paper', 'Paper review']] as const).map(([a, t, k]) => <li key={t}><AgentTile agent={a} /><span><strong>{t}</strong><span className="muted">{k}</span></span></li>)}</ul>}>
      An artifact is a text an agent finished for you. It never changes after it is saved, and another agent sees it only after you approve that.
    </FirstVisit>;
  }
  return (
    <div className="page">
      <div className="page-head"><h1>Artifacts</h1><select className="input" style={{ width: 160 }} aria-label="Agent" value={agent} onChange={(e) => setAgent(e.target.value)}><option value="">All agents</option>{AGENTS.map((a) => <option key={a.slug} value={a.slug}>{a.name}</option>)}</select></div>
      {newest ? <NextStrip title={newest.title} action={<Button variant="primary" onClick={() => open(newest.id)}>Read it</Button>}>The newest one. {agentName(newest.agent)} saved it {fromNow(newest.created_at)}{newest.is_demo ? ', synthetic' : ''}.</NextStrip> : null}
      <Loaded query={artifacts}>{({ items, next_cursor }) => (items.length ? <><div className="table-wrap panel"><table className="table"><thead><tr><th>Title</th><th>Agent</th><th>Kind</th><th>Created</th><th className="num">Size</th></tr></thead><tbody>{items.toSorted(newestFirst).map((a) => <tr key={a.id}><td><button type="button" className="link" onClick={() => open(a.id)}>{a.title}</button>{a.is_demo ? <> <span className="tag">synthetic</span></> : null}</td><td><span className="ar-agent"><AgentTile agent={a.agent} size="sm" />{agentName(a.agent)}</span></td><td>{words(a.kind)}</td><td className="muted">{dateTime(a.created_at)}</td><td className="num muted">{bytes(a.size)}</td></tr>)}</tbody></table></div><Partial more={next_cursor} /></>
          : <Empty title={agent ? `No artifacts from ${agentName(agent as Approval['agent'])}` : 'No artifacts'}>Reports from Lens and work you save in Forge are kept here.</Empty>)}</Loaded>
    </div>
  );
}

/** Some entries carry a sentence, others only one word. One word needs the record it is about. */
function AuditEntry({ entry: e }: { entry: Activity }) {
  const sentence = e.summary.includes(' ');
  const detail = sentence ? e.action : e.summary === e.action ? null : e.summary;
  return <span>{sentence ? e.summary : `${words(e.entity_kind)} ${words(e.action).toLowerCase()}`}<span className="muted" style={{ display: 'block' }}>{e.actor}{detail ? <>, <code>{detail}</code></> : null}</span></span>;
}
const shortDate = (iso: string) => new Date(`${iso.slice(0, 10)}T12:00:00`).toLocaleDateString(undefined, { weekday: 'short', day: 'numeric', month: 'short' });
/** How long a failed run is news. */
const FAILED_DAYS = 7;
export function ActivityPage() {
  const runs = useQuery(q.runs());
  const activity = useQuery(q.activity());
  const usage = useQuery(q.usage(7));
  const [run, openRun] = useParam('run');
  const [looked, setLooked] = useStored<string>('atlas.failures_seen', '');
  const [opened] = useState(() => Date.now());
  const seen = looked.split(' ');
  const recent = (runs.data?.items ?? []).filter((r) => r.status === 'failed' && opened - Date.parse(r.created_at) < FAILED_DAYS * 86_400_000).toSorted(newestFirst);
  const failed = recent.filter((r) => !seen.includes(r.id));
  const looking = failed.some((r) => r.id === run) ? run : null;
  // A failure is news until it was opened. Only ids that can still show are kept.
  useEffect(() => { if (looking) setLooked([...recent.map((r) => r.id).filter((id) => seen.includes(id)), looking].join(' ')); });
  const most = Math.max(1, ...(usage.data?.days.map((d) => d.calls) ?? []));
  if (runs.data && !runs.data.items.length && activity.data && !activity.data.items.length && usage.data && !usage.data.days.some((d) => d.calls)) {
    return <FirstVisit title="See what the agents did" action={<Link className="btn primary lg" to="/">Choose an agent</Link>}
      example={<ul className="ar-ex">{([['lens', 'Replay of two prompts', 'succeeded'], ['forge', 'Explain gradient accumulation', 'failed']] as const).map(([a, t, st]) => <li key={t}><AgentTile agent={a} /><span><strong>{t}</strong><Status value={st} /></span></li>)}</ul>}>
      Each run is kept here with its model, its cost and its result, and a failed one says why. Nothing has run yet.
    </FirstVisit>;
  }
  return (
    <div className="page activity">
      <h1>Activity</h1>
      {failed[0] ? <NextStrip tone="warn" title={`${failed.length === 1 ? 'One run' : `${failed.length} runs`} failed in the last ${FAILED_DAYS} days`} action={<Button variant="primary" onClick={() => openRun(failed[0]!.id)}>See what happened</Button>}>{failed.length === 1 ? '' : 'The latest: '}{failed[0].title}, {agentName(failed[0].agent)}, {fromNow(failed[0].created_at)}.{failed[0].error ? ` ${failed[0].error.message}` : ''}</NextStrip> : null}
      <div className="ac-two"><div className="ac-main">
      <section className="stack"><h2>Runs</h2><Loaded query={runs}>{({ items }) => (items.length ? <div className="table-wrap panel"><table className="table ac-runs"><thead><tr><th>Run</th><th>Agent</th><th>Status</th><th>Model</th><th>Started</th></tr></thead><tbody>{items.toSorted(newestFirst).map((r) => <tr key={r.id}><td><button type="button" className="link" onClick={() => openRun(r.id)}>{r.title}</button></td><td><span className="ar-agent"><AgentTile agent={r.agent} size="sm" /><span>{agentName(r.agent)}</span></span></td><td><Status value={r.status} /></td><td className="muted">{r.is_mock ? 'mock' : (r.model ?? 'none')}</td><td className="muted">{dateTime(r.created_at)}</td></tr>)}</tbody></table></div> : <p className="muted">No runs yet.</p>)}</Loaded></section>
      <section className="stack"><h2>Audit log</h2><Loaded query={activity}>{({ items, next_cursor }) => (items.length ? <><ul className="list">{items.toSorted((a, b) => Date.parse(b.at) - Date.parse(a.at)).map((e) => <li key={e.id} className="line-link"><AuditEntry entry={e} /><time className="muted" dateTime={e.at}>{dateTime(e.at)}</time></li>)}</ul><Partial more={next_cursor} /></> : <p className="muted">Nothing recorded yet.</p>)}</Loaded></section>
      </div><section className="stack ac-use panel"><h2>Usage, last 7 days</h2><Loaded query={usage}>{({ days }) => !days.length ? <p className="muted">No model was called.</p> : /* oxlint-disable-next-line jsx-a11y/no-noninteractive-tabindex -- scrolls from the keyboard */ <div className="table-wrap" tabIndex={0} role="region" aria-label="Usage by day"><table className="table"><thead><tr><th>Day</th><th className="num">Calls</th><th><span className="sr">Share</span></th><th className="num">Tokens in</th><th className="num">Tokens out</th><th className="num">Cost</th></tr></thead><tbody>{days.map((d) => <tr key={d.date}><td>{shortDate(d.date)}</td><td className="num">{integer(d.calls)}</td><td className="ac-bar" aria-hidden><i style={{ width: `${(d.calls / most) * 100}%` }} /></td><td className="num">{integer(d.input_tokens)}</td><td className="num">{integer(d.output_tokens)}</td><td className="num muted">{d.calls ? cost(d.cost_usd) : ''}</td></tr>)}</tbody></table></div>}</Loaded></section></div>
    </div>
  );
}

const KIND: Record<MemoryKind, string> = { preference: 'How you like things', semantic: 'A fact', project: 'About a project', procedural: 'How something is done', episodic: 'Something that happened' };
/** Who or what an entry comes from. A run is linked by its title. */
function Source({ memory: m, start }: { memory: Memory; start: string }) {
  const [, openRun] = useParam('run');
  const isRun = /^run-|^[0-9a-f]{8}-[0-9a-f-]{27}$/i.test(m.source);
  const run = useQuery({ ...q.run(m.source), enabled: isRun });
  if (m.source === 'owner') return <>{start} you.</>;
  if (!isRun) return <>{start} {words(m.source).toLowerCase()}.</>;
  return <>{start} {run.error ? 'a run that is no longer kept' : <>the run <button type="button" className="link" onClick={() => openRun(m.source)}>{run.data?.title ?? 'of an agent'}</button></>}.</>;
}
const kinds: MemoryKind[] = ['preference', 'semantic', 'project', 'procedural', 'episodic'];
export function MemoryPage() {
  const client = useQueryClient();
  const memories = useQuery(q.memories());
  const [kind, setKind] = useState('');
  const [text, setText] = useState('');
  const [editing, setEditing] = useState<Memory | 'new' | null>(null);
  const [removing, setRemoving] = useState<Memory | null>(null);
  const refresh = () => client.invalidateQueries({ queryKey: ['memories'] });
  const confirm = useMutation({ mutationFn: (m: Memory) => api.saveMemory(m.id, { version: m.version, status: 'confirmed' }), onSuccess: () => { toast('Confirmed'); void refresh(); }, onError: toastError });
  const remove = useMutation({ mutationFn: (m: Memory) => api.deleteMemory(m.id), onSuccess: () => { toast('Deleted'); setRemoving(null); void refresh(); } });
  const download = useMutation({ mutationFn: api.exportMemories, onSuccess: (content) => saveFile('atlas-memories.json', content, 'application/json'), onError: toastError });
  const unsure = memories.data?.items.find((m) => m.status !== 'confirmed');
  if (memories.data && !memories.data.items.length) {
    return <FirstVisit title="What should the agents know about you?" action={<MemoryForm memory={null} first done={() => void refresh()} />}
      steps={[{ title: 'You write, or an agent suggests', text: 'A suggestion waits until you confirm it.' }, { title: 'You choose who reads it', text: 'An agent that is not listed never sees it.' }, { title: 'You can take it back', text: 'Correct or delete it here. Agents stop using it at once.' }]}
      example={<ul className="ar-ex">{([['Prefers a small worked example before the general rule.', 'Read by Forge and Lens'], ['No job that needs relocation before July.', 'Read by Vector']] as const).map(([t, who]) => <li key={t}><span><strong>{t}</strong><span className="muted">{who}</span></span></li>)}</ul>}>
      One sentence is enough. Only the agents you name can read it.
    </FirstVisit>;
  }
  return (
    <div className="page">
      <div className="page-head"><div><h1>Memory</h1><p>What the agents may use about you. An agent sees an entry only if you list it there, and only you can confirm one.</p></div>
        <div className="row"><Button onClick={() => download.mutate()}><Download />Export all, private too</Button><Button variant="primary" onClick={() => setEditing('new')}><Plus />Add memory</Button></div></div>
      {unsure ? <NextStrip title={unsure.status === 'disputed' ? 'Still true?' : 'Is this true?'} action={<div className="row wrap"><Button variant="primary" onClick={() => confirm.mutate(unsure)} why={confirm.isPending && 'Saving'}>Yes, confirm it</Button><Button onClick={() => setEditing(unsure)}>Correct it</Button></div>}><span className="me-claim">{unsure.claim}</span> {unsure.subject}. <Source memory={unsure} start="Comes from" /></NextStrip> : null}
      <div className="row wrap"><input className="input" style={{ width: 240 }} type="search" aria-label="Filter memories" placeholder="Filter" value={text} onChange={(e) => setText(e.target.value)} />
        <select className="input" style={{ width: 160 }} aria-label="Kind" value={kind} onChange={(e) => setKind(e.target.value)}><option value="">All kinds</option>{kinds.map((k) => <option key={k} value={k}>{KIND[k]}</option>)}</select></div>
      <Loaded query={memories}>{({ items, next_cursor }) => {
        const shown = items.filter((m) => (!kind || m.kind === kind) && `${m.subject} ${m.claim}`.toLowerCase().includes(text.toLowerCase()));
        if (!shown.length) return <Empty title={items.length ? 'No memory matches' : 'Nothing remembered yet'}>{items.length ? 'Clear the filter to see all entries.' : 'Agents can suggest entries. You decide which ones stay.'}</Empty>;
        return <><ul className="list panel">{shown.map((m) => (
          <li key={m.id} className="memory">
            <div className="grow"><p>{m.claim}</p><p className="muted">{m.subject}. {KIND[m.kind]}. Read by {m.allowed_agents.length ? m.allowed_agents.map(agentName).join(', ') : 'no agent'}. <Source memory={m} start="From" /> {m.last_reviewed_at ? `Reviewed ${fromNow(m.last_reviewed_at)}.` : 'Never reviewed.'}{m.sensitivity === 'private' ? ' Private.' : ''}{m.conflicts_with_id ? ' Conflicts with another entry.' : ''}</p></div>
            <Status value={m.status} />
            <div className="row">{m.status === 'confirmed' ? null : <Button small onClick={() => confirm.mutate(m)}>Confirm</Button>}<IconButton small label={`Edit ${m.subject}`} onClick={() => setEditing(m)}><Pencil /></IconButton><IconButton small label={`Delete ${m.subject}`} onClick={() => { remove.reset(); setRemoving(m); }}><Trash2 /></IconButton></div>
          </li>))}</ul><Partial more={next_cursor} /></>;
      }}</Loaded>
      <Overlay title={editing === 'new' ? 'Add memory' : 'Edit memory'} open={Boolean(editing)} onClose={() => setEditing(null)}>{editing ? <MemoryForm memory={editing === 'new' ? null : editing} done={() => { setEditing(null); void refresh(); }} /> : null}</Overlay>
      <Overlay title="Delete this memory?" open={Boolean(removing)} onClose={() => setRemoving(null)}><div className="stack"><p>{removing?.claim}</p><p className="muted">Agents stop using it at once. This cannot be undone.</p><InlineError error={remove.error} /><div className="row"><Button variant="danger" onClick={() => removing && remove.mutate(removing)}>Delete memory</Button><Button variant="plain" onClick={() => setRemoving(null)}>Keep it</Button></div></div></Overlay>
    </div>
  );
}
function MemoryForm({ memory, done, first }: { memory: Memory | null; done: () => void; /** On the empty page: the sentence comes first and the kind stays at its default. */ first?: boolean }) {
  const [form, setForm] = useState({ kind: memory?.kind ?? 'preference', subject: memory?.subject ?? '', claim: memory?.claim ?? '', sensitivity: memory?.sensitivity ?? 'normal', allowed_agents: memory?.allowed_agents ?? [] });
  const save = useMutation({ mutationFn: () => (memory ? api.saveMemory(memory.id, { ...form, version: memory.version }) : api.createMemory({ ...form, source: 'owner' })), onSuccess: () => { toast('Saved'); done(); } });
  const missing = !form.subject.trim() || !form.claim.trim();
  const what = <Field label="What to remember"><textarea className={`input ${first ? 'big' : ''}`} rows={first ? 2 : 3} value={form.claim} onChange={(e) => setForm({ ...form, claim: e.target.value })} /></Field>;
  return (
    <form className="stack" onSubmit={(e) => { e.preventDefault(); if (!missing) save.mutate(); }}>
      {first ? what : null}
      <Field label="Subject"><input className="input" placeholder={first ? 'A word or two, such as: explanations' : undefined} value={form.subject} onChange={(e) => setForm({ ...form, subject: e.target.value })} /></Field>
      {first ? null : what}
      {first ? null : <Field label="Kind"><select className="input" value={form.kind} onChange={(e) => setForm({ ...form, kind: e.target.value as MemoryKind })}>{kinds.map((k) => <option key={k} value={k}>{KIND[k]}</option>)}</select></Field>}
      <fieldset><legend className="field"><span>Agents that may read it</span></legend><div className="agent-checks">{AGENTS.map((a) => <label key={a.slug} className="check"><input type="checkbox" checked={form.allowed_agents.includes(a.slug)} onChange={(e) => setForm({ ...form, allowed_agents: e.target.checked ? [...form.allowed_agents, a.slug] : form.allowed_agents.filter((x) => x !== a.slug) })} />{a.name}</label>)}</div></fieldset>
      <label className="check"><input type="checkbox" checked={form.sensitivity === 'private'} onChange={(e) => setForm({ ...form, sensitivity: e.target.checked ? 'private' : 'normal' })} />Private</label>
      <InlineError error={save.error} />
      <div className="row wrap"><Button variant="primary" type="submit" why={missing ? 'Fill in the subject and what to remember' : save.isPending && 'Saving'}>Save memory</Button>{form.allowed_agents.length ? null : <p className="warn">No agent is ticked, so none of them can read this.</p>}</div>
    </form>
  );
}
