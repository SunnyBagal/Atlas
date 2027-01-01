import { useQuery } from '@tanstack/react-query';
import { ArrowRight } from 'lucide-react';
import { useState } from 'react';
import { Link } from 'react-router';
import { agentName } from '@/app/agents';
import { useParam } from '@/app/hooks';
import { approvalPage } from '@/app/names';
import { type BoardHandoff, helm, helmQ } from '@/api/chief';
import { fromNow } from '@/ui/format';
import { Button, Field, InlineError, Loaded, Overlay, Partial as FirstPage } from '@/ui/kit';
import { AgentTile, isAgent } from '@/ui/marks';
import { Status } from '@/ui/status';
import { useAct } from './shared';
import { Fact, Starter } from './starter';
import { TaskSheet } from './task';

const LABEL: Record<BoardHandoff['status'], string> = { needs_approval: 'Needs your approval', queued: 'Queued', accepted: 'Accepted', completed: 'Completed', rejected: 'Rejected' };
const ORDER: BoardHandoff['status'][] = ['needs_approval', 'accepted', 'queued', 'completed', 'rejected'];
export default function Handoffs() {
  const query = useQuery(helmQ.handoffs());
  const [making, setMaking] = useState<BoardHandoff | null>(null);
  return (
    <div className="page">
      <div className="page-head"><div><h1>Handoffs</h1><p>What agents asked each other to do. A handoff shares only the work it names, and only after you approve it.</p></div></div>
      <Loaded query={query} lines={6}>{({ items, next_cursor }) => (items.length ? <><ul className="list panel">{items.toSorted((a, b) => ORDER.indexOf(a.status) - ORDER.indexOf(b.status) || a.created_at.localeCompare(b.created_at)).map((h) => (
          <li key={h.id} className="hm-handoff"><span className="hm-route" aria-hidden>{isAgent(h.from) ? <AgentTile agent={h.from} /> : null}<ArrowRight />{isAgent(h.to) ? <AgentTile agent={h.to} /> : null}</span><div><Link className="link" to={h.href}>{h.title}</Link>{h.note ? <p className="muted">{h.note}</p> : null}{h.run ? <p><Link className="link muted" to={`/activity?run=${h.run.id}`}>The run behind it</Link></p> : null}</div>
            <span>{agentName(h.from)} to {agentName(h.to)}<span className="muted">Asked {fromNow(h.created_at)}</span></span><Status value={h.status} label={LABEL[h.status]} /><Next handoff={h} make={() => setMaking(h)} /></li>))}</ul><FirstPage more={next_cursor} /></>
        : <Starter title="No handoffs yet" example={<div className="hm-example-hand"><span className="hm-hand"><AgentTile agent="vector" /><ArrowRight aria-hidden /><AgentTile agent="helm" /></span><strong>Follow up on an application</strong><Fact name="From">Vector, to Helm</Fact><Fact name="Shares">Only the application it names</Fact><Fact name="Then">You approve it, and Helm can make it a task</Fact></div>}>Agents do not see each other's work. When one needs something from another, it asks, you decide, and the request stays here with its answer.</Starter>)}</Loaded>
      <Overlay title="Make a task" open={Boolean(making)} onClose={() => setMaking(null)}>{making ? <TaskForm handoff={making} done={() => setMaking(null)} /> : null}</Overlay>
      <TaskSheet />
    </div>
  );
}
function Next({ handoff: h, make }: { handoff: BoardHandoff; make: () => void }) {
  const [, open] = useParam('task');
  if (h.task_id) return <Button small onClick={() => open(h.task_id)}>Open task</Button>;
  if (h.status === 'needs_approval') return <Link className="btn sm" to={approvalPage(h.approval_id)}>Decide</Link>;
  if (h.to === 'helm' && h.status === 'accepted') return <Button small variant="primary" onClick={make}>Make a task</Button>;
  return null;
}
function TaskForm({ handoff, done }: { handoff: BoardHandoff; done: () => void }) {
  const [title, setTitle] = useState(handoff.title);
  const [finish, setFinish] = useState('');
  const [due, setDue] = useState('');
  const save = useAct(() => helm.taskFromHandoff(handoff.id, { title: title.trim(), finish_condition: finish.trim(), due_on: due || undefined }), { quiet: true, done: 'Task made', after: done });
  const why = !title.trim() ? 'Give it a title' : !finish.trim() ? 'Write when it is done' : save.isPending && 'Saving';
  return (
    <form className="stack" onSubmit={(e) => { e.preventDefault(); if (!why) save.mutate(undefined); }}>
      <p className="muted">{agentName(handoff.from)} asked for: {handoff.expected_output || handoff.intent}</p>
      <Field label="Task"><input className="input" value={title} onChange={(e) => setTitle(e.target.value)} /></Field><Field label="Done when" hint="A result you can check"><input className="input" value={finish} onChange={(e) => setFinish(e.target.value)} /></Field><Field label="Due"><input className="input" type="date" value={due} onChange={(e) => setDue(e.target.value)} /></Field>
      <InlineError error={save.error} /><div><Button type="submit" variant="primary" why={why}>Make task</Button></div>
    </form>
  );
}
