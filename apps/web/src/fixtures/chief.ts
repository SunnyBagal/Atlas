// Synthetic HELM data and a small planner, shaped like the contract. The real rules live in the API's planner.py.
import type * as C from '@/api/chief';
import type * as T from '@/api/types';
import * as core from './core';
import { ago, DAY, Fail, find, type On, page, scenario, uid } from './util';

const pad = (n: number) => String(n).padStart(2, '0');
const iso = (d: Date) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const shift = (date: string, days: number) => { const [y, m, d] = date.split('-').map(Number); return iso(new Date(y!, m! - 1, d! + days)); };
export const today = iso(new Date());
const on = (days: number) => shift(today, days);
const at = (date: string, minutes: number) => { const [y, m, d] = date.split('-').map(Number); return new Date(y!, m! - 1, d!, 0, minutes).toISOString(); };
const weekday = (date: string) => { const [y, m, d] = date.split('-').map(Number); return (new Date(y!, m! - 1, d!).getDay() + 6) % 7; };
const monday = (date: string) => shift(date, -weekday(date));
const KEYS = ['mon', 'tue', 'wed', 'thu', 'fri', 'sat', 'sun'] as const;
const fresh = scenario() === 'fresh';
const seed = <R>(items: R[]) => (fresh ? [] : items);

export const availability: C.Availability = { version: 1, weekly_minutes: fresh ? { mon: null, tue: null, wed: null, thu: null, fri: null, sat: null, sun: null } : { mon: 240, tue: 240, wed: 300, thu: 240, fri: 240, sat: 120, sun: null }, day_start: fresh ? null : '09:00', buffer_percent: 15 };
export const overrides = new Map<string, number | null>(fresh ? [] : [[today, 300]]);
const goals: C.Goal[] = seed<C.Goal>([
  { id: 'goal-1', version: 1, title: 'Ship the résumé editor only when its evaluation says so', why: 'One invented employer costs more trust than ten good edits earn.', measure: 'A locked contract passes on the held-out set', target_on: on(24), status: 'active', impact: 3, evidence: [{ title: 'Edit-prompt v3 and v4', ref: '/artifacts?artifact=art-1' }] },
  { id: 'goal-2', version: 1, title: 'Debug small training loops without help', why: 'Interviews and real work both ask for it.', measure: 'Five unaided passes in Code Lab', target_on: on(45), status: 'active', impact: 3, evidence: [{ title: 'Centre the columns, unaided pass', ref: '/artifacts?artifact=art-2' }] },
  { id: 'goal-3', version: 1, title: 'Find an applied evaluation role', why: 'The next two years should be spent near real users.', measure: 'Three first interviews', target_on: null, status: 'active', impact: 2, evidence: [] },
]);
const project = (id: string, goal_id: string | null, title: string, patch: Partial<C.Project> = {}): C.Project => ({ id, version: 1, goal_id, title, status: 'active', paused_reason: null, revisit_on: null, open_tasks: 0, done_tasks: 0, ...patch });
const projects: C.Project[] = seed([
  project('proj-1', 'goal-1', 'Résumé editor evaluation'), project('proj-2', 'goal-2', 'Autograd and training loops'), project('proj-3', 'goal-3', 'Applications, winter round'),
  project('proj-4', 'goal-1', 'Second judge model', { status: 'paused', paused_reason: 'The first judge is not calibrated yet.', revisit_on: on(9) }), project('proj-5', null, 'Home office'),
]);
const task = (id: string, title: string, project_id: string | null, patch: Partial<C.Task> = {}): C.Task => ({
  id, version: 1, title, finish_condition: null, notes: '', status: 'open', blocked_reason: null, project_id, goal_id: projects.find((p) => p.id === project_id)?.goal_id ?? null, estimate_minutes: null, actual_minutes: 0, due_on: null, pinned: false, private: false,
  depends_on: [], source: null, completed_at: null, completion_evidence: null, is_demo: true, ...patch,
});
export const tasks: C.Task[] = seed([
  task('task-1', 'Label the 20 disputed résumé cases', 'proj-1', { finish_condition: 'All 20 cases have a verdict and a note', estimate_minutes: 75, due_on: on(1), notes: 'Start with the critical cases.' }),
  task('task-2', 'Retake "One step of gradient descent" without hints', 'proj-2', { finish_condition: 'An unaided pass is recorded in Forge', estimate_minutes: 45, source: { agent: 'forge', kind: 'exercise', external_id: 'ex-gd', href: '/forge/lab/ex-gd' } }),
  task('task-3', 'Rewrite the summary for the Halden Data application', 'proj-3', { finish_condition: 'Every claim in it links to evidence', estimate_minutes: 60, due_on: on(2) }),
  task('task-4', 'Answer the recruiter about the start date', 'proj-3', { finish_condition: 'The reply is sent by me and noted here', estimate_minutes: 15, due_on: on(-1), pinned: true, private: true }),
  task('task-5', 'Run edit-prompt v5 on the calibration split', 'proj-1', { finish_condition: 'The comparison shows a gate decision', estimate_minutes: 40, depends_on: ['task-1'] }),
  task('task-6', 'Write up what the paired interval means', 'proj-1', { finish_condition: 'One page that a colleague can follow', estimate_minutes: 90, due_on: on(4) }),
  task('task-7', 'Read the notes on gradient accumulation', 'proj-2', { finish_condition: 'I can say why the loss is divided' }),
  task('task-8', 'Get the salary range from Northwind', 'proj-3', { status: 'blocked', blocked_reason: 'Waiting for their reply', finish_condition: 'The range is written in the application', estimate_minutes: 10 }),
  task('task-9', 'Try the exporter with a two-page résumé', null, { status: 'inbox' }), task('task-10', 'Look at the desk lamp warranty', 'proj-5', { status: 'inbox', due_on: on(6) }),
  task('task-11', 'Lock the résumé contract', 'proj-1', { status: 'done', finish_condition: 'Revision 1 is locked', estimate_minutes: 30, actual_minutes: 50, completed_at: ago(3 * DAY), completion_evidence: 'Contract "Résumé edit is safe to send", revision 1' }),
  task('task-12', 'Centre the columns without hints', 'proj-2', { status: 'done', finish_condition: 'All tests pass', estimate_minutes: 30, actual_minutes: 25, completed_at: ago(2 * DAY), completion_evidence: 'Passed 4 of 4 tests' }),
]);
const commitment = (id: string, title: string, date: string, start: number, minutes: number, patch: Partial<C.Commitment> = {}): C.Commitment => ({ id, version: 1, title, start_at: at(date, start), end_at: at(date, start + minutes), private: false, note: '', project_id: null, ...patch });
const commitments: C.Commitment[] = seed([
  commitment('com-1', 'Call with Mira about labelling', today, 660, 30, { project_id: 'proj-1' }), commitment('com-2', 'Dentist', on(1), 600, 60, { private: true }), commitment('com-3', 'Study group', on(3), 1080, 90, { note: 'Bring the broadcasting question.' }),
]);
const span = (c: C.Commitment) => (new Date(c.end_at).getTime() - new Date(c.start_at).getTime()) / 60_000;
const dayOf = (t: string) => iso(new Date(t));
const minuteOf = (t: string) => { const d = new Date(t); return d.getHours() * 60 + d.getMinutes(); };
const capacity = (date: string) => (overrides.has(date) ? overrides.get(date)! : availability.weekly_minutes[KEYS[weekday(date)]!]);
const clashes = (c: C.Commitment) => commitments.filter((o) => o.id !== c.id && o.start_at < c.end_at && c.start_at < o.end_at).map(({ id, title, start_at, end_at }) => ({ id, title, start_at, end_at }));

export const plans: C.Plan[] = [];
/** What a proposal was based on, to notice that it is out of date. */
const basis = new Map<string, string>();
const fingerprint = (date: string) => JSON.stringify([tasks.map((t) => [t.id, t.version]), commitments.filter((c) => dayOf(c.start_at) === date).map((c) => [c.id, c.version])]);
const accepted = (date: string) => plans.find((p) => p.date === date && p.status === 'accepted') ?? null;
const proposed = (date: string) => plans.find((p) => p.date === date && p.status === 'proposed') ?? null;
const clock = (m: number) => `${pad(Math.floor(m / 60))}:${pad(m % 60)}`;
function overlaps(blocks: C.PlanBlock[]): C.Plan['conflicts'] {
  const timed = blocks.filter((b) => b.start_at && b.kind !== 'buffer').toSorted((a, b) => a.start_at!.localeCompare(b.start_at!));
  return timed.flatMap((a, i) => timed.slice(i + 1).filter((b) => new Date(b.start_at!).getTime() < new Date(a.start_at!).getTime() + a.minutes * 60_000).map((b) => ({ kind: 'overlap', text: `"${a.title}" and "${b.title}" overlap at ${clock(minuteOf(b.start_at!))}.`, refs: [a.id, b.id] })));
}
const totals = (blocks: C.PlanBlock[], cap: number | null) => {
  const scheduled = blocks.filter((b) => b.kind === 'task' || b.kind === 'break').reduce((n, b) => n + b.minutes, 0);
  const fixed = blocks.filter((b) => b.kind === 'commitment').reduce((n, b) => n + b.minutes, 0);
  return { scheduled_minutes: scheduled, overbooked_minutes: cap === null ? 0 : Math.max(0, scheduled + fixed - cap), conflicts: overlaps(blocks) };
};
const same = (a: C.PlanBlock, b: C.PlanBlock) => a.kind === b.kind && (a.task_id ? a.task_id === b.task_id : a.title === b.title);
const real = (b: C.PlanBlock) => b.kind === 'task' || b.kind === 'commitment';
const item = (b: C.PlanBlock): C.DiffItem => ({ block_id: b.id, task_id: b.task_id, title: b.title });
const slot = ({ start_at, minutes }: C.PlanBlock): C.Slot => ({ start_at, minutes });
function diff(before: C.Plan, after: C.PlanBlock[]): C.PlanDiff {
  const old = before.blocks.filter(real);
  const next = after.filter(real);
  const twin = (b: C.PlanBlock) => old.find((o) => same(o, b));
  return {
    base_plan_id: before.id, added: next.filter((b) => !twin(b)).map(item), removed: old.filter((o) => !next.some((b) => same(o, b))).map(item),
    moved: next.filter((b) => { const o = twin(b); return o && !b.locked && (o.start_at !== b.start_at || o.minutes !== b.minutes); }).map((b) => ({ ...item(b), from: slot(twin(b)!), to: slot(b) })), kept_locked: next.filter((b) => b.locked && twin(b)?.locked).map(item),
  };
}
const goalOf = (t: C.Task) => goals.find((g) => g.id === t.goal_id);
function propose(date: string, minutes?: number, { morning = false, fromNow = false } = {}): C.Plan {
  let cap = minutes ?? capacity(date);
  const before = accepted(date);
  const days = (t: C.Task) => (t.due_on ? Math.round((new Date(t.due_on).getTime() - new Date(date).getTime()) / 86_400_000) : 99);
  const waiting = (t: C.Task) => t.depends_on.filter((id) => tasks.find((x) => x.id === id)?.status !== 'done');
  const unblocks = (t: C.Task) => tasks.filter((x) => x.depends_on.includes(t.id) && x.status !== 'done').length;
  const score = (t: C.Task) => ({ pinned: t.pinned, impact: goalOf(t)?.impact ?? 1, urgency: days(t) < 0 ? 4 : days(t) <= 1 ? 3 : days(t) <= 3 ? 2 : days(t) <= 7 ? 1 : 0, unblocks: unblocks(t), effort: t.estimate_minutes ?? 60 });
  const open = tasks.filter((t) => t.status === 'open' && projects.find((p) => p.id === t.project_id)?.status !== 'paused');
  const ready = open.filter((t) => !waiting(t).length).toSorted((a, b) => { const x = score(a), y = score(b); return Number(y.pinned) - Number(x.pinned) || y.impact - x.impact || y.urgency - x.urgency || y.unblocks - x.unblocks || x.effort - y.effort || a.id.localeCompare(b.id); });
  const deferred: C.Plan['deferred'] = open.filter((t) => waiting(t).length).map((t) => ({ task_id: t.id, title: t.title, reason: `Waits for "${tasks.find((x) => x.id === waiting(t)[0])!.title}"` }));
  const assumptions: string[] = [];
  const chosen: C.Task[] = [];
  const blocks: C.PlanBlock[] = [];
  let buffer = 0;
  if (cap === null) {
    chosen.push(...ready.slice(0, 3));
    deferred.push(...ready.slice(3).map((t) => ({ task_id: t.id, title: t.title, reason: 'Available time is unknown, so only three outcomes are listed' })));
    blocks.push(...chosen.map((t) => ({ id: uid('blk'), kind: 'task' as const, task_id: t.id, title: t.title, start_at: null, minutes: t.estimate_minutes ?? 60, locked: false })));
    assumptions.push('Available time for this day is not set, so nothing has a start time.');
  } else {
    const fixed = commitments.filter((c) => dayOf(c.start_at) === date);
    const committed = fixed.reduce((n, c) => n + span(c), 0);
    const locked = (before?.blocks ?? []).filter((b) => b.locked && b.kind === 'task' && tasks.find((t) => t.id === b.task_id)?.status === 'open');
    const [h, m] = (availability.day_start ?? '00:00').split(':').map(Number);
    let begin = h! * 60 + m!;
    let fresh: number | null = null;
    if (fromNow) {
      // Like `extra` in planner.py: commitments and kept blocks do not use up the new minutes.
      begin = Math.ceil(minuteOf(new Date().toISOString()) / 5) * 5;
      const ahead = [...fixed.map((c) => [minuteOf(c.start_at), span(c)] as const), ...locked.filter((b) => b.start_at).map((b) => [minuteOf(b.start_at!), b.minutes] as const)].reduce((n, [s, size]) => n + Math.max(0, s + size - Math.max(s, begin)), 0);
      fresh = Math.max(0, Math.min(cap, 1440 - begin - ahead));
      cap = committed + locked.reduce((n, b) => n + b.minutes, 0) + fresh;
      assumptions.push(`Planned from ${clock(begin)} with ${fresh} minutes for work`);
    } else if (date === today && !morning) {
      // Like `remaining` in planner.py: the working window is day start plus available time, and only what is left of it counts.
      const here = Math.ceil(minuteOf(new Date().toISOString()) / 5) * 5;
      const past = [...fixed.map((c) => [minuteOf(c.start_at), span(c)] as const), ...locked.map((b) => [minuteOf(b.start_at!), b.minutes] as const)];
      const stop = !availability.day_start || past.some(([s, n]) => s + n > begin + cap!) ? 1440 : Math.min(1440, begin + cap);
      const from = Math.max(begin, here);
      const room = Math.min(cap, past.reduce((n, [s, size]) => n + Math.max(0, Math.min(s + size, from) - s), 0) + Math.max(0, stop - from));
      if (from > begin && room < cap) assumptions.push(`Planned from ${clock(from)}: the day has room for ${room} of ${cap} minutes`);
      begin = from;
      cap = room;
    }
    buffer = fresh === null ? Math.round((Math.max(0, cap - committed) * availability.buffer_percent) / 100 / 5) * 5 : Math.floor((fresh * availability.buffer_percent) / 100);
    let left = cap - committed - buffer - locked.reduce((n, b) => n + b.minutes, 0);
    blocks.push(...fixed.map((c) => ({ id: uid('blk'), kind: 'commitment' as const, task_id: null, title: c.title, start_at: c.start_at, minutes: span(c), locked: true })), ...locked.map((b) => ({ ...b, id: uid('blk') })));
    const timed = availability.day_start !== null || fresh !== null;
    if (!timed) assumptions.push('No day start is set, so tasks have no start times');
    const free = (start: number, size: number) => blocks.every((b) => { if (!b.start_at) return true; const s = minuteOf(b.start_at); return start + size <= s || s + b.minutes <= start; });
    const place = (size: number) => { let s = begin; while (!free(s, size)) s += 5; return s; };
    for (const t of ready) {
      if (locked.some((b) => b.task_id === t.id)) { chosen.push(t); continue; }
      const need = t.estimate_minutes ?? 60;
      if (need > left) { deferred.push({ task_id: t.id, title: t.title, reason: left <= 0 ? 'No time left on this day' : `Needs ${need} min, ${left} min left` }); continue; }
      left -= need;
      chosen.push(t);
      blocks.push({ id: uid('blk'), kind: 'task', task_id: t.id, title: t.title, start_at: timed ? at(date, place(need)) : null, minutes: need, locked: false });
    }
    if (buffer) { const end = Math.max(begin, ...blocks.filter((b) => b.start_at).map((b) => minuteOf(b.start_at!) + b.minutes)); blocks.push({ id: uid('blk'), kind: 'buffer', task_id: null, title: 'Buffer', start_at: timed ? at(date, end) : null, minutes: buffer, locked: false }); }
    blocks.sort((a, b) => (a.start_at && b.start_at ? a.start_at.localeCompare(b.start_at) : Number(!a.start_at) - Number(!b.start_at)));
  }
  for (const t of chosen) if (t.estimate_minutes === null) assumptions.push(`"${t.title}" has no estimate; 60 minutes are assumed.`);
  const why = (t: C.Task) => [t.pinned ? 'You pinned it' : '', days(t) < 0 ? 'it is overdue' : days(t) === 0 ? 'it is due today' : days(t) === 1 ? 'it is due the next day' : days(t) < 8 ? `it is due in ${days(t)} days` : '', unblocks(t) ? `it unblocks ${unblocks(t)} other task${unblocks(t) > 1 ? 's' : ''}` : '', goalOf(t) ? `it serves "${goalOf(t)!.title}"` : ''].filter(Boolean).slice(0, 2).join(', and ').replace(/^i/, 'I');
  const plan: C.Plan = {
    id: uid('plan'), version: 1, date, number: plans.filter((p) => p.date === date).length + 1, status: 'proposed', capacity_minutes: cap, rough: cap === null, buffer_minutes: buffer, ...totals(blocks, cap),
    top_outcomes: chosen.slice(0, 3).map((t) => ({ task_id: t.id, title: t.title, finish_condition: t.finish_condition, minutes: t.estimate_minutes ?? 60, why: why(t) || 'It is the next open task', next_action: t.notes || `Start with: ${t.finish_condition}`, components: score(t) })),
    blocks, deferred, assumptions, suggested_handoffs: chosen.some((t) => t.id === 'task-3') ? [{ to: 'vector', intent: 'Check each claim in the summary against confirmed evidence', reason: 'The task asks for evidence that Vector holds.' }] : [], diff: before ? diff(before, blocks) : null,
  };
  for (const p of plans) if (p.date === date && p.status === 'proposed') p.status = 'discarded';
  plans.unshift(plan);
  basis.set(plan.id, fingerprint(date));
  return plan;
}
function accept(plan: C.Plan) {
  if (plan.status !== 'proposed') throw new Fail(409, 'invalid_state', `This plan is already ${plan.status}.`);
  if (basis.get(plan.id) !== fingerprint(plan.date)) throw new Fail(409, 'plan_stale', 'Tasks or commitments changed after this plan was proposed. Propose it again.');
  for (const p of plans) if (p.date === plan.date && p.status === 'accepted') p.status = 'superseded';
  return Object.assign(plan, { status: 'accepted', version: plan.version + 1 });
}
// The day starts with a plan from before the recruiter wrote, so a replan has something to change.
if (!fresh) {
  const late = tasks.splice(3, 1)[0]!;
  const first = accept(propose(today, undefined, { morning: true }));
  const lock = first.blocks.find((b) => b.task_id === 'task-2');
  if (lock) { lock.locked = true; }
  tasks.splice(3, 0, late);
}

const decisions: C.Decision[] = seed<C.Decision>([
  { id: 'dec-1', version: 1, title: 'Judge résumé edits with rules first, a model second', context: 'The judge model agreed with me on 14 of 20 cases. Rules caught every invented employer.', options: [{ title: 'Rules first', pros: 'Cheap, repeatable, catches the critical failures', cons: 'Misses awkward wording' }, { title: 'Model only', pros: 'Sees tone', cons: 'Not calibrated, and it changes with the model' }], choice: 'Rules first', criteria: ['Never lets an invented employer through', 'I can explain each verdict'], evidence: [{ title: 'Edit-prompt v3 and v4', ref: '/artifacts?artifact=art-1' }], reversibility: 'easy', decided_on: on(-18), revisit_on: on(-1), outcome: null, outcome_at: null },
  { id: 'dec-2', version: 2, title: 'Stop applying to roles without evaluation work', context: 'Half of the applications went to roles I would not take.', options: [{ title: 'Narrow the search', pros: 'More time for each application', cons: 'Fewer chances' }], choice: 'Narrow the search', criteria: ['Hours per serious application'], evidence: [], reversibility: 'easy', decided_on: on(-40), revisit_on: null, outcome: 'Fewer applications, and both replies came from the narrow list. I would do it again.', outcome_at: ago(6 * DAY) },
]);
const reviews: C.Review[] = seed<C.Review>([{
  id: 'rev-1', version: 3, week_start: shift(monday(today), -7), status: 'final', facts: { planned: 9, completed: 6, carried: 3, estimated_minutes: 540, actual_minutes: 655, commitments_met: 3, commitments_total: 4, by_goal: [{ goal_id: 'goal-1', title: goals[0]?.title ?? '', completed: 4, evidence: [{ title: 'Lock the résumé contract: revision 1', ref: 'task:task-11' }] }, { goal_id: 'goal-2', title: goals[1]?.title ?? '', completed: 2, evidence: [{ title: 'Centre the columns without hints: passed 4 of 4 tests', ref: 'task:task-12' }] }] },
  achievement: 'The résumé contract is locked before anyone saw a result.', improvement: 'Estimate labelling at twice my first guess.', stop_doing: 'Opening new projects on Fridays.', notes: '',
}]);
if (!fresh) core.handoffs.push(
  { id: 'hand-h1', from: 'vector', to: 'helm', intent: 'Follow up on the Halden Data application', note: 'Marked applied by the owner 8 days ago. No answer is recorded.', expected_output: 'One task with a date', artifact_ids: [], status: 'accepted', created_at: ago(2 * DAY), approval_id: null, parent_run_id: null, hop_count: 1 },
  { id: 'hand-h2', from: 'lens', to: 'forge', intent: 'Practise reading paired intervals', note: '', expected_output: 'One exercise', artifact_ids: ['art-1'], status: 'completed', created_at: ago(6 * DAY), approval_id: null, parent_run_id: null, hop_count: 1 },
);

export const summary = ({ id, title, status, finish_condition, estimate_minutes, due_on, project_id, pinned, private: hidden, is_demo }: C.Task): C.TaskSummary => ({ id, title, status, finish_condition, estimate_minutes, due_on, project_id, pinned, private: hidden, is_demo });
const active = (t: C.Task) => t.status === 'open' || t.status === 'blocked' || t.status === 'inbox';
const counted = (p: C.Project): C.Project => ({ ...p, open_tasks: tasks.filter((t) => t.project_id === p.id && active(t)).length, done_tasks: tasks.filter((t) => t.project_id === p.id && t.status === 'done').length });
const bump = <R extends { version: number }>(record: R, body: Record<string, unknown>): R => {
  if (body.version !== record.version) throw new Fail(409, 'version_conflict', 'This was changed somewhere else. Load the latest version and try again.');
  return Object.assign(record, body, { version: record.version + 1 });
};
const ready = (t: { status?: unknown; finish_condition?: unknown }) => { if (t.status === 'open' && !t.finish_condition) throw new Fail(422, 'validation_error', 'An open task needs a finish condition.'); };
const reaches = (from: string, to: string): boolean => from === to || (tasks.find((t) => t.id === from)?.depends_on ?? []).some((id) => reaches(id, to));
const facts = (start: string): C.Review['facts'] => {
  const end = shift(start, 7);
  const done = tasks.filter((t) => t.completed_at && dayOf(t.completed_at) >= start && dayOf(t.completed_at) < end);
  const planned = new Set(plans.filter((p) => p.status === 'accepted' && p.date >= start && p.date < end).flatMap((p) => p.blocks.flatMap((b) => b.task_id ?? [])));
  const due = tasks.filter((t) => t.status !== 'dropped' && t.due_on && t.due_on >= start && t.due_on < end);
  return {
    planned: planned.size, completed: done.length, carried: [...planned].filter((id) => !done.some((t) => t.id === id)).length, estimated_minutes: done.reduce((n, t) => n + (t.estimate_minutes ?? 0), 0), actual_minutes: done.reduce((n, t) => n + t.actual_minutes, 0),
    commitments_met: due.filter((t) => t.completed_at && dayOf(t.completed_at) <= t.due_on!).length, commitments_total: due.length, by_goal: goals.filter((g) => done.some((t) => t.goal_id === g.id)).map((g) => { const own = done.filter((t) => t.goal_id === g.id); return { goal_id: g.id, title: g.title, completed: own.length, evidence: own.map((t) => ({ title: `${t.title}: ${t.completion_evidence ?? ''}`, ref: `task:${t.id}` })) }; }),
  };
};
/** One line of text to one proposal. Only enough grammar to show every state of the screen. */
function parse(line: string): C.Proposal {
  let title = line.trim().replace(/^[-*]\s*/, '');
  const take = (pattern: RegExp) => { const m = pattern.exec(title); if (m) title = title.replace(m[0], ' ').replaceAll(/\s+/g, ' ').trim(); return m; };
  const size = take(/\b(\d+)\s*(min|m|h|hours?)\b/i);
  const vague = take(/\b(?:by |on )?(next \w+day|\d{1,2}\/\d{1,2})\b/i);
  const clear = vague ? null : take(/\b(?:by |on )?(today|tomorrow|\d{4}-\d{2}-\d{2})\b/i);
  const word = clear?.[1]?.toLowerCase();
  const tag = take(/#(\w+)/);
  return {
    title, project_id: tag ? (projects.find((p) => p.title.toLowerCase().includes(tag[1]!.toLowerCase()))?.id ?? null) : null, due_on: word === 'today' ? today : word === 'tomorrow' ? on(1) : (word ?? null), due_ambiguous: Boolean(vague), due_text: vague?.[1] ?? clear?.[1] ?? null,
    estimate_minutes: size ? Number(size[1]) * (size[2]!.toLowerCase().startsWith('h') ? 60 : 1) : null, confidence: vague ? 'low' : 'high', duplicate_of: tasks.find((t) => active(t) && t.title.toLowerCase() === title.toLowerCase())?.id ?? null,
  };
}
/** What the search box can find. */
export const hits = (): T.SearchHit[] => [
  ...tasks.map((t) => ({ kind: 'task', id: t.id, title: t.title, snippet: t.finish_condition ?? '', agent: 'helm' as const, href: `/helm/inbox?task=${t.id}` })),
  ...decisions.map((d) => ({ kind: 'decision', id: d.id, title: d.title, snippet: d.choice, agent: 'helm' as const, href: `/helm/decisions/${d.id}` })),
];
const now = () => new Date().toISOString();
const from = (id: string) => tasks.find((t) => t.source?.external_id === `handoff:${id}`);
export function register(route: On) {
  route('GET', '/chief/today', () => ({
    date: today, availability: { minutes: capacity(today), overridden: overrides.has(today), weekly: availability }, plan: accepted(today), proposed: proposed(today),
    overdue: tasks.filter((t) => active(t) && t.due_on && t.due_on < today).map(summary), due_today: tasks.filter((t) => active(t) && t.due_on === today).map(summary),
    follow_ups: tasks.filter((t) => active(t) && t.source?.kind === 'handoff').map((t) => ({ title: t.title, due_on: t.due_on, href: `/helm/inbox?task=${t.id}`, agent: t.source!.agent })), pending_handoffs: core.handoffs.filter((h) => h.to === 'helm' && (h.status === 'accepted' || h.status === 'needs_approval') && !tasks.some((t) => t.source?.external_id === `handoff:${h.id}`)).length,
    first_run: !goals.length && !tasks.length && Object.values(availability.weekly_minutes).every((v) => v === null),
  }) satisfies C.Today);
  route('GET', '/chief/availability', () => availability);
  route('PUT', '/chief/availability', ({ body }) => bump(availability, body));
  route('PUT', '/chief/availability/:date', ({ params, body }) => { overrides.set(params[0]!, body.minutes as number | null); return { date: params[0], minutes: body.minutes, overridden: true }; });
  route('DELETE', '/chief/availability/:date', ({ params }) => { overrides.delete(params[0]!); return null; });
  route('GET', '/chief/goals', () => page(goals));
  route('POST', '/chief/goals', ({ body }) => { const g = { id: uid('goal'), version: 1, title: '', why: '', measure: '', target_on: null, status: 'active', impact: 2, evidence: [], ...body } as C.Goal; goals.push(g); return g; });
  route('PATCH', '/chief/goals/:id', ({ params, body }) => bump(find(goals, params[0], 'goal'), body));
  route('GET', '/chief/projects', () => page(projects.map(counted)));
  route('POST', '/chief/projects', ({ body }) => { const p = project(uid('proj'), null, '', body); projects.push(p); return p; });
  route('PATCH', '/chief/projects/:id', ({ params, body }) => counted(bump(find(projects, params[0], 'project'), body)));
  route('POST', '/chief/projects/:id/pause', ({ params, body }) => {
    const p = find(projects, params[0], 'project');
    Object.assign(p, { status: 'paused', paused_reason: body.reason, revisit_on: body.revisit_on ?? null, version: p.version + 1 });
    return { ...counted(p), affected_commitments: commitments.filter((c) => c.project_id === p.id), affected_tasks: tasks.filter((t) => t.project_id === p.id && t.status === 'open' && t.due_on).map(summary) };
  });
  route('POST', '/chief/projects/:id/resume', ({ params }) => { const p = find(projects, params[0], 'project'); return counted(Object.assign(p, { status: 'active', paused_reason: null, revisit_on: null, version: p.version + 1 })); });
  route('POST', '/chief/capture', ({ body }) => ({ items: String(body.text).split('\n').filter((l) => l.trim()).map(parse) }));
  route('GET', '/chief/tasks', ({ search }) => page(tasks.filter((t) => (!search.get('status') || t.status === search.get('status')) && (!search.get('project_id') || t.project_id === search.get('project_id')) && t.title.toLowerCase().includes((search.get('q') ?? '').toLowerCase()))));
  route('POST', '/chief/tasks', ({ body }) => { const t = task(uid('task'), '', null, { status: 'inbox', is_demo: false, ...body }); ready(t); t.goal_id ??= projects.find((p) => p.id === t.project_id)?.goal_id ?? null; tasks.push(t); return t; });
  route('GET', '/chief/tasks/:id', ({ params }) => find(tasks, params[0], 'task'));
  route('PATCH', '/chief/tasks/:id', ({ params, body }) => {
    const t = find(tasks, params[0], 'task');
    ready({ ...t, ...body });
    if ((body.depends_on as string[] | undefined)?.some((id) => reaches(id, t.id))) throw new Fail(409, 'dependency_cycle', 'These tasks would wait for each other.');
    return bump(t, body);
  });
  route('DELETE', '/chief/tasks/:id', ({ params }) => { tasks.splice(tasks.indexOf(find(tasks, params[0], 'task')), 1); return null; });
  route('POST', '/chief/tasks/:id/complete', ({ params, body }) => { const t = find(tasks, params[0], 'task'); return Object.assign(t, { status: 'done', completed_at: now(), completion_evidence: body.evidence, actual_minutes: t.actual_minutes + Number(body.minutes ?? 0), version: t.version + 1 }); });
  route('POST', '/chief/tasks/:id/reopen', ({ params }) => { const t = find(tasks, params[0], 'task'); return Object.assign(t, { status: t.finish_condition ? 'open' : 'inbox', completed_at: null, completion_evidence: null, version: t.version + 1 }); });
  route('POST', '/chief/tasks/:id/split', ({ params, body }) => { const t = find(tasks, params[0], 'task'); const parts = (body.titles as string[]).map((title) => task(uid('task'), title, t.project_id, { status: 'inbox', due_on: t.due_on, is_demo: t.is_demo, private: t.private, depends_on: [...t.depends_on] })); for (const x of tasks) if (x.depends_on.includes(t.id)) x.depends_on = [...x.depends_on.filter((id) => id !== t.id), ...parts.map((n) => n.id)]; tasks.push(...parts); Object.assign(t, { status: 'dropped', version: t.version + 1 }); return page(parts); });
  route('POST', '/chief/tasks/:id/time', ({ params, body }) => { const t = find(tasks, params[0], 'task'); return Object.assign(t, { actual_minutes: t.actual_minutes + Number(body.minutes), version: t.version + 1 }); });
  route('GET', '/chief/commitments', ({ search }) => page(commitments.filter((c) => (!search.get('from') || dayOf(c.start_at) >= search.get('from')!) && (!search.get('to') || dayOf(c.start_at) <= search.get('to')!)).toSorted((a, b) => a.start_at.localeCompare(b.start_at))));
  route('POST', '/chief/commitments', ({ body }) => { const c = { id: uid('com'), version: 1, private: false, note: '', project_id: null, ...body } as C.Commitment; commitments.push(c); return { ...c, conflicts: clashes(c) }; });
  route('PATCH', '/chief/commitments/:id', ({ params, body }) => { const c = bump(find(commitments, params[0], 'commitment'), body); return { ...c, conflicts: clashes(c) }; });
  route('DELETE', '/chief/commitments/:id', ({ params }) => { commitments.splice(commitments.indexOf(find(commitments, params[0], 'commitment')), 1); return null; });
  route('POST', '/chief/plans/propose', ({ body }) => {
    if (body.from_now && (body.date !== today || !body.minutes)) throw new Fail(422, 'invalid', 'Time from now on needs minutes, and only today has it');
    return propose(String(body.date), body.minutes as number | undefined, { fromNow: Boolean(body.from_now) });
  });
  route('POST', '/chief/plans/:id/accept', ({ params }) => accept(find(plans, params[0], 'plan')));
  route('POST', '/chief/plans/:id/discard', ({ params }) => { const p = find(plans, params[0], 'plan'); if (p.status !== 'proposed') throw new Fail(409, 'invalid_state', `This plan is already ${p.status}.`); return Object.assign(p, { status: 'discarded', version: p.version + 1 }); });
  route('PATCH', '/chief/plans/:id', ({ params, body }) => {
    const p = find(plans, params[0], 'plan');
    if (p.status !== 'proposed' && p.status !== 'accepted') throw new Fail(409, 'invalid_state', `This plan is already ${p.status}.`);
    const changes = body.blocks as C.BlockPatch[];
    for (const c of changes) find(p.blocks, c.id, 'block');
    const next = p.blocks.map((b, i) => { const { position = i, ...change } = changes.find((c) => c.id === b.id) ?? { id: b.id }; return { block: { ...b, ...change }, position }; })
      .toSorted((a, b) => (a.block.start_at && b.block.start_at ? a.block.start_at.localeCompare(b.block.start_at) : a.position - b.position)).map((x) => x.block);
    return Object.assign(bump(p, { version: body.version }), { blocks: next }, totals(next, p.capacity_minutes));
  });
  route('GET', '/chief/plans', ({ search }) => page(plans.filter((p) => p.date === search.get('date'))));
  route('GET', '/chief/plans/:id', ({ params }) => find(plans, params[0], 'plan'));
  route('GET', '/chief/week', ({ search }) => ({
    days: Array.from({ length: 7 }, (_, i) => shift(search.get('start')!, i)).map((date): C.WeekDay => {
      const plan = accepted(date);
      const committed = commitments.filter((c) => dayOf(c.start_at) === date).reduce((n, c) => n + span(c), 0);
      const cap = capacity(date);
      return { date, capacity_minutes: cap, scheduled_minutes: plan?.scheduled_minutes ?? 0, committed_minutes: committed, overbooked_minutes: cap === null ? 0 : Math.max(0, committed + (plan?.scheduled_minutes ?? 0) - cap), plan_id: plan?.id ?? null, due: tasks.filter((t) => active(t) && t.due_on === date).map(summary) };
    }),
  }));
  route('GET', '/chief/reviews', () => page(reviews));
  route('POST', '/chief/reviews', ({ body }) => { const start = String(body.week_start); const old = reviews.find((r) => r.week_start === start); if (old) return old; const r: C.Review = { id: uid('rev'), version: 1, week_start: start, status: 'draft', facts: facts(start), achievement: null, improvement: null, stop_doing: null, notes: '' }; reviews.unshift(r); return r; });
  route('PATCH', '/chief/reviews/:id', ({ params, body }) => { const r = find(reviews, params[0], 'review'); if (r.status === 'final') throw new Fail(409, 'invalid_state', 'This review is final.'); return bump(r, body); });
  route('POST', '/chief/reviews/:id/finalize', ({ params }) => { const r = find(reviews, params[0], 'review'); return Object.assign(r, { status: 'final', version: r.version + 1 }); });
  route('GET', '/chief/decisions', () => page(decisions));
  route('POST', '/chief/decisions', ({ body }) => { const d = { context: '', options: [], choice: '', criteria: [], evidence: [], reversibility: 'easy', decided_on: today, revisit_on: null, ...body, id: uid('dec'), version: 1, outcome: null, outcome_at: null } as unknown as C.Decision; decisions.unshift(d); return d; });
  route('PATCH', '/chief/decisions/:id', ({ params, body }) => { const d = find(decisions, params[0], 'decision'); if (d.outcome) throw new Fail(409, 'invalid_state', 'A decision with an outcome is not edited any more.'); return bump(d, body); });
  route('POST', '/chief/decisions/:id/outcome', ({ params, body }) => { const d = find(decisions, params[0], 'decision'); return Object.assign(d, { outcome: body.outcome, outcome_at: now(), version: d.version + 1 }); });
  route('GET', '/chief/handoffs', () => page(core.handoffs.map((h): C.BoardHandoff => ({ ...h, title: h.intent, run: core.runs.find((r) => r.id === h.parent_run_id) ?? null, href: h.artifact_ids[0] ? `/artifacts?artifact=${h.artifact_ids[0]}` : '/activity', task_id: from(h.id)?.id ?? null }))));
  route('POST', '/chief/handoffs/:id/task', ({ params, body }) => {
    const h = find(core.handoffs, params[0], 'handoff');
    if (h.to !== 'helm' || h.status !== 'accepted') throw new Fail(409, 'invalid_state', 'Only an accepted handoff to Helm can become a task.');
    const old = from(h.id);
    if (old) return old;
    const t = task(uid('task'), String(body.title), null, { finish_condition: String(body.finish_condition), due_on: (body.due_on as string | undefined) ?? null, is_demo: false, source: { agent: h.from, kind: 'handoff', external_id: `handoff:${h.id}`, href: '/helm/handoffs' } });
    tasks.push(t);
    return t;
  });
}
