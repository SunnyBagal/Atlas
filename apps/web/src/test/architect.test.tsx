import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import type * as A from '@/api/architect';
import { setTransport, type WireRequest } from '@/api/client';
import type * as T from '@/api/types';
import { analyse, revisions, validate, whatIf } from '@/fixtures/architect';
import * as core from '@/fixtures/core';
import { fixtureTransport } from '@/fixtures/server';
import { renderApp } from './render';

const sent: WireRequest[] = [];
const record = (req: WireRequest) => { sent.push(req); return fixtureTransport(req); };
beforeEach(() => { sent.length = 0; setTransport(record); });
const planned = (m: A.Manifest): A.Manifest => (m.agent === 'helm' ? { ...m, status: 'planned', active: null, prompt_version: null, gaps: [] } : m);
/** Every agent has code now, so an agent without it is made here. */
const helmIsPlanned = () => setTransport(async (req) => {
  const res = await record(req); if (!req.path.startsWith('/architect/manifests')) return res;
  const body = (await res.json()) as A.Manifest | { items: A.Manifest[] };
  return new Response(JSON.stringify('items' in body ? { items: body.items.map(planned) } : planned(body)), { status: res.status, headers: { 'Content-Type': 'application/json' } });
});
afterAll(() => setTransport(null));
const last = (method: string, route: RegExp) => JSON.parse(String(sent.findLast((r) => r.method === method && route.test(r.path))!.body));

const wire = async <R,>(method: string, path: string, body?: unknown): Promise<R> => { const res = await fixtureTransport({ method, path, headers: {}, body: body === undefined ? undefined : JSON.stringify(body) }); const out = await res.json(); if (!res.ok) throw Object.assign(new Error(out.error.message), out.error); return out as R; };
const call = <R,>(method: string, path: string, body?: unknown) => wire<R>(method, `/architect${path}`, body);
const versions = async (agent: string) => (await call<T.Page<A.Revision>>('GET', `/revisions?agent=${agent}`)).items;
const active = async (agent: string) => (await versions(agent)).find((r) => r.status === 'active')!;
/** Each test that changes versions uses an agent of its own, because the sample data lives as long as this file. */
const draft = async (agent: T.AgentSlug, change: Partial<A.RevisionPatch> = { note: 'A note', prompt: 'You are an agent.\nStop when done.' }) => { const r = await call<A.Revision>('POST', '/revisions', { agent, from_id: (await active(agent)).id }); return call<A.Revision>('PATCH', `/revisions/${r.id}`, { expected_sha256: r.sha256, ...change }); };
const report = (id: string, verdict: A.Verdict = 'pass') => call<A.Revision>('POST', `/revisions/${id}/evaluation`, { report_artifact_id: 'art-1', verdict });
const decide = (a: T.Approval, decision: 'approve' | 'reject') => wire('POST', `/approvals/${a.id}/decision`, { decision, payload_hash: a.payload_hash });

const start = async () => { const s = await wire<{ id: string }>('POST', '/agents/radar/sessions', {}); return (await wire<{ run: T.Run }>('POST', `/sessions/${s.id}/messages`, { content: 'What is open?' })).run.id; };
const shown = async () => (await wire<T.Page<T.Agent>>('GET', '/agents')).items.find((a) => a.slug === 'radar')!.tools.length;

const step = (id: string, type: A.NodeType, inputs: string[], outputs: string[], more: Partial<A.FlowNode> = {}): A.FlowNode => ({ id, name: id, type, inputs: inputs.map((name) => ({ name, type: 'Text' })), outputs: outputs.map((name) => ({ name, type: 'Text' })), tool: null, destination: null, max_calls: 0, timeout_s: null, retries: 0, ...more });
const link = (from: string, to: string): A.FlowEdge => ({ id: `${from}-${to}`, from: { node: from, port: 'out' }, to: { node: to, port: 'in' } });
const plan = (...middle: A.FlowNode[]): A.Flow => { const nodes = [step('a', 'start', [], ['out']), ...middle, step('z', 'stop', ['in'], [])]; return { nodes, edges: nodes.slice(1).map((n, i) => link(nodes[i]!.id, n.id)), max_calls: 5 }; };
const codes = (flow: A.Flow, agent?: string) => validate(flow, agent).issues.map((i) => i.code);
const bar = (id: string, kind: A.SpanKind, start_ms: number, end_ms: number | null): A.Span => ({ id, parent: null, label: id, kind, start_ms, end_ms, state: end_ms === null ? 'lost' : 'done', simulated: false });

describe('the LOOM fixtures keep the rules of the contract', () => {
  it('counts only the model and tool steps that can be reached', () => {
    const flow = plan(step('m', 'model', ['in'], ['out'], { max_calls: 2, retries: 1, timeout_s: 9 })); expect(validate(flow)).toEqual({ valid: true, issues: [], order: ['a', 'm', 'z'], calls: { most: 4 } });
    flow.nodes.push(step('lost', 'model', [], ['out'], { max_calls: 9, timeout_s: 9 }), step('extra', 'check', [], [], { max_calls: 9 })); expect(validate(flow).calls.most).toBe(4); expect(codes(flow)).toEqual(['unreachable', 'unreachable']);
  });
  it('names exactly the connections of a circle', () => {
    const flow = plan(step('m', 'model', ['in'], ['out'], { max_calls: 1, timeout_s: 9 }), step('c', 'check', ['in'], ['out'])); flow.edges.push(link('c', 'm'));
    const result = validate(flow); expect(result.order).toBeNull(); expect(result.issues).toMatchObject([{ code: 'cycle', edge_ids: ['m-c', 'c-m'] }]);
  });
  it('wants limits, connected inputs, known tools and destinations', () => {
    expect(codes(plan(step('m', 'model', ['in'], ['out'])))).toEqual(['no_limit', 'no_limit']);
    expect(codes(plan(step('c', 'check', ['in', 'other'], ['out'])))).toEqual(['missing_reference']);
    expect(codes(plan(step('t', 'tool', ['in'], ['out'], { tool: 'delete_all', max_calls: 1, timeout_s: 5 })), 'signal')).toEqual(['unknown_tool']);
    const send = (destination: T.AgentSlug) => plan(step('h', 'handoff', ['in'], ['out'], { destination })); expect(codes(send('helm'), 'radar')).toEqual([]); expect(codes(send('forge'), 'radar')).toEqual(['unauthorized_destination']);
  });
  it('counts a moment once, and says that parsing is not worth a rewrite', () => {
    const t = analyse([bar('q', 'queue', 0, 100), bar('x', 'tool', 100, 400), bar('y', 'tool', 200, 500), bar('m', 'model', 600, 1000)], null);
    expect(t).toMatchObject({ wall_ms: 1000, overlaps: true, by_kind: { queue: 100, tool: 400, model: 400, local: 0, unknown: 100 } }); expect(t.spans.filter((s) => s.kind === 'unknown')).toMatchObject([{ start_ms: 500, end_ms: 600 }]);
    expect(whatIf(t, ['x'])).toMatchObject({ saved_ms: 100 }); expect(() => whatIf(t, ['gap-1'])).toThrow();
    const slow = analyse([bar('one', 'model', 0, 9800), bar('parse', 'local', 9800, 10_000)], null); expect(whatIf(slow, ['parse'])).toMatchObject({ saved_percent: 2, text: expect.stringContaining('at most 0.2 s less of 10.0 s, which is 2%. This alone does not justify a rewrite.') });
  });
  it('leaves everything unknown when a step has no end', () => { expect(analyse([bar('q', 'queue', 0, 90), bar('m', 'model', 90, null)], 'cancelled')).toMatchObject({ wall_ms: null, by_kind: { model: null, queue: null }, critical_path: [], missing: ['The end of a step'] }); });
  it('ends every retry in a dry run', async () => {
    const w = await call<A.Workflow>('GET', '/workflows/wfl-1'); expect(w.issues).toEqual([]); const run = (times: number) => call<A.Simulation>('POST', '/workflows/wfl-1/simulate', { fail: [{ node: 'd', kind: 'timeout', times }], clock: '2027-01-01T09:00:00Z' });
    expect(await run(9)).toMatchObject({ outcome: 'failed', run: null, calls: 4, text: 'It stopped at "Write the draft" after 2 attempts.' }); const good = await run(1); expect(good.outcome).toBe('finished'); expect(good.spans.every((s) => s.simulated)).toBe(true);
    await expect(call('POST', '/workflows/wfl-2/simulate', { fail: [], clock: '' })).rejects.toMatchObject({ code: 'invalid_workflow' }); await expect(call('PATCH', '/workflows/wfl-1', { version: 1, title: 'x' })).rejects.toMatchObject({ code: 'read_only' });
  });
  it('puts the simplest sufficient option first by rule, and never invents a price', async () => {
    const options = (['workflow', 'prompt', 'function'] as const).map((kind) => ({ kind, model_calls: kind === 'function' ? 0 : 1, steps: 1, maintenance_hours: null }));
    expect(await call('POST', '/compare', { task: { text: 'Shorten a text', needs: ['language'] }, options })).toMatchObject({ simplest: 'prompt', rows: [{ kind: 'prompt', cost_usd: null }, { kind: 'workflow' }, { kind: 'function', meets: false, missing: ['language'], cost_usd: 0 }] });
  });
  it('refuses an unknown tool, a budget over the limit and a save over a newer one', async () => {
    const r = await draft('vector'); const save = (body: object) => call('PATCH', `/revisions/${r.id}`, { expected_sha256: r.sha256, ...body });
    await expect(save({ tools: ['send_mail'] })).rejects.toMatchObject({ code: 'unknown_tool' }); await expect(save({ budget: { max_calls: 21, max_tokens: 4000, timeout_s: 60 } })).rejects.toMatchObject({ code: 'validation_error' });
    await expect(save({ expected_sha256: 'old', note: 'x' })).rejects.toMatchObject({ code: 'version_conflict' }); await expect(call('PATCH', `/revisions/${(await active('vector')).id}`, { expected_sha256: '', note: 'x' })).rejects.toMatchObject({ code: 'locked' });
  });
  it('keeps every evaluation, and only the newest counts', async () => {
    const r = await draft('foundry'); await report(r.id, 'blocked'); const now = await report(r.id, 'inconclusive'); expect(now).toMatchObject({ status: 'evaluated', evaluation: { verdict: 'inconclusive', kind: 'owner_report' } });
    expect((await call<A.Evaluations>('GET', `/revisions/${r.id}/evaluations`)).linked.map((e) => e.verdict)).toEqual(['inconclusive', 'blocked']);
  });
  it('links a comparison only when it names this version and the active one', async () => {
    const { items } = await call<A.Evaluations>('GET', '/revisions/rev-s3/evaluations'); expect(items.filter((c) => c.covers_revision)).toMatchObject([{ comparison_id: 'cmp-s1', verdict: 'pass' }]);
    await expect(call('POST', '/revisions/rev-s3/evaluation', { comparison_id: 'cmp-1' })).rejects.toMatchObject({ code: 'other_revision' });
  });
  it('lets a reason replace a missing evaluation, but never a blocked one', async () => {
    const r = await draft('prism'); const ask = (reason?: string) => call<T.Approval>('POST', `/revisions/${r.id}/request`, reason ? { without_evaluation_reason: reason } : {});
    await expect(ask()).rejects.toMatchObject({ code: 'not_evaluated' }); await report(r.id, 'blocked'); await expect(ask('I am sure')).rejects.toMatchObject({ code: 'blocked' });
    await report(r.id, 'inconclusive'); const a = await ask('Only words changed'); expect(Object.entries(a.preview)[0]).toEqual(['warning', 'The evaluation did not settle it. Your reason: Only words changed']);
    await decide(a, 'reject'); expect((await versions('prism')).find((x) => x.id === r.id)).toMatchObject({ status: 'evaluated', approval_id: null });
  });
  it('changes nothing when the version in use changed after the request', async () => {
    const [one, two] = [await draft('lens', { prompt: 'First' }), await draft('lens', { prompt: 'Second' })]; await report(one.id); await report(two.id);
    const [a, b] = [await call<T.Approval>('POST', `/revisions/${one.id}/request`, {}), await call<T.Approval>('POST', `/revisions/${two.id}/request`, {})]; await decide(a, 'approve'); await expect(decide(b, 'approve')).rejects.toMatchObject({ code: 'stale' });
    expect((await active('lens')).id).toBe(one.id); expect(core.approvals.find((x) => x.id === b.id)!.status).toBe('expired'); expect((await versions('lens')).find((x) => x.id === two.id)!.blockers.map((x) => x.code)).toContain('baseline_changed');
  });
  it('pins a run to the version it started with, and shows the active tools', async () => {
    const before = await active('radar'); const version = async (id: string) => (await call<A.Trace>('GET', `/traces/${id}`)).revision_id;
    const old = await start(); const r = await draft('radar', { tools: before.tools.slice(1) }); await report(r.id); await decide(await call<T.Approval>('POST', `/revisions/${r.id}/request`, {}), 'approve');
    expect(await version(await start())).toBe(r.id); expect(await version(old)).toBe(before.id); expect(await shown()).toBe(before.tools.length - 1);
    const back = await call<A.Release>('POST', '/agents/radar/rollback', { to_revision_id: before.id, expected_active_id: r.id, reason: 'It needs the tool' }); expect(back).toMatchObject({ kind: 'rollback', permission_changes: [{ kind: 'added', tool: before.tools[0] }] }); expect(await version(await start())).toBe(before.id); expect(await shown()).toBe(before.tools.length);
    await expect(call('POST', '/agents/radar/rollback', { to_revision_id: r.id, expected_active_id: r.id, reason: 'x' })).rejects.toMatchObject({ code: 'stale' });
  });
  it('keeps the owner text of a run out of its trace', async () => { const t = await call<A.Trace>('GET', '/traces/run-s1'); expect(JSON.stringify(t)).not.toContain('Which idea'); expect(t.run.label).toBe('Chat answer'); });
  it('closes a proposal only with a result, a version or a decision to keep', async () => {
    const p = await call<A.Proposal>('POST', '/proposals', { agent: 'signal', diagnosis: 'It is slow.' }); expect(p.note).toBe('No run shows this yet'); const save = (body: object) => call<A.Proposal>('PATCH', `/proposals/${p.id}`, { version: 1, ...body });
    await expect(save({ status: 'tested' })).rejects.toMatchObject({ code: 'validation_error' }); await expect(save({ status: 'accepted', decision: 'change' })).rejects.toMatchObject({ code: 'validation_error' }); expect(await save({ status: 'rejected', decision: 'keep' })).toMatchObject({ status: 'rejected' }); await expect(call('PATCH', `/proposals/${p.id}`, { version: 2, change: 'x' })).rejects.toMatchObject({ code: 'locked' });
  });
  it('has one active version for each agent in use', () => { for (const a of core.agents.filter((x) => x.status === 'active')) expect(revisions.filter((r) => r.agent === a.slug && r.status === 'active')).toHaveLength(1); });
});

const button = (name: string | RegExp) => screen.findByRole('button', { name });
const off = (el: HTMLElement) => expect(el).toHaveAttribute('aria-disabled', 'true');
const heading = (name: string | RegExp) => screen.findByRole('heading', { level: 1, name });
const box = async (name?: string | RegExp) => within(await screen.findByRole('dialog', name ? { name } : undefined));

const bare = (id: string, type: A.NodeType, io: Partial<A.FlowNode>) => ({ id, name: id, type, inputs: [], outputs: [], tool: null, destination: null, max_calls: 0, timeout_s: null, retries: 0, ...io }) as A.FlowNode;
it('asks for a limit of calls only when a plan calls something', () => { const port = [{ name: 'x', type: 'Text' }]; const v = validate({ nodes: [bare('a', 'start', { outputs: port }), bare('b', 'stop', { inputs: port })], edges: [{ id: 'e', from: { node: 'a', port: 'x' }, to: { node: 'b', port: 'x' } }], max_calls: 0 } as A.Flow); expect(v.issues.map((i) => i.code)).not.toContain('no_limit'); });

/** What was asked about a record after it was deleted. */
const after = (id: string) => { const at = sent.findIndex((x) => x.method === 'DELETE' && x.path.includes(id)); expect(at).toBeGreaterThan(-1); return sent.slice(at + 1).filter((x) => x.path.includes(id)).map((x) => `${x.method} ${x.path}`); };
describe('the LOOM screens', () => {
  it('shows where a setting counts, the lower limit, mock runs and hidden failures', async () => {
    renderApp('/loom/registry?agent=foundry'); expect(await heading(/^Foundry/)).toBeInTheDocument();
    const prompt = screen.getByRole('row', { name: /^Prompt/ }); expect(within(prompt).getByText('Changes the chat only')).toBeInTheDocument(); expect(screen.getByText('Your settings allow 3 calls, and the lower number wins')).toBeInTheDocument();
    expect(screen.getByText('Ended well, but a model step failed').nextSibling).toHaveTextContent('1'); expect(screen.getByText(/No run used a real model/)).toBeInTheDocument(); expect(screen.getByRole('heading', { name: 'Offers to send to' })).toBeInTheDocument(); expect(screen.queryByText(/only send/)).toBeNull();
  });
  it('says that a planned agent has nothing to show', async () => { helmIsPlanned(); renderApp('/loom/versions?agent=helm'); expect(await heading('Helm is planned')).toBeInTheDocument(); });
  it('shows no setup in use for a planned agent', async () => { helmIsPlanned(); renderApp('/loom/registry?agent=helm'); expect(await heading(/^Helm/)).toBeInTheDocument(); expect(screen.getByText(/has no setup yet/)).toBeInTheDocument(); expect(screen.queryByRole('heading', { name: 'Setup in use' })).toBeNull(); });
  it('follows the record when the address names another agent', async () => {
    const { router } = renderApp('/loom/traces/run-b1?agent=signal'); expect(await heading('Suggest a part')).toBeInTheDocument(); await waitFor(() => expect(router.state.location.search).toContain('agent=foundry')); await waitFor(() => expect(screen.getByRole('combobox', { name: 'Agent' })).toHaveValue('foundry'));
  });
  it('draws the circle, names its connections, and does not simulate it', async () => {
    const user = userEvent.setup(); renderApp('/loom/workflow/wfl-2?agent=signal'); expect(await screen.findByRole('button', { name: /^Text, from Write the draft to Check the claims, has a problem/ })).toBeInTheDocument(); expect(screen.getByRole('button', { name: 'Idea, from Idea chosen to Write the draft' })).toBeInTheDocument(); off(await button('Simulate'));
    await user.click(screen.getByRole('button', { name: /^Idea, from Check the claims to Write the draft/ })); await user.click(await button('Remove the connection')); expect(await screen.findByRole('heading', { name: 'No problems found' })).toBeInTheDocument(); expect(screen.getByText('Not saved yet')).toBeInTheDocument(); off(await button('Simulate'));
    await user.click(screen.getByRole('link', { name: 'Traces' })); const ask = await box('Leave without saving?'); await user.click(ask.getByRole('button', { name: 'Stay here' })); await user.click(await button('Drop my changes')); expect(await screen.findByRole('heading', { name: '1 problem' })).toBeInTheDocument();
  });
  it('never calls a plan without problems before it is checked', async () => {
    const user = userEvent.setup(); const plan = await call<A.Workflow>('POST', '/workflows', { copy_of: 'wfl-1' }); renderApp(`/loom/workflow/${plan.id}?agent=signal`); expect(await screen.findByRole('heading', { name: 'No problems found' })).toBeInTheDocument(); await user.click(await screen.findByRole('button', { name: 'Step' })); await user.keyboard('{Escape}'); expect(screen.queryByRole('heading', { name: 'No problems found' })).toBeNull(); expect(await screen.findByRole('heading', { name: /^\d+ problems?$/ })).toBeInTheDocument();
  });
  it('moves a step with the keyboard, keeps numbers only, and resets the layout', async () => {
    const user = userEvent.setup(); renderApp('/loom/workflow/wfl-1?agent=signal'); off(await button('Reset the layout')); const node = await button(/^Write the draft/); const before = node.style.left; node.focus(); await user.keyboard('{ArrowRight}{ArrowRight}'); expect((await button(/^Write the draft/)).style.left).not.toBe(before);
    expect(JSON.parse(localStorage.getItem('atlas.loom.layout.wfl-1')!)).toEqual({ d: { x: expect.any(Number), y: expect.any(Number) } }); await user.click(await button('Reset the layout')); expect((await button(/^Write the draft/)).style.left).toBe(before); expect(localStorage.getItem('atlas.loom.layout.wfl-1')).toBeNull();
  });
  it('holds the same facts in the list, in the order of the check', async () => {
    const user = userEvent.setup(); renderApp('/loom/workflow/wfl-1?agent=signal'); await user.click(await button('List')); const rows = (await screen.findAllByRole('listitem')).filter((li) => li.querySelector('.lm-number')); expect(rows.map((r) => r.querySelector('strong')!.textContent)).toEqual(['Idea chosen', 'Read the sources', 'Read the voice', 'Write the draft', 'Check numbers and claims', 'Draft saved']);
    expect(within(rows[3]!).getByText('sources: Source[]')).toBeInTheDocument(); expect(await screen.findByText('At most 4 calls, and the limit is 4')).toBeInTheDocument();
  });
  it('labels a dry run as simulated', async () => {
    const user = userEvent.setup(); renderApp('/loom/workflow/wfl-1?agent=signal'); await waitFor(async () => expect(await button('Simulate')).not.toHaveAttribute('aria-disabled')); await user.click(await button('Simulate')); const d = await box(/^Simulate/); await user.selectOptions(d.getByRole('combobox', { name: /^Write the draft/ }), 'Always fails'); await user.click(d.getByRole('button', { name: 'Run the simulation' }));
    const out = within(await d.findByRole('region', { name: 'Simulated result' })); expect(out.getByText('Simulated')).toBeInTheDocument(); expect(out.getByText('It stopped at "Write the draft" after 2 attempts.')).toBeInTheDocument(); expect(last('POST', /simulate$/).fail).toEqual([{ node: 'd', kind: 'error', times: 10 }]);
  });
  it('shows unknown time as unknown, and a failure behind a success', async () => {
    const view = renderApp('/loom/traces/run-s3?agent=signal'); expect(await screen.findByRole('heading', { name: 'The total time is unknown' })).toBeInTheDocument(); expect(screen.getByText('end unknown')).toBeInTheDocument(); expect(screen.queryByText(/, 0%/)).toBeNull(); view.unmount();
    renderApp('/loom/traces/run-b2?agent=foundry'); expect(await screen.findByText('Answer in the wrong form, although the run ended well')).toBeInTheDocument();
  });
  it('says what a step would save, and labels the run', async () => {
    const user = userEvent.setup(); renderApp('/loom/traces/run-b1?agent=foundry'); await user.click(await button(/^Read the answer/)); expect(await screen.findByText(/which is 2%\. This alone does not justify a rewrite\./)).toBeInTheDocument(); off(await button('Save the label'));
    await user.selectOptions(screen.getByRole('combobox', { name: 'What went wrong' }), 'Another reason'); await user.type(screen.getByRole('textbox', { name: 'Note' }), 'Too long'); await user.click(await button('Save the label')); expect(await button('Remove it')).toBeInTheDocument(); expect(last('POST', /labels$/)).toEqual({ run_id: 'run-b1', failure: 'other', note: 'Too long' }); await user.click(await button('Remove it')); expect(await button('Save the label')).toBeInTheDocument();
  });
  it('folds what did not change, and says what was added and removed', async () => {
    const user = userEvent.setup(); renderApp('/loom/versions/rev-s3?agent=signal'); const diff = within(await screen.findByRole('region', { name: 'Changes in the prompt' })); expect(diff.getByText(/Use only the tools/)).toHaveTextContent(/^Added: /); expect(diff.queryByText('You are SIGNAL.')).toBeNull(); await user.click(diff.getByRole('button', { name: 'Show 2 unchanged lines' })); expect(diff.getByText('You are SIGNAL.')).toBeInTheDocument();
    expect(screen.getByText('May no longer use read_draft')).toBeInTheDocument(); expect(screen.getByText(/This is lower, so it still wins/)).toBeInTheDocument(); await user.keyboard('s'); expect(await button('Side by side')).toHaveAttribute('aria-pressed', 'true'); expect(screen.getByText('Before')).toBeInTheDocument();
  });
  it('checks the budget and keeps the text after a conflict', async () => {
    const user = userEvent.setup(); const r = await draft('forge'); renderApp(`/loom/versions/${r.id}?agent=forge&form=edit`); const calls = await screen.findByRole('textbox', { name: /^Model calls/ }); await user.clear(calls); await user.type(calls, '50'); off(await button('Save the draft')); expect(calls).toBeInvalid(); await user.clear(calls); await user.type(calls, '2');
    await call('PATCH', `/revisions/${r.id}`, { expected_sha256: r.sha256, prompt: 'Changed elsewhere' }); await user.click(await button('Save the draft')); expect(await screen.findByText(/changed somewhere else/)).toBeInTheDocument(); expect(calls).toHaveValue('2'); await user.click(await button('Load the saved version')); await waitFor(() => expect(screen.getByRole('textbox', { name: /^Prompt/ })).toHaveValue('Changed elsewhere'));
  });
  it('calls an owner report by its name, and blocks a blocked one', async () => {
    const user = userEvent.setup(); const r = await draft('forge', { prompt: 'Another' }); renderApp(`/loom/versions/${r.id}?agent=forge`); await user.click(await button('Link an evaluation')); let d = await box(/^Evaluation of/); await user.click(d.getByRole('button', { name: 'Your own report' })); off(d.getByRole('button', { name: 'Link my report' }));
    await user.selectOptions(await d.findByRole('combobox', { name: 'Report' }), 'art-1'); await user.click(d.getByRole('radio', { name: /^Blocked/ })); await user.click(d.getByRole('button', { name: 'Link my report' })); await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull()); await waitFor(() => off(screen.getByRole('button', { name: 'Ask to use it' }))); expect(screen.getByText('your own report')).toBeInTheDocument(); expect(screen.queryByText(/tested/i)).toBeNull();
    await user.click(await button('Link another evaluation')); d = await box(/^Evaluation of/); await user.click(d.getByRole('button', { name: 'Your own report' })); await user.selectOptions(await d.findByRole('combobox', { name: 'Report' }), 'art-1'); await user.click(d.getByRole('radio', { name: /^Passed/ })); await user.click(d.getByRole('button', { name: 'Link my report' })); expect(await screen.findByRole('heading', { name: 'Evaluations' })).toBeInTheDocument(); expect(await screen.findByText(/^No longer counts/)).toBeInTheDocument();
  });
  it('asks for a reason when no evaluation is linked', async () => {
    const user = userEvent.setup(); const r = await draft('forge', { prompt: 'Third' }); const { router } = renderApp(`/loom/versions/${r.id}?agent=forge&form=request`); const d = await box(/^Use version/); expect(d.getByText(/The request says so in its first line/)).toBeInTheDocument(); off(d.getByRole('button', { name: 'Make the request' })); await user.type(d.getByRole('textbox'), 'Only words'); await user.click(d.getByRole('button', { name: 'Make the request' }));
    await waitFor(() => expect(router.state.location.pathname).toBe('/approvals')); const { approval_id } = (await versions('forge')).find((x) => x.id === r.id)!; expect(router.state.location.search).toBe(`?id=${approval_id}`); expect(await screen.findByText('Not evaluated. Your reason: Only words')).toBeInTheDocument(); const shown = within(screen.getByText('Not evaluated. Your reason: Only words').closest('dl')!); expect(shown.getAllByRole('term')[0]).toHaveTextContent('Warning'); expect(screen.getByText('The setup of Forge, for new runs')).toBeInTheDocument(); expect(shown.queryAllByRole('definition').filter((d) => !d.textContent)).toEqual([]);
    const old = (await active('forge')).id; await user.click(screen.getByRole('link', { name: 'Compare the two versions' })); await waitFor(() => expect(router.state.location.pathname).toBe(`/loom/versions/${r.id}`)); expect(router.state.location.search).toBe(`?agent=forge&against=${old}`); expect(await screen.findByRole('combobox', { name: 'Compared with' })).toHaveValue(old);
  });
  it('never asks for a deleted plan or draft again', async () => {
    const user = userEvent.setup();
    const plan = await call<A.Workflow>('POST', '/workflows', { copy_of: 'wfl-1' }); const view = renderApp(`/loom/workflow/${plan.id}?agent=signal`); await user.click(await button('Delete')); await user.click((await box(/^Delete/)).getByRole('button', { name: 'Delete the plan' })); await waitFor(() => expect(view.router.state.location.pathname).toBe('/loom/workflow')); expect(await heading('Write a draft')).toBeInTheDocument(); await new Promise((r) => { setTimeout(r, 300); }); expect(after(plan.id)).toEqual([]); view.unmount();
    const made = await draft('radar'); const next = renderApp(`/loom/versions/${made.id}?agent=radar`); await user.click(await button('Delete')); await user.click((await box(/^Delete/)).getByRole('button', { name: 'Delete the draft' })); await waitFor(() => expect(next.router.state.location.pathname).not.toContain(made.id)); expect(await heading('Version 1')).toBeInTheDocument(); await new Promise((r) => { setTimeout(r, 300); }); expect(after(made.id)).toEqual([]);
  });
  it('opens exactly the request of a version, also when a newer one waits', async () => {
    const mine = await draft('prism', { prompt: 'Mine' }); const asked = await call<T.Approval>('POST', `/revisions/${mine.id}/request`, { without_evaluation_reason: 'Mine' }); const other = await draft('vector', { prompt: 'Other' }); await call('POST', `/revisions/${other.id}/request`, { without_evaluation_reason: 'Newer' });
    const view = renderApp(`/loom/versions/${mine.id}?agent=prism`); expect(await screen.findByRole('link', { name: 'Open the request' })).toHaveAttribute('href', `/approvals?id=${asked.id}`); view.unmount();
    const user = userEvent.setup(); renderApp('/loom/releases?agent=prism'); await user.click(await screen.findByRole('link', { name: 'Decide about the request' })); expect(await heading(/^Promote PRISM/)).toBeInTheDocument(); expect(screen.getByText('Not evaluated. Your reason: Mine')).toBeInTheDocument();
  });
  it('lists what a way back returns before it is confirmed', async () => {
    const before = await active('loom'); const r = await draft('loom', { tools: before.tools.slice(1), budget: { ...before.budget, max_calls: 2 } }); await report(r.id); await decide(await call<T.Approval>('POST', `/revisions/${r.id}/request`, {}), 'approve');
    const user = userEvent.setup(); renderApp('/loom/releases?agent=loom'); await waitFor(async () => expect(await button('Go back to an earlier version')).not.toHaveAttribute('aria-disabled')); await user.click(await button('Go back to an earlier version')); const d = await box('Go back to an earlier version'); expect(await d.findByText(`May use ${before.tools[0]} again`)).toBeInTheDocument(); expect(d.getByText('Model calls: 2 becomes 12')).toBeInTheDocument(); off(d.getByRole('button', { name: 'Use the earlier version' })); await user.type(d.getByRole('textbox'), 'It needs the tool'); await user.click(d.getByRole('button', { name: 'Use the earlier version' })); expect(await heading('Version 1 is in use')).toBeInTheDocument();
  });
  it('writes a proposal from a run, and takes one suggestion', async () => {
    const user = userEvent.setup(); renderApp('/loom/traces/run-s1?agent=signal'); await user.click(await screen.findByRole('link', { name: 'Propose a change' })); const d = await box('New proposal'); expect(await d.findByRole('checkbox', { name: /^Chat answer/ })).toBeChecked(); await user.type(d.getByRole('textbox', { name: 'What goes wrong' }), 'It asks for a tool that is missing'); await user.click(d.getByRole('button', { name: 'Save the proposal' })); expect(await heading('It asks for a tool that is missing')).toBeInTheDocument(); expect(last('POST', /proposals$/).failure_run_ids).toEqual(['run-s1']); off(await button('Accept the change'));
    await user.click(await button('Suggest improvements')); await user.click(await button('Accept suggestion 1')); expect(await screen.findByText('The samples changed, and not the prompt.', { selector: 'section > p' })).toBeInTheDocument(); await user.click(await button('Keep the current version')); expect(await screen.findByText('You kept the version in use.')).toBeInTheDocument();
  });
  it('compares by the chosen needs, with unknown cost and care', async () => {
    const user = userEvent.setup(); renderApp('/loom/workflow?agent=signal&form=compare'); const d = await box(/^Compare ways/); off(d.getByRole('button', { name: 'Compare' })); await user.type(d.getByRole('textbox', { name: /^Task/ }), 'Rename files by date'); await user.click(d.getByRole('checkbox', { name: 'Fixed rules are enough' })); await user.click(d.getByRole('button', { name: 'Compare' })); expect(await d.findByRole('heading', { name: 'Plain function is enough' })).toBeInTheDocument(); expect(d.getByText('1 model call, 1 step, care unknown, cost unknown')).toBeInTheDocument(); expect(last('POST', /compare$/).options[0].maintenance_hours).toBeNull();
  });
});
