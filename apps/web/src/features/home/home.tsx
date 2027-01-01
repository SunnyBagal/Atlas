import { useQuery } from '@tanstack/react-query';
import { ArrowRight, Check, CircleAlert } from 'lucide-react';
import { type ReactNode, useState } from 'react';
import { Link } from 'react-router';
import { q } from '@/api/endpoints';
import { helmQ, type Outcome, type Plan, type PlanBlock, type Task, type Today } from '@/api/chief';
import type { AgentSlug, Approval, Home as HomeData } from '@/api/types';
import { agentName } from '@/app/agents';
import { useAnswering } from '@/app/answering';
import { useParam } from '@/app/hooks';
import { approvalPage, unsaid, useArtifactNames } from '@/app/names';
import { clock, dayLong, length, type NextDay, nextWorkday, useNow, useZone, zoned } from '@/features/chief/shared';
import { StillTime } from '@/features/chief/still-time';
import { dayState, nextBlock, roomLeft } from '@/features/chief/timeline';
import { CompleteDialog } from '@/features/chief/task';
import { NO_WEEK, WeekBars } from '@/features/chief/week-bars';
import { cost, fromNow, integer, plural } from '@/ui/format';
import { Button, Loaded, Loading } from '@/ui/kit';
import { AgentTile } from '@/ui/marks';
import { Status } from '@/ui/status';
import { Agents } from './agents';
import { DayLine } from './day-line';
import './home.css';

export function Home() {
  const home = useQuery(q.home());
  const today = useQuery(helmQ.today());
  // The day decides what comes first, so the page waits for it. Without an answer the rest still shows.
  if (home.data && !today.data && !today.error) return <Loading lines={9} />;
  return <Loaded query={home} lines={9}>{(h) => <HomePage home={h} today={today.data ?? null} retry={() => void today.refetch()} />}</Loaded>;
}

/** Where a planned task stands right now. */
type Slot = { outcome: Outcome | null; task: Task | undefined; title: string; taskId: string; start: number | null; minutes: number; when: string };
function nextSlot(plan: Plan, tasks: Task[], now: number, tz: string): Slot | null {
  const block = nextBlock(plan.blocks, (id) => ['done', 'dropped'].includes(tasks.find((t) => t.id === id)?.status ?? 'open'), now, tz);
  if (!block) return null;
  const start = block.start_at ? zoned(block.start_at, tz).minutes : null;
  const end = start === null ? 0 : start + block.minutes;
  return {
    outcome: plan.top_outcomes.find((o) => o.task_id === block.task_id) ?? null, task: tasks.find((t) => t.id === block.task_id), title: block.title, taskId: block.task_id!, start, minutes: block.minutes,
    when: start === null ? 'Next in today\'s order' : now >= end ? `Was planned for ${clock(start)}` : now >= start ? `Now, until ${clock(end)}` : `Next, at ${clock(start)}`,
  };
}

function HomePage({ home: h, today, retry }: { home: HomeData; today: Today | null; retry: () => void }) {
  const answering = useAnswering();
  const now = useNow();
  const tz = useZone();
  const [finishing, setFinishing] = useState<Slot | null>(null);
  const tasks = useQuery({ ...helmQ.tasks(), enabled: Boolean(today && !today.first_run) });
  const items = tasks.data?.items ?? [];
  const runs = useQuery(q.runs()).data?.items ?? h.recent_runs;
  const plan = today?.plan ?? null;
  const waiting = tasks.isLoading;
  const done = new Set(items.filter((t) => t.status === 'done').map((t) => t.id));
  // A private task keeps its name inside Helm. So does one whose privacy is not known.
  const hidden = new Set(plan?.blocks.flatMap((b) => (b.task_id && (items.find((t) => t.id === b.task_id)?.private ?? true) ? [b.task_id] : [])));
  const weekly = today?.availability.weekly;
  const room = roomLeft(plan?.blocks ?? [], { minutes: today?.availability.minutes ?? null, dayStart: weekly?.day_start ?? null, buffer: weekly?.buffer_percent ?? 0 }, now.minutes, tz);
  const closed = (id: string) => ['done', 'dropped'].includes(items.find((t) => t.id === id)?.status ?? 'open');
  const state = plan ? dayState(plan.blocks, closed, now.minutes, tz, room.minutes) : null;
  const slot = plan ? nextSlot(plan, items, now.minutes, tz) : null;
  const fresh = Boolean(today?.first_run && !h.approvals_pending && !h.recent_runs.length && !h.recent_artifacts.length);
  const other = h.next_actions.find((a) => !a.href.startsWith('/approvals') && !(plan && a.agent === 'helm')) ?? null;
  const main = today?.first_run ? 'setup' : state?.over ? 'over' : slot ? 'slot' : today && !plan ? (today.availability.minutes === 0 && !today.proposed ? 'off' : 'plan') : other ? 'action' : 'calm';
  const planned = plan?.blocks.filter((b) => b.task_id) ?? [];
  const following = nextWorkday(weekly?.weekly_minutes ?? NO_WEEK, now.date);
  const still = <StillTime date={now.date} now={now.minutes} />;
  if (waiting) return <Loading lines={9} />;
  return (
    <div className="hq" data-new={fresh}>
      <header className="hq-head"><h1>{dayLong(today?.date ?? now.date)}</h1><p>{sentence(today, plan, planned.filter((b) => done.has(b.task_id!)).length, planned.length, h.approvals_pending, state, plan?.blocks.find((b) => b.kind === 'commitment' && b.start_at && zoned(b.start_at, tz).minutes <= now.minutes && zoned(b.start_at, tz).minutes + b.minutes > now.minutes), tz, room.minutes === 0)}</p></header>
      {main === 'setup' ? <SetupCard />
        : main === 'over' && state ? <OverCard still={still} state={state} stop={today?.availability.minutes === 0 ? null : room.stop} hidden={hidden} following={following} />
        : main === 'off' ? <Main agent="helm" label="Today" title="No work planned today" text="You set no time for work on this day. What is due or overdue still shows beside this." action={<><Link className="btn lg" to="/helm/week">Look at the week</Link><Link className="btn lg" to="/helm/today">Change today</Link>{items.some((t) => t.status === 'open') ? still : null}</>} />
        : main === 'slot' && slot ? <SlotCard slot={slot} then={state!.open.filter((b) => b.task_id !== slot.taskId && !state!.missed.includes(b)).slice(0, 2).map((b) => ({ id: b.task_id!, title: hidden.has(b.task_id!) ? 'Private task' : b.title, when: b.start_at ? clock(zoned(b.start_at, tz).minutes) : null, minutes: b.minutes }))} missed={state!.missed.filter((b) => b.task_id !== slot.taskId).map((b) => ({ id: b.task_id!, title: hidden.has(b.task_id!) ? 'Private task' : b.title, when: b.start_at ? `Was at ${clock(zoned(b.start_at, tz).minutes)}` : null, minutes: b.minutes }))} secret={hidden.has(slot.taskId)} finish={() => setFinishing(slot)} />
          : main === 'plan' ? <PlanCard still={still} today={today!} over={room.minutes === 0 ? room.stop : null} following={following} open={items.filter((t) => t.status === 'open').length} />
            : main === 'action' && other ? <Main agent={other.agent} label={plan ? 'The plan for today is done. Next' : 'Next'} title={other.title} text={other.detail} action={<Link className="btn primary lg" to={other.href}>{`Open ${agentName(other.agent)}`}<ArrowRight /></Link>} />
              : <Main agent="helm" label="Today" title={plan ? 'The plan for today is done' : 'Nothing is waiting'} text="Nothing else asks for you now. Write down what comes to mind, or stop here." action={<Link className="btn lg" to="/helm/inbox?capture=1">Write something down</Link>} />}
      {fresh ? null : <Waiting pending={h.approvals_pending} today={today} />}
      {!today ? <p className="hq-day note warn-edge row wrap spread" role="status"><span>Helm did not answer, so the plan for today is missing here.</span><Button small onClick={retry}>Try again</Button></p>
        : plan ? (
          <section className="hq-day panel" aria-labelledby="hq-day">
            <div className="row spread wrap"><h2 id="hq-day">Today</h2><p className="muted">{used(plan, today.availability.minutes)}<Link className="hq-more" to="/helm/today">Open the plan<ArrowRight aria-hidden /></Link></p></div>
            <DayLine plan={plan} now={now} tz={tz} done={done} hidden={hidden} />
          </section>) : null}
      <Agents actions={h.next_actions} runs={runs} artifacts={h.recent_artifacts} firstRun={today?.first_run} shown={main === 'action' ? other!.title : null} />
      {fresh ? <p className="hq-promise muted">When an agent wants to share or send something, it asks here first. What they have done is listed here too. No agent has run yet.</p> : <Lately home={h} />}
      {answering?.test ? <p className="muted">{answering.text} <Link className="link" to="/settings#providers">Open the settings</Link></p> : null}
      <CompleteDialog task={finishing ? { id: finishing.taskId, title: finishing.title, finish_condition: finishing.task?.finish_condition ?? finishing.outcome?.finish_condition ?? null } : null} onClose={() => setFinishing(null)} />
    </div>
  );
}
function sentence(today: Today | null, plan: Plan | null, done: number, planned: number, approvals: number, state: ReturnType<typeof dayState> | null, busy: PlanBlock | undefined, tz: string, /** No working time is left today. */ late: boolean): string {
  const ask = approvals ? ` ${approvals === 1 ? 'One request waits' : `${approvals} requests wait`} for your decision.` : '';
  if (!today) return ask.trim();
  if (today.first_run) return `Nothing is planned yet. Start with your week, and the rest can follow.${ask}`;
  const free = today.availability.minutes;
  if (!plan) return `${free === 0 ? 'A day without work' : free === null ? 'You have not said how much time you have today' : late ? 'Your working time today is over' : `You have ${length(free)} today, and no plan yet`}.${ask}`;
  if (state?.over) return `The planned time ended at ${clock(state.end!)}. ${state.open.length === planned ? `${planned === 1 ? 'The task is' : `All ${planned} tasks are`} still open` : `${state.open.length} of ${planned} tasks ${state.open.length === 1 ? 'is' : 'are'} still open`}.${ask}`;
  const meanwhile = busy ? ` "${busy.title}" runs until ${clock(zoned(busy.start_at!, tz).minutes + busy.minutes)}.` : '';
  if (state?.missed.length) return `${done} of ${planned} planned tasks done. ${state.missed.length === 1 ? 'One is' : `${state.missed.length} are`} open past the planned time.${meanwhile}${ask}`;
  if (free === 0 && !planned) return `No work is planned today.${ask}`;
  return `${!planned ? 'No task is planned' : done === planned ? 'Everything you planned is done' : done ? `${done} of ${planned} planned tasks done` : `${plural(planned, 'task')} planned`}${free === null ? '' : `, in ${length(free)} of available time`}.${meanwhile}${ask}`;
}
function used(plan: Plan, free: number | null): ReactNode {
  const taken = plan.scheduled_minutes + plan.blocks.filter((b) => b.kind === 'commitment').reduce((n, b) => n + b.minutes, 0);
  return <>{plan.overbooked_minutes ? <span className="icon-line bad"><CircleAlert aria-hidden />{length(plan.overbooked_minutes)} too much. </span> : null}{length(taken)} {free === null ? 'planned, available time unknown' : `of ${length(free)} used`}</>;
}

/** The one thing to do now. */
function Main({ agent, label, late, title, text, children, action, aside, more }: { agent: AgentSlug; label: string; late?: boolean; title: string; text?: ReactNode; children?: ReactNode; action: ReactNode; aside?: ReactNode; more?: ReactNode }) {
  return (
    <section className="hq-main panel" data-agent={agent} aria-labelledby="hq-main">
      <div className="hq-main-text">
        <p className="hq-who"><AgentTile agent={agent} size="sm" /><span>{agentName(agent)}</span><span className={late ? 'warn' : 'muted'}>{label}</span></p>
        <h2 id="hq-main">{title}</h2>{text ? <p className="hq-why">{text}</p> : null}{children}
        <div className="row wrap hq-do">{action}</div>
      </div>
      {more}{aside}
    </section>
  );
}
const SetupCard = () => <Main agent="helm" label="Start here" title="Set up your week" text="Say what you want to get done and when you have time. Helm then plans days that fit, and tells you what does not." action={<Link className="btn primary lg" to="/helm/today">Set up my week<ArrowRight /></Link>} aside={<div className="hq-week"><WeekBars week={NO_WEEK} small /></div>} />;
/** The planned time has passed. What is open needs a new place. */
function OverCard({ state, stop, hidden, following, still }: { still: ReactNode; /** When working time ends today. null: none was set. */ stop: number | null; state: ReturnType<typeof dayState>; hidden: Set<string>; following: NextDay }) {
  const n = state.open.length;
  const now = useNow();
  return (
    <Main agent="helm" label={`Planned until ${clock(state.end!)}`} late title={n === 1 ? 'One planned task is still open' : `${n} planned tasks are still open`}
      text={state.late ? `${stop === null ? 'You set no working time for today' : stop < 1440 ? `Your working time today ${now.minutes < stop ? 'ends' : 'ended'} at ${clock(stop)}, so a new plan for today has no room for ${n === 1 ? 'it' : 'them'}` : 'Too little of today is left for any of them'}. Plan ${following.name}, or open ${n === 1 ? 'it' : 'one'} and mark it as done.` : 'Replan to put them into the time that is left, or open one and mark it as done.'}
      action={state.late ? <><Link className="btn primary lg" to={`/helm/today?date=${following.date}&plan=1`}>Plan {following.name}<ArrowRight /></Link>{still}</> : <><Link className="btn primary lg" to="/helm/today?plan=1">Replan today<ArrowRight /></Link><Link className="btn lg" to={`/helm/today?date=${following.date}&plan=1`}>Plan {following.name}</Link></>}
      aside={<Then title="Still open" items={state.open.slice(0, 4).map((b) => ({ id: b.task_id!, title: hidden.has(b.task_id!) ? 'Private task' : b.title, when: null, minutes: b.minutes }))} always />} />
  );
}
type ThenItem = { id: string; title: string; when: string | null; minutes: number };
function Then({ title, items, always, below }: { title: string; items: ThenItem[]; always?: boolean; /** On its own line when the card has no room beside the task. */ below?: boolean }) {
  return items.length ? <div className="hq-then" data-always={always || below} data-below={below}><h3>{title}</h3><ul>{items.map((i) => <li key={i.id}><Link to={`/helm/today?task=${i.id}`}><span>{i.title}</span><span className="muted">{i.when ? `${i.when}, ` : ''}{length(i.minutes)}</span></Link></li>)}</ul></div> : null;
}
function SlotCard({ slot: s, then, missed, secret, finish }: { slot: Slot; then: ThenItem[]; /** Open tasks whose time has passed. */ missed: ThenItem[]; secret: boolean; finish: () => void }) {
  const source = s.task?.source;
  const open = <Link className={`btn lg ${source?.href ? '' : 'primary'}`} to={`/helm/today?task=${s.taskId}`}>Open the task</Link>;
  const why = s.outcome?.why.replace(/\.$/, '');
  return (
    <Main agent={source?.agent ?? 'helm'} label={s.when} late={s.when.startsWith('Was')} title={secret ? 'A private task' : s.title} text={secret ? 'Its name stays in Helm.' : why ? `${why}.` : undefined}
      action={<>{source?.href && !secret && !source.href.startsWith('http') ? <Link className="btn primary lg" to={source.href}>Start in {agentName(source.agent)}<ArrowRight /></Link> : null}{secret || !source?.href ? open : null}<Button className="lg" onClick={finish}><Check />Mark as done</Button></>}
      aside={<p className="hq-time"><b>{length(s.minutes)}</b><span className="muted">{s.start === null ? 'no start time' : `${clock(s.start)} to ${clock(s.start + s.minutes)}`}</span></p>} more={missed.length ? <Then title="Open past their time" items={missed} below /> : <Then title="Then" items={then} />}>
      {secret ? null : <dl className="hq-facts">{s.task?.finish_condition ?? s.outcome?.finish_condition ? <div><dt>Done when</dt><dd>{s.task?.finish_condition ?? s.outcome?.finish_condition}</dd></div> : null}{s.task?.notes ? <div><dt>Note</dt><dd>{s.task.notes}</dd></div> : null}</dl>}
    </Main>
  );
}
function PlanCard({ today, over, following, open, still }: { still: ReactNode; today: Today; /** When today's working time ended, if it did. */ over: number | null; following: NextDay; open: number }) {
  const free = today.availability.minutes;
  const aside = <p className="hq-time"><b>{free === null ? 'Not set' : length(free)}</b><span className="muted">available today</span></p>;
  if (today.proposed) return <Main agent="helm" label="Waits for you" title="A plan for today is ready" text="It counts only after you accept it." action={<Link className="btn primary lg" to="/helm/today?plan=1">Look at the plan<ArrowRight /></Link>} aside={aside} />;
  if (!open) return <Main agent="helm" label="Next" title="Write down what you need to do" text="A plan needs at least one open task. One line for each is enough." action={<Link className="btn primary lg" to="/helm/inbox?capture=1">Write tasks<ArrowRight /></Link>} aside={aside} />;
  if (over !== null) return <Main agent="helm" label={`Working time ended at ${clock(over)}`} title={`Plan ${following.name}`} text={`There was no plan today. Helm chooses up to three outcomes for ${following.name} from ${plural(open, 'open task')}.`} action={<><Link className="btn primary lg" to={`/helm/today?date=${following.date}&plan=1`}>Plan {following.name}<ArrowRight /></Link>{still}</>} />;
  return <Main agent="helm" label="Next" title="Plan today" text={`Helm chooses up to three outcomes from ${plural(open, 'open task')}, and leaves a buffer. You accept the plan or change it.`} action={<Link className="btn primary lg" to="/helm/today?plan=1">Plan today<ArrowRight /></Link>} aside={aside} />;
}

const line = (to: string, title: string, detail: ReactNode) => <li key={to + title}><Link to={to}><span>{title}</span><span className="muted">{detail}</span></Link></li>;
/** Decisions only the owner can make. Each request is named, not only counted. */
function Waiting({ pending, today }: { pending: number; today: Today | null }) {
  const name = useArtifactNames();
  const query = useQuery(q.approvals('pending'));
  const all = query.data?.items ?? [];
  const title = (a: Approval) => { const names = unsaid(a, name); return names.length ? `${a.title}: ${names.join(', ')}` : a.title; };
  const more = Math.max(all.length, pending) - Math.min(all.length, 2);
  const rest = today && !today.first_run ? [
    today.plan && today.proposed ? line('/helm/today?plan=1', 'A new plan for today', 'The current one stays until you accept it') : null,
    today.overdue.length ? line('/helm/today', `${plural(today.overdue.length, 'task')} overdue`, 'Do it, move it, or drop it') : null,
    today.pending_handoffs ? line('/helm/handoffs', `${plural(today.pending_handoffs, 'handoff')} to Helm`, 'Each can become a task') : null,
  ].filter(Boolean) : [];
  const none = !pending && !all.length && !rest.length;
  return (
    <section className="hq-wait" aria-labelledby="hq-wait">
      <h2 id="hq-wait">Waits for you</h2>
      {none ? <p className="muted">Nothing. When an agent wants to share or send something, it asks here first.</p> : null}
      {all.slice(0, 2).map((a) => <Link key={a.id} to={approvalPage(a.id)} className="hq-ask panel" data-agent={a.agent}><AgentTile agent={a.agent} size="sm" /><span><strong>{title(a)}</strong><span className="muted">{agentName(a.agent)} asked {fromNow(a.created_at)}. Nothing is sent until you approve.</span><span className="hq-step">Review and decide<ArrowRight aria-hidden /></span></span></Link>)}
      {more > 0 || rest.length ? <ul className="hq-lines">{more > 0 ? line('/approvals', all.length ? `${plural(more, 'more request')}` : plural(pending, 'request'), 'Review and decide') : null}{rest}</ul> : null}
    </section>
  );
}

/** What the agents did, newest first: runs and saved work in one list. */
function Lately({ home: h }: { home: HomeData }) {
  const [, openRun] = useParam('run');
  const [, openArtifact] = useParam('artifact');
  const items = [
    ...h.recent_runs.map((r) => ({ id: r.id, agent: r.agent, title: r.title, at: r.created_at, status: r.status === 'succeeded' ? null : r.status, what: 'run', open: () => openRun(r.id) })),
    ...h.recent_artifacts.map((a) => ({ id: a.id, agent: a.agent, title: a.title, at: a.created_at, status: null, what: 'saved work', open: () => openArtifact(a.id) })),
  ].toSorted((a, b) => b.at.localeCompare(a.at)).slice(0, 7);
  return (
    <section className="hq-lately" aria-labelledby="hq-lately">
      <div className="row spread"><h2 id="hq-lately">Done lately</h2>{items.length ? <Link className="hq-more" to="/activity">All activity<ArrowRight aria-hidden /></Link> : null}</div>
      {items.length ? <ul className="hq-lines">{items.map((i) => <li key={i.id} data-agent={i.agent}><button type="button" onClick={i.open}><span>{i.title}</span><span className="muted">{agentName(i.agent)}, {i.what}, {fromNow(i.at)}{i.status ? <Status value={i.status} /> : null}</span></button></li>)}</ul>
        : <p className="muted">No agent has run yet. Their work shows up here, with what it used.</p>}
      <p className="muted hq-usage">Models today: {h.usage_today.calls ? `${plural(h.usage_today.calls, 'call')}, ${integer(h.usage_today.input_tokens + h.usage_today.output_tokens)} tokens, cost ${cost(h.usage_today.cost_usd)}` : 'not used'}</p>
    </section>
  );
}
