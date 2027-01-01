import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Download, Pencil, Plus, Trash2 } from 'lucide-react';
import { useState } from 'react';
import { Link } from 'react-router';
import { api, q } from '@/api/endpoints';
import type { Activity, AgentSlug, Approval, Memory, MemoryKind } from '@/api/types';
import { bytes, cost, date, dateTime, fromNow, integer, isFuture, value, words } from '@/ui/format';
import { Button, Empty, Field, IconButton, InlineError, Loaded, Loading, Overlay, Partial, toast, toastError } from '@/ui/kit';
import { Status } from '@/ui/status';
import { AGENTS, agentName } from './agents';
import { useParam } from './hooks';
import { unsaid, useArtifactNames } from './names';
import { saveFile } from './overlays';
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
      if (!sorted.length) return <Empty title="No approvals">When an agent wants to share or send something, the exact content waits here for you.</Empty>;
      return (
        <div className="split">
          <div>{sorted.map((a) => <button type="button" key={a.id} className="pick" aria-current={a.id === current?.id} onClick={() => setChosen(a.id)}><span>{a.title}</span>{unsaid(a, name).length ? <span className="clip">{unsaid(a, name).join(', ')}</span> : null}<span className="row spread muted"><Status value={a.status} />{fromNow(a.created_at)}</span></button>)}</div>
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
  return (
    <div className="page" style={{ maxWidth: 780 }}>
      <div><h1>{a.title}</h1><p className="muted">{agentName(a.agent)} asked {fromNow(a.created_at)}. {a.status === 'pending' ? `Expires ${fromNow(a.expires_at)}.` : ''}</p></div>
      <dl className="kv"><dt>Action</dt><dd><code>{a.action}</code></dd><dt>Risk</dt><dd>{words(a.risk)}</dd><dt>Changes</dt><dd>{promotion && typeof a.preview.agent === 'string' ? `The setup of ${agentName(a.preview.agent.toLowerCase())}, for new runs` : a.affected.length ? a.affected.map(name).join('; ') : 'nothing listed'}</dd></dl>
      <section className="stack"><div className="row wrap spread"><h2>{promotion ? 'Exactly what will change' : 'Exactly what will be sent'}</h2>{compare ? <Link className="link" to={compare.to}>{compare.label}</Link> : null}</div><dl className="kv panel pad">{fields.map(([k, v]) => <FragmentPair key={k} warn={promotion && k === 'warning'} name={words(k)} text={(Array.isArray(v) ? v.map((x) => (typeof x === 'string' ? name(x) : value(x))).join(', ') : value(v)) || 'None'} />)}</dl><p className="muted">Your decision covers only this content, <code>{a.payload_hash.slice(0, 12)}</code>. If it changes, a new request is needed.</p></section>
      <SharedTexts all={shared} open={open} />
      {open ? <form className="stack" onSubmit={(e) => { e.preventDefault(); if (!decide.isPending && !unread) decide.mutate('approve'); }}>
        <Field label="Note (optional)"><textarea className="input" rows={2} value={note} onChange={(e) => setNote(e.target.value)} /></Field>
        <InlineError error={decide.error} />
        <div className="row"><Button variant="primary" type="submit" why={decide.isPending ? 'Saving your decision' : unread}>Approve</Button><Button onClick={() => decide.mutate('reject')} why={decide.isPending && 'Saving your decision'}>Reject</Button></div>
      </form> : <Status value={a.status === 'pending' ? 'expired' : a.status} />}
    </div>
  );
}
const FragmentPair = ({ name, text, warn }: { name: string; text: string; warn?: boolean }) => <><dt>{name}</dt><dd className={warn ? 'warn' : undefined}>{text}</dd></>;

export function Artifacts() {
  const [, open] = useParam('artifact');
  const [agent, setAgent] = useState('');
  const artifacts = useQuery(q.artifacts({ agent: agent || undefined }));
  return (
    <div className="page">
      <div className="page-head"><h1>Artifacts</h1><select className="input" style={{ width: 160 }} aria-label="Agent" value={agent} onChange={(e) => setAgent(e.target.value)}><option value="">All agents</option>{AGENTS.map((a) => <option key={a.slug} value={a.slug}>{a.name}</option>)}</select></div>
      <Loaded query={artifacts}>{({ items, next_cursor }) => (items.length ? <><div className="table-wrap panel"><table className="table"><thead><tr><th>Title</th><th>Agent</th><th>Kind</th><th>Created</th><th className="num">Size</th></tr></thead><tbody>{items.map((a) => <tr key={a.id}><td><button type="button" className="link" onClick={() => open(a.id)}>{a.title}</button>{a.is_demo ? <> <span className="tag">synthetic</span></> : null}</td><td>{agentName(a.agent)}</td><td>{words(a.kind)}</td><td className="muted">{dateTime(a.created_at)}</td><td className="num muted">{bytes(a.size)}</td></tr>)}</tbody></table></div><Partial more={next_cursor} /></>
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
export function ActivityPage() {
  const runs = useQuery(q.runs());
  const activity = useQuery(q.activity());
  const usage = useQuery(q.usage(7));
  const [, openRun] = useParam('run');
  return (
    <div className="page activity">
      <h1>Activity</h1>
      <section className="stack"><h2>Runs</h2><Loaded query={runs}>{({ items }) => (items.length ? <div className="table-wrap panel"><table className="table"><thead><tr><th>Run</th><th>Agent</th><th>Status</th><th>Model</th><th>Started</th></tr></thead><tbody>{items.map((r) => <tr key={r.id}><td><button type="button" className="link" onClick={() => openRun(r.id)}>{r.title}</button></td><td>{agentName(r.agent)}</td><td><Status value={r.status} /></td><td className="muted">{r.is_mock ? 'mock' : (r.model ?? 'none')}</td><td className="muted">{dateTime(r.created_at)}</td></tr>)}</tbody></table></div> : <p className="muted">No runs yet.</p>)}</Loaded></section>
      <section className="stack"><h2>Audit log</h2><Loaded query={activity}>{({ items, next_cursor }) => (items.length ? <><ul className="list">{items.map((e) => <li key={e.id} className="line-link"><AuditEntry entry={e} /><time className="muted" dateTime={e.at}>{dateTime(e.at)}</time></li>)}</ul><Partial more={next_cursor} /></> : <p className="muted">Nothing recorded yet.</p>)}</Loaded></section>
      <section className="stack"><h2>Usage, last 7 days</h2><Loaded query={usage}>{({ days }) => !days.length ? <p className="muted">No model was called.</p> : /* oxlint-disable-next-line jsx-a11y/no-noninteractive-tabindex -- scrolls from the keyboard */ <div className="table-wrap" tabIndex={0} role="region" aria-label="Usage by day"><table className="table"><thead><tr><th>Day</th><th className="num">Calls</th><th className="num">Tokens in</th><th className="num">Tokens out</th><th className="num">Cost</th></tr></thead><tbody>{days.map((d) => <tr key={d.date}><td>{date(`${d.date.slice(0, 10)}T12:00:00`)}</td><td className="num">{integer(d.calls)}</td><td className="num">{integer(d.input_tokens)}</td><td className="num">{integer(d.output_tokens)}</td><td className="num">{cost(d.cost_usd)}</td></tr>)}</tbody></table></div>}</Loaded></section>
    </div>
  );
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
  return (
    <div className="page">
      <div className="page-head"><div><h1>Memory</h1><p>What the agents may use about you. An agent sees an entry only if you list it there, and only you can confirm one.</p></div>
        <div className="row"><Button onClick={() => download.mutate()}><Download />Export</Button><Button variant="primary" onClick={() => setEditing('new')}><Plus />Add memory</Button></div></div>
      <div className="row wrap"><input className="input" style={{ width: 240 }} type="search" aria-label="Filter memories" placeholder="Filter" value={text} onChange={(e) => setText(e.target.value)} />
        <select className="input" style={{ width: 160 }} aria-label="Kind" value={kind} onChange={(e) => setKind(e.target.value)}><option value="">All kinds</option>{kinds.map((k) => <option key={k} value={k}>{words(k)}</option>)}</select></div>
      <Loaded query={memories}>{({ items, next_cursor }) => {
        const shown = items.filter((m) => (!kind || m.kind === kind) && `${m.subject} ${m.claim}`.toLowerCase().includes(text.toLowerCase()));
        if (!shown.length) return <Empty title={items.length ? 'No memory matches' : 'Nothing remembered yet'}>{items.length ? 'Clear the filter to see all entries.' : 'Agents can suggest entries. You decide which ones stay.'}</Empty>;
        return <><ul className="list panel">{shown.map((m) => (
          <li key={m.id} className="memory">
            <div className="grow"><p>{m.claim}</p><p className="muted">{m.subject}, {m.kind}. Read by {m.allowed_agents.length ? m.allowed_agents.map(agentName).join(', ') : 'no agent'}. From {m.source}. {m.last_reviewed_at ? `Reviewed ${fromNow(m.last_reviewed_at)}.` : 'Never reviewed.'}{m.sensitivity === 'private' ? ' Private.' : ''}{m.conflicts_with_id ? ' Conflicts with another entry.' : ''}</p></div>
            <Status value={m.status} />
            <div className="row">{m.status === 'confirmed' ? null : <Button small onClick={() => confirm.mutate(m)}>Confirm</Button>}<IconButton small label={`Edit ${m.subject}`} onClick={() => setEditing(m)}><Pencil /></IconButton><IconButton small label={`Delete ${m.subject}`} onClick={() => { remove.reset(); setRemoving(m); }}><Trash2 /></IconButton></div>
          </li>))}</ul><Partial more={next_cursor} /></>;
      }}</Loaded>
      <Overlay title={editing === 'new' ? 'Add memory' : 'Edit memory'} open={Boolean(editing)} onClose={() => setEditing(null)}>{editing ? <MemoryForm memory={editing === 'new' ? null : editing} done={() => { setEditing(null); void refresh(); }} /> : null}</Overlay>
      <Overlay title="Delete this memory?" open={Boolean(removing)} onClose={() => setRemoving(null)}><div className="stack"><p>{removing?.claim}</p><p className="muted">Agents stop using it at once. This cannot be undone.</p><InlineError error={remove.error} /><div className="row"><Button variant="danger" onClick={() => removing && remove.mutate(removing)}>Delete memory</Button><Button variant="plain" onClick={() => setRemoving(null)}>Keep it</Button></div></div></Overlay>
    </div>
  );
}
function MemoryForm({ memory, done }: { memory: Memory | null; done: () => void }) {
  const [form, setForm] = useState({ kind: memory?.kind ?? 'preference', subject: memory?.subject ?? '', claim: memory?.claim ?? '', sensitivity: memory?.sensitivity ?? 'normal', allowed_agents: memory?.allowed_agents ?? [] });
  const save = useMutation({ mutationFn: () => (memory ? api.saveMemory(memory.id, { ...form, version: memory.version }) : api.createMemory({ ...form, source: 'owner' })), onSuccess: () => { toast('Saved'); done(); } });
  const missing = !form.subject.trim() || !form.claim.trim();
  return (
    <form className="stack" onSubmit={(e) => { e.preventDefault(); if (!missing) save.mutate(); }}>
      <Field label="Subject"><input className="input" value={form.subject} onChange={(e) => setForm({ ...form, subject: e.target.value })} /></Field>
      <Field label="What to remember"><textarea className="input" rows={3} value={form.claim} onChange={(e) => setForm({ ...form, claim: e.target.value })} /></Field>
      <Field label="Kind"><select className="input" value={form.kind} onChange={(e) => setForm({ ...form, kind: e.target.value as MemoryKind })}>{kinds.map((k) => <option key={k} value={k}>{words(k)}</option>)}</select></Field>
      <fieldset><legend className="field"><span>Agents that may read it</span></legend><div className="agent-checks">{AGENTS.map((a) => <label key={a.slug} className="check"><input type="checkbox" checked={form.allowed_agents.includes(a.slug)} onChange={(e) => setForm({ ...form, allowed_agents: e.target.checked ? [...form.allowed_agents, a.slug] : form.allowed_agents.filter((x) => x !== a.slug) })} />{a.name}</label>)}</div></fieldset>
      <label className="check"><input type="checkbox" checked={form.sensitivity === 'private'} onChange={(e) => setForm({ ...form, sensitivity: e.target.checked ? 'private' : 'normal' })} />Private</label>
      <InlineError error={save.error} />
      <div><Button variant="primary" type="submit" why={missing ? 'Fill in the subject and what to remember' : save.isPending && 'Saving'}>Save memory</Button></div>
    </form>
  );
}
