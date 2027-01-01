import { useQuery } from '@tanstack/react-query';
import { ArrowRight, Check, ChevronLeft, ChevronRight, Circle, TriangleAlert } from 'lucide-react';
import { useLayoutEffect, useRef, useState } from 'react';
import { Link, useNavigate } from 'react-router';
import { agentName } from '@/app/agents';
import { useHotkeys, useParam, useSubject } from '@/app/hooks';
import { type DayAvailability, helm, helmQ, type Outcome, type Plan, type PlanBlock, type Task, type TaskSummary, type Today } from '@/api/chief';
import { plural } from '@/ui/format';
import { Button, Empty, Field, IconButton, InlineError, Loaded, Loading, Overlay } from '@/ui/kit';
import { CommitmentForm } from './commitment';
import { FirstRun } from './first-run';
import { fromThen, givenTime, StillTime } from './still-time';
import { ProposedDay, Reasons, Replan } from './replan';
import { addDays, clock, dayLong, Due, length, LENGTH_HINT, LengthInput, mondayOf, nextWorkday, useAct, useNow, useZone } from './shared';
import { CompleteDialog, TaskPanel } from './task';
import { blockTime, dayState, nextBlock, Timeline, roomLeft, usePlanEdits } from './timeline';

export default function TodayPage() {
  const today = useQuery(helmQ.today());
  const [asked] = useParam('date');
  const date = asked && /^\d{4}-\d{2}-\d{2}$/.test(asked) ? asked : null;
  return <Loaded query={today} lines={9}>{(data) => (data.first_run ? <FirstRun today={data.date} />
    : date && date !== data.date ? <OtherDay key={date} date={date} today={data} /> : <Day key={data.date} date={data.date} today={data} availability={data.availability} plan={data.plan} proposed={data.proposed} />)}</Loaded>;
}
/** `/chief/today` answers only for today. Other days are put together from the week and the plans. */
function OtherDay({ date, today }: { date: string; today: Today }) {
  const plans = useQuery(helmQ.plans(date));
  const week = useQuery(helmQ.week(mondayOf(date)));
  if (!plans.data && !plans.error) return <Loading lines={9} />;
  return <Loaded query={week} lines={9}>{({ days }) => <Loaded query={plans} lines={9}>{({ items }) => {
    const latest = (status: Plan['status']) => items.filter((p) => p.status === status).toSorted((a, b) => b.number - a.number)[0] ?? null;
    return <Day date={date} today={today} availability={{ minutes: days.find((d) => d.date === date)?.capacity_minutes ?? null }} plan={latest('accepted')} proposed={latest('proposed')} />;
  }}</Loaded>}</Loaded>;
}
/** Whether the side panel fits next to the plan. Depends on the page, because the assistant can be open too. */
function useRoom(width: number) {
  const ref = useRef<HTMLDivElement>(null);
  const [room, setRoom] = useState(true);
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const measure = () => setRoom(el.clientWidth === 0 || el.clientWidth >= width);
    measure();
    const watch = new ResizeObserver(measure);
    watch.observe(el);
    return () => watch.disconnect();
  }, [width]);
  return [ref, room] as const;
}
type DayProps = { date: string; today: Today; availability: Pick<DayAvailability, 'minutes'> & { overridden?: boolean }; plan: Plan | null; proposed: Plan | null };
function Day({ date, today, availability, plan, proposed }: DayProps) {
  const [ref, wide] = useRoom(900);
  const [, setDate] = useParam('date');
  const [first] = useParam('first');
  const navigate = useNavigate();
  const [comparing, setComparing] = useParam('plan');
  const [taskId, setTaskId] = useParam('task');
  const [commitment, setCommitment] = useState<PlanBlock | null>(null);
  const isToday = date === today.date;
  const quiet = nothingToSee(plan, today, isToday);
  const room = wide && !quiet;
  const tz = useZone();
  const now = useNow();
  const tasks = useQuery({ ...helmQ.tasks(), enabled: Boolean(plan) }).data?.items;
  const { day_start: dayStart, buffer_percent: buffer } = today.availability.weekly;
  const { stop, minutes: left } = roomLeft(plan?.blocks ?? [], { minutes: availability.minutes, dayStart, buffer }, now.minutes, tz);
  const state = plan && tasks ? dayState(plan.blocks, closedIn(tasks), now.date === date ? now.minutes : null, tz, left) : null;
  const noRoom = now.date === date && left === 0;
  const following = nextWorkday(today.availability.weekly.weekly_minutes, date);
  const planTomorrow = <Button variant="primary" onClick={() => void navigate(`/helm/today?date=${following.date}&plan=1`)}>Plan {following.name}</Button>;
  const stillTime = <StillTime date={date} now={now.minutes} />;
  const propose = useAct(() => helm.propose(date), { quiet: true });
  const go = (by: number) => { const next = addDays(date, by); setDate(next === today.date ? null : next); };
  useSubject('plan', plan?.id, `the plan for ${dayLong(date)}`);
  useHotkeys({ r: () => setComparing('1'), p: () => go(-1), n: () => go(1) });
  const select = (block: PlanBlock) => { if (block.kind === 'commitment') { setTaskId(null); setCommitment(block); } else { setCommitment(null); setTaskId(block.task_id); } };
  const openTask = (id: string) => { setCommitment(null); setTaskId(id); };
  const close = () => { setTaskId(null); setCommitment(null); };
  const detail = taskId ? <TaskPanel key={taskId} id={taskId} gone={close} /> : commitment ? <CommitmentOf key={commitment.id} block={commitment} date={date} done={close} /> : null;
  const suggestions = <Suggestions plan={plan} today={today} isToday={isToday} full={noRoom} open={openTask} />;
  return (
    <div className="hm-day" ref={ref} data-side={room}>
      <div className="hm-day-main" data-scroll>
        <header className="hm-day-head">
          <div className="row"><h1>{dayLong(date)}</h1><IconButton label="Previous day" onClick={() => go(-1)}><ChevronLeft /></IconButton><IconButton label="Next day" onClick={() => go(1)}><ChevronRight /></IconButton>{isToday ? null : <Button small variant="plain" onClick={() => setDate(null)}>Today</Button>}</div>
          {plan && !proposed && !state?.over ? <Button onClick={() => setComparing('1')}>Replan</Button> : null}
        </header>
        <Capacity key={`${date}-${availability.minutes}`} date={date} isToday={isToday} minutes={availability.minutes} overridden={availability.overridden} plan={plan} full={noRoom} />
        {proposed && !plan ? <ProposedDay key={proposed.id} plan={proposed} note={first && !isToday ? 'Today has no room left, so this is your first plan' : first ? 'Your first plan' : null} /> : null}
        {proposed && plan ? <div className="hm-proposed panel"><div><h2>A proposed plan is waiting</h2><p className="muted">The plan below stays in force until you accept it.</p></div><Button variant="primary" onClick={() => setComparing('1')}>Look at the proposal</Button></div> : null}
        {state?.over && !proposed ? <div className="hm-proposed panel"><div><h2>The planned time ended at {clock(state.end!)}</h2><p className="muted">{plural(state.open.length, 'task')} {state.open.length === 1 ? 'is' : 'are'} still open. {state.late ? (!availability.minutes ? 'You set no working time for today, so a new plan for today would be empty.' : stop < 1440 ? `Your working time today ${now.minutes < stop ? 'ends' : 'ended'} at ${clock(stop)}, so a new plan for today has no room for ${state.open.length === 1 ? 'it' : 'them'}.` : 'Too little of today is left for any of them.') : 'A new plan puts them into the time that is left.'}</p>{state.late ? stillTime : null}</div>{state.late ? planTomorrow : <Button variant="primary" onClick={() => setComparing('1')}>Replan</Button>}</div> : null}
        {plan ? <PlanBody key={plan.id} plan={plan} selected={taskId} select={select} openTask={openTask} />
          : proposed ? null : <Empty title={isToday ? 'No plan for today yet' : 'No plan for this day yet'} action={noRoom ? <>{planTomorrow}{stillTime}</> : <><Button variant="primary" className="lg" onClick={() => propose.mutate(undefined)} why={propose.isPending && 'Working out a plan'}>Plan this day</Button><InlineError error={propose.error} /></>}>{noRoom && availability.minutes ? `Your working time today ended at ${clock(stop)}, so a plan for today would be empty.` : availability.minutes === null ? 'Available time is unknown, so a plan would be rough: an order without start times. Set the time above to get real blocks.' : availability.minutes === 0 ? `This day has no time for work. To plan something anyway, ${isToday ? 'say how long you still have' : 'change the time above'}.` : 'Planning picks up to three outcomes, puts them around your commitments and leaves a buffer.'}</Empty>}
      </div>
      {room ? <aside className="hm-side" aria-label={detail ? 'Selected item' : 'Suggestions'} data-scroll>{detail ? <><div className="row spread"><h2>{taskId ? 'Task' : 'Commitment'}</h2><Button small variant="plain" onClick={close}>Close</Button></div>{detail}</> : suggestions}</aside>
        : <>{quiet ? null : <section className="hm-side" aria-label="Suggestions">{suggestions}</section>}<Overlay kind="sheet" title={taskId ? 'Task' : 'Commitment'} open={Boolean(detail)} onClose={close}>{detail}</Overlay></>}
      <Replan open={comparing === '1' && !(proposed && !plan)} onClose={() => setComparing(null)} current={plan} proposed={proposed} date={date} full={noRoom} />
    </div>
  );
}
const closedIn = (tasks: Task[]) => (id: string) => ['done', 'dropped'].includes(tasks.find((t) => t.id === id)?.status ?? 'open');
function CommitmentOf({ block, date, done }: { block: PlanBlock; date: string; done: () => void }) {
  const query = useQuery(helmQ.commitments(date, date));
  return <Loaded query={query} lines={5}>{({ items }) => { const found = items.find((c) => c.title === block.title && Date.parse(c.start_at) === Date.parse(block.start_at ?? '')); return found ? <CommitmentForm commitment={found} date={date} done={done} /> : <p className="muted">This commitment was changed or deleted after the plan was accepted. Replan to bring the day up to date.</p>; }}</Loaded>;
}

function Capacity({ date, isToday, minutes, overridden, plan, full }: { /** A new plan for this day would be empty. */ full: boolean; date: string; isToday: boolean; minutes: number | null; overridden?: boolean; plan: Plan | null }) {
  const [editing, setEditing] = useState(false);
  const [next, setNext] = useState<number | null | undefined>(minutes);
  const close = () => { setEditing(false); setNext(minutes); };
  const save = useAct(() => helm.saveDay(date, next as number | null), { quiet: true, done: 'Available time saved', after: close });
  const reset = useAct(() => helm.clearDay(date), { quiet: true, done: 'Back to the usual time for this weekday', after: close });
  const fixed = plan?.blocks.filter((b) => b.kind === 'commitment').reduce((n, b) => n + b.minutes, 0) ?? 0;
  const work = plan?.scheduled_minutes ?? 0;
  const buffer = plan?.buffer_minutes ?? 0;
  // A plan made during the day counts the time already used plus what was left then, so the rest of the day is not "free".
  const planned = plan?.capacity_minutes ?? null;
  const given = givenTime(plan)?.minutes ?? null;
  const partial = given === null && isToday && minutes !== null && planned !== null && planned < minutes;
  const over = plan && minutes !== null ? (given === null && planned !== null && minutes < planned ? Math.max(plan.overbooked_minutes, work + fixed - minutes) : plan.overbooked_minutes) : 0;
  const free = minutes === null || partial || given !== null ? null : Math.max(0, minutes - work - fixed - buffer);
  const total = Math.max(minutes ?? 0, work + fixed + buffer, 1);
  const part = (kind: string, size: number) => (size > 0 ? <i className={kind} style={{ width: `${(size / total) * 100}%` }} /> : null);
  const old = plan && !partial && given === null && planned !== minutes;
  return (
    <section className="hm-capacity" aria-label="Available time">
      {editing ? (
        <form className="row wrap" onSubmit={(e) => { e.preventDefault(); if (next !== undefined) save.mutate(undefined); }}>
          <Field label="Time available on this day" hint={`${LENGTH_HINT}. Empty means unknown.`}><LengthInput value={minutes} onChange={setNext} /></Field>
          <Button type="submit" variant="primary" why={next === undefined ? 'This cannot be read as a time' : save.isPending && 'Saving'}>Save</Button>{overridden ? <Button onClick={() => reset.mutate(undefined)}>Use the usual time</Button> : null}<Button variant="plain" onClick={close}>Cancel</Button>
          <InlineError error={save.error ?? reset.error} />
        </form>
      ) : <div className="row spread wrap"><p><strong>{minutes === null ? 'Available time unknown' : `${length(minutes)} available`}</strong>{overridden ? <span className="muted">, set for this day only</span> : null}</p><Button small variant="plain" onClick={() => setEditing(true)}>{minutes === null ? 'Set the time' : 'Change'}</Button></div>}
      {plan && minutes !== null ? <div className="hm-bar" aria-hidden>{part('work', work)}{part('fixed', fixed)}{part('buffer', buffer)}</div> : null}
      {plan ? <p className="hm-legend">{over ? <span className="icon-line bad"><TriangleAlert aria-hidden />{length(over)} overbooked</span> : null}<span><i className="work" />{length(work)} tasks</span>{fixed ? <span><i className="fixed" />{length(fixed)} commitments</span> : null}{buffer ? <span><i className="buffer" />{length(buffer)} buffer</span> : null}{free ? <span><i />{length(free)} free</span> : null}</p> : null}
      {partial ? <p className="muted">Planned partway through the day, so it counts on {length(planned)} in all, including time already used.</p> : null}
      {given !== null ? <p className="muted">This plan adds {length(given)} from the moment you asked for it, beside the usual time.</p> : null}
      {old ? <p className="muted">The plan was made for {plan.capacity_minutes === null ? 'an unknown amount of time' : length(plan.capacity_minutes)}.{full ? '' : ' Replan to use the new time.'}</p> : null}
    </section>
  );
}

function PlanBody({ plan, selected, select, openTask }: { plan: Plan; selected: string | null; select: (b: PlanBlock) => void; openTask: (id: string) => void }) {
  const tasks = useQuery(helmQ.tasks()).data?.items ?? [];
  const edits = usePlanEdits(plan);
  const [finishing, setFinishing] = useState<Outcome | null>(null);
  const reopen = useAct((id: string) => helm.reopenTask(id), { done: 'Task reopened' });
  const tz = useZone();
  const done = new Set(tasks.filter((t) => t.status === 'done').map((t) => t.id));
  const now = useNow();
  const startOf = (o: Outcome) => edits.blocks.findIndex((b) => b.task_id === o.task_id);
  const over = dayState(edits.blocks, closedIn(tasks), plan.date === now.date ? now.minutes : null, tz).over;
  const next = nextBlock(edits.blocks.filter((b) => plan.top_outcomes.some((o) => o.task_id === b.task_id)), closedIn(tasks), plan.date === now.date ? now.minutes : null, tz)?.task_id;
  // In the order of the day, but what to start now stands first.
  const given = givenTime(plan);
  const late = given ? fromThen(edits.blocks, given, tz) : [];
  const shown = late.length ? late : edits.blocks;
  const earlier = edits.blocks.filter((b) => !shown.includes(b));
  const outcomes = plan.top_outcomes.toSorted((a, b) => Number(b.task_id === next) - Number(a.task_id === next) || startOf(a) - startOf(b));
  return (
    <div className="hm-plan">
      <section aria-labelledby="hm-outcomes"><h2 id="hm-outcomes">{plan.top_outcomes.length === 1 ? 'One outcome' : `${['No', 'One', 'Two', 'Three'][plan.top_outcomes.length]} outcomes`}</h2>
        {plan.top_outcomes.length ? <ol className="hm-outcomes">{outcomes.map((o) => <OutcomeRow key={o.task_id} outcome={o} lead={o.task_id === next && !over} task={tasks.find((t) => t.id === o.task_id)} block={edits.blocks.find((b) => b.task_id === o.task_id)} tz={tz} selected={selected === o.task_id} open={() => openTask(o.task_id)} finish={() => setFinishing(o)} reopen={() => reopen.mutate(o.task_id)} />)}</ol>
          : (plan.deferred.length ? <p className="muted">No open task fits the time that is left. "Left for later" gives the reason for each.</p> : <p className="muted">There is no open task to plan. Add some in <Link className="link" to="/helm/inbox">Inbox</Link>.</p>)}</section>
      {plan.blocks.length ? <section aria-labelledby="hm-schedule"><div className="row spread hm-schedule-head"><h2 id="hm-schedule">{plan.rough || !plan.blocks.some((b) => b.start_at) ? 'Rough order' : 'Schedule'}</h2><span className="row"><span className="muted" role="status">{edits.saving ? 'Saving' : ''}</span>{edits.undo ? <Button small variant="plain" onClick={edits.undo}>Undo the last move</Button> : null}</span></div>
        {edits.error ? <div className="hm-gap"><InlineError error={edits.error} /><p className="muted">The change was not saved. This is the latest version of the plan.</p></div> : null}
        {plan.conflicts.length ? <ul className="note warn-edge hm-gap">{plan.conflicts.map((c) => <li key={c.text}>{c.text}</li>)}</ul> : null}
        {earlier.length ? <p className="muted hm-gap">Earlier today: {earlier.map((b) => `${b.title}, ${blockTime(b, tz)}`).join('; ')}</p> : null}
        <Timeline plan={plan} blocks={shown} edit={edits.edit} done={done} selected={selected} onSelect={select} /></section> : null}
      <CompleteDialog task={finishing ? { id: finishing.task_id, title: finishing.title, finish_condition: finishing.finish_condition } : null} onClose={() => setFinishing(null)} />
    </div>
  );
}
function OutcomeRow({ outcome: o, lead, task, block, tz, selected, open, finish, reopen }: { outcome: Outcome; /** The one to start now. */ lead: boolean; task?: Task; block?: PlanBlock; tz: string; selected: boolean; open: () => void; finish: () => void; reopen: () => void }) {
  const done = task?.status === 'done';
  // The planner usually repeats the finish condition here. Only a step that says something new is shown.
  const step = [o.finish_condition, o.title, task?.notes].some((known) => known && o.next_action.includes(known)) ? null : o.next_action;
  const source = task?.source?.href?.startsWith('/') ? { agent: task.source.agent, href: task.source.href } : null;
  return (
    <li data-selected={selected} className={done ? 'is-done' : lead ? 'is-lead panel' : ''}>
      <button type="button" className="hm-check" aria-label={done ? `Reopen ${o.title}` : `Complete ${o.title}`} onClick={done ? reopen : finish}>{done ? <Check /> : <Circle />}</button>
      <button type="button" className="hm-outcome" onClick={open}><strong>{task?.title ?? o.title}</strong><span>{done ? `Done: ${task.completion_evidence ?? 'no evidence written'}` : `Done when: ${task?.finish_condition ?? o.finish_condition ?? 'not written'}`}</span><span className="muted">{o.why.replace(/\.$/, '')}.{task?.source ? ` From ${agentName(task.source.agent)}.` : ''}</span></button>
      <span className="hm-outcome-side"><b>{length(block?.minutes ?? o.minutes)}</b>{block?.start_at ? <span className="muted">{blockTime(block, tz)}</span> : null}</span>
      {lead ? <div className="hm-lead-do">{step ? <p><span className="muted">Before you start</span>{step}</p> : null}{task?.notes ? <p><span className="muted">Your note</span>{task.notes}</p> : null}{source ? <Link className="btn primary lg" to={source.href}>Start in {agentName(source.agent)}<ArrowRight /></Link> : <Button variant="primary" className="lg" onClick={open}>Open the task</Button>}</div> : null}
    </li>
  );
}

const nothingToSee = (plan: Plan | null, today: Today, isToday: boolean) => !(isToday && (today.overdue.length || today.due_today.length || today.follow_ups.length || today.pending_handoffs)) && !plan?.deferred.length && !plan?.assumptions.length && !plan?.suggested_handoffs.length;
function Suggestions({ plan, today, isToday, full, open }: { /** A new plan for this day would be empty. */ full: boolean; plan: Plan | null; today: Today; isToday: boolean; open: (id: string) => void }) {
  const list = (title: string, items: TaskSummary[]) => (items.length ? <section><h3>{title}</h3><ul className="hm-plain">{items.map((t) => <li key={t.id}><button type="button" className="link" onClick={() => open(t.id)}>{t.title}</button><Due on={t.due_on} today={today.date} /></li>)}</ul></section> : null);
  const planned = new Set(plan?.blocks.flatMap((b) => b.task_id ?? []));
  const missing = today.overdue.filter((t) => !planned.has(t.id));
  return (
    <div className="stack loose">
      <h2>Worth a look</h2>
      {nothingToSee(plan, today, isToday) ? <p className="muted">Nothing is overdue, due or waiting. Choose a block to see its task.</p> : null}
      {isToday ? <>
        {missing.length && plan ? <p className="note warn-edge">{plural(missing.length, 'overdue task')} {missing.length === 1 ? 'is' : 'are'} not in this plan.{full ? '' : ` Replan to include ${missing.length === 1 ? 'it' : 'them'}.`}</p> : null}
        {list('Overdue', today.overdue)}{list('Due today', today.due_today)}
        {today.follow_ups.length ? <section><h3>Follow up</h3><ul className="hm-plain">{today.follow_ups.map((f) => <li key={`${f.href}${f.title}`}><Link className="link" to={f.href}>{f.title}</Link><span className="muted">{f.due_on ? <Due on={f.due_on} today={today.date} /> : 'No date'}, from {agentName(f.agent)}</span></li>)}</ul></section> : null}
        {today.pending_handoffs ? <p><Link className="link" to="/helm/handoffs">{plural(today.pending_handoffs, 'handoff')}</Link> to Helm {today.pending_handoffs === 1 ? 'waits' : 'wait'} for your approval or a task</p> : null}
      </> : null}
      {plan ? <Reasons plan={{ ...plan, conflicts: [], overbooked_minutes: 0 }} /> : null}
      {plan?.suggested_handoffs.length ? <section><h3>Another agent could help</h3><ul className="hm-plain">{plan.suggested_handoffs.map((h) => <li key={h.intent}>{agentName(h.to)}: {h.intent}<span className="muted">{h.reason} Nothing has been sent.</span></li>)}</ul></section> : null}
    </div>
  );
}
