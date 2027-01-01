import { useQuery } from '@tanstack/react-query';
import { X } from 'lucide-react';
import { useDeferredValue, useEffect, useRef, useState } from 'react';
import { useParam } from '@/app/hooks';
import { helm, helmQ, type Proposal, type TaskStatus } from '@/api/chief';
import { plural } from '@/ui/format';
import { Button, Empty, errorText, Field, IconButton, InlineError, Loaded, Partial as FirstPage, toast } from '@/ui/kit';
import { dayShort, LengthInput, ProjectSelect, TaskLine, useAct, useNow } from './shared';
import { STATUS, TaskSheet } from './task';

const FILTERS: TaskStatus[] = ['inbox', 'open', 'blocked', 'done', 'dropped'];
const EMPTY: Record<TaskStatus, [string, string]> = {
  inbox: ['The inbox is empty', 'Write down anything that comes to mind. It becomes a task only when you save it.'], open: ['No open tasks', 'A task opens when it has a finish condition: a result you can check.'],
  blocked: ['Nothing is blocked', 'Tasks that wait for somebody else show up here with the reason.'], done: ['Nothing finished yet', 'Completed tasks stay here with their evidence.'], dropped: ['Nothing dropped', 'Dropped tasks keep their history.'],
};
export default function Inbox() {
  const [status, setStatus] = useParam('status');
  const [, open] = useParam('task');
  const [text, setText] = useState('');
  const search = useDeferredValue(text.trim());
  const { date } = useNow();
  const shown = FILTERS.find((s) => s === status) ?? 'inbox';
  const tasks = useQuery(helmQ.tasks({ status: shown, q: search || undefined }));
  return (
    <div className="page hm-inbox">
      <Capture />
      <section className="stack" aria-label="Tasks">
        <div className="row spread wrap"><div className="row wrap" role="group" aria-label="Show tasks">{FILTERS.map((s) => <Button key={s} small variant="plain" aria-pressed={s === shown} onClick={() => setStatus(s === 'inbox' ? null : s)}>{STATUS[s]}</Button>)}</div>
          <input className="input hm-search" type="search" aria-label="Find a task" placeholder="Find a task" value={text} onChange={(e) => setText(e.target.value)} /></div>
        <Loaded query={tasks} lines={4}>{({ items, next_cursor }) => (items.length ? <><ul className="list panel">{items.map((t) => <TaskLine key={t.id} task={t} today={date} open={open} />)}</ul><FirstPage more={next_cursor} /></>
          : search ? <p className="muted">No {STATUS[shown].toLowerCase()} task matches "{search}".</p> : <Empty title={EMPTY[shown][0]}>{EMPTY[shown][1]}</Empty>)}</Loaded>
      </section>
      <TaskSheet />
    </div>
  );
}

type Row = Omit<Proposal, 'estimate_minutes'> & { key: number; take: boolean; dateSettled: boolean; finish: string; estimate_minutes: number | null | undefined; error?: string };
let nextKey = 0;
/** Text in, proposals out. Only the save button writes anything. */
function Capture() {
  const [asked, setAsked] = useParam('capture');
  const field = useRef<HTMLTextAreaElement>(null);
  const [text, setText] = useState('');
  const [rows, setRows] = useState<Row[]>([]);
  const [saving, setSaving] = useState(false);
  useEffect(() => { if (asked) { field.current?.focus(); setAsked(null); } }, [asked, setAsked]);
  const read = useAct(() => helm.capture(text), { quiet: true, after: ({ items }) => { setRows(items.map((p) => ({ ...p, key: ++nextKey, take: !p.duplicate_of, dateSettled: !p.due_ambiguous, finish: '' }))); setText(''); } });
  const create = useAct((row: Row) => helm.createTask({ title: row.title.trim(), project_id: row.project_id, due_on: row.due_on, estimate_minutes: row.estimate_minutes ?? null, finish_condition: row.finish.trim() || null, status: row.finish.trim() ? 'open' : 'inbox' }), { quiet: true });
  const change = (key: number, patch: Partial<Row>) => setRows((old) => old.map((r) => (r.key === key ? { ...r, ...patch } : r)));
  const chosen = rows.filter((r) => r.take);
  const why = saving ? 'Saving' : !chosen.length ? 'Choose at least one line' : chosen.some((r) => !r.title.trim()) ? 'A line has no title' : chosen.some((r) => !r.dateSettled) ? 'Confirm the unclear dates first' : chosen.some((r) => r.estimate_minutes === undefined) ? 'An estimate cannot be read' : null;
  const save = async () => {
    setSaving(true);
    let saved = 0;
    for (const row of chosen) {
      // One at a time, so what failed stays on screen and what was saved leaves it.
      try {
        // oxlint-disable-next-line no-await-in-loop
        await create.mutateAsync(row);
        saved += 1;
        setRows((old) => old.filter((r) => r.key !== row.key));
      } catch (error) { change(row.key, { error: errorText(error) }); }
    }
    setSaving(false);
    if (saved) toast(`${plural(saved, 'task')} saved`);
    if (saved === chosen.length) { setRows([]); field.current?.focus(); }
  };
  const submit = () => { if (text.trim() && !read.isPending) read.mutate(undefined); };
  return (
    <section className="hm-capture panel" data-reading={rows.length > 0}>
      <h1>What is on your mind?</h1>
      {rows.length ? (
        <form className="stack" onSubmit={(e) => { e.preventDefault(); if (!why) void save(); }}>
          <p className="muted">This is what Atlas read. Nothing is saved yet.</p>
          <ol className="list panel">{rows.map((r) => <ProposalRow key={r.key} row={r} change={(patch) => change(r.key, patch)} remove={() => setRows(rows.filter((x) => x.key !== r.key))} />)}</ol>
          <div className="row wrap"><Button type="submit" variant="primary" why={why}>{chosen.length ? `Save ${plural(chosen.length, 'task')}` : 'Save'}</Button><Button variant="plain" onClick={() => setRows([])}>Discard all</Button></div>
        </form>
      ) : (
        <form className="stack" onSubmit={(e) => { e.preventDefault(); submit(); }}>
          <Field label="One task per line" hint='You can add a date, a time and a project, for example "Send the notes tomorrow 30 min #evaluation"'><textarea ref={field} className="input" rows={7} value={text} onChange={(e) => setText(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) { e.preventDefault(); submit(); } }} /></Field>
          <InlineError error={read.error} />
          <div className="row"><Button type="submit" variant="primary" why={text.trim() ? read.isPending && 'Reading' : 'Write something first'}>Read the lines</Button><span className="muted"><kbd>⌘ Enter</kbd></span></div>
        </form>
      )}
    </section>
  );
}
function ProposalRow({ row, change, remove }: { row: Row; change: (patch: Partial<Row>) => void; remove: () => void }) {
  const [, open] = useParam('task');
  return (
    <li className="hm-proposal">
      <input type="checkbox" aria-label={`Save "${row.title}"`} checked={row.take} onChange={(e) => change({ take: e.target.checked })} />
      <div className="stack">
        <input className="input" aria-label="Title" value={row.title} onChange={(e) => change({ title: e.target.value })} />
        <div className="hm-proposal-fields">
          <Field label="Due"><input className="input" type="date" value={row.due_on ?? ''} onChange={(e) => change({ due_on: e.target.value || null, dateSettled: true })} /></Field>
          <Field label="Estimate"><LengthInput min={1} max={10080} value={row.estimate_minutes ?? null} onChange={(estimate_minutes) => change({ estimate_minutes })} /></Field>
          <Field label="Project"><ProjectSelect value={row.project_id} onChange={(project_id) => change({ project_id })} /></Field>
          <Field label="Done when"><input className="input" placeholder="Empty keeps it in the inbox" value={row.finish} onChange={(e) => change({ finish: e.target.value })} /></Field>
        </div>
        {row.dateSettled ? null : <div className="note warn-edge row wrap spread"><span>"{row.due_text}" can mean more than one day. Choose the date above.</span><span className="row wrap">{row.due_on ? <Button small onClick={() => change({ dateSettled: true })}>Yes, {dayShort(row.due_on)}</Button> : null}<Button small onClick={() => change({ due_on: null, dateSettled: true })}>No due date</Button></span></div>}
        {row.duplicate_of ? <p className="note">You already have this task. <button type="button" className="link" onClick={() => open(row.duplicate_of)}>Open it</button>, or tick the box to save a second one.</p> : null}
        {row.confidence === 'low' && row.dateSettled && !row.due_ambiguous ? <p className="muted">Atlas is not sure it read this line correctly.</p> : null}
        {row.error ? <p className="note bad-edge" role="alert">Not saved: {row.error}</p> : null}
      </div>
      <IconButton small label={`Remove "${row.title}"`} onClick={remove}><X /></IconButton>
    </li>
  );
}
