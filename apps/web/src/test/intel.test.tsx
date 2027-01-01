import { readFileSync } from 'node:fs';
import path from 'node:path';
import { screen, waitFor, within } from '@testing-library/react';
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
    expect(m.prices.find((p) => p.shown.includes('a year'))).toMatchObject({ per_month: 8, shown: 'USD 96 a year per user, 8 a month' });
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
    await expect(save({})).rejects.toMatchObject({ code: 'unsupported_demand', details: { field: 'best_for' } }); await expect(save({ best_for: 'x', stop_rule: null })).rejects.toMatchObject({ code: 'validation_error' });
    expect(await save({ best_for: 'We do not know if anyone would pay.' })).toMatchObject({ leads_with: 'No credible evidence yet', unsupported: [] }); expect((await save({ confirm_unsupported: true })).unsupported).toHaveLength(1);
  });
});

describe('the RADAR screens', () => {
  it('opens with the question, and with the strongest support and objection', async () => {
    renderApp('/radar/decisions/dec-1'); expect(await screen.findByRole('heading', { level: 1, name: 'Would a local rewrite tool save me time?' })).toBeInTheDocument();
    expect(await screen.findByRole('heading', { name: 'Strongest support' })).toBeInTheDocument(); await waitFor(() => expect(screen.getAllByText('Five timed rewrites').length).toBeGreaterThan(1)); expect(screen.getByRole('link', { name: '7 records from 5 origins' })).toBeInTheDocument();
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
    const group = within(screen.getByRole('region', { name: 'Keep the facts when shortening' })); expect(group.getByText('3 origins')).toBeInTheDocument(); expect(group.getByText('5 records')).toBeInTheDocument(); expect(group.getByText(/2 more records from the same origin/)).toBeInTheDocument();
    await user.click(screen.getByRole('checkbox', { name: /^Choose: A name was swapped/ })); await user.click(screen.getByRole('checkbox', { name: /^Choose: I would love/ })); await user.click(await button('Same origin')); const box = within(await screen.findByRole('dialog')); await user.type(box.getByRole('textbox'), 'The same person'); await user.click(box.getByRole('button', { name: 'Count as one' }));
    expect(await screen.findByRole('heading', { level: 1, name: '7 records from 4 origins' })).toBeInTheDocument(); await user.click(await button('Undo the last origin change')); expect(await screen.findByRole('heading', { level: 1, name: '7 records from 5 origins' })).toBeInTheDocument();
  });
  it('marks a change, and warns on the decision', async () => {
    const user = userEvent.setup(); const view = renderApp('/radar/changes?decision=dec-1'); await user.click(await button('Changes my decision: Clearline, price')); expect(await screen.findByRole('heading', { level: 1, name: '1 change to look at' })).toBeInTheDocument(); view.unmount();
    renderApp('/radar/decisions/dec-1'); expect(await screen.findByText(/Clearline changed its price/)).toBeInTheDocument();
  });
  it('does not start a trial with an empty rule', async () => {
    await call('POST', '/trials', { decision_id: 'dec-1', claim: 'Half a plan', unit: '', hours_cap: null, success_if: '', stop_if: '', if_success: '', if_failure: '', prediction: '' });
    renderApp('/radar/trials?decision=dec-1'); expect(await button('Start: Half a plan')).toHaveAttribute('aria-disabled', 'true'); expect(await button('Close with a result: Marking changed numbers and names is enough to trust a rewrite')).toBeInTheDocument();
  });
  it('saves a claim about demand only as not supported', async () => {
    const user = userEvent.setup(); renderApp('/radar/decisions/dec-1?form=memo'); const box = within(await screen.findByRole('dialog', { name: 'Write a memo' }));
    for (const [name, text] of [['Strongest support', 'People would pay for it.'], ['Strongest objection', 'It exists.'], ['What decides it', 'Time.'], ['Wrong if', 'It is slow.'], [/^Behaviour that would show demand/, 'Somebody asks twice'], ['Stop if', 'Nobody asks']] as const) await user.type(box.getByRole('textbox', { name }), text);
    await user.click(box.getByRole('button', { name: 'Save the memo' })); await user.click(await box.findByRole('button', { name: 'Save it as not supported' })); const memo = within(await screen.findByRole('article', { name: 'Memo 1' })); expect(memo.getByText('"People would pay for it."')).toBeInTheDocument();
  });
});
