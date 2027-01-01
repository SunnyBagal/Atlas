import { useQuery, useQueryClient, useMutation } from '@tanstack/react-query';
import { ArrowLeft, ArrowRight, Check, Flag, ListTodo } from 'lucide-react';
import { type ReactNode, useEffect, useRef, useState } from 'react';
import { useNavigate } from 'react-router';
import { useParam } from '@/app/hooks';
import { type Availability, DAYS, helm, helmQ } from '@/api/chief';
import { Button, Field, InlineError, Loaded, toast } from '@/ui/kit';
import { addDays, ASSUMED_MINUTES, dayLong, length, mostFor, LENGTH_HINT, SyncedLength, weekdayIndex } from './shared';
import { DAY_NAMES, WeekBars, WeekChoices, type WeekDraft, weekTotal, weekWords } from './week-bars';

/** The first visit has one job: enough facts for a first plan. One question at a time, and nothing is saved before the end. */
export function FirstRun({ today }: { today: string }) {
  return <Loaded query={useQuery(helmQ.availability())} lines={8}>{(availability) => <Setup availability={availability} today={today} />}</Loaded>;
}

const STEPS = ['goal', 'proof', 'time', 'start', 'task', 'ready'] as const;
type Step = (typeof STEPS)[number];
const NAMES: Record<Step, string> = { goal: 'Goal', proof: 'Proof', time: 'Time', start: 'Start', task: 'First task', ready: 'Ready' };
const EXAMPLES = [
  { goal: 'Finish one small project and show it to three people', proof: 'Three people used it and told me what they think' },
  { goal: 'Train a small model without help', proof: 'I start from an empty file and can explain each step' },
  { goal: 'Find a new role', proof: 'Three first interviews' },
];
type Draft = { goal: string; proof: string; week: WeekDraft; start: string; task: string; finish: string; estimate: number | null | undefined };
const KEY = 'atlas.helm.setup';
/** Answers live in this browser tab until they are saved, so Back, a reload or a look at another page loses nothing. */
function useDraft(availability: Availability) {
  const [draft, setDraft] = useState<Draft>(() => {
    const empty: Draft = { goal: '', proof: '', week: availability.weekly_minutes, start: availability.day_start ?? '', task: '', finish: '', estimate: null };
    try { return { ...empty, ...(JSON.parse(sessionStorage.getItem(KEY) ?? '{}') as Partial<Draft>) }; } catch { return empty; }
  });
  useEffect(() => { sessionStorage.setItem(KEY, JSON.stringify(draft)); }, [draft]);
  return [draft, (patch: Partial<Draft>) => setDraft((old) => ({ ...old, ...patch }))] as const;
}
/** What is missing in one step, in words for its button. */
function missing(step: Step, d: Draft): string | null {
  const days = Object.values(d.week);
  if (step === 'goal' && !d.goal.trim()) return 'Write a goal, or start from an example';
  if (step === 'time' && days.includes(undefined)) return 'One of the times cannot be read';
  if (step === 'time' && days.every((m) => m === null)) return 'Set at least one day';
  if (step === 'task' && d.task.trim() && !d.finish.trim()) return 'Say when it is done, so it can be planned';
  if (step === 'task' && d.estimate === undefined) return 'The time cannot be read';
  return null;
}

function Setup({ availability, today }: { availability: Availability; today: string }) {
  const client = useQueryClient();
  const navigate = useNavigate();
  const [asked, setAsked] = useParam('step');
  const [draft, change] = useDraft(availability);
  const made = useRef<{ goal?: string; task?: boolean }>({});
  const surface = useRef<HTMLFormElement>(null);
  // An address can name a step whose earlier answers are missing. Then the first open question comes first.
  const wanted = Math.max(0, STEPS.indexOf(asked as Step));
  const blocked = STEPS.findIndex((s) => missing(s, draft));
  const index = blocked >= 0 && blocked < wanted ? blocked : wanted;
  const step = STEPS[index]!;
  const day = DAYS[weekdayIndex(today)]!;
  const [from, setFrom] = useState(index);
  const go = (to: number) => { setFrom(index); setAsked(STEPS[to]!); };
  const seen = useRef(step);
  useEffect(() => {
    if (seen.current === step) return;
    seen.current = step;
    (surface.current?.querySelector<HTMLElement>('.su-question .input.big') ?? surface.current?.querySelector('h1'))?.focus({ preventScroll: true });
    const page = surface.current?.closest('main');
    if (page) page.scrollTop = 0;
  }, [step]);

  const hasTask = Boolean(draft.task.trim());
  // The planner keeps a buffer, so a task as long as the longest day never gets a place. A day without a time takes any task, as a rough list.
  const most = mostFor(Object.values(draft.week), availability.buffer_percent);
  const tooLong = hasTask && draft.week[day] !== null && (draft.estimate ?? ASSUMED_MINUTES) > most;
  const fitting = Math.floor(most / 5) * 5;
  const save = useMutation({
    mutationFn: async () => {
      // Read again, so a second try after a half-finished one has the right version. What was already made is not made twice.
      const latest = await client.fetchQuery({ ...helmQ.availability(), staleTime: 0 });
      await helm.saveAvailability({ ...latest, weekly_minutes: draft.week as Availability['weekly_minutes'], day_start: draft.start || null });
      if (!made.current.goal) made.current.goal = (await helm.createGoal({ title: draft.goal.trim(), measure: draft.proof.trim(), why: '', impact: 3, status: 'active' })).id;
      if (!hasTask) return null;
      if (!made.current.task) { await helm.createTask({ title: draft.task.trim(), finish_condition: draft.finish.trim(), estimate_minutes: draft.estimate ?? null, goal_id: made.current.goal, status: 'open' }); made.current.task = true; }
      // Today may be over, or have no work time. Then the next day with room gets the first plan.
      for (let n = 0; n < 7; n += 1) {
        const date = addDays(today, n);
        if (!(n ? draft.week[DAYS[weekdayIndex(date)]!] : draft.week[day] ?? 1)) continue;
        // oxlint-disable-next-line no-await-in-loop -- a day is tried only when the one before has no room
        const plan = await helm.propose(date);
        if (plan.top_outcomes.length) return date;
        // oxlint-disable-next-line no-await-in-loop
        await helm.discardPlan(plan.id);
      }
      return null;
    },
    onSuccess: async (date) => {
      sessionStorage.removeItem(KEY);
      toast(date || !hasTask ? 'Your week is saved' : 'Your week is saved. No day of the next seven has room for the first task yet');
      await navigate(date ? `/helm/today?first=1${date === today ? '' : `&date=${date}`}` : '/helm/today', { replace: true });
      await Promise.all(['chief', 'home'].map((key) => client.invalidateQueries({ queryKey: [key] })));
    },
  });
  const why = missing(step, draft);
  const tooLongNote = <p className="note" role="status">No day has room for {length(draft.estimate ?? ASSUMED_MINUTES)}, so there would be no first plan. Your longest day has {length(Math.max(...Object.values(draft.week).map((m) => m ?? 0)))}, and {availability.buffer_percent}% of it stays free for what you did not foresee. {fitting ? <button type="button" className="link" onClick={() => change({ estimate: fitting })}>Plan {length(fitting)} instead</button> : null}</p>;
  const optional = (step === 'proof' && !draft.proof.trim()) || (step === 'start' && !draft.start) || (step === 'task' && !hasTask);
  const live = index >= STEPS.indexOf('time');
  const next = () => { if (why) return; if (step === 'ready') { if (!save.isPending) save.mutate(); } else go(index + 1); };
  return (
    <form ref={surface} className="su" autoComplete="off" onSubmit={(e) => { e.preventDefault(); next(); }}>
      <ol className="su-steps" aria-label="Setup">{STEPS.map((s, i) => (
        <li key={s} data-state={i === index ? 'now' : i < index ? 'past' : 'ahead'}>
          <button type="button" aria-current={i === index ? 'step' : undefined} disabled={i > index && STEPS.slice(0, i).some((x) => missing(x, draft))} onClick={() => go(i)}><span aria-hidden>{i < index ? <Check size={13} strokeWidth={3} /> : i + 1}</span>{NAMES[s]}</button>
        </li>))}</ol>
      <div className="su-body">
        <div className="su-side">
          <div key={step} className="su-question" data-from={from > index ? 'after' : 'before'}>
            {step === 'goal' ? <Question title="What do you want to get done?" note="One goal is enough. You can add more later.">
              <input className="input big" aria-label="Your goal" value={draft.goal} onChange={(e) => change({ goal: e.target.value })} />
              <Examples label="Examples. Choose one and change it" items={EXAMPLES.map((x) => x.goal)} pick={(goal) => change({ goal })} />
            </Question> : null}
            {step === 'proof' ? <Question title="How will you see that you reached it?" note={<>Something you can check, for "{draft.goal.trim()}".</>}>
              <input className="input big" aria-label="How you will see it" value={draft.proof} onChange={(e) => change({ proof: e.target.value })} />
              <Examples label="Examples" items={(EXAMPLES.some((x) => x.goal === draft.goal) ? EXAMPLES.filter((x) => x.goal === draft.goal) : EXAMPLES).map((x) => x.proof)} pick={(proof) => change({ proof })} />
            </Question> : null}
            {step === 'time' ? <Question title="When do you have time for it?" note="Pull the bars, or type a time below them. A day you leave alone stays not set, and Atlas will not guess it.">
              <WeekChoices week={draft.week} onChange={(week) => change({ week })} />
            </Question> : null}
            {step === 'start' ? <Question title="When does your day start?" note="Plans put the first block here. Without it, a plan is an order without start times.">
              <div className="chips" role="group" aria-label="Quick choices">{['07:00', '08:00', '09:00', '10:00', '18:00'].map((t) => <button key={t} type="button" className="chip" aria-pressed={draft.start === t} onClick={() => change({ start: draft.start === t ? '' : t })}>{t}</button>)}</div>
              <Field label="Another time"><input className="input hm-time" type="time" value={draft.start} onChange={(e) => change({ start: e.target.value })} /></Field>
            </Question> : null}
            {step === 'task' ? <Question title="What is the first piece of work?" note="Something small that moves the goal. It gives your first plan something to hold.">
              <Field label="The work"><input className="input big" value={draft.task} onChange={(e) => change({ task: e.target.value })} /></Field>
              <Field label="Done when" hint="A result you can check"><input className="input" value={draft.finish} onChange={(e) => change({ finish: e.target.value })} /></Field>
              <div className="su-length"><span id="su-length">How long will it take?</span><div className="chips" role="group" aria-labelledby="su-length">{[30, 45, 60, 90].map((m) => <button key={m} type="button" className="chip" aria-pressed={draft.estimate === m} onClick={() => change({ estimate: draft.estimate === m ? null : m })}>{length(m)}</button>)}<SyncedLength className="hm-time" label="Another length" min={1} value={draft.estimate} onChange={(estimate) => change({ estimate })} /></div><small className="muted">{LENGTH_HINT}. Without it, the plan assumes 1 h and says so.</small></div>
              {tooLong ? tooLongNote : null}
            </Question> : null}
            {step === 'ready' ? <Question title="Does this look right?" note="Everything can be changed later. Nothing leaves this computer.">
              <dl className="su-summary">
                <Answer name="Goal" edit={() => go(0)}>{draft.goal}</Answer>
                <Answer name="Reached when" edit={() => go(1)}>{draft.proof || null}</Answer>
                <Answer name="Time" edit={() => go(2)}>{length(weekTotal(draft.week))} a week. {weekWords(draft.week)}</Answer>
                <Answer name="Day starts" edit={() => go(3)}>{draft.start || null}</Answer>
                <Answer name="First task" edit={() => go(4)}>{hasTask ? `${draft.task}${draft.estimate ? `, ${length(draft.estimate)}` : ''}` : null}</Answer>
              </dl>
              {hasTask && draft.week[day] === null ? <p className="note">{DAY_NAMES[day]} has no time set, so the plan for today will be an order without start times.</p> : null}
              {tooLong ? tooLongNote : null}
              <InlineError error={save.error} />
            </Question> : null}
          </div>
          <div className="su-nav">
            {index ? <Button className="lg" onClick={() => go(index - 1)}><ArrowLeft />Back</Button> : null}
            <Button type="submit" variant={optional ? 'default' : 'primary'} className="lg" why={save.isPending ? 'Saving' : why} aria-describedby={why ? 'su-why' : undefined}>{step === 'ready' ? (hasTask && !tooLong ? 'Save and see my first plan' : 'Save my week') : optional ? 'Skip this' : <>Next<ArrowRight /></>}</Button>
            {why ? <p id="su-why" className="su-why muted">{why}</p> : null}
          </div>
        </div>
        <section className="su-week panel" aria-label="Your week so far" data-live={step === 'time'}>
          <header><div><h2>Your week</h2><p className="muted">{weekWords(draft.week)}</p></div>{weekTotal(draft.week) ? <p className="su-total"><b>{length(weekTotal(draft.week))}</b><span className="muted">a week{draft.start ? `, from ${draft.start}` : ''}</span></p> : draft.start ? <p className="muted">from {draft.start}</p> : null}</header>
          <WeekBars week={draft.week} today={day} onChange={live ? (week) => change({ week }) : undefined} />
          <ul className="su-facts">
            <li data-open={!draft.goal.trim()}><Flag aria-hidden /><span>{draft.goal.trim() || 'Your goal'}{draft.proof.trim() ? <span className="muted">{draft.proof}</span> : null}</span></li>
            <li data-open={!hasTask}><ListTodo aria-hidden /><span>{draft.task.trim() || 'Your first task'}{hasTask && draft.finish.trim() ? <span className="muted">Done when: {draft.finish}</span> : null}</span></li>
          </ul>
        </section>
      </div>
      <p className="sr" role="status">{`Step ${index + 1} of ${STEPS.length}: ${NAMES[step]}. ${dayLong(today)}`}</p>
    </form>
  );
}
function Question({ title, note, children }: { title: string; note: ReactNode; children: ReactNode }) {
  return <><div><h1 tabIndex={-1}>{title}</h1><p className="su-note">{note}</p></div>{children}</>;
}
function Examples({ label, items, pick }: { label: string; items: string[]; pick: (text: string) => void }) {
  return <div className="su-examples"><p className="muted" id="su-examples">{label}</p><ul aria-labelledby="su-examples">{items.map((x) => <li key={x}><button type="button" className="chip" onClick={() => pick(x)}>{x}</button></li>)}</ul></div>;
}
function Answer({ name, edit, children }: { name: string; edit: () => void; children: ReactNode }) {
  return <div><dt>{name}</dt><dd className={children ? '' : 'muted'}>{children ?? 'not set'}</dd><dd><button type="button" className="link" onClick={edit} aria-label={`Change: ${name}`}>Change</button></dd></div>;
}
