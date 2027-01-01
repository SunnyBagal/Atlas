import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, fireEvent, renderHook, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import axe from 'axe-core';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { ArchNode, WorkItem } from '@/api/build';
import { setTransport, type WireRequest } from '@/api/client';
import { clampX, drop, line, NODE, place, step, useGraph, zone } from '@/features/build/graph';
import { inOrder, openHours } from '@/features/build/slice';
import { readHours } from '@/features/build/shared';
import { blocked } from '@/features/build/work';
import { adrs, architectures, briefs, evidence, milestones, products, releases, repos, suggestions, work } from '@/fixtures/build';
import * as core from '@/fixtures/core';
import { fixtureTransport } from '@/fixtures/server';
import { renderApp } from './render';

const sent: WireRequest[] = [];
beforeAll(() => setTransport((req) => { sent.push(req); return fixtureTransport(req); }));
afterAll(() => setTransport(null));
beforeEach(() => { sent.length = 0; localStorage.removeItem('atlas.foundry.product'); });
const writes = (method: string, path: RegExp) => sent.filter((r) => r.method === method && path.test(r.path));
const task = (id: string) => work.find((w) => w.id === id)!;
const drawing = () => architectures['prod-1']!;
const part = (id: string) => drawing().nodes.find((n) => n.id === id)!;
const node = (patch: Partial<ArchNode>): ArchNode => ({ id: 'n', name: 'N', kind: 'service', purpose: '', data_contract: '', trust: 'app', x: 300, y: 100, ...patch });
const item = (id: string, patch: Partial<WorkItem> = {}): WorkItem => ({ ...structuredClone(work[0]!), id, title: id, status: 'backlog', priority: 2, depends_on: [], criteria: [], estimate: null, ...patch });

describe('rules on the page', () => {
  it('draws a part on its own side, and changes the side when it is moved over the boundary', () => {
    expect(place(node({ trust: 'outside', x: 0 })).x).toBeGreaterThan(zone('outside').from);
    expect(drop(node({}), zone('outside').from, 103)).toMatchObject({ trust: 'outside', y: 104 });
    const edge = node({ x: clampX(999, 'app') });
    expect(step(edge, 16, 0).trust).toBe('outside');
    expect(step(node({ trust: 'outside', x: 9999 }), 16, 0).trust).toBe('outside');
    expect(step(node({ y: 48 }), 0, -16).y).toBe(48);
  });
  it('lets lines end at the border of a part, also for parts at the same place', () => {
    const l = line(node({ x: 0, y: 0 }), node({ x: 400, y: 0 }));
    expect([l.x1, l.x2]).toEqual([NODE.w + 5, 395]);
    expect(Object.values(line(node({}), node({}))).every(Number.isFinite)).toBe(true);
  });
  it('puts tasks below the ones they wait for, and keeps unknown hours unknown', () => {
    expect(inOrder([item('b', { priority: 1, depends_on: ['a'] }), item('a', { priority: 3 })]).map((w) => w.id)).toEqual(['a', 'b']);
    expect(inOrder([item('a', { depends_on: ['b'] }), item('b', { depends_on: ['a'] })])).toHaveLength(2);
    expect(openHours([item('a', { estimate: { low_hours: 1, high_hours: 2 } }), item('b'), item('c', { status: 'cut' })])).toEqual({ high: 2, missing: 1 });
    expect(['', '2', '1,5', '-1', 'two', '0'].map(readHours)).toEqual([null, 2, 1.5, undefined, undefined, 0]);
  });
  it('says why a task is not ready or done', () => {
    expect(blocked(item('a'), 'ready')).toMatch(/at least one criterion/);
    expect(blocked(item('a', { criteria: [{ id: 'c', text: 't', kind: 'test', state: 'failed', evidence_id: 'e' }] }), 'done')).toMatch(/1 more criterion/);
    expect(blocked(item('a'), 'doing')).toBeNull();
  });
});

describe('architecture', () => {
  it('shows the data contract, connections and tasks of a chosen part', async () => {
    const user = userEvent.setup();
    renderApp('/foundry/architecture');
    expect(await screen.findByRole('complementary', { name: 'In words' })).toHaveTextContent('Sends to Book database: data not described');
    await user.click(screen.getByRole('button', { name: /^Lookup proxy/ }));
    const side = await screen.findByRole('complementary', { name: 'Lookup proxy' });
    expect(within(side).getByLabelText('Data contract')).toHaveValue('GET /lookup?title= -> {author, year, cover}');
    expect(within(side).getByText('What it carries is not written down')).toBeVisible();
    expect(await within(side).findByRole('link', { name: 'Look up author and year' })).toHaveAttribute('href', '/foundry/work/work-4');
  });
  it('moves a part with the arrow keys, saves a burst once, and undoes it in one step', async () => {
    const user = userEvent.setup();
    renderApp('/foundry/architecture');
    const button = await screen.findByRole('button', { name: /^Cover job/ });
    const { x, y } = part('node-5');
    button.focus();
    await user.keyboard('{ArrowDown}{ArrowDown}{ArrowRight}');
    await waitFor(() => expect(part('node-5')).toMatchObject({ x: x + 16, y: y + 32 }));
    expect(writes('PUT', /architecture/)).toHaveLength(1);
    await user.click(screen.getByRole('button', { name: 'Undo' }));
    await waitFor(() => expect(part('node-5')).toMatchObject({ x, y }));
  });
  it('drags a part over a trust boundary', async () => {
    renderApp('/foundry/architecture');
    const button = await screen.findByRole('button', { name: /^Cover job/ });
    fireEvent.pointerDown(button, { button: 0, clientX: 400, clientY: 300, pointerId: 1, pointerType: 'mouse' });
    fireEvent.pointerMove(button, { clientX: 720, clientY: 300, pointerId: 1, pointerType: 'mouse' });
    fireEvent.pointerUp(button, { clientX: 720, clientY: 300, pointerId: 1, pointerType: 'mouse' });
    await waitFor(() => expect(part('node-5').trust).toBe('outside'));
    expect(await screen.findByText(/Cover job is now on the side "Outside your control"/)).toBeInTheDocument();
    expect(await screen.findByText(/^Lookup proxy to Book database crosses/)).toBeVisible();
  });
  it('keeps what you changed after a conflict until you load the latest version', async () => {
    const user = userEvent.setup();
    renderApp('/foundry/architecture?part=node-3');
    const contract = await screen.findByLabelText('Data contract');
    drawing().version++;
    await user.clear(contract);
    await user.type(contract, 'books(id)');
    await user.tab();
    expect(await screen.findByText(/changed somewhere else, so your changes were not saved/)).toBeVisible();
    expect(screen.getByLabelText('Data contract')).toHaveValue('books(id)');
    expect(part('node-3').data_contract).not.toBe('books(id)');
    await user.click(screen.getByRole('button', { name: 'Load the saved version' }));
    await waitFor(() => expect(screen.getByLabelText('Data contract')).toHaveValue(part('node-3').data_contract));
  });
  it('removes a part together with its connections, and says which tasks lost it', async () => {
    const user = userEvent.setup();
    renderApp('/foundry/architecture?part=node-5');
    await user.click(await screen.findByRole('button', { name: 'Remove part' }));
    await waitFor(() => expect(part('node-5')).toBeUndefined());
    expect(drawing().edges.some((e) => e.from === 'node-5' || e.to === 'node-5')).toBe(false);
    expect(await screen.findByText('1 task lost the link to this part')).toBeVisible();
    expect(task('work-5').component_ids).toEqual([]);
  });
});

describe('roadmap', () => {
  it('shows the proposed cuts before anything changes, applies them, and takes them back', async () => {
    const user = userEvent.setup();
    renderApp('/foundry/roadmap');
    await user.click(await screen.findByRole('button', { name: 'Reduce scope of Add and find one book' }));
    expect(await screen.findByText(/17 h now/)).toHaveTextContent('17 h now, 10 h after these cuts. That fits 12 h.');
    expect(task('work-5').status).toBe('backlog');
    await user.click(screen.getByRole('checkbox', { name: /Show book covers/ }));
    expect(screen.getByText(/17 h now/)).toHaveTextContent('13 h after these cuts. That is still 1 h too much.');
    expect(screen.getByText(/would stay, but waits for a task you cut/)).toBeVisible();
    await user.click(screen.getByRole('checkbox', { name: /Show book covers/ }));
    await user.click(screen.getByRole('button', { name: 'Cut 2 tasks' }));
    await waitFor(() => expect([task('work-4').status, task('work-5').status]).toEqual(['cut', 'cut']));
    await user.click(await screen.findByRole('button', { name: 'Undo the cut' }));
    await waitFor(() => expect([task('work-4').status, task('work-5').status]).toEqual(['backlog', 'backlog']));
  });
  it('never ticks a must-have by itself', async () => {
    const user = userEvent.setup();
    renderApp('/foundry/roadmap?reduce=mile-1');
    const field = await screen.findByLabelText('Hours you have');
    await user.clear(field);
    await user.type(field, '2{Enter}');
    expect(await screen.findByRole('checkbox', { name: /Search while offline.*must have/ })).not.toBeChecked();
  });
  it('cuts nothing when a task changed after the proposal', async () => {
    const user = userEvent.setup();
    renderApp('/foundry/roadmap?reduce=mile-1');
    await screen.findByText(/17 h now/);
    task('work-4').version++;
    await user.click(screen.getByRole('button', { name: 'Cut 2 tasks' }));
    expect(await screen.findByText(/Nothing was cut/)).toBeVisible();
    expect(task('work-5').status).toBe('backlog');
  });
});

describe('brief', () => {
  it('asks at most three questions and saves an answer', async () => {
    const user = userEvent.setup();
    renderApp('/foundry/brief?product=prod-2');
    expect(await screen.findByText('3 open questions')).toBeVisible();
    await user.click(screen.getAllByRole('button', { name: /^Answer: / })[0]!);
    await user.type(await screen.findByRole('textbox', { name: 'Problem' }), 'Games take too long to start.');
    await user.click(screen.getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(briefs['prod-2']!.problem).toBe('Games take too long to start.'));
  });
  it('does not open a locked field until it is unlocked', async () => {
    const user = userEvent.setup();
    renderApp('/foundry/brief');
    await user.click(await screen.findByRole('button', { name: 'Unlock Problem' }));
    await screen.findByRole('button', { name: 'Edit Problem' });
    await user.click(await screen.findByRole('button', { name: 'Lock Problem' }));
    await waitFor(() => expect(briefs['prod-1']!.locked).toContain('problem'));
    expect((await screen.findAllByText('Locks')).length).toBeGreaterThan(0);
    await waitFor(() => expect(screen.queryByRole('button', { name: 'Edit Problem' })).toBeNull());
  });
  it('saves two open fields one after the other, but refuses one that changed elsewhere', async () => {
    const user = userEvent.setup();
    renderApp('/foundry/brief');
    await user.click(await screen.findByRole('button', { name: 'Edit Platform' }));
    await user.click(screen.getByRole('button', { name: 'Edit Money' }));
    await user.type(screen.getByRole('textbox', { name: 'Money' }), 'Nothing');
    await user.type(screen.getByRole('textbox', { name: 'Platform' }), '!');
    await user.click(screen.getAllByRole('button', { name: 'Save' })[1]!);
    await waitFor(() => expect(briefs['prod-1']!.budget_note).toBe('Nothing'));
    await waitFor(() => expect(screen.getAllByRole('button', { name: 'Save' })).toHaveLength(1));
    await user.click(screen.getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(briefs['prod-1']!.platform).toMatch(/!$/));
    await user.click(await screen.findByRole('button', { name: 'Edit Money' }));
    Object.assign(briefs['prod-1']!, { budget_note: 'Ten a month', version: briefs['prod-1']!.version + 1 });
    await user.type(screen.getByRole('textbox', { name: 'Money' }), ' at all');
    await user.click(screen.getByRole('button', { name: 'Save' }));
    expect(await screen.findByText(/your changes were not saved/)).toBeVisible();
    expect(screen.getByRole('textbox', { name: 'Money' })).toHaveValue('Nothing at all');
    await waitFor(() => expect(sent.at(-1)).toMatchObject({ method: 'GET' }));
    await new Promise((r) => setTimeout(r, 300));
    await user.click(screen.getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(writes('PUT', /brief/)).toHaveLength(4));
    await user.click(await screen.findByRole('button', { name: 'Load the saved version' }));
    expect(await screen.findByText('Ten a month')).toBeVisible();
    expect(briefs['prod-1']!.budget_note).toBe('Ten a month');
  });
  it('says how many suggestions were left out, and why one failed', async () => {
    const base = { product_id: 'prod-1', provider: 'mock', model: 'mock', is_mock: true, items: [], created_at: new Date().toISOString() };
    suggestions.push({ ...base, id: 'sug-a', part: 'brief', status: 'ready', dropped: 2, reason: null }, { ...base, id: 'sug-b', part: 'architecture', status: 'failed', dropped: 0, reason: 'The model did not answer in time.' });
    const view = renderApp('/foundry/brief');
    expect(await screen.findByText('2 suggestions were left out because they broke a rule.')).toBeVisible();
    expect(screen.queryByText('There is nothing to suggest.')).toBeNull();
    view.unmount();
    renderApp('/foundry/architecture');
    expect(await screen.findByText(/The model did not answer in time. Nothing changed/)).toBeVisible();
    suggestions.length = 0;
  });
  it('applies only the suggestion you accept, and names the mock model', async () => {
    const user = userEvent.setup();
    renderApp('/foundry/brief');
    await user.click(await screen.findByRole('button', { name: 'Suggest changes' }));
    const box = await screen.findByRole('region', { name: 'Suggestions' }, { timeout: 3000 });
    expect(box).toHaveTextContent('Written by the mock model');
    expect(briefs['prod-1']!.measure).toBe('');
    await user.click(within(box).getAllByRole('button', { name: 'Accept' })[0]!);
    await waitFor(() => expect(briefs['prod-1']!.measure).toMatch(/five random books/));
    expect(briefs['prod-1']!.later).toContain('Reading statistics');
    await user.click(within(screen.getByRole('region', { name: 'Suggestions' })).getAllByRole('button', { name: 'Accept' }).at(-1)!);
    expect(await screen.findByText(/This field is locked/)).toBeVisible();
    expect(briefs['prod-1']!.non_goals).toContain('Reading statistics');
  });
});

describe('work', () => {
  it('is not done without results, and says that you attached them', async () => {
    const user = userEvent.setup();
    const { container } = renderApp('/foundry/work/work-2');
    await user.selectOptions(await screen.findByLabelText('Status'), 'done');
    expect(await screen.findByText('Done needs a passed result for 2 more criteria.')).toBeVisible();
    expect(writes('PATCH', /work/)).toHaveLength(0);
    await user.click(screen.getByRole('button', { name: 'Attach a result' }));
    const dialog = await screen.findByRole('dialog');
    expect(dialog).toHaveTextContent('Foundry does not run tests');
    await user.click(within(dialog).getByRole('checkbox', { name: 'The new book is first in the list' }));
    await user.click(within(dialog).getByRole('checkbox', { name: 'It works with the keyboard only' }));
    await user.selectOptions(within(dialog).getByLabelText('Kind'), 'owner');
    await user.type(within(dialog).getByLabelText('Name'), 'Tried by hand');
    await user.click(within(dialog).getByRole('button', { name: 'Attach result' }));
    await waitFor(() => expect(evidence[0]!.title).toBe('Tried by hand'));
    await waitFor(() => expect(screen.queryByText('No result yet')).toBeNull());
    expect(screen.getAllByText(/You attached this result/)).toHaveLength(2);
    expect(container.textContent).not.toMatch(/(Foundry|Atlas) (ran|tested|verified)/i);
    await user.selectOptions(screen.getByLabelText('Status'), 'done');
    await waitFor(() => expect(task('work-2').status).toBe('done'));
  });
  it('names missing and changed files in the prompt, and copies it', async () => {
    const user = userEvent.setup();
    renderApp('/foundry/work/work-2?open=prompt');
    expect(await screen.findByText('src/pages/add-form.css was not found in the repository.')).toBeVisible();
    expect(screen.getByText('src/pages/add-book.tsx changed after the last scan.')).toBeVisible();
    await user.click(screen.getByRole('button', { name: 'Copy prompt' }));
    await waitFor(async () => expect(await navigator.clipboard.readText()).toContain('# Add a book by title'));
  });
  it('does not delete a task that others wait for', async () => {
    const user = userEvent.setup();
    renderApp('/foundry/work/work-7');
    await user.click(await screen.findByRole('button', { name: 'Delete' }));
    await user.click(await screen.findByRole('button', { name: 'Delete task' }));
    expect(await screen.findByText(/Other tasks wait for this one: Mark a book as returned/)).toBeVisible();
    expect(task('work-7')).toBeDefined();
  });
  it('removes the list of a folder without asking for it again', async () => {
    const user = userEvent.setup();
    const kept = [...repos];
    renderApp('/foundry/repo');
    await user.click(await screen.findByRole('button', { name: 'Remove' }));
    await user.click(await screen.findByRole('button', { name: 'Remove the list' }));
    expect(await screen.findByRole('heading', { name: 'Connect the folder with the code' })).toBeVisible();
    const removed = sent.findIndex((r) => r.method === 'DELETE');
    expect(sent.slice(removed).filter((r) => /repos\/repo-1\/files/.test(r.path))).toEqual([]);
    repos.push(...kept);
  });
  it('keeps a task that has results', async () => {
    const user = userEvent.setup();
    renderApp('/foundry/work/work-1');
    await screen.findByRole('heading', { name: 'Results' });
    const button = screen.getByRole('button', { name: 'Delete' });
    expect(button).toHaveAttribute('aria-disabled', 'true');
    await user.click(button);
    expect(screen.queryByRole('dialog')).toBeNull();
  });
  it('says why a commit could not be looked up', async () => {
    const user = userEvent.setup();
    renderApp('/foundry/work/work-1?open=attach');
    const dialog = await screen.findByRole('dialog', { name: 'Attach a result' });
    await user.selectOptions(within(dialog).getByLabelText('Kind'), 'commit');
    await user.type(within(dialog).getByLabelText('Name'), 'Short one');
    await user.type(within(dialog).getByLabelText(/^Commit/), 'abcdef1');
    await user.click(within(dialog).getByRole('button', { name: 'Attach result' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    await user.click(await screen.findByText('Short one'));
    expect(evidence.find((e) => e.title === 'Short one')?.known).toBeNull();
    expect(await screen.findByText(/Only a full hash of 40 characters can be looked up/)).toBeVisible();
  });
  it('adds a task for a part, with a criterion', async () => {
    const user = userEvent.setup();
    renderApp('/foundry/work?form=task&part=node-3');
    const dialog = await screen.findByRole('dialog', { name: 'New task' });
    await user.type(within(dialog).getByLabelText('Title'), 'Export the list');
    await user.click(within(dialog).getByRole('button', { name: 'Criterion' }));
    await user.type(within(dialog).getByLabelText('Criterion 1'), 'The file has every book');
    await user.click(within(dialog).getByRole('button', { name: 'Save task' }));
    expect(await screen.findByRole('heading', { name: 'Export the list' })).toBeVisible();
    expect(work.at(-1)).toMatchObject({ product_id: 'prod-1', milestone_id: 'mile-1', component_ids: ['node-3'], criteria: [{ text: 'The file has every book', kind: 'test', state: 'open' }] });
  });
});

describe('repo, decisions and releases', () => {
  it('shows a stale index and the file as it is now, and scans again', async () => {
    const user = userEvent.setup();
    renderApp('/foundry/repo?file=src%2Fpages%2Fadd-book.tsx');
    expect(await screen.findByText(/Files changed after the last scan/)).toBeVisible();
    expect(await screen.findByText(/You see the file as it is now/)).toBeVisible();
    expect(screen.getByText(/1 with secrets/)).toBeVisible();
    await user.click(screen.getByRole('button', { name: 'Scan again' }));
    await waitFor(() => expect(repos[0]!.stale).toBe(false), { timeout: 8000 });
    await waitFor(() => expect(screen.queryByText(/Files changed after the last scan/)).toBeNull());
  }, 15_000);
  it('explains why a folder is refused', async () => {
    const user = userEvent.setup();
    renderApp('/foundry/repo?product=prod-2');
    await user.type(await screen.findByLabelText(/^Full path/), '/Users/example/.ssh{Enter}');
    expect(await screen.findByText(/Hidden folders and the home folder itself are refused/)).toBeVisible();
    expect(repos).toHaveLength(1);
  });
  it('accepts a decision only with a choice and a reason, and replaces an accepted one', async () => {
    const user = userEvent.setup();
    const { router } = renderApp('/foundry/decisions/adr-2');
    await user.click(await screen.findByRole('button', { name: 'Accept' }));
    expect(writes('PATCH', /adrs/)).toHaveLength(0);
    await user.click(screen.getByRole('button', { name: 'Choose and edit' }));
    await user.selectOptions(await screen.findByLabelText('Choice'), 'Scan the whole list');
    await user.type(screen.getByLabelText('Why'), 'It is fast enough for 2,000 books.');
    await user.click(screen.getByRole('button', { name: 'Save decision' }));
    await user.click(await screen.findByRole('button', { name: 'Accept' }));
    await waitFor(() => expect(adrs.find((a) => a.id === 'adr-2')!.status).toBe('accepted'));
    await user.click(await screen.findByRole('button', { name: 'Replace it' }));
    await user.click(await screen.findByRole('button', { name: 'Save decision' }));
    await waitFor(() => expect(router.state.location.pathname).not.toMatch(/new|adr-2/));
    expect(adrs[0]).toMatchObject({ supersedes: 'adr-2', status: 'proposed' });
    expect(adrs.find((a) => a.id === 'adr-2')!.status).toBe('accepted');
  });
  it('records a release as shipped only when nothing is open, and only then offers Signal', async () => {
    const user = userEvent.setup();
    renderApp('/foundry/releases?release=rel-1');
    // What is missing stands once for each task, with the way to it.
    const gap = (await screen.findAllByRole('link', { name: 'Search while offline' }))[0]!;
    expect(gap).toHaveAttribute('href', '/foundry/work/work-3');
    expect(gap.closest('li')).toHaveTextContent('is still open');
    await user.click(screen.getByRole('button', { name: 'Record as shipped' }));
    expect(screen.queryByRole('dialog')).toBeNull();
    await user.click(screen.getByRole('button', { name: 'Share' }));
    expect(within(await screen.findByRole('dialog')).queryByRole('option', { name: /Signal/ })).toBeNull();
    await user.keyboard('{Escape}');
    for (const w of work) if (w.milestone_id === 'mile-1') w.status = w.id === 'work-1' ? 'done' : 'cut';
    await user.selectOptions(screen.getByLabelText('State of Tried on the phone'), 'ok');
    await screen.findByText('Everything on the list is OK');
    await user.click(screen.getByRole('button', { name: 'Record as shipped' }));
    expect(await screen.findByText(/Foundry publishes nothing/)).toBeVisible();
    await user.click(screen.getByRole('button', { name: 'Yes, I shipped it' }));
    await waitFor(() => expect(releases[0]!.shipped_on).not.toBeNull());
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    await user.click(screen.getByRole('button', { name: 'Share' }));
    await user.selectOptions(await screen.findByLabelText(/^Share with/), 'signal');
    await user.type(screen.getByLabelText(/^Note/), 'Mention the offline search');
    await user.click(screen.getByRole('button', { name: 'Ask for approval' }));
    await waitFor(() => expect(JSON.parse(String(writes('POST', /releases\/.*\/share/)[0]!.body))).toEqual({ to: 'signal', note: 'Mention the offline search' }));
    expect(await screen.findByText(/Nothing is shared yet/)).toBeVisible();
    expect(core.handoffs[0]).toMatchObject({ from: 'foundry', to: 'signal', status: 'needs_approval' });
    const text = core.contents[core.handoffs[0]!.artifact_ids[0]!]!;
    expect(text).toMatch(/Owner recorded shipment[\s\S]*Store books on the device — [\s\S]*Owner note — Mention the offline search/);
    expect(text).not.toContain('Search while offline');
  });
});

it('works on from the last save while the page still holds the older diagram', async () => {
  const saved = { ...structuredClone(drawing()), text: '', warnings: [] };
  const client = new QueryClient();
  // `saved` never changes here: this is the moment before the page gets the new one.
  const { result } = renderHook(() => useGraph('prod-1', saved), { wrapper: ({ children }) => <QueryClientProvider client={client}>{children}</QueryClientProvider> });
  const added = node({ id: 'node-new', name: 'New one' });
  act(() => result.current.change({ nodes: [...result.current.graph.nodes, added], edges: result.current.graph.edges }));
  await waitFor(() => expect(result.current.saving).toBe(false));
  expect(result.current.graph.nodes.map((n) => n.id)).toContain('node-new');
  act(() => result.current.change({ nodes: result.current.graph.nodes.map((n) => (n.id === 'node-new' ? { ...n, x: 320 } : n)), edges: result.current.graph.edges }));
  await waitFor(() => expect(part('node-new')?.x).toBe(320));
  expect(result.current.error).toBeNull();
});
it('starts with a product and one outcome when there is nothing yet', async () => {
  const kept = products.splice(0);
  const user = userEvent.setup();
  const { container } = renderApp('/foundry/brief');
  // One question at a time. Only the outcome and the name are needed, and nothing is saved before the end.
  await user.click(await screen.findByRole('button', { name: 'I find any recipe I saved in ten seconds' }));
  await user.click(screen.getByRole('button', { name: 'Next' }));
  await user.type(screen.getByLabelText('The problem'), 'My plants die{Enter}');
  await user.click(screen.getByRole('button', { name: 'Skip this' }));
  await user.type(screen.getByLabelText('The one thing it must do'), 'Show what needs water today');
  await user.click(screen.getByRole('button', { name: '8 h' }));
  await user.click(screen.getByRole('button', { name: 'Back' }));
  await user.click(screen.getByRole('button', { name: 'Skip this' }));
  expect(screen.getByLabelText('The one thing it must do')).toHaveValue('Show what needs water today');
  await user.click(screen.getByRole('button', { name: 'Next' }));
  await user.click(screen.getByRole('button', { name: 'Skip this' }));
  expect(products).toHaveLength(0);
  await user.type(screen.getByLabelText('Name'), 'Plant diary{Enter}');
  expect(await screen.findByRole('heading', { name: 'Cut the slice into small tasks' })).toBeVisible();
  expect(screen.getByRole('link', { name: 'Show what needs water today' })).toBeVisible();
  expect(milestones.find((m) => m.product_id === products[0]!.id)).toMatchObject({ status: 'active', hours_available: 8 });
  expect(await screen.findByText('3 open questions')).toBeVisible();
  const result = await axe.run(container, { rules: { 'color-contrast': { enabled: false } } });
  expect(result.violations.map((v) => v.id)).toEqual([]);
  products.push(...kept);
});
