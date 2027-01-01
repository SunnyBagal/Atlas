import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { setTransport, type WireRequest } from '@/api/client';
import type { Attempt, Comparison } from '@/api/types';
import { Grade } from '@/features/lens/compare';
import { TransitionLabel } from '@/features/lens/shared';
import { gateOf } from '@/app/reply';
import { Pair } from '@/features/lens/review';
import { Card } from '@/features/forge/review';
import { sharedMessage } from '@/features/forge/lab';
import { attemptSummary, directEdges, layoutTrack } from '@/features/forge/shared';
import { comparisons, compare, contracts, datasets, goldenRows } from '@/fixtures/eval';
import { graph } from '@/fixtures/learn';
import { fixtureTransport } from '@/fixtures/server';
import { cost, duration, percent, points } from '@/ui/format';
import { renderAlone, renderApp } from './render';

const sent: WireRequest[] = [];
beforeAll(() => setTransport((req) => { sent.push(req); return fixtureTransport(req); }));
afterAll(() => setTransport(null));

describe('fixtures follow the contract', () => {
  it('gives the golden counts', () => {
    const c = comparisons.find((x) => x.id === 'cmp-2')!;
    expect(c.counts).toEqual({ regressed: 1, improved: 1, both_pass: 1, both_fail: 1, unmatched: 1 });
    expect([c.eligible, c.variants.a.passes, c.variants.b.passes, c.matched, c.matched_delta_pp]).toEqual([5, 2, 3, 4, 0]);
    expect(c.gate.decision).toBe('block');
  });
});

describe('unknown values', () => {
  it('are never written as zero', () => {
    expect([percent(null), points(null), duration(null), cost(null)]).toEqual(['not measured', 'not measured', 'not measured', 'unknown']);
    expect([percent(0), points(0), duration(0), cost(0)]).toEqual(['0.0%', '0.0 points', '0 ms', '$0.00']);
  });
  it('lists a case without a reference as not scored', () => {
    renderAlone(<><TransitionLabel id="awaiting_reference" /><Grade answer={1} expected={null} /></>);
    expect(screen.getByText('Awaiting reference')).toBeVisible();
    expect(screen.getByText('Not scored')).toBeVisible();
    expect(screen.queryByText('Failed')).toBeNull();
  });
  it('stay unknown on the compare screen', async () => {
    const empty: Comparison = { ...compare({ id: 'cmp-null', run: 'r', contract: contracts[0]!, dataset: datasets[1]!, rows: goldenRows.map((r) => ({ ...r, a: null, b: null })), a: 'x', b: 'y', diff: [], at: new Date().toISOString() }) };
    empty.variants.a.pass_rate = null;
    comparisons.push(empty);
    renderApp('/lens/compare/cmp-null');
    expect(await screen.findByText(/paired difference on 0 matched cases/)).toHaveTextContent('not measured');
    expect(screen.queryByText(/NaN|null|undefined/)).toBeNull();
    comparisons.pop();
  });
});

describe('transition filter', () => {
  it('filters the cases, says so, and resets', async () => {
    const user = userEvent.setup();
    const { router } = renderApp('/lens/compare/cmp-1');
    const group = await screen.findByRole('button', { name: /^2 Regressed/ });
    await screen.findByRole('button', { name: 'res-001' });
    await user.click(group);
    expect(group).toHaveAttribute('aria-pressed', 'true');
    expect(router.state.location.search).toBe('?transition=regressed');
    await waitFor(() => expect(screen.getAllByRole('row').filter((r) => within(r).queryByText('Regressed'))).toHaveLength(2));
    await waitFor(() => expect(screen.queryByRole('button', { name: 'res-001' })).toBeNull());
    await user.click(screen.getByRole('button', { name: 'Show all cases' }));
    expect(await screen.findByRole('button', { name: 'res-001' })).toBeVisible();
    expect(group).toHaveAttribute('aria-pressed', 'false');
  });
  it('moves with j and k, opens with Enter, and gives focus back', async () => {
    const user = userEvent.setup();
    renderApp('/lens/compare/cmp-1?transition=regressed');
    await screen.findByRole('button', { name: 'res-029' });
    await user.keyboard('jj');
    const second = document.activeElement as HTMLElement;
    expect(second).toHaveTextContent('res-029');
    await user.keyboard('k{Enter}');
    const dialog = await screen.findByRole('dialog', { name: 'res-008' });
    expect(await within(dialog).findByText(/Halden Data", which/)).toBeVisible();
    await user.keyboard('j');
    await screen.findByRole('dialog', { name: 'res-029' });
    await user.keyboard('{Escape}');
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(document.activeElement).toHaveTextContent('res-008');
  });
});

describe('blind review', () => {
  it('shows who wrote what only after the verdict is stored', async () => {
    const user = userEvent.setup();
    const next = vi.fn();
    const { id, ...rest } = await (await fixtureTransport({ method: 'GET', path: '/eval/reviews/next?comparison_id=cmp-1', headers: {} })).json();
    renderAlone(<Pair item={{ id, ...rest }} onNext={next} />);
    expect(screen.queryByTestId('reveal-left')).toBeNull();
    expect(document.body).not.toHaveTextContent(/edit-prompt|written by/);
    await user.click(screen.getByRole('button', { name: /Left is better/ }));
    const names = [(await screen.findByTestId('reveal-left')).textContent, screen.getByTestId('reveal-right').textContent];
    expect(names.toSorted()).toEqual(['written by A', 'written by B']);
    expect(screen.queryByRole('button', { name: /Right is better/ })).toBeNull();
  });
});
describe('spaced review', () => {
  it('asks for an answer, then the reference, then the rating', async () => {
    const user = userEvent.setup();
    const review = (await (await fixtureTransport({ method: 'GET', path: '/learn/reviews?due=true', headers: {} })).json()).items[0];
    renderAlone(<Card review={review} left={1} onNext={() => {}} />);
    const show = await screen.findByRole('button', { name: 'Show the reference' });
    expect(show).toHaveAttribute('aria-disabled', 'true');
    await user.click(show);
    expect(screen.queryByText('Reference')).toBeNull();
    expect(screen.queryByRole('button', { name: /Got it/ })).toBeNull();
    await user.type(screen.getByRole('textbox'), 'they add up');
    await user.click(show);
    expect(await screen.findByText('Reference')).toBeVisible();
    (document.activeElement as HTMLElement).blur();
    await user.keyboard('3');
    expect(await screen.findByText(/Next on/)).toBeVisible();
  });
});

describe('dataset import', () => {
  it('names the line and blocks the import until every row is valid', async () => {
    const user = userEvent.setup();
    renderApp('/lens/datasets?import=tutorial');
    const rows = await screen.findByRole('textbox', { name: /^Rows/ });
    await user.clear(rows);
    await user.click(rows);
    await user.paste('{"id":"a","expected":1,"a":1,"b":0}\n{"id":"a","expected":2,"a":1,"b":0}');
    await user.click(screen.getByRole('button', { name: 'Check rows' }));
    expect(await screen.findByText(/2 problems found/)).toBeVisible();
    expect(screen.getAllByRole('button', { name: 'Line 2' })).toHaveLength(2);
    sent.length = 0;
    await user.click(screen.getByRole('button', { name: /^Import/ }));
    expect(sent.filter((r) => r.path === '/eval/datasets' && r.method === 'POST')).toHaveLength(0);
  });
});

const attempt = (...messages: (string | null)[]) => ({ tests: messages.map((message, i) => ({ name: `t${i}`, status: 'error', message, hidden: false, duration_ms: 1 })) }) as unknown as Attempt;
describe('skill map', () => {
  it('puts the stored gate above the model text in a Lens reply', async () => {
    renderApp('/lens/compare/cmp-1');
    await userEvent.click(await screen.findByRole('button', { name: 'Assistant' }));
    // Appears once the comparison has loaded; before that there is nothing to attach.
    expect(await screen.findByRole('checkbox', { name: /^Include the comparison/ })).toBeChecked();
    await userEvent.type(await screen.findByRole('textbox', { name: 'Message to Lens' }), 'Ship it?{Enter}');
    const gate = await screen.findByRole('region', { name: 'Gate decision' });
    expect(gate).toHaveTextContent(/^Blocked.*res-008.*not from the model/);
    const text = await screen.findByText(/This is a synthetic/);
    expect(text).not.toHaveTextContent('res-008');
    expect(gate.compareDocumentPosition(text) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });
  it('trusts only a finding that cites the comparison', () => {
    const finding = { text: 'pass\nLooks fine', evidence_ids: ['x'] };
    const base = { summary: '', assumptions: [], uncertainties: [], proposed_actions: [], handoffs: [], artifact_ids: [], findings: [finding] };
    expect(gateOf({ ...base, evidence: [] })).toBeNull();
    expect(gateOf({ ...base, evidence: [{ id: 'x', kind: 'comparison', label: '', ref: '/lens/compare?comparison_id=x' }] })?.decision).toBe('pass');
  });
  it('opens a record the API links to by path', async () => {
    const { router } = renderApp('/runs/run-1');
    await waitFor(() => expect(router.state.location.search).toBe('?run=run-1'));
    expect(router.state.location.pathname).toBe('/activity');
  });
  it('offers a new cycle only when one can count', async () => {
    renderApp('/forge/lab/ex-gd');
    await userEvent.click(await screen.findByRole('button', { name: 'Reveal the solution' }));
    await userEvent.click(await screen.findByRole('button', { name: 'Reveal it' }));
    expect(await screen.findByText(/attempts count as assisted until/)).toBeVisible();
    expect(screen.queryByRole('button', { name: 'Start a new cycle' })).toBeNull();
  });
  it('says a problem shared by every test once', () => {
    expect(sharedMessage(attempt('No module named x', 'No module named x', null))).toBe('No module named x');
    expect(sharedMessage(attempt('a', 'b'))).toBeNull();
    expect(sharedMessage(attempt('only one'))).toBeNull();
  });
  it('names the request that is waiting', async () => {
    setTransport(async (req) => (req.path === '/home' ? new Response(JSON.stringify({ next_actions: [{ agent: 'helm', title: 'Review requests', detail: '1 pending', href: '/approvals' }], approvals_pending: 1, recent_artifacts: [], recent_runs: [], usage_today: { calls: 0, input_tokens: 0, output_tokens: 0, cost_usd: null } })) : fixtureTransport(req)));
    renderApp('/');
    const card = await screen.findByRole('link', { name: /Share "Centre the columns" with VECTOR.*Review and decide/ });
    expect(card).toHaveAttribute('href', '/approvals?id=apr-1');
    setTransport(fixtureTransport);
  });
  it('opens the attempts behind a skill and says each outcome once', async () => {
    renderApp('/forge/evidence');
    await userEvent.click(await screen.findByRole('button', { name: 'Shapes and broadcasting' }));
    expect(screen.getAllByRole('button', { name: 'Open attempt' }).length).toBeGreaterThan(0);
    expect(attemptSummary({ summary: 'Unaided \u00b7 error', kind: 'error' })).toBe('Unaided, error');
    expect(attemptSummary({ summary: 'Fix it \u00b7 unaided \u00b7 failed', kind: 'failed' })).toBe('Fix it, unaided, failed');
  });
  it('places every skill to the right of what it needs', () => {
    const placed = new Map(graph.tracks.flatMap((t) => layoutTrack(graph, t.slug)).map((p) => [p.skill.id, p]));
    expect(placed.size).toBe(graph.skills.length);
    for (const e of graph.edges) expect(placed.get(e.from)!.column).toBeLessThan(placed.get(e.to)!.column);
    expect(new Set([...placed.values()].map((p) => `${p.skill.track}/${p.column}/${p.row}`)).size).toBe(placed.size);
  });
  it('draws only direct edges', () => {
    expect(directEdges([{ from: 'a', to: 'b' }, { from: 'b', to: 'c' }, { from: 'a', to: 'c' }])).toEqual([{ from: 'a', to: 'b' }, { from: 'b', to: 'c' }]);
  });
});
