import axe from 'axe-core';
import { cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Plan } from '@/api/chief';
import { setTransport, type WireRequest } from '@/api/client';
import { addDays, clockOf, length, mondayOf, mostFor, nextWorkday, parseLength, RefLink, toUtc, zoned } from '@/features/chief/shared';
import { layLanes } from '@/features/chief/timeline';
import { plans, tasks, today } from '@/fixtures/chief';
import { fixtureTransport } from '@/fixtures/server';
import { renderAlone, renderApp } from './render';

const sent: WireRequest[] = [];
// Plans look at the clock. These tests run at 08:00, before the first block.
beforeAll(() => { vi.useFakeTimers({ toFake: ['Date'] }); vi.setSystemTime(new Date(new Date().setHours(8, 0, 0, 0))); });
afterAll(() => { vi.useRealTimers(); });
beforeAll(() => setTransport((req) => { sent.push(req); return fixtureTransport(req); }));
afterAll(() => setTransport(null));
beforeEach(() => { sent.length = 0; });
const writes = (method: string, path: RegExp) => sent.filter((r) => r.method === method && path.test(r.path));
const current = () => plans.find((p) => p.date === today && p.status === 'accepted')!;
const blockOf = (plan: Plan, task: string) => plan.blocks.find((b) => b.task_id === task)!;

const block = (id: string, minutes: number) => ({ id, kind: 'task' as const, task_id: id, title: id, start_at: 'x', minutes, locked: false });
describe('time and lengths', () => {
  it('reads lengths, and keeps unknown apart from zero', () => {
    expect(['90', '1:30', '1.5h', '1 h 30 min', '45 min', '2h', '0', '', 'soon', '-5'].map(parseLength)).toEqual([90, 90, 90, 90, 45, 120, 0, null, undefined, undefined]);
    expect([length(null), length(0), length(60), length(135)]).toEqual(['unknown', '0 min', '1 h', '2 h 15 min']);
  });
  it('knows the longest task that fits beside the buffer', () => {
    expect([mostFor([60, null, 0], 20), mostFor([null, undefined], 20), mostFor([125, 60], 20)]).toEqual([48, 0, 100]);
  });
  it('names the next day that can hold a plan', () => {
    const week = { mon: 60, tue: null, wed: 60, thu: 60, fri: 60, sat: 0, sun: 0 };
    // 8 January 2027 is a Friday. A day without a set time still takes a rough plan, a day of no work does not.
    expect([nextWorkday(week, '2027-01-08'), nextWorkday(week, '2027-01-04'), nextWorkday({ ...week, mon: 0, tue: 0, wed: 0, thu: 0, fri: 0 }, '2027-01-08')])
      .toEqual([{ date: '2027-01-11', name: 'Monday' }, { date: '2027-01-05', name: 'tomorrow' }, { date: '2027-01-09', name: 'tomorrow' }]);
  });
  it('uses the owner\'s zone, also on days with a clock change', () => {
    expect(zoned('2026-12-31T20:00:00Z', 'Asia/Kolkata')).toEqual({ date: '2027-01-01', minutes: 90 });
    expect(toUtc('2026-06-01', 540, 'Asia/Kolkata')).toBe('2026-06-01T03:30:00.000Z');
    expect(toUtc('2026-03-29', 60, 'Europe/Berlin')).toBe('2026-03-29T00:00:00.000Z');
    expect(toUtc('2026-03-29', 240, 'Europe/Berlin')).toBe('2026-03-29T02:00:00.000Z');
    expect(toUtc('2026-10-25', 240, 'Europe/Berlin')).toBe('2026-10-25T03:00:00.000Z');
    expect([mondayOf('2026-12-31'), mondayOf('2027-01-03'), addDays('2026-12-31', 1)]).toEqual(['2026-12-28', '2026-12-28', '2027-01-01']);
  });
  it('puts overlapping blocks side by side and leaves others at full width', () => {
    expect(layLanes([{ block: block('a', 60), start: 540 }, { block: block('b', 60), start: 570 }, { block: block('c', 30), start: 630 }]).map((p) => [p.block.id, p.lane, p.lanes])).toEqual([['a', 0, 2], ['b', 1, 2], ['c', 0, 1]]);
  });
});

describe('schedule', () => {
  it('moves a block with the arrow keys, saves a burst once, and undoes it', async () => {
    const user = userEvent.setup();
    renderApp('/helm/today');
    const block = await screen.findByRole('button', { name: /^Write up what the paired interval means/ , description: /Arrow up/ });
    const before = blockOf(current(), 'task-6').start_at!;
    block.focus();
    await user.keyboard('{ArrowDown}{ArrowDown}');
    const moved = new Date(Date.parse(before) + 30 * 60_000).toISOString();
    expect(block).toHaveTextContent(clockOf(moved, Intl.DateTimeFormat().resolvedOptions().timeZone));
    await waitFor(() => expect(blockOf(current(), 'task-6').start_at).toBe(moved));
    expect(writes('PATCH', /plans/)).toHaveLength(1);
    await user.click(await screen.findByRole('button', { name: 'Undo the last move' }));
    await waitFor(() => expect(blockOf(current(), 'task-6').start_at).toBe(before));
  });
  it('does not move a locked block', async () => {
    const user = userEvent.setup();
    renderApp('/helm/today');
    const block = await screen.findByRole('button', { name: /^Retake .*locked/ });
    block.focus();
    await user.keyboard('{ArrowDown}');
    expect(await screen.findByText(/is locked. Press L to unlock it/)).toBeInTheDocument();
    await new Promise((r) => setTimeout(r, 700));
    expect(writes('PATCH', /plans/)).toHaveLength(0);
  });
  it('drags a block in steps of 15 minutes', async () => {
    renderApp('/helm/today');
    const block = await screen.findByRole('button', { name: /^Write up what the paired interval means/, description: /Arrow up/ });
    block.setPointerCapture = () => {};
    const before = Date.parse(blockOf(current(), 'task-6').start_at!);
    fireEvent.pointerDown(block, { button: 0, clientY: 100, pointerId: 1 });
    fireEvent.pointerMove(block, { clientY: 100 + 60, pointerId: 1 });
    fireEvent.pointerUp(block, { clientY: 160, pointerId: 1 });
    await waitFor(() => expect(Date.parse(blockOf(current(), 'task-6').start_at!) - before).toBe(45 * 60_000));
  });
  it('shows a conflict and the latest plan when somebody else changed it', async () => {
    const user = userEvent.setup();
    renderApp('/helm/today');
    const block = await screen.findByRole('button', { name: /^Write up what the paired interval means/, description: /Arrow up/ });
    const plan = current();
    const before = blockOf(plan, 'task-6').start_at;
    plan.version += 1;
    block.focus();
    await user.keyboard('{ArrowDown}');
    expect(await screen.findByText(/The change was not saved/)).toBeVisible();
    expect(screen.getByRole('alert')).toHaveTextContent('changed somewhere else');
    expect(blockOf(plan, 'task-6').start_at).toBe(before);
    await user.keyboard('{ArrowUp}');
    await waitFor(() => expect(blockOf(plan, 'task-6').start_at).not.toBe(before));
  });
});

describe('capacity', () => {
  it('does not ask for a replan because part of today is already over', async () => {
    const plan = current();
    const before = plan.capacity_minutes;
    plan.capacity_minutes = 250;
    renderApp('/helm/today');
    expect(await screen.findByText(/counts on 4 h 10 min in all, including time already used/)).toBeVisible();
    expect(screen.queryByText(/Replan to use the new time/)).toBeNull();
    expect(screen.queryByText(/ free$/)).toBeNull();
    plan.capacity_minutes = before;
  });
});

describe('replan', () => {
  it('shows before and after, keeps the locked block, and changes nothing until accepted', async () => {
    const user = userEvent.setup();
    const old = current();
    const locked = { ...blockOf(old, 'task-2') };
    renderApp('/helm/today');
    await user.click(await screen.findByRole('button', { name: 'Replan' }));
    const dialog = await screen.findByRole('dialog', { name: /^Replan/ });
    await user.click(within(dialog).getByRole('button', { name: 'Propose a plan' }));
    expect(await within(dialog).findByRole('heading', { name: 'Now' })).toBeVisible();
    expect(within(dialog).getByRole('heading', { name: 'Proposed' })).toBeVisible();
    const changes = within(dialog).getByRole('heading', { name: 'What changes' }).parentElement!;
    expect(within(changes).getByText(/Answer the recruiter/).closest('li')).toHaveTextContent(/^New/);
    expect(within(changes).getByText(/^Retake/).closest('li')).toHaveTextContent(/^Kept/);
    expect(current()).toBe(old);

    await user.click(within(dialog).getByRole('button', { name: 'Keep the current plan' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(current()).toBe(old);

    await user.click(await screen.findByRole('button', { name: 'Replan' }));
    await user.click(await screen.findByRole('button', { name: 'Propose a plan' }));
    await user.click(await screen.findByRole('button', { name: 'Accept this plan' }));
    await waitFor(() => expect(current()).not.toBe(old));
    expect(old.status).toBe('superseded');
    expect(blockOf(current(), 'task-2')).toMatchObject({ start_at: locked.start_at, minutes: locked.minutes, locked: true });
  });
  it('refuses a stale proposal and offers a new one', async () => {
    const user = userEvent.setup();
    const old = current();
    renderApp('/helm/today?plan=1');
    await user.click(await screen.findByRole('button', { name: 'Propose a plan' }));
    const accept = await screen.findByRole('button', { name: 'Accept this plan' });
    tasks.find((t) => t.id === 'task-1')!.version += 1;
    await user.click(accept);
    expect(await screen.findByText(/changed after this was proposed, so it was not accepted/)).toBeVisible();
    expect(current()).toBe(old);
    await user.click(screen.getByRole('button', { name: 'Propose again' }));
    await waitFor(() => { expect(screen.queryByText(/was not accepted/)).toBeNull(); expect(screen.getByRole('button', { name: 'Accept this plan' })).not.toHaveAttribute('aria-disabled'); });
    await user.click(screen.getByRole('button', { name: 'Accept this plan' }));
    await waitFor(() => expect(current()).not.toBe(old));
  });
  it('explains a day on which nothing fits, instead of an empty schedule', async () => {
    const date = addDays(mondayOf(today), 14);
    plans.push({ ...current(), id: 'plan-full', date, status: 'accepted', blocks: [], top_outcomes: [], deferred: [{ task_id: 'task-1', title: 'Label', reason: 'No time left on this day' }] });
    renderApp(`/helm/today?date=${date}`);
    expect(await screen.findByText(/No open task fits the time that is left/)).toBeVisible();
    expect(screen.getByText('No time left on this day')).toBeVisible();
    expect(screen.queryByRole('heading', { name: 'Schedule' })).toBeNull();
  });
  it('gives a rough plan without start times when the time is unknown', async () => {
    const user = userEvent.setup();
    const sunday = addDays(mondayOf(today), 13);
    renderApp(`/helm/today?date=${sunday}`);
    expect(await screen.findByText('Available time unknown')).toBeVisible();
    await user.click(screen.getByRole('button', { name: 'Plan this day' }));
    await user.click(await screen.findByRole('button', { name: 'Accept this plan' }));
    expect(await screen.findByRole('heading', { name: 'Rough order' })).toBeVisible();
    expect(screen.getAllByText(/no start time/).length).toBeGreaterThan(0);
    expect(document.querySelector('.hm-timeline')).toBeNull();
    const plan = plans.find((p) => p.date === sunday && p.status === 'accepted')!;
    const second = plan.blocks[1]!.id;
    await user.click(screen.getByRole('button', { name: `Move ${plan.blocks[1]!.title} up` }));
    await waitFor(() => expect(plan.blocks[0]!.id).toBe(second));
  });
});

const at = (h: number) => vi.setSystemTime(new Date(new Date().setHours(h, 0, 0, 0)));
describe('time that is still left', () => {
  afterEach(() => { at(8); });
  it('says when no task fits, then plans from now on with more time', async () => {
    const user = userEvent.setup();
    at(18);
    const short = tasks.find((t) => t.id === 'task-4')!;
    short.estimate_minutes = 60;
    renderApp('/helm/today');
    const choices = await screen.findByRole('group', { name: 'I still have time today' });
    await user.click(within(choices).getByRole('button', { name: '30 min' }));
    const dialog = await screen.findByRole('dialog');
    expect(await within(dialog).findByText(/No open task fits into 30 min/)).toBeVisible();
    expect(within(dialog).queryByRole('button', { name: 'Accept this plan' })).toBeNull();
    await user.click(within(dialog).getByRole('button', { name: '2 h' }));
    await user.click(await within(dialog).findByRole('button', { name: 'Accept this plan' }));
    await waitFor(() => expect(current().assumptions).toContain('Planned from 18:00 with 120 minutes for work'));
    const added = current().blocks.filter((b) => b.kind === 'task' && !b.locked);
    expect(added.length).toBeGreaterThan(0);
    expect(added.every((b) => new Date(b.start_at!).getHours() >= 18)).toBe(true);
    expect(await screen.findByText(/This plan adds 2 h/)).toBeVisible();
    short.estimate_minutes = 15;
  });
});

describe('capture and tasks', () => {
  it('saves nothing until asked, needs unclear dates settled, and leaves duplicates out', async () => {
    const user = userEvent.setup();
    const count = tasks.length;
    renderApp('/helm/inbox');
    await user.type(await screen.findByLabelText(/^One task per line/), 'Send the notes tomorrow 30 min{Enter}Ask Mira by 03/04{Enter}Look at the desk lamp warranty{Control>}{Enter}{/Control}');
    expect(await screen.findByText(/Nothing is saved yet/)).toBeVisible();
    expect(screen.getByRole('checkbox', { name: /desk lamp/ })).not.toBeChecked();
    const save = screen.getByRole('button', { name: 'Save 2 tasks' });
    expect(save).toHaveAttribute('aria-disabled', 'true');
    await user.click(save);
    expect(tasks).toHaveLength(count);
    await user.click(screen.getByRole('button', { name: 'No due date' }));
    await user.click(save);
    await waitFor(() => expect(tasks).toHaveLength(count + 2));
    expect(tasks.at(-2)).toMatchObject({ title: 'Send the notes', due_on: addDays(today, 1), estimate_minutes: 30, status: 'inbox' });
    expect(tasks.at(-1)).toMatchObject({ title: 'Ask Mira', due_on: null, estimate_minutes: null });
  });
  it('keeps what you typed on a version conflict and offers the latest version', async () => {
    const user = userEvent.setup();
    renderApp('/helm/inbox?status=open&task=task-3');
    const title = await screen.findByLabelText('Outcome');
    await user.type(title, ' today');
    const task = tasks.find((t) => t.id === 'task-3')!;
    Object.assign(task, { version: task.version + 1, title: 'Renamed elsewhere' });
    await user.click(screen.getByRole('button', { name: 'Save changes' }));
    expect(await screen.findByText(/nothing was saved/)).toBeVisible();
    expect(title).toHaveValue('Rewrite the summary for the Halden Data application today');
    await user.click(screen.getByRole('button', { name: 'Load the latest version' }));
    await waitFor(() => expect(screen.getByLabelText('Outcome')).toHaveValue('Renamed elsewhere'));
  });
  it('completes with evidence and reopens', async () => {
    const user = userEvent.setup();
    renderApp('/helm/inbox?status=open&task=task-6');
    await user.click(await screen.findByRole('button', { name: 'Complete' }));
    await user.type(await screen.findByLabelText(/What shows that it is done/), 'notes/paired.md');
    await user.click(screen.getByRole('button', { name: 'Complete task' }));
    await waitFor(() => expect(tasks.find((t) => t.id === 'task-6')).toMatchObject({ status: 'done', completion_evidence: 'notes/paired.md' }));
    await user.click(await screen.findByRole('button', { name: 'Reopen' }));
    await waitFor(() => expect(tasks.find((t) => t.id === 'task-6')).toMatchObject({ status: 'open', completed_at: null }));
  });
});

describe('links from records', () => {
  it('opens pages here, secure links in a new tab, and nothing else', () => {
    renderAlone(<><RefLink to="/lens">page</RefLink><RefLink to="https://example.com/a">site</RefLink><RefLink to="javascript:alert(1)">script</RefLink><RefLink to="//evil.example">other</RefLink><RefLink to={null}>none</RefLink></>);
    expect(screen.getAllByRole('link').map((a) => [a.textContent, a.getAttribute('href'), a.getAttribute('target')])).toEqual([['page', '/lens', null], ['site', 'https://example.com/a', '_blank']]);
  });
});

it('does not offer the time of days that are over', async () => {
  vi.setSystemTime(new Date(`${addDays(mondayOf(today), 4)}T08:00:00`));
  renderApp(`/helm/week?start=${mondayOf(today)}`);
  const total = await screen.findByRole('region', { name: 'Week in total' });
  expect(total).toHaveTextContent(/from today on/);
  const days = document.querySelectorAll('.hm-week > li');
  expect([...days].slice(0, 4).every((d) => d.className === 'is-past' && !/available/.test(d.textContent!))).toBe(true);
  vi.setSystemTime(new Date(new Date(`${today}T08:00:00`)));
});
it('deletes a task without asking for it again', async () => {
  const user = userEvent.setup();
  renderApp('/helm/inbox?task=task-9');
  await user.click(await screen.findByRole('button', { name: 'Delete' }));
  await user.click(await screen.findByRole('button', { name: 'Delete task' }));
  await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
  expect(tasks.some((t) => t.id === 'task-9')).toBe(false);
  const from = sent.findIndex((r) => r.method === 'DELETE');
  expect(sent.slice(from + 1).filter((r) => r.path.endsWith('/tasks/task-9'))).toEqual([]);
});

describe('other screens', () => {
  it('pauses a project, and says what still stands', async () => {
    const user = userEvent.setup();
    renderApp('/helm/projects?pause=proj-1');
    const dialog = await screen.findByRole('dialog', { name: 'Pause a project' });
    await user.type(within(dialog).getByLabelText('Why pause it?'), 'Waiting for labels');
    await user.click(within(dialog).getByRole('button', { name: 'Pause project' }));
    expect(await within(dialog).findByText(/Nothing was cancelled/)).toBeVisible();
    expect(within(dialog).getByText(/Call with Mira/)).toBeVisible();
    await user.click(within(dialog).getAllByRole('button', { name: 'Close' }).at(-1)!);
    expect(await screen.findByText('Waiting for labels', { exact: false })).toBeVisible();
  });
  it('makes one task from an accepted handoff', async () => {
    const user = userEvent.setup();
    renderApp('/helm/handoffs');
    await user.click(await screen.findByRole('button', { name: 'Make a task' }));
    await user.type(await screen.findByLabelText(/^Done when/), 'Their answer is noted');
    await user.click(screen.getByRole('button', { name: 'Make task' }));
    expect(await screen.findByRole('button', { name: 'Open task' })).toBeVisible();
    expect(writes('POST', /handoffs/)[0]!.headers['Idempotency-Key']).toBeTruthy();
    expect(tasks.at(-1)!.source?.external_id).toBe('handoff:hand-h1');
  });
  it('closes a decision for editing once its outcome is recorded', async () => {
    const user = userEvent.setup();
    renderApp('/helm/decisions/dec-1');
    await user.click(await screen.findByRole('button', { name: 'Record the outcome' }));
    await user.type(await screen.findByLabelText(/^What happened/), 'It held for two months.');
    await user.click(screen.getByRole('button', { name: 'Record outcome' }));
    expect(await screen.findByRole('heading', { name: 'What happened' })).toBeVisible();
    expect(screen.queryByRole('button', { name: 'Edit' })).toBeNull();
  });
});

const pages: [string, RegExp][] = [['/helm/today', /outcomes?$/], ['/helm/week', / to /], ['/helm/inbox', /^What is on/], ['/helm/projects', /^Projects$/], ['/helm/decisions/dec-2', /^Stop applying/], ['/helm/decisions/new', /^New decision/], ['/helm/handoffs', /^Handoffs$/], [`/helm/review?week=${addDays(mondayOf(today), -7)}`, /^Achievement$/]];
it.each(pages)('%s has no axe violations', async (path, heading) => {
  renderApp(path);
  await screen.findAllByRole('heading', { name: heading });
  await waitFor(() => expect(document.querySelector('main .skeleton')).toBeNull());
  const { violations } = await axe.run(document.body, { rules: { 'color-contrast': { enabled: false } } });
  expect(violations.map((v) => `${v.id}: ${v.nodes.map((n) => n.html.slice(0, 160)).join(' | ')}`)).toEqual([]);
});

const next = () => screen.getByRole('button', { name: /^Next/ });
// Last, because these load the fixtures again for the first-day situation.
async function firstDay() {
  localStorage.setItem('atlas.scenario', 'fresh');
  sessionStorage.clear();
  vi.resetModules();
  const [{ setTransport: connect }, fresh, { renderApp: open }] = await Promise.all([import('@/api/client'), import('@/fixtures/server'), import('./render')]);
  const { availability, tasks: saved } = await import('@/fixtures/chief');
  const calls: WireRequest[] = [];
  connect((req) => { calls.push(req); return fresh.fixtureTransport(req); });
  open('/helm/today');
  return { availability, saved, calls, user: userEvent.setup() };
}
it('says before the promise of a first plan that the task fits on no day', async () => {
  sessionStorage.clear();
  const { user } = await firstDay();
  await user.type(await screen.findByLabelText('Your goal'), 'Finish the course');
  await user.click(next());
  await user.click(await screen.findByRole('button', { name: 'Skip this' }));
  await user.click(await screen.findByRole('button', { name: '1 h on weekdays' }));
  await user.click(screen.getByRole('button', { name: 'No work at weekends' }));
  await user.click(next());
  await user.click(await screen.findByRole('button', { name: 'Skip this' }));
  await user.type(await screen.findByLabelText('The work'), 'Read chapter one');
  await user.type(screen.getByLabelText(/^Done when/), 'I can explain it');
  // No length counts as one hour, and an hour does not fit into an hour with a buffer.
  await user.click(next());
  expect(await screen.findByRole('button', { name: 'Save my week' })).toBeVisible();
  await user.click(screen.getByRole('button', { name: /^Plan \d+ min instead$/ }));
  expect(screen.queryByText(/No day has room/)).toBeNull();
  expect(screen.getByRole('button', { name: 'Save and see my first plan' })).toBeVisible();
  cleanup();
}, 20_000);
it('guides a first visit to a first plan, and stores unknown days as unknown', async () => {
  const { availability, saved, calls, user } = await firstDay();
  const goal = await screen.findByLabelText('Your goal');
  // A disabled control says why, and nothing later can be reached yet.
  expect(next()).toHaveAccessibleDescription(/Write a goal/);
  await user.click(screen.getByRole('button', { name: 'Train a small model without help' }));
  expect(goal).toHaveValue('Train a small model without help');
  await user.clear(goal);
  await user.type(goal, 'Finish the course');
  await user.click(next());
  // Optional: it can be skipped, and going back keeps the goal.
  await user.click(await screen.findByRole('button', { name: 'Back' }));
  expect(await screen.findByLabelText('Your goal')).toHaveValue('Finish the course');
  await user.click(next());
  await user.click(await screen.findByRole('button', { name: 'Skip this' }));
  const monday = await screen.findByRole('slider', { name: 'Monday' });
  expect(monday).toHaveAttribute('aria-valuetext', 'not set');
  expect(next()).toHaveAccessibleDescription(/Set at least one day/);
  monday.focus();
  await user.keyboard('{PageUp}{PageUp}{ArrowUp}{ArrowDown}');
  expect(monday).toHaveAttribute('aria-valuetext', '2 h');
  await user.type(screen.getByLabelText('Time on Tuesday'), 'soon');
  expect(next()).toHaveAccessibleDescription(/cannot be read/);
  await user.clear(screen.getByLabelText('Time on Tuesday'));
  await user.click(screen.getByRole('button', { name: 'No work at weekends' }));
  await user.click(next());
  await user.click(await screen.findByRole('button', { name: 'Skip this' }));
  await user.type(await screen.findByLabelText('The work'), 'Read chapter one');
  expect(next()).toHaveAccessibleDescription(/Say when it is done/);
  await user.type(screen.getByLabelText(/^Done when/), 'I can explain it');
  await user.click(next());
  // Nothing is saved before the last step.
  expect(calls.filter((c) => c.method !== 'GET')).toEqual([]);
  expect(availability.weekly_minutes.mon).toBeNull();
  await user.click(await screen.findByRole('button', { name: 'Save and see my first plan' }));
  await waitFor(() => expect(saved.length).toBe(1));
  expect(saved[0]!.goal_id).toBeTruthy();
  expect(calls.filter((c) => c.method === 'POST' && c.path.endsWith('/chief/goals'))).toHaveLength(1);
  // Zero is an answer. A day left alone stays unknown.
  expect(availability.weekly_minutes).toMatchObject({ mon: 120, tue: null, fri: null, sat: 0, sun: 0 });
  expect(await screen.findByRole('button', { name: 'Accept this plan' })).toBeVisible();
}, 20_000);
