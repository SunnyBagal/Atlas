import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Check, X } from 'lucide-react';
import { useState } from 'react';
import { agentName } from '@/app/agents';
import { useParam, useSubject } from '@/app/hooks';
import { helm, helmQ, type Task, type TaskInput, type TaskStatus } from '@/api/chief';
import { dateTime } from '@/ui/format';
import { Button, Field, IconButton, InlineError, Loaded, Overlay, toast } from '@/ui/kit';
import { FormError, length, LENGTH_HINT, LengthInput, ProjectSelect, RefLink, useAct, useEdit, useNow } from './shared';

export const STATUS: Record<TaskStatus, string> = { inbox: 'Inbox', open: 'Open', blocked: 'Blocked', done: 'Done', dropped: 'Dropped' };

/** Opens a task from the address, so links and the search box can point at one. */
export function TaskSheet() {
  const [id, setId] = useParam('task');
  return <Overlay kind="sheet" title="Task" open={Boolean(id)} onClose={() => setId(null)}>{id ? <TaskPanel key={id} id={id} gone={() => setId(null)} /> : null}</Overlay>;
}
export function TaskPanel({ id, gone }: { id: string; gone: () => void }) {
  return <Loaded query={useQuery(helmQ.task(id))} lines={8}>{(task) => <TaskEditor task={task} gone={gone} />}</Loaded>;
}
type Dialog = 'complete' | 'split' | 'time' | 'delete' | null;
function TaskEditor({ task, gone }: { task: Task; gone: () => void }) {
  const client = useQueryClient();
  const { base, form, changes, change, dirty, reset } = useEdit(task);
  const [dialog, setDialog] = useState<Dialog>(null);
  // Private tasks stay out of the assistant's context.
  useSubject('task', task.private ? undefined : task.id, `the task "${task.title}"`);
  const save = useAct(() => helm.saveTask(task.id, { ...(changes as TaskInput), version: base.version }), { quiet: true, done: 'Task saved', after: reset });
  const reopen = useAct(() => helm.reopenTask(task.id), { done: 'Task reopened' });
  const why = !form.title.trim() ? 'Give the task a title' : form.estimate_minutes === undefined ? 'The estimate cannot be read' : form.status === 'open' && !form.finish_condition?.trim() ? 'An open task needs a finish condition' : form.status === 'blocked' && !form.blocked_reason?.trim() ? 'Say what blocks it' : save.isPending ? 'Saving' : null;
  if (task.status === 'done') return (
    <div className="stack loose">
      <div className="stack tight"><h3 className="hm-task-title">{task.title}</h3><p className="icon-line good"><Check aria-hidden />Done {dateTime(task.completed_at)}</p></div>
      <dl className="kv"><dt>Evidence</dt><dd>{task.completion_evidence ?? 'none written'}</dd><dt>Finish condition</dt><dd>{task.finish_condition ?? 'none written'}</dd><dt>Estimated</dt><dd>{length(task.estimate_minutes)}</dd><dt>Logged time</dt><dd>{task.actual_minutes ? length(task.actual_minutes) : 'none logged'}</dd></dl>
      <div><Button onClick={() => reopen.mutate(undefined)} why={reopen.isPending && 'Reopening'}>Reopen</Button></div>
    </div>
  );
  return (
    <form className="stack" onSubmit={(e) => { e.preventDefault(); if (dirty && !why) save.mutate(undefined); }}>
      <Field label="Outcome"><textarea className="input" rows={2} value={form.title} onChange={(e) => change({ title: e.target.value })} /></Field>
      <Field label="Done when"><textarea className="input" rows={2} value={form.finish_condition ?? ''} placeholder="A result you can check" onChange={(e) => change({ finish_condition: e.target.value || null })} /></Field>
      <div className="hm-pair"><Field label="Estimate"><LengthInput key={base.version} value={base.estimate_minutes} min={1} max={10080} onChange={(m) => change({ estimate_minutes: m as number | null })} /></Field><Field label="Due"><input className="input" type="date" value={form.due_on ?? ''} onChange={(e) => change({ due_on: e.target.value || null })} /></Field></div>
      <div className="hm-pair"><Field label="Status"><select className="input" value={form.status} onChange={(e) => change({ status: e.target.value as TaskStatus })}>{(['inbox', 'open', 'blocked', 'dropped'] as const).map((s) => <option key={s} value={s}>{STATUS[s]}</option>)}</select></Field><Field label="Project"><ProjectSelect value={form.project_id} onChange={(project_id) => change({ project_id })} /></Field></div>
      {form.status === 'blocked' ? <Field label="Blocked by"><input className="input" value={form.blocked_reason ?? ''} onChange={(e) => change({ blocked_reason: e.target.value || null })} /></Field> : null}
      <DependsOn task={form} onChange={(depends_on) => change({ depends_on })} />
      <Field label="Notes"><textarea className="input" rows={2} value={form.notes} onChange={(e) => change({ notes: e.target.value })} /></Field>
      <div className="row wrap"><label className="check"><input type="checkbox" checked={form.pinned} onChange={(e) => change({ pinned: e.target.checked })} />Pin to the top</label><label className="check"><input type="checkbox" checked={form.private} onChange={(e) => change({ private: e.target.checked })} />Private, hidden from all agents</label></div>
      <p className="muted">{task.actual_minutes ? `${length(task.actual_minutes)} logged` : 'No time logged'}{task.source ? <>, from <RefLink to={task.source.href}>{agentName(task.source.agent)}</RefLink></> : null}{task.is_demo ? ', synthetic data' : ''}</p>
      <FormError error={save.error} reload={() => { reset(); save.reset(); void client.invalidateQueries({ queryKey: ['chief'] }); }} />
      {dirty ? <div className="row"><Button type="submit" variant="primary" why={why}>Save changes</Button><Button variant="plain" onClick={() => { reset(); save.reset(); }}>Undo changes</Button></div>
        : <div className="row wrap"><Button variant="primary" onClick={() => setDialog('complete')}>Complete</Button><Button onClick={() => setDialog('time')}>Log time</Button><Button onClick={() => setDialog('split')}>Split</Button><Button variant="danger" onClick={() => setDialog('delete')}>Delete</Button></div>}
      <CompleteDialog task={dialog === 'complete' ? task : null} onClose={() => setDialog(null)} />
      <Overlay title="Log time" open={dialog === 'time'} onClose={() => setDialog(null)}><TimeForm task={task} done={() => setDialog(null)} /></Overlay>
      <Overlay title="Split this task" open={dialog === 'split'} onClose={() => setDialog(null)}><SplitForm task={task} done={() => { setDialog(null); gone(); }} /></Overlay>
      <Overlay title="Delete this task?" open={dialog === 'delete'} onClose={() => setDialog(null)}><DeleteForm task={task} close={() => setDialog(null)} done={gone} /></Overlay>
    </form>
  );
}
function DependsOn({ task, onChange }: { task: Task; onChange: (ids: string[]) => void }) {
  const tasks = useQuery(helmQ.tasks()).data?.items ?? [];
  const [, open] = useParam('task');
  const title = (id: string) => tasks.find((t) => t.id === id)?.title ?? 'A task that is not in this list';
  const others = tasks.filter((t) => t.id !== task.id && !task.depends_on.includes(t.id) && t.status !== 'dropped' && t.status !== 'done');
  return (
    <div className="stack tight"><Field label="Waits for"><select className="input" value="" onChange={(e) => onChange([...task.depends_on, e.target.value])}><option value="" disabled>{task.depends_on.length ? 'Add another task' : 'Nothing. Choose a task'}</option>{others.map((t) => <option key={t.id} value={t.id}>{t.title}</option>)}</select></Field>
      {task.depends_on.length ? <ul>{task.depends_on.map((id) => <li key={id} className="row"><button type="button" className="link grow clip" onClick={() => open(id)}>{title(id)}</button><IconButton small label={`Do not wait for ${title(id)}`} onClick={() => onChange(task.depends_on.filter((x) => x !== id))}><X /></IconButton></li>)}</ul> : null}</div>
  );
}
export function CompleteDialog({ task, onClose }: { task: Pick<Task, 'id' | 'title' | 'finish_condition'> | null; onClose: () => void }) {
  return <Overlay title="Complete this task" open={Boolean(task)} onClose={onClose}>{task ? <CompleteForm task={task} done={onClose} /> : null}</Overlay>;
}
function CompleteForm({ task, done }: { task: Pick<Task, 'id' | 'title' | 'finish_condition'>; done: () => void }) {
  const [evidence, setEvidence] = useState('');
  const [minutes, setMinutes] = useState<number | null | undefined>(null);
  const complete = useAct(() => helm.completeTask(task.id, { evidence: evidence.trim(), minutes: minutes ?? undefined }), { quiet: true, after: () => { toast('Task completed'); done(); } });
  const why = !evidence.trim() ? 'Write what shows that it is done' : minutes === undefined ? 'The time cannot be read' : complete.isPending && 'Saving';
  return (
    <form className="stack" onSubmit={(e) => { e.preventDefault(); if (!why) complete.mutate(undefined); }}>
      <p><strong>{task.title}</strong><br /><span className="muted">Done when: {task.finish_condition ?? 'no finish condition was written'}</span></p>
      <Field label="What shows that it is done?" hint="A result, a link or a file name. The weekly review quotes it."><textarea className="input" rows={3} value={evidence} onChange={(e) => setEvidence(e.target.value)} /></Field>
      <Field label="Time it took" hint={`${LENGTH_HINT}. Leave it empty if you do not know.`}><LengthInput value={null} min={1} onChange={setMinutes} /></Field>
      <InlineError error={complete.error} /><div><Button type="submit" variant="primary" why={why}>Complete task</Button></div>
    </form>
  );
}
function TimeForm({ task, done }: { task: Task; done: () => void }) {
  const { date } = useNow();
  const [minutes, setMinutes] = useState<number | null | undefined>(null);
  const [on, setOn] = useState(date);
  const log = useAct(() => helm.logTime(task.id, { minutes: minutes!, on }), { quiet: true, done: 'Time logged', after: done });
  const why = !minutes ? 'Enter how long it took' : !on ? 'Choose a day' : log.isPending && 'Saving';
  return <form className="stack" onSubmit={(e) => { e.preventDefault(); if (!why) log.mutate(undefined); }}><div className="hm-pair"><Field label="Time" hint={LENGTH_HINT}><LengthInput value={null} min={1} placeholder="" onChange={setMinutes} /></Field><Field label="Day"><input className="input" type="date" value={on} max={date} onChange={(e) => setOn(e.target.value)} /></Field></div><InlineError error={log.error} /><div><Button type="submit" variant="primary" why={why}>Log time</Button></div></form>;
}
function SplitForm({ task, done }: { task: Task; done: () => void }) {
  const [text, setText] = useState('');
  const titles = text.split('\n').map((t) => t.trim()).filter(Boolean);
  const split = useAct(() => helm.splitTask(task.id, titles), { quiet: true, done: ({ items }) => `Split into ${items.length} tasks. They are in the inbox.`, after: done });
  const why = titles.length < 2 ? 'Write at least two lines' : split.isPending && 'Splitting';
  return <form className="stack" onSubmit={(e) => { e.preventDefault(); if (!why) split.mutate(undefined); }}><Field label="New tasks, one per line" hint={`They keep the project and due date. "${task.title}" is then dropped.`}><textarea className="input" rows={5} value={text} onChange={(e) => setText(e.target.value)} /></Field><InlineError error={split.error} /><div><Button type="submit" variant="primary" why={why}>Split task</Button></div></form>;
}
function DeleteForm({ task, close, done }: { task: Task; close: () => void; done: () => void }) {
  const remove = useAct(() => helm.deleteTask(task.id), { quiet: true, gone: task.id, done: 'Task deleted', after: done });
  return <div className="stack"><p>"{task.title}" and its logged time are removed. This cannot be undone. To keep a record, set its status to Dropped instead.</p><InlineError error={remove.error} /><div className="row"><Button variant="danger" onClick={() => remove.mutate(undefined)} why={remove.isPending && 'Deleting'}>Delete task</Button><Button variant="plain" onClick={close}>Keep it</Button></div></div>;
}
