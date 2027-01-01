// Synthetic LOOM data, with the contract's rules in small: a real check of the graph, real span arithmetic, and compare-and-swap for promotion.
import type * as A from '@/api/architect';
import type * as T from '@/api/types';
import * as core from './core';
import { compare, comparisonRows, comparisons, contracts, datasets, type Row } from './eval';
import { ago, ahead, DAY, Fail, fakeHash, find, type On, page, scenario, uid } from './util';

type Body = Record<string, unknown>;
const TEST = import.meta.env.MODE === 'test';
const fresh = scenario() === 'fresh';
const now = () => new Date().toISOString();
const invalid = (message: string, code = 'validation_error', details?: unknown): never => { throw new Fail(422, code, message, details); };
const conflict = (code: string, message: string): never => { throw new Fail(409, code, message); };
const LIMITS: A.Budget = { max_calls: 20, max_tokens: 65_536, timeout_s: 600 };
const LEAST: A.Budget = { max_calls: 1, max_tokens: 256, timeout_s: 10 };
/** The preference for calls in one run. It wins over a higher budget. */
const PREFERRED = 3;
const RUN_LABEL: Record<string, string> = { chat: 'Chat answer', content_draft: 'Write a draft', content_edit: 'Edit a draft', build_suggest: 'Suggest a part' };
const NODES: A.NodeType[] = ['start', 'step', 'check', 'model', 'tool', 'handoff', 'stop'];
const FAILURES: A.Failure[] = ['model_error', 'tool_error', 'timeout', 'budget', 'cancelled', 'invalid_output', 'other'];
const ALL: T.AgentSlug[] = ['helm', 'forge', 'prism', 'vector', 'signal', 'foundry', 'radar', 'lens', 'loom'];
const SENDS: Partial<Record<T.AgentSlug, T.AgentSlug[]>> = { forge: ['vector', 'signal'], prism: ['forge', 'lens', 'signal', 'radar'], helm: ALL.filter((a) => a !== 'helm'), foundry: ['signal', 'lens', 'helm', 'vector'], radar: ['foundry', 'helm'] };
const JOBS: Partial<Record<T.AgentSlug, string[]>> = { signal: ['content_draft', 'content_edit'], foundry: ['build_suggest', 'build_index'], radar: ['intel_suggest'], prism: ['research_suggest'], vector: ['career_match'], lens: ['eval_replay'], helm: ['chief_plan'] };
const CONTEXTS: Partial<Record<T.AgentSlug, string[]>> = { signal: ['draft', 'idea'], foundry: ['product', 'work_item', 'adr'], radar: ['product_decision', 'memo'], prism: ['paper', 'paper_review', 'experiment'], lens: ['comparison'], loom: ['revision', 'trace', 'loom_proposal'] };
const agentOf = (slug: string | null | undefined) => core.agents.find((a) => a.slug === slug) ?? invalid('This agent does not exist.');
/** What the code registers. `/agents` shows only what the active version uses. */
const REGISTERED = new Map(core.agents.map((a) => [a.slug, [...a.tools]]));
const toolsOf = (slug: string) => REGISTERED.get(agentOf(slug).slug)!.map((t) => t.name);

// ---- The graph
const calling = (n: A.FlowNode) => n.type === 'model' || n.type === 'tool';
const walk = (from: string[], next: (id: string) => string[]) => { const seen = new Set(from); const todo = [...from]; while (todo.length) for (const id of next(todo.pop()!)) if (!seen.has(id)) { seen.add(id); todo.push(id); } return seen; };
export function validate(flow: A.Flow, agent?: string | null): A.Validation {
  const { nodes, edges } = flow; const issues: A.Issue[] = []; const add = (code: A.IssueCode, text: string, node_ids: string[] = [], edge_ids: string[] = []) => void issues.push({ code, text, node_ids, edge_ids });
  const byId = new Map(nodes.map((n) => [n.id, n])); const name = (id: string) => byId.get(id)?.name ?? id;
  for (const list of [nodes, edges]) for (const id of new Set(list.map((x) => x.id).filter((x, i, all) => all.indexOf(x) !== i))) add('duplicate_id', `"${id}" is used twice.`, list === nodes ? [id] : [], list === edges ? [id] : []);
  const good = edges.filter((e) => {
    const out = byId.get(e.from.node)?.outputs.find((p) => p.name === e.from.port); const into = byId.get(e.to.node)?.inputs.find((p) => p.name === e.to.port);
    if (!out || !into) { add('missing_reference', `A connection leads ${out ? 'to' : 'from'} something that does not exist.`, [], [e.id]); return false; }
    if (out.type !== into.type) add('type_mismatch', `${name(e.from.node)} gives ${out.type}, but ${name(e.to.node)} needs ${into.type}.`, [e.from.node, e.to.node], [e.id]); return true;
  });
  const fed = new Set(good.map((e) => `${e.to.node} ${e.to.port}`)); for (const n of nodes) if (n.type !== 'start') for (const p of n.inputs) if (!fed.has(`${n.id} ${p.name}`)) add('missing_reference', `Nothing is connected to the input "${p.name}" of ${n.name}.`, [n.id]);
  const starts = nodes.filter((n) => n.type === 'start'); const stops = nodes.filter((n) => n.type === 'stop');
  if (!starts.length) add('no_start', 'There is no start.'); if (!stops.length) add('no_stop', 'There is no stop.');
  const down = (id: string) => good.filter((e) => e.from.node === id).map((e) => e.to.node); const reached = walk(starts.map((n) => n.id), down); const ends = walk(stops.map((n) => n.id), (id) => good.filter((e) => e.to.node === id).map((e) => e.from.node));
  for (const n of nodes) { if (starts.length && !reached.has(n.id)) add('unreachable', `${n.name} is never reached.`, [n.id]); else if (stops.length && !ends.has(n.id)) add('dead_end', `${n.name} does not lead to a stop.`, [n.id]); }
  // An edge is in a cycle exactly when its start can be reached from its end.
  const loop = good.filter((e) => walk([e.to.node], down).has(e.from.node)); if (loop.length) add('cycle', `These connections form a circle: ${loop.map((e) => `${name(e.from.node)} to ${name(e.to.node)}`).join(', ')}.`, [...new Set(loop.flatMap((e) => [e.from.node, e.to.node]))], loop.map((e) => e.id));
  for (const n of nodes) {
    if (calling(n) && n.max_calls < 1) add('no_limit', `${n.name} has no limit of calls.`, [n.id]); if (calling(n) && n.timeout_s === null) add('no_limit', `${n.name} has no time limit.`, [n.id]);
    if (n.type === 'tool' && (!n.tool || (agent && !toolsOf(agent).includes(n.tool)))) add('unknown_tool', n.tool ? `${n.name} uses "${n.tool}", which this agent does not have.` : `${n.name} names no tool.`, [n.id]);
    if (n.type === 'handoff' && (!n.destination || (agent && !(SENDS[agent as T.AgentSlug] ?? []).includes(n.destination)))) add('unauthorized_destination', n.destination ? `${n.name} sends to ${n.destination.toUpperCase()}, which is not allowed.` : `${n.name} names no destination.`, [n.id]);
  }
  // Every branch counts, because a plan does not say which one runs.
  const asking = nodes.filter((n) => calling(n) && reached.has(n.id)); const most = asking.reduce((sum, n) => sum + n.max_calls * (n.retries + 1), 0); if (asking.length && flow.max_calls < 1) add('no_limit', 'The plan has no limit of calls.'); else if (most > flow.max_calls) add('too_many_calls', `The steps may make ${most} calls, and the limit is ${flow.max_calls}.`, asking.filter((n) => n.max_calls).map((n) => n.id));
  const order: string[] = []; if (!loop.length) { const left = new Map(nodes.map((n) => [n.id, good.filter((e) => e.to.node === n.id).length])); while (left.size) { const id = [...left].filter(([, n]) => !n).map(([x]) => x).toSorted()[0]; if (id === undefined) break; left.delete(id); order.push(id); for (const to of down(id)) if (left.has(to)) left.set(to, left.get(to)! - 1); } }
  return { valid: !issues.length, issues, order: loop.length || order.length < byId.size ? null : order, calls: { most } };
}
const port = (text: string): A.Port[] => text.split(',').filter(Boolean).map((p) => { const [name, type] = p.split(':'); return { name: name!, type: type! }; });
const node = (id: string, name: string, type: A.NodeType, inputs: string, outputs: string, patch: Partial<A.FlowNode> = {}): A.FlowNode => ({ id, name, type, inputs: port(inputs), outputs: port(outputs), tool: null, destination: null, max_calls: 0, timeout_s: null, retries: 0, ...patch });
const edge = (from: string, to: string): A.FlowEdge => { const [a, b] = [from.split('.'), to.split('.')]; return { id: `${from}-${to}`, from: { node: a[0]!, port: a[1]! }, to: { node: b[0]!, port: b[1]! } }; };
type StoredFlow = Omit<A.Workflow, 'issues'>;
export const workflows: StoredFlow[] = fresh ? [] : [
  { id: 'wfl-1', version: 1, agent: 'signal', title: 'Write a draft', purpose: 'From an idea with approved sources to a draft with checked claims', kind: 'workflow', source: 'code', is_demo: true, max_calls: 4,
    nodes: [node('a', 'Idea chosen', 'start', '', 'idea:Idea'), node('b', 'Read the sources', 'tool', 'idea:Idea', 'sources:Source[]', { tool: 'read_ideas', max_calls: 1, timeout_s: 5 }), node('c', 'Read the voice', 'tool', 'idea:Idea', 'voice:Voice', { tool: 'read_voice', max_calls: 1, timeout_s: 5 }), node('d', 'Write the draft', 'model', 'sources:Source[],voice:Voice', 'text:Text', { max_calls: 1, timeout_s: 60, retries: 1 }), node('e', 'Check numbers and claims', 'check', 'text:Text', 'draft:Draft'), node('f', 'Draft saved', 'stop', 'draft:Draft', '')],
    edges: [edge('a.idea', 'b.idea'), edge('a.idea', 'c.idea'), edge('b.sources', 'd.sources'), edge('c.voice', 'd.voice'), edge('d.text', 'e.text'), edge('e.draft', 'f.draft')] },
  { id: 'wfl-2', version: 3, agent: 'signal', title: 'Write a draft and ask again', purpose: 'Let a second call repair a draft that fails its check', kind: 'workflow', source: 'owner', is_demo: true, max_calls: 2,
    nodes: [node('a', 'Idea chosen', 'start', '', 'idea:Idea'), node('b', 'Write the draft', 'model', 'idea:Idea', 'text:Text', { max_calls: 1, timeout_s: 60, retries: 1 }), node('c', 'Check the claims', 'check', 'text:Text', 'draft:Draft,again:Idea'), node('d', 'Draft saved', 'stop', 'draft:Draft', '')],
    edges: [edge('a.idea', 'b.idea'), edge('b.text', 'c.text'), edge('c.again', 'b.idea'), edge('c.draft', 'd.draft')] },
];
const showFlow = (w: StoredFlow): A.Workflow => structuredClone({ ...w, issues: validate(w, w.agent).issues });

// ---- Time. Each moment counts once, for the first of these kinds, so that the kinds and the unknown time are exactly the whole.
const KINDS = ['model', 'tool', 'local', 'queue'] as const;
type Piece = { from: number; to: number; running: A.Span[] };
const closed = (spans: A.Span[]) => spans.filter((s) => s.end_ms !== null && s.end_ms > s.start_ms && s.kind !== 'unknown');
function pieces(spans: A.Span[], wall: number): Piece[] {
  const known = closed(spans); const cuts = [...new Set([0, wall, ...known.flatMap((s) => [s.start_ms, s.end_ms!])])].toSorted((a, b) => a - b);
  return cuts.slice(1).map((to, i) => { const from = cuts[i]!; const running = known.filter((s) => s.start_ms <= from && s.end_ms! >= to); return { from, to, running: running.filter((s) => !running.some((x) => x.parent === s.id)) }; });
}
export function analyse(spans: A.Span[], failure: A.Failure | null): Omit<A.Simulation, 'run' | 'outcome' | 'calls' | 'text'> {
  const none = { queue: null, model: null, tool: null, local: null, unknown: null };
  if (!spans.length) return { spans, wall_ms: null, by_kind: none, critical_path: [], overlaps: false, missing: ['spans'], repeated: [], failure };
  const open = spans.some((s) => s.end_ms === null); const wall = Math.max(0, ...closed(spans).map((s) => s.end_ms!)); const all = pieces(spans, wall);
  const gaps: A.Span[] = []; for (const p of all) { if (p.running.length) continue; const last = gaps.at(-1); if (last?.end_ms === p.from) last.end_ms = p.to; else gaps.push({ id: `gap-${gaps.length + 1}`, parent: null, label: 'Not measured', kind: 'unknown', start_ms: p.from, end_ms: p.to, state: 'unknown', simulated: false }); }
  const kinds: Record<A.SpanKind, number | null> = { queue: 0, model: 0, tool: 0, local: 0, unknown: 0 }; for (const p of all) { const kind = KINDS.find((k) => p.running.some((s) => s.kind === k)) ?? 'unknown'; kinds[kind]! += p.to - p.from; }
  // Back from the end: the step that ran longest up to this moment decides.
  const path: string[] = []; let end = wall; while (end > 0) { const p = all.findLast((x) => x.to <= end && x.running.length); if (!p) break; const s = p.running.toSorted((a, b) => a.start_ms - b.start_ms || a.id.localeCompare(b.id))[0]!; if (!path.includes(s.id)) path.unshift(s.id); end = Math.min(s.start_ms, p.from); }
  const labels = spans.filter((s) => s.kind === 'model' || s.kind === 'tool').map((s) => s.label); const repeated = [...new Set(labels)].map((label) => ({ label, count: labels.filter((l) => l === label).length })).filter((r) => r.count > 1);
  return { spans: [...spans, ...gaps].toSorted((a, b) => a.start_ms - b.start_ms || (a.end_ms ?? 0) - (b.end_ms ?? 0)), wall_ms: open ? null : wall, by_kind: open ? none : kinds, critical_path: open ? [] : path, overlaps: all.some((p) => p.running.length > 1), missing: [...(gaps.length ? [`${gaps.reduce((n, g) => n + g.end_ms! - g.start_ms, 0)} ms between the steps`] : []), ...(open ? ['The end of a step'] : [])], repeated, failure };
}
const seconds = (ms: number) => (ms >= 100 ? `${(ms / 1000).toFixed(1)} s` : `${ms} ms`);
/** An upper bound: only the time in which nothing else was running is saved. */
export function whatIf(trace: Pick<A.Trace, 'spans' | 'wall_ms'>, remove: string[]): A.WhatIf {
  const { spans, wall_ms: wall } = trace; if (wall === null) return conflict('not_measured', 'This run was not measured to its end.'); if (remove.some((id) => !spans.some((s) => s.id === id && s.kind !== 'unknown'))) invalid('Choose steps of this run.');
  const gone = new Set(remove); for (let size = -1; size !== gone.size;) { size = gone.size; for (const s of spans) if (s.parent && gone.has(s.parent)) gone.add(s.id); }
  const saved = pieces(spans, wall).filter((p) => p.running.length && p.running.every((s) => gone.has(s.id))).reduce((n, p) => n + p.to - p.from, 0); const percent = wall ? Math.round((saved / wall) * 1000) / 10 : 0;
  return { wall_ms: wall - saved, saved_ms: saved, saved_percent: percent, text: saved ? `Without this, the run takes at most ${seconds(saved)} less of ${seconds(wall)}, which is ${percent}%.${percent <= 5 ? ' This alone does not justify a rewrite.' : ''}` : 'This saves no time, because something else runs at the same time.' };
}
const span = (id: string, label: string, kind: A.SpanKind, start_ms: number, end_ms: number | null, state: A.Span['state'] = 'done', simulated = false): A.Span => ({ id, parent: null, label, kind, start_ms, end_ms, state, simulated });
type StoredTrace = { run: T.Run; revision_id: string | null; spans: A.Span[]; failure: A.Failure | null };
const real = (id: string, agent: T.AgentSlug, title: string, status: T.RunStatus, days: number, revision_id: string | null, failure: A.Failure | null, spans: A.Span[], patch: Partial<T.Run> = {}): StoredTrace => { const run = core.run(id, agent, title, status, days * DAY, { kind: 'content_draft', duration_ms: spans.length ? Math.max(0, ...closed(spans).map((s) => s.end_ms!)) : 4200, ...patch }); core.runs.push(run); return { run, revision_id, spans, failure }; };
export const traces: StoredTrace[] = fresh ? [] : [
  real('run-s1', 'signal', 'Which idea should I write next?', 'failed', 1, 'rev-s2', 'invalid_output', [span('s1', 'Waiting in the queue', 'queue', 0, 420), span('s2', 'read_ideas', 'tool', 420, 660), span('s3', 'read_voice', 'tool', 450, 780), span('s4', 'Model call', 'model', 800, 9100, 'failed'), span('s5', 'Model call', 'model', 9320, 12_800, 'failed')], { kind: 'chat', error: { code: 'execution_error', message: 'The answer did not have the expected form.' } }),
  real('run-s2', 'signal', 'Write a draft', 'succeeded', 2, 'rev-s2', null, [span('s1', 'Waiting in the queue', 'queue', 0, 150), span('s2', 'read_ideas', 'tool', 150, 400), span('s3', 'read_voice', 'tool', 160, 480), span('s4', 'Model call', 'model', 480, 7900), span('s5', 'Save the draft', 'local', 7900, 7960)]),
  real('run-b1', 'foundry', 'Suggest slices', 'succeeded', 3, 'rev-foundry', null, [span('s1', 'Model call', 'model', 0, 4900), span('s2', 'Second model call', 'model', 4900, 9800), span('s3', 'Read the answer', 'local', 9800, 10_000)], { kind: 'build_suggest' }),
  real('run-b2', 'foundry', 'Suggest a brief', 'succeeded', 5, 'rev-foundry', 'invalid_output', [span('s1', 'Waiting in the queue', 'queue', 0, 60), span('s2', 'Model call', 'model', 60, 3100, 'failed')], { kind: 'build_suggest' }),
  real('run-s3', 'signal', 'Make a post shorter', 'cancelled', 4, 'rev-s1', 'cancelled', [span('s1', 'Waiting in the queue', 'queue', 0, 90), span('s2', 'Model call', 'model', 90, null, 'lost')], { kind: 'content_edit', duration_ms: null }),
  real('run-s4', 'signal', 'Write a draft', 'succeeded', 40, null, null, []),
];
export const labels: A.RunLabel[] = [];
const brief = ({ id, agent, kind, status, created_at, started_at, finished_at, duration_ms, provider, model, is_mock, parent_run_id, usage, error }: T.Run): A.TraceRun => ({ id, agent, kind, status, created_at, started_at, finished_at, duration_ms, provider, model, is_mock, parent_run_id, usage, label: RUN_LABEL[kind] ?? kind, error_code: error?.code ?? null });
/** A new run keeps the version that is active when it starts. */
export function pin(run: T.Run) { traces.unshift({ run, revision_id: activeOf(run.agent)?.id ?? null, failure: null, get spans() { return run.duration_ms === null ? [] : [span('s1', 'Waiting in the queue', 'queue', 0, 120), span('s2', 'Model call', 'model', 120, run.duration_ms - 20), span('s3', 'Save the answer', 'local', run.duration_ms - 20, run.duration_ms)]; } }); return run; }
const showTrace = (t: StoredTrace): A.Trace => structuredClone({ run: brief(t.run), revision_id: t.revision_id, revision_number: revisions.find((r) => r.id === t.revision_id)?.number ?? null, label: labels.find((l) => l.run_id === t.run.id) ?? null, ...analyse(t.spans, t.failure) });

// ---- Revisions
type Stored = Omit<A.Revision, 'permission_changes' | 'blockers'> & { /** The version in use and the model when the evaluation was linked. */ bound?: { active: string; model: string }; /** Earlier evaluations, newest first. They are kept, but no longer count. */ earlier?: A.Evaluation[] };
const prompt = (name: string, job: string, extra: string[] = []) => [`You are ${name}.`, job, '', 'Work only with the records that you are given.', 'Name the source of every number.', 'If something is not known, say that it is not known.', 'Do not fill a gap with a guess.', '', 'Write in plain words and short sentences.', 'Use the words of the owner where they are clear.', 'Leave out praise and general advice.', '', ...extra, 'Return the fields in the order that was asked for.', 'Stop when the task is done.'].join('\n');
const hashOf = (r: Pick<Stored, 'prompt' | 'model_profile' | 'budget' | 'tools'>) => fakeHash(JSON.stringify([r.prompt, r.model_profile, r.budget, r.tools.toSorted()]));
const revision = (id: string, agent: T.AgentSlug, number: number, status: A.RevisionStatus, days: number, patch: Partial<Stored> = {}): Stored => { const a = agentOf(agent); const r = { id, agent, number, parent_id: null, status, prompt: prompt(a.name, a.description), model_profile: a.model_profile as A.Profile, budget: a.budget, tools: a.tools.map((t) => t.name), note: '', sha256: '', created_by: 'seed' as const, created_at: ago(days * DAY), evaluation: null, approval_id: null, activated_at: status === 'active' || status === 'retired' ? ago(days * DAY) : null, ...structuredClone(patch) }; return { ...r, sha256: hashOf(r) }; };
const LONG = ['Write one idea in each post.', 'Never state a result that the sources do not show.', ''];
export const revisions: Stored[] = [
  ...core.agents.filter((a) => a.slug !== 'signal' && a.status === 'active').map((a) => revision(`rev-${a.slug}`, a.slug, 1, 'active', 30)),
  ...(fresh ? [revision('rev-s1', 'signal', 1, 'active', 30)] : [
    revision('rev-s1', 'signal', 1, 'retired', 30, { prompt: prompt('SIGNAL', 'Draft posts from work you approve.') }),
    revision('rev-s2', 'signal', 2, 'active', 12, { parent_id: 'rev-s1', created_by: 'owner', note: 'One idea in each post', prompt: prompt('SIGNAL', 'Draft posts from work you approve.', LONG), evaluation: { verdict: 'pass', kind: 'owner_report', covers_revision: true, title: 'Twelve drafts read by hand', reasons: ['No draft stated a number without a source.'], comparison_id: null, report_artifact_id: 'art-1', linked_at: ago(13 * DAY) } }),
    revision('rev-s3', 'signal', 3, 'draft', 0, { parent_id: 'rev-s2', created_by: 'owner', note: 'Forbid tools that do not exist', prompt: prompt('SIGNAL', 'Draft posts from work you approve.', LONG).replace('Name the source of every number.', 'Name the source of every number.\nUse only the tools in your list. Do not invent another one.'), budget: { max_calls: 8, max_tokens: 40_000, timeout_s: 180 }, tools: ['read_ideas', 'read_voice'] }),
  ]),
];
const modelOf = (r: Pick<Stored, 'model_profile'>) => { const p = core.profiles.find((x) => x.profile === r.model_profile); return `${p?.provider} ${p?.model} ${p?.temperature}`; };
const activeOf = (agent: string) => revisions.find((r) => r.agent === agent && r.status === 'active');
const permissions = (from: string[], to: string[]): A.PermissionChange[] => [...to.filter((t) => !from.includes(t)).map((tool) => ({ kind: 'added' as const, tool, text: `May use ${tool} again` })), ...from.filter((t) => !to.includes(t)).map((tool) => ({ kind: 'removed' as const, tool, text: `May no longer use ${tool}` }))];
const budgets = (a: A.Budget, b: A.Budget): A.Change[] => (Object.keys(a) as (keyof A.Budget)[]).filter((k) => a[k] !== b[k]).map((field) => ({ field, old: a[field], new: b[field] }));
function blockersOf(r: Stored): A.Revision['blockers'] {
  const out: A.Revision['blockers'] = []; const active = activeOf(r.agent); const add = (code: string, text: string) => void out.push({ code, text }); if (r.status === 'active' || r.status === 'retired') return out;
  if (r.status === 'awaiting_approval') add('waiting', 'It waits for your approval.'); if (active?.sha256 === r.sha256) add('no_change', 'It is the same as the version in use.');
  if (!r.evaluation) add('not_evaluated', 'No evaluation is linked.'); else if (!r.evaluation.covers_revision) add('other_revision', 'The evaluation is about another version.'); else if (r.evaluation.verdict !== 'pass') add('evaluation', r.evaluation.verdict === 'blocked' ? 'The evaluation says that it must not be used.' : 'The evaluation did not settle it.');
  if (r.evaluation && r.bound && r.bound.active !== active?.id) add('baseline_changed', 'Another version is in use since the evaluation.'); if (r.evaluation && r.bound && r.bound.model !== modelOf(r)) add('model_changed', 'The model behind this profile changed since the evaluation.');
  return out;
}
const show = ({ bound, earlier: _earlier, ...r }: Stored): A.Revision => structuredClone({ ...r, permission_changes: permissions(activeOf(r.agent)?.tools ?? [], r.tools), blockers: blockersOf({ ...r, ...(bound ? { bound } : {}) }) });
const lines = (a: string, b: string): A.DiffPart[] => {
  const [x, y] = [a.split('\n'), b.split('\n')]; const n = Array.from({ length: x.length + 1 }, () => Array.from({ length: y.length + 1 }, () => 0)); for (let i = x.length - 1; i >= 0; i -= 1) for (let j = y.length - 1; j >= 0; j -= 1) n[i]![j] = x[i] === y[j] ? n[i + 1]![j + 1]! + 1 : Math.max(n[i + 1]![j]!, n[i]![j + 1]!);
  const out: A.DiffPart[] = []; const add = (kind: A.DiffPart['kind'], text: string) => { const last = out.at(-1); if (last?.kind === kind) last.text += `\n${text}`; else out.push({ kind, text }); }; let [i, j] = [0, 0];
  while (i < x.length || j < y.length) { if (i < x.length && j < y.length && x[i] === y[j]) { add('same', x[i]!); i += 1; j += 1; } else if (i < x.length && (j === y.length || n[i + 1]![j]! >= n[i]![j + 1]!)) { add('old', x[i]!); i += 1; } else { add('new', y[j]!); j += 1; } } return out;
};
const diffOf = (a: Stored, b: Stored): A.Diff => ({ prompt: lines(a.prompt, b.prompt), settings: a.model_profile === b.model_profile ? [] : [{ field: 'model_profile', old: a.model_profile, new: b.model_profile }], permission_changes: permissions(a.tools, b.tools), budget_change: budgets(a.budget, b.budget) });
const inWords = (c: A.Change) => `${c.field.replaceAll('_', ' ')}: ${String(c.old)} becomes ${String(c.new)}`;
const ref = (r: Stored): A.RevisionRef => ({ revision_id: r.id, number: r.number, sha256: r.sha256 });
export const releases: A.Release[] = fresh ? [] : [{ id: 'rel-1', agent: 'signal', from: ref(revisions.find((r) => r.id === 'rev-s1')!), to: ref(revisions.find((r) => r.id === 'rev-s2')!), kind: 'promotion', at: ago(12 * DAY), reason: 'One idea in each post', evaluation: revisions.find((r) => r.id === 'rev-s2')!.evaluation, running_on_old: 0, permission_changes: [], budget_change: [] }];
function swap(from: Stored, to: Stored, kind: A.Release['kind'], reason: string): A.Release {
  const change = { permission_changes: permissions(from.tools, to.tools), budget_change: budgets(from.budget, to.budget) };
  from.status = 'retired'; Object.assign(to, { status: 'active', approval_id: null, activated_at: now() });
  const a = agentOf(to.agent); Object.assign(a, { budget: to.budget, model_profile: to.model_profile, tools: REGISTERED.get(a.slug)!.filter((t) => to.tools.includes(t.name)) });
  const release: A.Release = { id: uid('rel'), agent: to.agent, from: ref(from), to: ref(to), kind, at: now(), reason, evaluation: to.evaluation, running_on_old: core.runs.filter((r) => r.agent === to.agent && r.status === 'running').length, ...change }; releases.unshift(release); return release;
}
const candidates = (r: Stored): A.Candidate[] => comparisons.map((c) => ({ comparison_id: c.id, title: `${c.variants.a.label} and ${c.variants.b.label}`, verdict: c.gate.decision === 'block' ? 'blocked' : c.gate.decision, covers_revision: c.config_diff.some((d) => d.key === 'revision_sha256' && d.b === r.sha256 && d.a === activeOf(r.agent)?.sha256), created_at: c.created_at }));

const saved = (n: number, a: 0 | 1, b: 0 | 1): Row => ({ id: `sig-${n}`, expected: 1, a, b, input: `Saved question ${n}`, expected_text: 'Answers with the tools that exist', a_output: a ? 'Answered' : 'Asked for a tool that does not exist', b_output: b ? 'Answered' : 'Asked for a tool that does not exist', a_latency_ms: null, b_latency_ms: null, a_status: 'ok', b_status: 'ok', group: `sig-${n}`, split: 'dev', tags: ['tools'] });
if (!fresh) {
  const rows = [saved(1, 0, 1), saved(2, 0, 1), saved(3, 1, 1), saved(4, 0, 1), saved(5, 1, 1), saved(6, 0, 0)]; const [a, b] = ['rev-s2', 'rev-s3'].map((id) => revisions.find((r) => r.id === id)!.sha256);
  comparisons.push(compare({ id: 'cmp-s1', run: 'evr-2', contract: contracts[2]!, dataset: datasets[1]!, rows, a: 'SIGNAL version 2', b: 'SIGNAL version 3', at: ago(200), diff: [{ key: 'revision_sha256', a, b }] })); comparisonRows['cmp-s1'] = rows;
}

// ---- Proposals
type StoredProposal = Omit<A.Proposal, 'note'>;
export const proposals: StoredProposal[] = fresh ? [] : [
  { id: 'pro-1', version: 2, agent: 'signal', failure_run_ids: ['run-s1'], diagnosis: 'Both model calls asked for a tool that does not exist, so no answer could be given.', change: 'Say in the prompt that only the listed tools exist.', prediction: 'The next ten questions are answered at the first try.', competing_explanation: 'The small model mixes up tool names, whatever the prompt says.', regression_cases: ['A question without any idea saved', 'A question about one draft'], evaluation_plan: 'Ten saved questions, both versions, blind in LENS', rollback: 'Return to version 2 under Releases', revision_id: 'rev-s3', status: 'open', result: null, decision: null, created_at: ago(300) },
  { id: 'pro-2', version: 1, agent: 'signal', failure_run_ids: [], diagnosis: 'The voice samples may be read twice.', change: 'Read them once for each draft.', prediction: 'One tool call less in each run.', competing_explanation: '', regression_cases: [], evaluation_plan: '', rollback: '', revision_id: null, status: 'open', result: null, decision: null, created_at: ago(3 * DAY) },
];
export const suggestions: A.Suggestion[] = [];
const showProposal = (p: StoredProposal): A.Proposal => structuredClone({ ...p, note: p.failure_run_ids.length ? null : 'No run shows this yet' });
const MEETS: Record<A.OptionKind, A.Need[]> = { function: ['fixed_rules'], prompt: ['fixed_rules', 'language'], assistant: ['fixed_rules', 'language', 'tools'], workflow: ['fixed_rules', 'language', 'tools', 'several_steps'] };
const SIMPLE: A.OptionKind[] = ['function', 'prompt', 'assistant', 'workflow'];
const NAMES: Record<A.OptionKind, string> = { function: 'A plain function', prompt: 'One prompt', assistant: 'One assistant with tools', workflow: 'A workflow' };

/** The API refuses a field that it does not know. */
const strict = (body: Body, known: string) => { const extra = Object.keys(body).filter((k) => !known.split(' ').includes(k)); if (extra.length) invalid(`Extra inputs are not permitted: ${extra.join(', ')}`); };
const FLOW = 'agent title purpose kind nodes edges max_calls';
const PROPOSAL = 'agent failure_run_ids diagnosis change prediction competing_explanation regression_cases evaluation_plan rollback revision_id result';
const checkFlow = (body: Body) => { const nodes = (body.nodes ?? []) as A.FlowNode[]; if (body.title !== undefined && !String(body.title).trim()) invalid('Write a title.'); if (nodes.length > 200 || ((body.edges ?? []) as unknown[]).length > 600) invalid('At most 200 steps and 600 connections.'); for (const n of nodes) if (!NODES.includes(n.type) || n.max_calls < 0 || n.retries < 0 || n.retries > 5 || !n.name.trim()) invalid(`Step "${n.name}" is not valid.`); };
const own = (w: StoredFlow) => { if (w.source === 'code') conflict('read_only', 'This is the path in the code. Copy it to change it.'); return w; };
const draftOnly = (r: Stored) => { if (r.status !== 'draft') conflict('locked', 'Only a draft can be changed. Make a new draft from it.'); return r; };
const checkRuns = (ids: string[], agent: string) => { for (const id of ids) if (!traces.some((t) => t.run.id === id && t.run.agent === agent)) invalid('This run does not belong to the agent.'); };

export const hits = (): T.SearchHit[] => proposals.map((p) => ({ kind: 'loom_proposal', id: p.id, title: p.diagnosis, snippet: p.change, agent: 'loom', href: `/loom/experiments/${p.id}?agent=${p.agent}` }));
const traceOf = (id: string | undefined) => traces.find((t) => t.run.id === id) ?? (() => { throw new Fail(404, 'not_found', 'This run does not exist.'); })();
const manifest = (a: T.Agent): A.Manifest => {
  const active = activeOf(a.slug); const mine = traces.filter((t) => t.run.agent === a.slug); const recent = mine.filter((t) => Date.parse(t.run.created_at) > Date.now() - 30 * 86_400_000);
  return { agent: a.slug, title: a.title, status: a.status, purpose: a.description, active: active ? ref(active) : null, prompt_version: active ? a.prompt.version : null, model_profile: active?.model_profile ?? (a.model_profile as A.Profile), tools: REGISTERED.get(a.slug)!.map((t) => ({ ...t, enabled: active?.tools.includes(t.name) ?? false })), budget: active?.budget ?? a.budget, budget_limits: LIMITS, jobs: JOBS[a.slug] ?? [], contexts: CONTEXTS[a.slug] ?? [], sends_to: SENDS[a.slug] ?? [], runs_30d: recent.length, failed_30d: recent.filter((t) => t.run.status === 'failed').length, mock_30d: recent.filter((t) => t.run.is_mock).length, failed_steps_30d: recent.filter((t) => t.run.status === 'succeeded' && t.failure).length, effective_max_calls: Math.min(PREFERRED, active?.budget.max_calls ?? a.budget.max_calls), applies_to: { prompt: ['chat'], tools: ['chat'], model_profile: ['chat', ...(JOBS[a.slug] ?? [])], budget: ['chat', ...(JOBS[a.slug] ?? [])] },
    gaps: active ? [...(active.evaluation ? [] : [{ kind: 'no_evaluation', text: 'The version in use was never evaluated.' }]), ...(recent.length ? [] : [{ kind: 'no_runs', text: 'It did not run in the last 30 days.' }]), ...(mine.some((t) => !t.spans.length) ? [{ kind: 'no_spans', text: 'Older runs did not record their steps.' }] : [])] : [] };
};
export function register(on: On) {
  on('GET', '/architect/manifests', () => ({ items: core.agents.map(manifest) }));
  on('GET', '/architect/manifests/:id', ({ params }) => manifest(core.agents.find((a) => a.slug === params[0]) ?? (() => { throw new Fail(404, 'not_found', 'This agent does not exist.'); })()));

  on('GET', '/architect/workflows', ({ search }) => page(workflows.filter((w) => !search.get('agent') || w.agent === search.get('agent')).map(showFlow)));
  on('GET', '/architect/workflows/:id', ({ params }) => showFlow(find(workflows, params[0], 'workflow')));
  on('POST', '/architect/workflows', ({ body }) => {
    if (body.copy_of) { strict(body, 'copy_of'); const from = find(workflows, String(body.copy_of), 'workflow'); const w: StoredFlow = { ...structuredClone(from), id: uid('wfl'), version: 1, title: `${from.title} (copy)`, source: 'owner', is_demo: false }; workflows.push(w); return showFlow(w); }
    strict(body, FLOW); checkFlow(body); if (!body.title) invalid('Write a title.'); const w = { agent: null, purpose: '', kind: 'workflow', nodes: [], edges: [], max_calls: 5, ...body, id: uid('wfl'), version: 1, source: 'owner', is_demo: false } as unknown as StoredFlow; workflows.push(w); return showFlow(w);
  });
  on('PATCH', '/architect/workflows/:id', ({ params, body }) => { const w = own(find(workflows, params[0], 'workflow')); strict(body, `version ${FLOW}`); if (body.version !== w.version) conflict('version_conflict', 'This was changed somewhere else. Reload it and try again.'); checkFlow(body); Object.assign(w, body, { version: w.version + 1 }); return showFlow(w); });
  on('DELETE', '/architect/workflows/:id', ({ params }) => { const w = own(find(workflows, params[0], 'workflow')); workflows.splice(workflows.indexOf(w), 1); return null; });
  on('POST', '/architect/validate', ({ body }) => { strict(body, 'nodes edges max_calls agent'); return validate(body as unknown as A.Flow, body.agent as string | undefined); });
  on('POST', '/architect/workflows/:id/simulate', ({ params, body }) => {
    const w = find(workflows, params[0], 'workflow'); strict(body, 'fail clock'); const check = validate(w, w.agent); if (!check.valid) conflict('invalid_workflow', 'Solve the problems first.'); const fail = body.fail as { node: string; kind: 'error' | 'timeout'; times: number }[];
    const spans: A.Span[] = []; const done = new Map<string, number>(); let calls = 0; let broken: A.FlowNode | null = null;
    for (const id of check.order!) {
      const n = w.nodes.find((x) => x.id === id)!; const before = w.edges.filter((e) => e.to.node === id).map((e) => e.from.node); if (before.some((b) => !done.has(b))) continue; let at = Math.max(0, ...before.map((b) => done.get(b)!)); const plan = fail.find((f) => f.node === id); let ok = false;
      for (let tries = 0; tries <= n.retries && !ok; tries += 1) { const wrong = plan !== undefined && tries < plan.times; const took = { start: 0, stop: 0, step: 50, check: 50, tool: 200, handoff: 100, model: 2000 }[n.type]; const end = at + (wrong && plan.kind === 'timeout' ? (n.timeout_s ?? 60) * 1000 : took); calls += calling(n) ? 1 : 0; spans.push(span(`${id}:${tries + 1}`, tries ? `${n.name}, attempt ${tries + 1}` : n.name, n.type === 'model' ? 'model' : n.type === 'tool' ? 'tool' : 'local', at, end, wrong ? 'failed' : 'done', true)); at = end; ok = !wrong; }
      if (ok) done.set(id, at); else { broken = n; break; }
    }
    return { ...analyse(spans, broken ? 'other' : null), run: null, outcome: broken ? 'failed' : 'finished', calls, text: broken ? `It stopped at "${broken.name}" after ${broken.retries + 1} ${broken.retries ? 'attempts' : 'attempt'}.` : 'Every step ended.' } satisfies A.Simulation;
  });
  on('POST', '/architect/compare', ({ body }) => {
    strict(body, 'task options'); const { task, options } = body as unknown as A.CompareInput; if (!task.text.trim()) invalid('Describe the task.'); if (!options.length) invalid('Give at least one option.'); if (!task.needs.length) invalid('Choose what the task needs.');
    const rows = options.map((o) => { const missing = task.needs.filter((n) => !MEETS[o.kind].includes(n)); return { ...o, meets: !missing.length, missing, cost_usd: o.model_calls ? null : 0 }; }).toSorted((a, b) => Number(b.meets) - Number(a.meets) || SIMPLE.indexOf(a.kind) - SIMPLE.indexOf(b.kind)); const simplest = rows[0]!.meets ? rows[0]!.kind : null;
    return { rows, simplest, why: simplest ? `${NAMES[simplest]} is the simplest of these that covers: ${task.needs.map((n) => n.replaceAll('_', ' ')).join(', ')}.` : `None of these covers: ${task.needs.map((n) => n.replaceAll('_', ' ')).join(', ')}.` } satisfies A.Compared;
  });

  on('GET', '/architect/traces', ({ search }) => page(traces.filter((t) => (!search.get('agent') || t.run.agent === search.get('agent')) && (!search.get('status') || t.run.status === search.get('status')) && (!search.get('failure') || t.failure === search.get('failure')) && (!search.get('from') || t.run.created_at >= search.get('from')!) && (!search.get('to') || t.run.created_at <= search.get('to')!)).map(showTrace).map(({ run, revision_number, wall_ms, failure, label, spans, missing }): A.TraceSummary => ({ run, revision_number, wall_ms, failure, label, missing, spans: spans.filter((s) => s.kind !== 'unknown').length }))));
  on('GET', '/architect/traces/:id', ({ params }) => showTrace(traceOf(params[0])));
  on('POST', '/architect/traces/:id/what-if', ({ params, body }) => { strict(body, 'remove'); return whatIf(showTrace(traceOf(params[0])), body.remove as string[]); });
  on('GET', '/architect/labels', () => page(labels));
  on('POST', '/architect/labels', ({ body }) => { strict(body, 'run_id failure note'); traceOf(String(body.run_id)); if (!FAILURES.includes(body.failure as A.Failure)) invalid('Choose what went wrong.'); const old = labels.findIndex((l) => l.run_id === body.run_id); if (old >= 0) labels.splice(old, 1); const l = { ...body, id: uid('lab') } as A.RunLabel; labels.push(l); return l; });
  on('DELETE', '/architect/labels/:id', ({ params }) => { const l = find(labels, params[0], 'label'); labels.splice(labels.indexOf(l), 1); return null; });

  on('GET', '/architect/revisions', ({ search }) => page(revisions.filter((r) => r.agent === search.get('agent')).toSorted((a, b) => b.number - a.number).map(show)));
  on('POST', '/architect/revisions', ({ body }) => { strict(body, 'agent from_id'); const from = find(revisions, String(body.from_id), 'version'); if (from.agent !== body.agent) invalid('This version belongs to another agent.'); const r: Stored = { ...structuredClone(from), id: uid('rev'), number: Math.max(...revisions.filter((x) => x.agent === from.agent).map((x) => x.number)) + 1, parent_id: from.id, earlier: [], status: 'draft', note: '', created_by: 'owner', created_at: now(), evaluation: null, approval_id: null, activated_at: null }; revisions.push(r); return show(r); });
  on('PATCH', '/architect/revisions/:id', ({ params, body }) => {
    const r = draftOnly(find(revisions, params[0], 'version')); strict(body, 'expected_sha256 prompt model_profile budget tools note'); if (body.expected_sha256 !== r.sha256) conflict('version_conflict', 'This was changed somewhere else. Reload it and try again.'); const { expected_sha256: _sha, ...change } = body;
    const tools = change.tools as string[] | undefined; const unknown = tools?.find((t) => !toolsOf(r.agent).includes(t)); if (unknown) invalid(`"${unknown}" is not a tool of this agent.`, 'unknown_tool', { tool: unknown }); if (change.prompt !== undefined && !String(change.prompt).trim()) invalid('The prompt is empty.');
    const b = change.budget as A.Budget | undefined; if (b) for (const k of Object.keys(LIMITS) as (keyof A.Budget)[]) if (!Number.isInteger(b[k]) || b[k] < LEAST[k] || b[k] > LIMITS[k]) invalid(`${k} must be a whole number from ${LEAST[k]} to ${LIMITS[k]}.`); Object.assign(r, change); r.sha256 = hashOf(r); return show(r);
  });
  on('DELETE', '/architect/revisions/:id', ({ params }) => { const r = draftOnly(find(revisions, params[0], 'version')); revisions.splice(revisions.indexOf(r), 1); for (const p of proposals) if (p.revision_id === r.id) p.revision_id = null; return null; });
  on('GET', '/architect/diff', ({ search }) => diffOf(find(revisions, search.get('a')!, 'version'), find(revisions, search.get('b')!, 'version')));
  on('GET', '/architect/revisions/:id/evaluations', ({ params }) => { const r = find(revisions, params[0], 'version'); return { items: candidates(r), linked: [...(r.evaluation ? [r.evaluation] : []), ...(r.earlier ?? [])] } satisfies A.Evaluations; });
  on('POST', '/architect/revisions/:id/evaluation', ({ params, body }) => {
    const r = find(revisions, params[0], 'version'); strict(body, 'comparison_id report_artifact_id verdict'); if (r.status !== 'draft' && r.status !== 'evaluated') conflict('locked', 'The evaluation of this version no longer changes.'); const at = { linked_at: now(), covers_revision: true }; const before = r.evaluation;
    if (body.comparison_id) { const c = candidates(r).find((x) => x.comparison_id === body.comparison_id) ?? invalid('This comparison does not exist.'); if (!c.covers_revision) invalid('This comparison is about another version.', 'other_revision'); r.evaluation = { ...at, verdict: c.verdict, kind: 'comparison', title: c.title, reasons: find(comparisons, c.comparison_id, 'comparison').gate.reasons, comparison_id: c.comparison_id, report_artifact_id: null }; }
    else { const a = find(core.artifacts, String(body.report_artifact_id), 'report'); if (!['pass', 'blocked', 'inconclusive'].includes(String(body.verdict))) invalid('Say what the report shows.'); r.evaluation = { ...at, verdict: body.verdict as A.Verdict, kind: 'owner_report', title: a.title, reasons: [], comparison_id: null, report_artifact_id: a.id }; } if (before) r.earlier = [before, ...(r.earlier ?? [])]; r.status = 'evaluated'; r.bound = { active: activeOf(r.agent)!.id, model: modelOf(r) }; return show(r);
  });
  on('POST', '/architect/revisions/:id/request', ({ params, body }) => {
    const r = find(revisions, params[0], 'version'); strict(body, 'without_evaluation_reason'); const reason = String(body.without_evaluation_reason ?? '').trim(); const back = r.status; if (back !== 'draft' && back !== 'evaluated') conflict('invalid_state', 'This version cannot be requested now.'); const open = !r.evaluation || r.evaluation.verdict === 'inconclusive'; if (open && !reason) conflict('not_evaluated', 'Link an evaluation, or say why you go without one.');
    const stops = blockersOf(r).filter((b) => b.code !== 'not_evaluated' && !(b.code === 'evaluation' && open)); if (stops.length) conflict('blocked', stops.map((b) => b.text).join(' ')); const active = activeOf(r.agent)!; const bound = { sha: r.sha256, active: active.id, evaluation: JSON.stringify(r.evaluation) }; const d = diffOf(active, r);
    const approval: T.Approval = { id: uid('apr'), agent: 'loom', action: 'promote', title: `Promote ${r.agent.toUpperCase()} version ${r.number}${!reason ? '' : r.evaluation ? ', evaluation not settled' : ' without an evaluation'}`, risk: 'high', affected: [], payload_hash: fakeHash(r.sha256 + active.id), status: 'pending', created_at: now(), expires_at: ahead(DAY), run_id: null, preview: { ...(reason ? { warning: `${r.evaluation ? 'The evaluation did not settle it' : 'Not evaluated'}. Your reason: ${reason}` } : {}), agent: r.agent.toUpperCase(), from: `Version ${active.number}`, to: `Version ${r.number}`, evaluation: r.evaluation ? `${r.evaluation.kind === 'owner_report' ? 'Your own report, ' : ''}${r.evaluation.title}: ${r.evaluation.verdict}` : 'None', applies_to: d.prompt.some((x) => x.kind !== 'same') || d.permission_changes.length ? 'The prompt and the tools change the chat only' : 'All jobs', permission_changes: d.permission_changes.map((p) => p.text), budget_change: d.budget_change.map(inWords), note: r.note, sha256: r.sha256, revision_id: r.id, active_id: active.id } };
    core.approvals.unshift(approval); Object.assign(r, { status: 'awaiting_approval', approval_id: approval.id });
    core.whenDecided.set(approval.id, (approved) => { const restore = () => Object.assign(r, { status: back, approval_id: null }); if (!approved) { restore(); return; } const current = activeOf(r.agent)!; if (current.id !== bound.active || r.sha256 !== bound.sha || JSON.stringify(r.evaluation) !== bound.evaluation || blockersOf(r).some((b) => b.code === 'model_changed')) { restore(); approval.status = 'expired'; conflict('stale', 'The version in use changed after this request. Nothing was changed.'); } swap(current, r, 'promotion', r.note || reason); }); return approval;
  });
  on('GET', '/architect/releases', ({ search }) => { const agent = search.get('agent'); const before = revisions.filter((r) => r.status === 'retired' && (!agent || r.agent === agent)); return { items: releases.filter((r) => !agent || r.agent === agent), can_roll_back_to: before.toSorted((a, b) => b.number - a.number).map((r) => ({ agent: r.agent, revision_id: r.id, number: r.number })) } satisfies A.Releases; });
  on('POST', '/architect/agents/:id/rollback', ({ params, body }) => { strict(body, 'to_revision_id expected_active_id reason'); const to = find(revisions, String(body.to_revision_id), 'version'); const active = activeOf(params[0]!)!; if (!String(body.reason ?? '').trim()) invalid('Write the reason.'); if (active.id !== body.expected_active_id) conflict('stale', 'Another version is in use by now. Nothing was changed.'); if (to.agent !== params[0] || to.status !== 'retired') conflict('invalid_state', 'Only a version that was in use before can be restored.'); const gone = to.tools.filter((t) => !toolsOf(to.agent).includes(t)); if (gone.length) conflict('incompatible', `These tools no longer exist: ${gone.join(', ')}.`); return swap(active, to, 'rollback', String(body.reason)); });

  on('GET', '/architect/proposals', ({ search }) => page(proposals.filter((p) => !search.get('agent') || p.agent === search.get('agent')).map(showProposal)));
  on('POST', '/architect/proposals', ({ body }) => { strict(body, PROPOSAL); agentOf(String(body.agent)); if (!String(body.diagnosis ?? '').trim()) invalid('Write what goes wrong.'); checkRuns((body.failure_run_ids ?? []) as string[], String(body.agent)); const p = { failure_run_ids: [], change: '', prediction: '', competing_explanation: '', regression_cases: [], evaluation_plan: '', rollback: '', revision_id: null, result: null, ...body, id: uid('pro'), version: 1, status: 'open', decision: null, created_at: now() } as unknown as StoredProposal; proposals.unshift(p); return showProposal(p); });
  on('PATCH', '/architect/proposals/:id', ({ params, body }) => {
    const p = find(proposals, params[0], 'proposal'); strict(body, `version status decision ${PROPOSAL}`); if (body.version !== p.version) conflict('version_conflict', 'This was changed somewhere else. Reload it and try again.'); if (p.status === 'accepted' || p.status === 'rejected') conflict('locked', 'This was decided.'); const next = { ...p, ...body } as StoredProposal; checkRuns(next.failure_run_ids, p.agent); if (next.revision_id && !revisions.some((r) => r.id === next.revision_id && r.agent === p.agent)) invalid('This version belongs to another agent.');
    if (next.status === 'tested' && !next.result?.trim()) invalid('Write the result first.'); if (next.status === 'accepted' && (next.decision !== 'change' || !next.revision_id)) invalid('Link the version with the change first.'); if (next.status === 'rejected' && next.decision !== 'keep') invalid('Say that the current version stays.'); Object.assign(p, body, { version: p.version + 1 }); return showProposal(p);
  });
  on('GET', '/architect/proposals/:id/suggestions', ({ params }) => page(suggestions.filter((s) => s.proposal_id === params[0])));
  on('POST', '/architect/proposals/:id/suggest', ({ params }) => {
    const s: A.Suggestion = { id: uid('sug'), proposal_id: find(proposals, params[0], 'proposal').id, status: 'generating', provider: 'mock', model: 'mock-1', is_mock: true, dropped: 0, reason: null, items: [], created_at: now() }; suggestions.unshift(s);
    setTimeout(() => Object.assign(s, { status: 'ready', items: [{ field: 'competing_explanation', value: 'The samples changed, and not the prompt.', why: 'The run used new samples.' }, { field: 'evaluation_plan', value: 'Five saved ideas with both versions, judged blind.', why: 'It is the smallest test that could prove the change wrong.' }].map(({ why, ...after }) => ({ id: uid('sgi'), after, reason: why, decision: null })) }), TEST ? 20 : 600); return { suggestion: s, run: core.run(uid('run'), 'loom', 'Suggest', 'running', 0) };
  });
  on('POST', '/architect/suggestions/:id/items/:item', ({ params, body }) => { const s = find(suggestions, params[0], 'suggestion'); const i = find(s.items, params[1], 'suggestion'); if (i.decision) conflict('invalid_state', 'This was decided already.'); if (body.decision === 'accept') { const p = find(proposals, s.proposal_id, 'proposal'); Object.assign(p, { [i.after.field]: i.after.value, version: p.version + 1 }); } i.decision = body.decision as 'accept'; return s; });
}
