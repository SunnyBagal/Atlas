import { readFileSync } from 'node:fs';
import path from 'node:path';
import axe from 'axe-core';
import { fireEvent, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { setTransport, type WireRequest } from '@/api/client';
import type * as I from '@/api/intel';
import { estimateOf, matrixOf } from '@/fixtures/intel';
import { fixtureTransport } from '@/fixtures/server';
import { renderApp } from './render';

const sent: WireRequest[] = [];
beforeAll(() => setTransport((req) => { sent.push(req); return fixtureTransport(req); }));
beforeEach(() => { sent.length = 0; localStorage.removeItem('atlas.radar.decision'); });
afterAll(() => setTransport(null));
const last = (method: string, route: RegExp) => JSON.parse(String(sent.findLast((r) => r.method === method && route.test(r.path))!.body));

const call = async <R,>(method: string, route: string, body?: unknown): Promise<R> => { const res = await fixtureTransport({ method, path: `/intel${route}`, headers: {}, body: body === undefined ? undefined : JSON.stringify(body) }); const out = await res.json(); if (!res.ok) throw Object.assign(new Error(out.error.message), out.error); return out as R; };
const open = (more: I.DecisionInput = {}) => call<I.Decision>('POST', '/decisions', { question: 'Is a sample tool useful?', hypothesis: 'It saves time.', ...more });
const cell = (m: I.Matrix, task: string, name: string) => m.rows.find((r) => r.task === task)!.cells[m.columns.findIndex((c) => c.alternative.name === name)]!;
const button = (name: string | RegExp) => screen.findByRole('button', { name });

describe('the RADAR fixtures keep the rules of the contract', () => {
  it('counts three copies and one separate report as four records from two origins', async () => {
    const d = await open(); const csv = ['text,source,url,date,kind,author', ...['Forum', 'List', 'News'].map((s) => `The date was wrong.,${s},https://forum.example/t/9?utm_source=${s},2026-12-01,complaint,`), 'The date was wrong.,Interview,,2026-12-02,complaint,someone', 'no kind,x,,,wish,'].join('\n');
    const parsed = await call<I.ParsedFeedback>('POST', '/feedback/parse', { decision_id: d.id, csv });
    expect(parsed.items.map((i) => i.same_origin_as)).toEqual([null, 'line 2', 'line 2', null]); expect(parsed.problems).toMatchObject([{ line: 6 }]);
    const send = () => call<{ counts: I.Counts; added: number; already: number }>('POST', '/feedback', { import_id: parsed.import_id, decision_id: d.id, asked: { group: 'people in the test', of: 12 }, items: parsed.items.map(({ line: _line, duplicate_of: _twin, same_origin_as: _same, ...item }) => item) });
    expect(await send()).toMatchObject({ added: 4, counts: { records: 4, origins: 2, denominator: { n: 2, of: 12, group: 'people in the test' } } }); expect(await send()).toMatchObject({ added: 0, already: 4, counts: { records: 4 } });
    expect((await call<I.Decision>('GET', `/decisions/${d.id}`)).hypothesis_locked_at).not.toBeNull();
    await expect(call('PATCH', `/decisions/${d.id}`, { version: 2, hypothesis: 'Another' })).rejects.toMatchObject({ code: 'locked' });
  });
  it('undoes a merge of origins', async () => {
    const before = await call<I.Origins>('GET', '/origins?decision_id=dec-1'); const merged = await call<I.Origins>('POST', '/origins/merge', { item_ids: ['fbk-4', 'fbk-7'], reason: 'The same person' });
    expect(merged.items).toHaveLength(before.items.length - 1); expect(await call('POST', '/origins/undo', { decision_id: 'dec-1' })).toEqual({ ...before, undone: 'The records were joined' });
  });
  it('tells a contradiction, a change, a gap and a failed check apart', () => {
    const m = matrixOf('dec-1', false);
    expect(m.columns.slice(0, 2).map((c) => c.alternative.kind)).toEqual(['manual', 'nothing']);
    expect(cell(m, 'Work without a connection', 'Redraft Studio')).toMatchObject({ state: 'contradicted', conflict: true }); expect(cell(m, 'Work without a connection', 'Redraft Studio').sources).toHaveLength(2);
    expect(cell(m, 'Mark every changed fact', 'Clearline')).toMatchObject({ state: 'vendor_claimed', conflict: false });
    expect(cell(m, 'Undo a rewrite', 'Clearline').state).toBe('unknown');
    expect(m.columns.find((c) => c.alternative.kind === 'built_in')).toMatchObject({ snapshot: null, last_check: { check: 'failed' } });
    expect(m.columns.filter((c) => c.alternative.name === 'Redraft Studio').map((c) => c.snapshot!.plan)).toEqual(['Personal', 'Team']);
    expect(m.prices.find((p) => p.shown.includes('a year'))).toMatchObject({ per_month: 8, shown: 'USD 96 a year for each user, that is 8.00 a month when paid yearly' });
  });
  it('keeps a failed check without a plan in the columns that exist', async () => {
    const d = await open(); const a = await call<I.Alternative>('POST', '/alternatives', { decision_id: d.id, name: 'Sample tool', aliases: [], kind: 'direct', url: null }); const scope = { plan: null, region: null, user_type: null }; const base = { alternative_id: a.id, ...scope, page_version: null, url: null, price: null };
    await call('POST', '/snapshots', { ...base, plan: 'Personal', observed_on: '2026-12-20', text: 'It works.', check: 'ok', failure: null }); await call('POST', '/snapshots', { ...base, observed_on: '2026-12-28', text: '', check: 'failed', failure: 'It asked for a sign-in' }); await call('POST', '/snapshots', { ...base, plan: 'Team', observed_on: '2026-12-29', text: '', check: 'failed', failure: 'Another plan' });
    expect((await call<I.Matrix>('GET', `/decisions/${d.id}/matrix`)).columns.filter((c) => c.alternative.id === a.id)).toMatchObject([{ snapshot: { plan: 'Personal' }, last_check: { check: 'failed', observed_on: '2026-12-28' } }]);
  });
  it('needs exact words for a cell and a hypothesis before the first evidence', async () => {
    await expect(call('PUT', '/features', { snapshot_id: 'snp-3', task: 'Undo a rewrite', state: 'observed', text: 'x', quote: null })).rejects.toMatchObject({ code: 'quote_needed' });
    await expect(call('PUT', '/features', { snapshot_id: 'snp-3', task: 'Undo a rewrite', state: 'unavailable', text: '', quote: { start: 0, end: 9 } })).rejects.toMatchObject({ code: 'absence_not_stated' });
    await expect(call('POST', '/evidence', { decision_id: 'dec-1', headline: 'x' })).rejects.toMatchObject({ code: 'validation_error' });
    const d = await open({ hypothesis: '' }); await expect(call('POST', '/evidence', { decision_id: d.id, title: 'A note', excerpt: '', kind: 'owner_note', strength: 'guess', side: 'for', url: null, observed_on: '2026-12-01', private: false })).rejects.toMatchObject({ code: 'hypothesis_missing' });
  });
  it('agrees with the estimates of the server', () => {
    const cases = JSON.parse(readFileSync(path.resolve(process.cwd(), '../api/tests/estimate_cases.json'), 'utf8')) as (I.EstimateInput & { why: string; hours_ceiling: number | null; expected: Partial<I.Estimate> })[];
    expect(cases.length).toBeGreaterThan(5);
    for (const { why, hours_ceiling, expected, ...input } of cases) expect({ why, ...estimateOf(input, hours_ceiling) }).toMatchObject({ why, ...expected });
  });
  it('stops a claim about demand, but not a doubt', async () => {
    const d = await open({ objective: { personal: 50, learning: 0, market: 50 } }); const memo = { recommendation: 'investigate', best_for: 'Most people would pay for it.', best_against: 'a', decisive_reason: 'b', wrong_if: 'c', learning_artifact: null, demand_behaviour: 'Two people ask for access again', stop_rule: 'Nobody asks in two weeks', unresolved: [], evidence_ids: [] };
    const save = (more: object) => call<I.Memo>('POST', `/decisions/${d.id}/memos`, { ...memo, ...more });
    await expect(save({})).rejects.toMatchObject({ code: 'unsupported_demand', details: { items: [{ field: 'best_for' }] } }); await expect(save({ best_for: 'x', stop_rule: null })).rejects.toMatchObject({ code: 'validation_error' });
    expect(await save({ best_for: 'We do not know if anyone would pay.' })).toMatchObject({ leads_with: 'No credible evidence yet', unsupported: [] }); expect((await save({ confirm_unsupported: true })).unsupported).toHaveLength(1);
  });
});

describe('the RADAR screens', () => {
  it('opens with the question, and with the strongest support and objection', async () => {
    renderApp('/radar/decisions/dec-1'); expect(await screen.findByRole('heading', { level: 1, name: 'Would a local rewrite tool save me time?' })).toBeInTheDocument();
    const support = await screen.findByRole('region', { name: 'For it' }); const objection = screen.getByRole('region', { name: 'Against it' });
    expect(within(within(support).getAllByRole('listitem')[0]!).getByText('Five timed rewrites')).toBeInTheDocument(); expect(within(support).getAllByText('Seen by you').length).toBeGreaterThan(0); expect(within(within(objection).getAllByRole('listitem')[0]!).getByText('Clearline now marks changed numbers')).toBeInTheDocument(); expect(screen.getByRole('link', { name: '7 records from 5 origins' })).toBeInTheDocument();
  });
  it('uses shared research as evidence, once', async () => {
    const user = userEvent.setup(); renderApp('/radar/decisions/dec-1'); await user.click(await button('Use as evidence: Paper review: marking changed facts'));
    const form = within(await screen.findByRole('dialog')); expect(form.getByLabelText('What it shows')).toHaveValue('Paper review: marking changed facts'); await user.click(form.getByRole('button', { name: 'Add evidence' }));
    await waitFor(() => expect(screen.queryByRole('region', { name: 'Shared with Radar' })).not.toBeInTheDocument()); expect(last('POST', /evidence$/)).toMatchObject({ handoff_id: 'hand-r1', artifact_id: 'art-r1', kind: 'research', strength: 'independent' });
  });
  it('shows a gap, a failed check and a contradiction in different words', async () => {
    const user = userEvent.setup(); renderApp('/radar/alternatives?decision=dec-1');
    expect(await button('Rewrite in the text editor, Undo a rewrite: Could not be checked')).toBeInTheDocument(); expect(await button('Clearline, Undo a rewrite: Nothing recorded')).toBeInTheDocument(); expect(await button('Leave passages long, Undo a rewrite: Not checked')).toBeInTheDocument();
    await user.click(await button(/^Redraft Studio, Work without a connection: Sources disagree/)); const card = within(await screen.findByRole('dialog'));
    expect(await card.findByText('Works offline on your own computer.', { selector: 'mark' })).toBeInTheDocument(); expect(await card.findByText('rewriting does not work without an internet connection', { selector: 'mark' })).toBeInTheDocument();
  });
  it('sends the marked words as code points', async () => {
    const d = await open(); const alts = await call<{ items: I.Alternative[] }>('GET', `/alternatives?decision_id=${d.id}`); const page = '👩🏽‍💻 It works offline today.';
    await call('POST', '/snapshots', { alternative_id: alts.items[0]!.id, plan: null, region: null, user_type: null, observed_on: '2026-12-30', page_version: null, url: 'https://example.com/page', price: null, text: page, check: 'ok', failure: null }); const first = await call<I.Matrix>('GET', `/decisions/${d.id}/matrix`);
    await call('PUT', '/features', { snapshot_id: first.columns[0]!.snapshot!.id, task: 'Work offline', state: 'unknown', text: '', quote: null });
    await call('PUT', '/features', { snapshot_id: first.columns[0]!.snapshot!.id, task: 'Save a file', state: 'observed', text: '', quote: { start: 0, end: 4 } });
    const user = userEvent.setup(); renderApp(`/radar/alternatives?decision=${d.id}`); await user.click(await button(/^What I do today, Save a file: Does it/)); let box = within(await screen.findByRole('dialog')); expect(await box.findByRole('link', { name: /^example.com/ })).toHaveAttribute('rel', 'noreferrer noopener');
    await user.click(box.getByRole('button', { name: 'Change this cell' })); box = within(await screen.findByRole('dialog')); const area = await box.findByRole<HTMLTextAreaElement>('textbox', { name: /^Mark the words/ });
    const at = page.indexOf('works'); area.focus(); area.setSelectionRange(at, at + 13); area.dispatchEvent(new Event('select', { bubbles: true })); await user.click(box.getByRole('button', { name: 'Save the cell' }));
    await waitFor(() => expect(last('PUT', /features$/).quote).toEqual({ start: Array.from(page.slice(0, at)).length, end: Array.from(page.slice(0, at)).length + 13 }));
  });
  it('names records and origins together, and folds copies', async () => {
    const user = userEvent.setup(); renderApp('/radar/feedback?decision=dec-1'); expect(await screen.findByRole('heading', { level: 1, name: '7 records from 5 origins' })).toBeInTheDocument();
    const group = within(screen.getByRole('region', { name: 'Keep the facts when shortening' })); expect(screen.getByRole('region', { name: 'Keep the facts when shortening' })).toHaveTextContent('3 origins'); expect(group.getByText('5 records')).toBeInTheDocument(); expect(group.getByText(/2 more records from the same origin/)).toBeInTheDocument();
    await user.click(screen.getByRole('checkbox', { name: /^Choose: A name was swapped/ })); await user.click(screen.getByRole('checkbox', { name: /^Choose: I would love/ })); await user.click(await button('Same origin')); const box = within(await screen.findByRole('dialog')); await user.type(box.getByRole('textbox'), 'The same person'); await user.click(box.getByRole('button', { name: 'Count as one' }));
    expect(await screen.findByRole('heading', { level: 1, name: '7 records from 4 origins' })).toBeInTheDocument(); await user.click(await button('Undo the last origin change')); expect(await screen.findByRole('heading', { level: 1, name: '7 records from 5 origins' })).toBeInTheDocument();
  });
  it('marks a change, and warns on the decision', async () => {
    const user = userEvent.setup(); const view = renderApp('/radar/changes?decision=dec-1'); await user.click(await button('Changes my decision: Clearline, price')); expect(await screen.findByRole('heading', { level: 1, name: '1 change to look at' })).toBeInTheDocument(); view.unmount();
    renderApp('/radar/decisions/dec-1'); expect(await screen.findByText(/You marked a change that affects this decision/)).toBeInTheDocument();
  });
  it('does not start a trial with an empty rule', async () => {
    await call('POST', '/trials', { decision_id: 'dec-1', claim: 'Half a plan', unit: '', hours_cap: null, success_if: '', stop_if: '', if_success: '', if_failure: '', prediction: '' });
    renderApp('/radar/trials?decision=dec-1'); expect(await button('Start: Half a plan')).toHaveAttribute('aria-disabled', 'true'); expect(await button('Close with a result: Marking changed numbers and names is enough to trust a rewrite')).toBeInTheDocument();
  });
  it('saves a claim about demand only as not supported', async () => {
    const user = userEvent.setup(); renderApp('/radar/decisions/dec-1?form=memo'); const box = within(await screen.findByRole('dialog', { name: 'Write a memo' }));
    for (const [name, text] of [['Strongest support', 'People would pay for it.'], ['Strongest objection', 'It exists.'], ['What decides it', 'Time.'], ['Wrong if', 'It is slow.'], [/^Behaviour that would show demand/, 'Somebody asks twice'], ['Stop if', 'Nobody asks']] as const) await user.type(box.getByRole('textbox', { name }), text);
    await user.click(box.getByRole('button', { name: 'Save the memo' })); await user.click(await box.findByRole('button', { name: 'Save as not supported' })); const memo = within(await screen.findByRole('article', { name: 'Memo 1' })); expect(memo.getByText('"People would pay for it."')).toBeInTheDocument();
  });
  it('keeps copies inside one paste, and names the line they repeat', async () => {
    const user = userEvent.setup(); renderApp('/radar/feedback?decision=dec-1&form=import'); const box = within(await screen.findByRole('dialog', { name: 'Import feedback' })); await user.click(box.getByRole('radio', { name: 'CSV' }));
    fireEvent.change(box.getByRole('textbox', { name: /^Rows/ }), { target: { value: 'text,source,url\nIt lost a date.,Forum,https://forum.example/t/77\nIt lost a date.,News,https://forum.example/t/77' } }); await user.click(box.getByRole('button', { name: 'Show the list' }));
    expect(await box.findByText(/A copy of line 2, counted once/)).toBeInTheDocument(); expect(box.getByRole('button', { name: 'Import 2 records' })).toBeInTheDocument();
  });
  it('joins the last two groups', async () => {
    const d = await open(); const parsed = await call<I.ParsedFeedback>('POST', '/feedback/parse', { decision_id: d.id, text: 'One.\n\nTwo.' }); const { items } = await call<{ items: I.FeedbackItem[] }>('POST', '/feedback', { import_id: parsed.import_id, decision_id: d.id, asked: null, items: parsed.items.map(({ line: _line, duplicate_of: _twin, same_origin_as: _same, ...item }) => item) });
    for (const [i, task] of ['First task', 'Second task'].entries()) await call('POST', '/clusters', { decision_id: d.id, task, trigger: '', friction: '', consequence: '', item_ids: [items[i]!.id] });
    const user = userEvent.setup(); renderApp(`/radar/feedback?decision=${d.id}`); await user.click(await button('Join with another group: First task')); await user.click(within(await screen.findByRole('dialog')).getByRole('button', { name: 'Join' }));
    expect(await button('Undo the last group change')).toBeInTheDocument(); expect(screen.queryByRole('region', { name: 'Second task' })).not.toBeInTheDocument();
  });
  it('says what happened in the history', async () => {
    const user = userEvent.setup(); renderApp('/radar/decisions/dec-2'); await user.click(await screen.findByText('History')); expect(await screen.findByText('What you expected was locked')).toBeInTheDocument(); expect(screen.getByText('Decided: use what exists')).toBeInTheDocument();
  });
});

describe('a slow answer', () => {
  it('does not replace words that were typed while a suggestion was accepted', async () => {
    const d = await open(); const user = userEvent.setup(); const held: { go?: () => void } = {};
    setTransport(async (req) => { if (/\/suggestions\/.+\/items\//.test(req.path)) await new Promise<void>((done) => { held.go = done; }); return fixtureTransport(req); });
    try {
      renderApp(`/radar/decisions/${d.id}?form=memo`); await user.click(await button('Suggest text')); await user.click(await screen.findByRole('button', { name: 'Accept suggestion 1' }, { timeout: 8000 }));
      const s = (await call<{ items: I.Suggestion[] }>('GET', `/decisions/${d.id}/suggestions`)).items[0]!; const { field: key, value } = s.items[0]!.after as { field: string; value: string };
      const field = screen.getByRole('textbox', { name: { best_for: 'Strongest support', best_against: 'Strongest objection', decisive_reason: 'What decides it', wrong_if: 'Wrong if' }[key]! }); await user.type(field, 'My own words'); expect(field).not.toHaveValue(value); held.go!();
      await waitFor(() => expect(screen.getAllByRole('button', { name: /^Accept suggestion/ })).toHaveLength(s.items.length - 1)); expect(field).toHaveValue('My own words');
    } finally { setTransport((req) => { sent.push(req); return fixtureTransport(req); }); }
  }, 15_000);
  it('offers the saved version only when it has arrived', async () => {
    const d = await open(); const t = await call<I.Trial>('POST', '/trials', { decision_id: d.id, claim: 'Trial X', unit: 'u', hours_cap: 1, success_if: 's', stop_if: 's', if_success: 's', if_failure: 's', prediction: 'p' }); const user = userEvent.setup();
    renderApp(`/radar/trials?decision=${d.id}`); await user.click(await button('Edit: Trial X')); await user.type(screen.getByRole('textbox', { name: 'It holds if' }), ' and more');
    await call('PATCH', `/trials/${t.id}`, { version: t.version, status: 'running' });
    setTransport(async (req) => { if (req.method === 'GET' && /\/intel\/trials/.test(req.path)) await new Promise((done) => { setTimeout(done, 400); }); return fixtureTransport(req); });
    try {
      await user.click(await button('Save the trial')); await user.click(await button('Load the saved version'));
      await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull()); expect(await button('Close with a result: Trial X')).toBeInTheDocument();
    } finally { setTransport((req) => { sent.push(req); return fixtureTransport(req); }); }
  });
  it('does not close the form that was opened after it', async () => {
    const d = await open(); const user = userEvent.setup(); await call('POST', `/decisions/${d.id}/decide`, { recommendation: 'stop', reason: 'r', wrong_if: 'w' });
    renderApp(`/radar/decisions/${d.id}?form=reopen`); await user.type(await screen.findByRole('textbox', { name: 'What changed' }), 'A new test');
    setTransport(async (req) => { if (req.method === 'GET' && /\/notifications/.test(req.path)) await new Promise((done) => { setTimeout(done, 700); }); return fixtureTransport(req); });
    try {
      await user.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Open again' })); await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
      await user.click(await button('Decide')); expect(screen.getByRole('dialog', { name: 'Decide' })).toBeInTheDocument();
      await screen.findByText('The decision is open again', {}, { timeout: 4000 }); await new Promise((done) => { setTimeout(done, 150); }); expect(screen.getByRole('dialog', { name: 'Decide' })).toBeInTheDocument();
    } finally { setTransport((req) => { sent.push(req); return fixtureTransport(req); }); }
  });
});
it('names the gap that matters most in the comparison, and where the evidence is only a guess', async () => {
  const user = userEvent.setup(); renderApp('/radar/alternatives?decision=dec-1');
  const next = await screen.findByRole('region', { name: 'Next' });
  expect(next).toHaveTextContent(/is not checked yet|could not be checked|has open answers/);
  await user.click(within(next).getByRole('button'));
  expect(await screen.findByRole('dialog')).toBeInTheDocument();
});

describe('RADAR accessibility', () => {
  it.each([
    '/radar/decisions/dec-1',
    '/radar/alternatives?decision=dec-1',
    '/radar/feedback?decision=dec-1',
    '/radar/changes?decision=dec-1',
    '/radar/trials?decision=dec-1',
  ])('%s has no axe violations', async (route) => {
    renderApp(route);
    await screen.findAllByRole('heading', { level: 1 });
    await waitFor(() => expect(document.querySelector('main .skeleton')).toBeNull());
    const { violations } = await axe.run(document.body, { rules: { 'color-contrast': { enabled: false } } });
    expect(violations.map((v) => `${v.id}: ${v.nodes.map((n) => n.html.slice(0, 160)).join(' | ')}`)).toEqual([]);
  });
});
