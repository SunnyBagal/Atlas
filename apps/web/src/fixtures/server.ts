// A small in-memory server that answers the API contract with synthetic data. Loaded only when VITE_FIXTURES=1.
import type { Transport } from '@/api/client';
import type * as T from '@/api/types';
import * as core from './core';
import * as ev from './eval';
import * as learn from './learn';
import { ago, ahead, DAY, Fail, fakeHash, find, page, uid } from './util';

/** Which situation to show. Changed from the fixture marker in the top bar. */
export const SCENARIOS = { normal: 'Work in progress', fresh: 'First day', no_sandbox: 'No code sandbox', slow: 'Slow answers', errors: 'Server errors', offline: 'API down' } as const;
export type Scenario = keyof typeof SCENARIOS;
const scenario = (): Scenario => (globalThis.localStorage?.getItem('atlas.scenario') as Scenario | null) ?? 'normal';

type Ctx = { params: string[]; search: URLSearchParams; body: Record<string, unknown> };
type Handler = (ctx: Ctx) => unknown;
const routes: [string, RegExp, Handler][] = [];
const on = (method: string, pattern: string, handler: Handler) => routes.push([method, new RegExp(`^${pattern.replace(/:\w+/g, '([^/]+)')}$`), handler]);

let diagnosticDone: string | null = scenario() === 'fresh' ? null : ago(14 * DAY);
let sessions: (T.ChatSession & { agent: string })[] = [];
const messages: Record<string, T.Message[]> = {};
const session: T.Session = { csrf_token: 'fixture-csrf', profile: { name: 'Owner', time_zone: core.preferences.time_zone }, workspace_id: 'workspace-fixture' };
const bump = <R extends { version: number }>(record: R, body: Record<string, unknown>): R => {
  if (body.version !== undefined && body.version !== record.version) throw new Fail(409, 'version_conflict', 'This was changed somewhere else. Reload it and try again.');
  return Object.assign(record, body, { version: record.version + 1 });
};
const log = (actor: string, action: string, entity_kind: string, entity_id: string, summary: string) => core.activity.unshift({ id: uid('act'), at: new Date().toISOString(), actor, action, entity_kind, entity_id, summary });

// Core
on('GET', '/health', () => ({ status: 'ok', db: true, worker: { alive: true, last_heartbeat: new Date().toISOString() }, sandbox: scenario() === 'no_sandbox' ? { available: false, reason: 'sandbox-exec was not found' } : { available: true, reason: null }, models: { status: 'ok', detail: 'Model profiles configured.' }, version: 'fixture' }) satisfies T.Health);
on('GET', '/session', () => session);
on('POST', '/session', () => session);
on('DELETE', '/session', () => null);
on('GET', '/agents', () => page(core.agents));
on('GET', '/home', () => ({
  next_actions: diagnosticDone
    ? [{ agent: 'forge', title: 'Retake "One step of gradient descent" without hints', detail: 'An unaided pass moves autograd mechanics to independent.', href: '/forge/lab/ex-gd' }, { agent: 'lens', title: 'Read the case that blocks edit-prompt v4', detail: 'res-008 passed on A and did not pass on B.', href: '/lens/compare/cmp-1?case=res-008' }, { agent: 'forge', title: 'Answer 2 due reviews', detail: 'Autograd mechanics, task specification', href: '/forge/review' }]
    : [{ agent: 'forge', title: 'Take the diagnostic', detail: 'Four questions. The answers set the order of your roadmap.', href: '/forge/roadmap' }],
  approvals_pending: core.approvals.filter((a) => a.status === 'pending').length, recent_artifacts: diagnosticDone ? core.artifacts.slice(0, 5) : [], recent_runs: diagnosticDone ? core.runs.slice(0, 5) : [], usage_today: core.usage(1, 820, 140),
}) satisfies T.Home);
on('GET', '/preferences', () => core.preferences);
on('PATCH', '/preferences', ({ body }) => bump(core.preferences, body));
on('GET', '/providers', () => page(core.providers));
on('PATCH', '/providers/:id', ({ params, body }) => {
  const provider = find(core.providers, params[0], 'provider');
  if (body.enabled && !provider.configured) throw new Fail(409, 'invalid_state', `${provider.label} has no key in the server environment.`);
  return Object.assign(provider, body);
});
on('GET', '/model-profiles', () => page(core.profiles));
on('PUT', '/model-profiles/:id', ({ params, body }) => bump(core.profiles.find((p) => p.profile === params[0])!, body));
on('GET', '/agents/:slug/sessions', ({ params }) => page(sessions.filter((s) => s.agent === params[0])));
on('POST', '/agents/:slug/sessions', ({ params }) => { const s = { id: uid('ses'), agent: params[0]!, created_at: new Date().toISOString() }; sessions = [s, ...sessions]; messages[s.id] = []; return s; });
on('GET', '/sessions/:id/messages', ({ params }) => page(messages[params[0]!] ?? []));
/** Run id to the comparison the question was about. */
const attached = new Map<string, string>();
on('POST', '/sessions/:id/messages', ({ params, body }) => {
  const owner = sessions.find((s) => s.id === params[0]);
  const run = core.run(uid('run'), (owner?.agent ?? 'forge') as T.AgentSlug, String(body.content).slice(0, 60), 'running', 0);
  const message: T.Message = { id: uid('msg'), role: 'user', content: String(body.content), run_id: run.id, created_at: new Date().toISOString() };
  messages[params[0]!]!.push(message);
  const context = body.context as { kind: string; id: string } | undefined;
  if (context?.kind === 'comparison') attached.set(run.id, context.id);
  core.runs.unshift(run);
  return { message, run };
});
on('GET', '/runs', ({ search }) => page(core.runs.filter((r) => (!search.get('agent') || r.agent === search.get('agent')) && (!search.get('status') || r.status === search.get('status')))));
on('GET', '/runs/:id', ({ params }) => find(core.runs, params[0], 'run'));
on('POST', '/runs/:id/cancel', ({ params }) => Object.assign(find(core.runs, params[0], 'run'), { status: 'cancelled', finished_at: new Date().toISOString() }));
on('POST', '/runs/:id/retry', ({ params }) => { const old = find(core.runs, params[0], 'run'); const next = core.run(uid('run'), old.agent, old.title, 'running', 0, { parent_run_id: old.id }); core.runs.unshift(next); return next; });
on('GET', '/approvals', ({ search }) => page(core.approvals.filter((a) => !search.get('status') || a.status === search.get('status'))));
on('POST', '/approvals/:id/decision', ({ params, body }) => {
  const approval = find(core.approvals, params[0], 'approval');
  if (approval.payload_hash !== body.payload_hash) throw new Fail(409, 'invalid_state', 'The request changed after you opened it. Read it again before deciding.');
  if (approval.status !== 'pending') throw new Fail(409, 'invalid_state', `This request is already ${approval.status}.`);
  approval.status = body.decision === 'approve' ? 'approved' : 'rejected';
  const handoff = core.handoffs.find((h) => h.approval_id === approval.id);
  if (handoff) handoff.status = approval.status === 'approved' ? 'queued' : 'rejected';
  log('owner', `approval.${approval.status}`, 'approval', approval.id, `${approval.status === 'approved' ? 'Approved' : 'Rejected'}: ${approval.title}`);
  return approval;
});
on('GET', '/memories', () => page(core.memories));
on('GET', '/memories/export', () => core.memories);
on('POST', '/memories', ({ body }) => { const m = { ...core.memories[0]!, id: uid('mem'), version: 1, source: 'owner', status: 'confirmed', created_at: new Date().toISOString(), last_reviewed_at: new Date().toISOString(), ...body } as T.Memory; core.memories.unshift(m); return m; });
on('PATCH', '/memories/:id', ({ params, body }) => bump(find(core.memories, params[0], 'memory'), { ...body, last_reviewed_at: new Date().toISOString() }));
on('DELETE', '/memories/:id', ({ params }) => { core.memories.splice(core.memories.indexOf(find(core.memories, params[0], 'memory')), 1); return null; });
on('GET', '/artifacts', ({ search }) => page(core.artifacts.filter((a) => (!search.get('agent') || a.agent === search.get('agent')) && (!search.get('kind') || a.kind === search.get('kind')))));
on('GET', '/artifacts/:id', ({ params }) => find(core.artifacts, params[0], 'artifact'));
on('GET', '/artifacts/:id/content', ({ params }) => new Response(core.contents[params[0]!] ?? ''));
on('GET', '/handoffs', ({ search }) => page(core.handoffs.filter((h) => !search.get('from') || h.from === search.get('from'))));
on('GET', '/activity', () => page(core.activity));
on('GET', '/notifications', () => ({
  items: [
    ...core.approvals.filter((a) => a.status === 'pending').map((a) => ({ id: `n-${a.id}`, kind: 'approval', title: a.title, href: '/approvals', at: a.created_at })),
    ...(diagnosticDone ? [{ id: 'n-review', kind: 'review_due', title: '2 reviews are due', href: '/forge/review', at: ago(90) }, { id: 'n-run', kind: 'run_failed', title: 'Explain gradient accumulation did not finish', href: '/activity?run=run-4', at: ago(699) }] : []),
  ],
}));
on('GET', '/search', ({ search }) => {
  const text = (search.get('q') ?? '').toLowerCase();
  const hits: T.SearchHit[] = [
    ...learn.lessons.map((l) => ({ kind: 'lesson', id: l.id, title: l.title, snippet: l.objective, agent: 'forge' as const, href: `/forge/learn/${l.id}` })),
    ...learn.exercises.map((e) => ({ kind: 'exercise', id: e.id, title: e.title, snippet: '', agent: 'forge' as const, href: `/forge/lab/${e.id}` })),
    ...ev.contracts.map((c) => ({ kind: 'contract', id: c.id, title: `${c.name}, revision ${c.revision}`, snippet: c.decision, agent: 'lens' as const, href: `/lens/contracts/${c.id}` })),
    ...core.artifacts.map((a) => ({ kind: 'artifact', id: a.id, title: a.title, snippet: a.kind, agent: a.agent, href: `/artifacts?artifact=${a.id}` })),
  ];
  return { items: hits.filter((h) => `${h.title} ${h.snippet}`.toLowerCase().includes(text)) };
});
on('GET', '/usage', () => ({ days: Array.from({ length: 7 }, (_, i) => ({ date: ago((6 - i) * DAY).slice(0, 10), ...(i === 6 ? core.usage(1, 820, 140) : core.usage()) })) }));

// FORGE
on('GET', '/learn/skills', () => (diagnosticDone ? learn.graph : { ...learn.graph, skills: learn.graph.skills.map((s) => ({ ...s, state: 'not_assessed', confidence: null, attempts: 0, last_attempt_at: null, next_review_at: null })) }));
on('GET', '/learn/diagnostic', () => ({ completed_at: diagnosticDone, questions: learn.diagnostic }));
on('POST', '/learn/diagnostic', ({ body }) => {
  diagnosticDone = new Date().toISOString();
  return {
    results: (body.answers as T.DiagnosticAnswer[]).map((answer) => {
      const [key, explanation_md] = learn.diagnosticKey[answer.question_id]!;
      return { question_id: answer.question_id, skill_id: learn.diagnostic.find((x) => x.id === answer.question_id)!.skill_id, correct: key === null ? null : key === answer.answer, explanation_md };
    }), roadmap: learn.roadmap,
  };
});
on('GET', '/learn/roadmap', () => learn.roadmap);
on('PUT', '/learn/roadmap', ({ body }) => bump(learn.roadmap, body));
on('GET', '/learn/lessons', () => page(learn.lessons));
on('GET', '/learn/lessons/:id', ({ params }) => find(learn.lessons, params[0], 'lesson'));
on('POST', '/learn/lessons/:id/progress', ({ params, body }) => {
  const { progress } = find(learn.lessons, params[0], 'lesson');
  progress.completed_sections = [...new Set([...progress.completed_sections, String(body.section_id)])];
  return progress;
});
on('POST', '/learn/lessons/:id/predictions', ({ body }) => { const [key, explanation_md] = learn.predictionKey[String(body.section_id)]!; return { correct: key === body.answer, explanation_md }; });
on('GET', '/learn/exercises/:id', ({ params }) => find(learn.exercises, params[0], 'exercise'));
const assist = (exercise: T.Exercise) => { exercise.cycle = { id: exercise.cycle?.id ?? uid('cycle'), started_at: exercise.cycle?.started_at ?? new Date().toISOString(), independent_eligible_at: exercise.cycle?.independent_eligible_at ?? null, assisted: true }; };
on('POST', '/learn/exercises/:id/hints', ({ params, body }) => {
  const exercise = find(learn.exercises, params[0], 'exercise');
  const hint = { level: Number(body.level), body_md: learn.hints[exercise.id]![Number(body.level) - 1]! };
  if (!exercise.hints_revealed.some((h) => h.level === hint.level)) exercise.hints_revealed.push(hint);
  assist(exercise);
  return hint;
});
on('POST', '/learn/exercises/:id/solution', ({ params }) => {
  const exercise = find(learn.exercises, params[0], 'exercise');
  assist(exercise);
  exercise.solution_revealed = true;
  exercise.cycle!.independent_eligible_at = ahead(DAY);
  return learn.solutions[exercise.id];
});
on('POST', '/learn/exercises/:id/reset', ({ params }) => {
  const exercise = find(learn.exercises, params[0], 'exercise');
  Object.assign(exercise, { hints_revealed: [], solution_revealed: false, cycle: { id: uid('cycle'), started_at: new Date().toISOString(), assisted: new Date(exercise.cycle?.independent_eligible_at ?? 0).getTime() > Date.now(), independent_eligible_at: exercise.cycle?.independent_eligible_at ?? null } });
  return exercise;
});
const finishAt = new Map<string, () => void>();
on('POST', '/learn/attempts', ({ body }) => {
  const exercise = find(learn.exercises, String(body.exercise_id), 'exercise');
  const code = body.code === undefined ? null : String(body.code);
  const attempt: T.Attempt = {
    id: uid('att'), exercise_id: exercise.id, exercise_version: exercise.version, mode: body.mode as 'run', status: 'queued', stdout: '', stderr: '', tests: [], duration_ms: null, environment: null,
    assisted: Boolean(exercise.cycle?.assisted), hints_used: exercise.hints_revealed.length, solution_viewed: exercise.solution_revealed, code: code ?? String(body.answer ?? ''), code_hash: fakeHash(code ?? ''), explanation: null, created_at: new Date().toISOString(), run_id: null,
  };
  learn.attempts.unshift(attempt);
  setTimeout(() => { if (attempt.status === 'queued') attempt.status = 'running'; }, 300);
  const finish = () => {
    if (attempt.status === 'cancelled') return;
    if (exercise.kind === 'written' || scenario() === 'no_sandbox') return void Object.assign(attempt, { status: 'unverified', tests: exercise.tests.map((t) => ({ name: t.name, hidden: t.hidden, status: 'not_run', message: null, duration_ms: null })), stderr: exercise.kind === 'code' ? 'No sandbox is available, so the code was not run.\nRun the visible tests yourself:\n\n    python -m pytest test_visible.py' : '' });
    const ok = learn.passes[exercise.id]!(code ?? '');
    const loops = /while True/.test(code ?? '');
    Object.assign(attempt, {
      status: loops ? 'timeout' : ok ? 'passed' : 'failed', duration_ms: loops ? 10000 : 1312, environment: { python: '3.13', torch: 'fixture', device: 'cpu' },
      stdout: '[synthetic fixture] Your code was not executed. This result comes from a text match.\n',
      stderr: ok || loops ? '' : 'RuntimeError: The size of tensor a (3) must match the size of tensor b (5)\n  at non-singleton dimension 1\n  submission.py:6 in center_columns\n',
      tests: exercise.tests.filter((t) => body.mode === 'submit' || !t.hidden).map((t, i) => ({ name: t.name, hidden: t.hidden, status: loops ? 'not_run' : ok ? 'passed' : i === 0 || t.hidden ? 'failed' : 'error', message: ok || t.hidden || loops ? null : 'expected shape (5, 3), got an error from the subtraction', duration_ms: loops ? null : 3 + i })),
    });
  };
  setTimeout(finish, 1400);
  finishAt.set(attempt.id, finish);
  return attempt;
});
on('GET', '/learn/attempts', ({ search }) => page(learn.attempts.filter((a) => !search.get('exercise_id') || a.exercise_id === search.get('exercise_id'))));
on('GET', '/learn/attempts/:id', ({ params }) => find(learn.attempts, params[0], 'attempt'));
on('POST', '/learn/attempts/:id/cancel', ({ params }) => Object.assign(find(learn.attempts, params[0], 'attempt'), { status: 'cancelled' }));
on('POST', '/learn/attempts/:id/manual-result', ({ params, body }) => Object.assign(find(learn.attempts, params[0], 'attempt'), { stdout: String(body.output) }));
on('POST', '/learn/attempts/:id/explanation', ({ params, body }) => {
  const attempt = find(learn.attempts, params[0], 'attempt');
  attempt.explanation = { text: String(body.text), status: 'pending', rubric: [], graded_by: null };
  setTimeout(() => { attempt.explanation = { text: String(body.text), status: 'unverified', graded_by: null, rubric: ['Names the dimension that is averaged away', 'Says how the shapes align', 'Gives a case where the wrong axis goes unnoticed'].map((criterion) => ({ criterion, met: null, note: 'Not graded: the mock model cannot judge an explanation.' })) }; }, 900);
  return attempt.explanation;
});
on('GET', '/learn/reviews', ({ search }) => page((diagnosticDone ? learn.reviews : []).filter((r) => search.get('due') !== 'true' || r.due_at <= new Date().toISOString()).map(({ reference_md: _hidden, ...r }) => r)));
on('POST', '/learn/reviews/:id/reveal', ({ params }) => ({ reference_md: find(learn.reviews, params[0], 'review').reference_md }));
on('POST', '/learn/reviews/:id/grade', ({ params, body }) => {
  const review = find(learn.reviews, params[0], 'review');
  const rating = Number(body.rating);
  review.interval_days = rating === 1 ? 1 : Math.round(review.interval_days * (rating === 2 ? 1.2 : rating === 3 ? 2 : 3));
  review.due_at = ahead(review.interval_days * DAY);
  review.history.unshift({ at: new Date().toISOString(), rating });
  return { next_due_at: review.due_at, interval_days: review.interval_days, skill_state: learn.graph.skills.find((s) => s.id === review.skill_id)!.state };
});
on('GET', '/learn/evidence', () => (diagnosticDone ? learn.evidence : { rows: [] }));
on('POST', '/learn/artifacts', ({ body }) => {
  const attempt = find(learn.attempts, String(body.attempt_id), 'attempt');
  const artifact: T.Artifact = { id: uid('art'), agent: 'forge', kind: 'learning_work', title: String(body.title), mime: 'text/markdown', size: 200, sha256: fakeHash(String(body.title)), is_demo: false, created_at: new Date().toISOString(), run_id: null };
  core.contents[artifact.id] = `# ${artifact.title}\n\n${String(body.note)}\n\n\`\`\`python\n${attempt.code ?? ''}\n\`\`\``;
  core.artifacts.unshift(artifact);
  return artifact;
});
on('POST', '/learn/artifacts/:id/share', ({ params, body }) => {
  const artifact = find(core.artifacts, params[0], 'artifact');
  const approval: T.Approval = { ...core.approvals[0]!, id: uid('apr'), title: `Share "${artifact.title}" with ${String(body.to).toUpperCase()}`, preview: { to: body.to, artifacts: [artifact.title], note: body.note }, payload_hash: fakeHash(uid('p')), status: 'pending', created_at: new Date().toISOString(), expires_at: ahead(DAY) };
  core.approvals.unshift(approval);
  const handoff: T.Handoff = { ...core.handoffs[0]!, id: uid('hand'), to: body.to as T.AgentSlug, note: String(body.note), artifact_ids: [artifact.id], status: 'needs_approval', approval_id: approval.id, created_at: new Date().toISOString() };
  core.handoffs.unshift(handoff);
  return handoff;
});

// LENS
const comparisons = () => (diagnosticDone ? ev.comparisons : []);
on('GET', '/eval/contracts', () => page(ev.contracts));
on('POST', '/eval/contracts', ({ body }) => { const c = { ...ev.contracts[0]!, critical_case_ids: [], ...body, id: uid('con'), lineage_id: uid('lin'), revision: 1, version: 1, status: 'draft', locked_at: null } as T.Contract; ev.contracts.unshift(c); return c; });
on('PATCH', '/eval/contracts/:id', ({ params, body }) => { const c = find(ev.contracts, params[0], 'contract'); if (c.status === 'locked') throw new Fail(409, 'invalid_state', 'A locked contract cannot change. Start a new revision.'); return bump(c, body); });
on('POST', '/eval/contracts/:id/lock', ({ params }) => Object.assign(find(ev.contracts, params[0], 'contract'), { status: 'locked', locked_at: new Date().toISOString() }));
on('POST', '/eval/contracts/:id/revise', ({ params }) => { const old = find(ev.contracts, params[0], 'contract'); const next: T.Contract = { ...old, id: uid('con'), revision: Math.max(...ev.contracts.filter((c) => c.lineage_id === old.lineage_id).map((c) => c.revision)) + 1, status: 'draft', locked_at: null, version: 1 }; ev.contracts.unshift(next); return next; });
on('POST', '/eval/datasets/validate', ({ body }) => { const { rows: _rows, ...result } = ev.validate(String(body.format), String(body.content)); return result; });
const accept = (body: Record<string, unknown>) => { const result = ev.validate(String(body.format), String(body.content)); if (!result.valid) throw new Fail(422, 'validation_error', 'Nothing was imported because some rows are invalid.', result.errors); return result.rows; };
on('POST', '/eval/datasets', ({ body }) => { const rows = accept(body); const v = uid('dsv'); ev.rowsByVersion[v] = rows; const d: T.Dataset = { id: uid('ds'), name: String(body.name), origin: body.origin as 'synthetic', is_demo: false, versions: [ev.makeVersion(v, 1, rows, null, new Date().toISOString())] }; ev.datasets.unshift(d); return d; });
on('POST', '/eval/datasets/:id/versions', ({ params, body }) => { const d = find(ev.datasets, params[0], 'dataset'); const rows = accept(body); const v = uid('dsv'); ev.rowsByVersion[v] = rows; d.versions.push(ev.makeVersion(v, d.versions.length + 1, rows, String(body.reason), new Date().toISOString())); return d; });
on('GET', '/eval/datasets', () => page(ev.datasets));
on('GET', '/eval/dataset-versions/:id/cases', ({ params, search }) => page((ev.rowsByVersion[params[0]!] ?? []).filter((r) => (!search.get('split') || (r.split || 'unassigned') === search.get('split')) && (search.get('reveal_holdout') === 'true' || r.split !== 'holdout') && `${r.id} ${r.input}`.toLowerCase().includes((search.get('q') ?? '').toLowerCase()))));
on('GET', '/eval/runs', () => page(diagnosticDone ? ev.evalRuns : []));
on('GET', '/eval/runs/:id', ({ params }) => find(ev.evalRuns, params[0], 'run'));
const progress = (run: T.EvalRun, done: () => void) => {
  const tick = () => { if (run.status !== 'running') return; run.completed = Math.min(run.total, run.completed + Math.ceil(run.total / 8)); if (run.completed === run.total) { run.status = 'succeeded'; done(); } else setTimeout(tick, 350); };
  setTimeout(tick, 350);
};
on('POST', '/eval/runs', ({ body }) => {
  const contract = find(ev.contracts, String(body.contract_id), 'contract');
  if (contract.status !== 'locked') throw new Fail(409, 'invalid_state', 'Lock the contract before you run it.');
  const dataset = ev.datasets.find((d) => d.versions.some((v) => v.id === body.dataset_version_id))!;
  const rows = ev.rowsByVersion[String(body.dataset_version_id)]!;
  const [a, b] = [body.a, body.b] as { label: string; config: Record<string, unknown> }[];
  const run: T.EvalRun = { id: uid('evr'), run_id: uid('run'), status: 'running', kind: 'replay', total: rows.length, completed: 0, comparison_id: null, estimate: { calls: 0, max_cost_usd: 0 }, created_at: new Date().toISOString() };
  ev.evalRuns.unshift(run);
  progress(run, () => {
    const id = uid('cmp');
    const keys = [...new Set([...Object.keys(a!.config), ...Object.keys(b!.config)])].filter((k) => JSON.stringify(a!.config[k]) !== JSON.stringify(b!.config[k]));
    ev.comparisons.unshift(ev.compare({ id, run: run.id, contract, dataset, rows, a: a!.label, b: b!.label, at: new Date().toISOString(), diff: keys.map((key) => ({ key, a: a!.config[key] ?? null, b: b!.config[key] ?? null })) }));
    ev.comparisonRows[id] = rows;
    run.comparison_id = id;
  });
  return run;
});
on('POST', '/eval/runs/:id/cancel', ({ params }) => Object.assign(find(ev.evalRuns, params[0], 'run'), { status: 'cancelled' }));
on('POST', '/eval/runs/:id/resume', ({ params }) => { const run = find(ev.evalRuns, params[0], 'run'); run.status = 'running'; progress(run, () => { run.comparison_id = 'cmp-1'; }); return run; });
on('GET', '/eval/comparisons', () => page(comparisons()));
on('GET', '/eval/comparisons/:id', ({ params }) => find(ev.comparisons, params[0], 'comparison'));
const overrides: Record<string, T.Override> = {};
const reviewsByCase: Record<string, T.CaseDetail['reviews']> = {};
const detail = (comparisonId: string, r: ev.Row): T.CaseDetail => {
  const transition = ev.transitionOf(r);
  const bad = r.b !== null && r.b !== r.expected ? 'B' : r.a !== null && r.a !== r.expected ? 'A' : null;
  return {
    case_id: r.id, transition, expected: r.expected!, a: r.a, b: r.b, a_latency_ms: r.a_latency_ms, b_latency_ms: r.b_latency_ms, tags: r.tags, failure_category: ev.categories[r.id] ?? null, override: overrides[`${comparisonId}/${r.id}`] ?? null,
    input: r.input, expected_text: r.expected_text, a_output: r.a_output, b_output: r.b_output,
    failed_check: r.id === 'res-008' ? 'no_new_employers: B names "Halden Data", which is not in the source.' : bad ? `label_match: ${bad} answered ${bad === 'B' ? r.b : r.a}, expected ${r.expected}.` : null,
    tools_a: r.a === null ? null : [{ name: 'read_profile', status: 'ok', duration_ms: 12 }], tools_b: r.b === null ? null : [{ name: 'read_profile', status: 'ok', duration_ms: 14 }, { name: 'draft_edit', status: 'ok', duration_ms: 340 }], reviews: reviewsByCase[`${comparisonId}/${r.id}`] ?? [],
  };
};
const scored = (id: string) => (ev.comparisonRows[id] ?? []).filter((r) => r.expected !== null);
const adjudicate = (id: string) => {
  const counts: Record<T.Transition, number> = { improved: 0, regressed: 0, both_pass: 0, both_fail: 0, unmatched: 0 };
  for (const r of scored(id)) { const o = overrides[`${id}/${r.id}`]; counts[ev.transitionOf(o ? { ...r, [o.variant]: o.passed ? r.expected : 1 - r.expected! } : r)] += 1; }
  find(ev.comparisons, id, 'comparison').adjudicated_counts = counts;
};
on('GET', '/eval/comparisons/:id/cases', ({ params, search }) => page(scored(params[0]!).map((r) => detail(params[0]!, r)).filter((c) =>
  (!search.get('transition') || c.transition === search.get('transition')) && (!search.get('slice') || c.tags.includes(search.get('slice')!)) && (!search.get('category') || c.failure_category === search.get('category')) && `${c.case_id} ${c.input}`.toLowerCase().includes((search.get('q') ?? '').toLowerCase()))));
const caseOf = (params: string[]) => { const r = scored(params[0]!).find((x) => x.id === decodeURIComponent(params[1]!)); if (!r) throw new Fail(404, 'not_found', 'This case is not in the comparison.'); return r; };
on('GET', '/eval/comparisons/:id/cases/:case', ({ params }) => detail(params[0]!, caseOf(params)));
on('PATCH', '/eval/comparisons/:id/cases/:case', ({ params, body }) => { const r = caseOf(params); if (body.failure_category) ev.categories[r.id] = String(body.failure_category); else delete ev.categories[r.id]; return detail(params[0]!, r); });
on('POST', '/eval/comparisons/:id/cases/:case/override', ({ params, body }) => { const r = caseOf(params); overrides[`${params[0]}/${r.id}`] = body as T.Override; adjudicate(params[0]!); return detail(params[0]!, r); });
const blind = new Map<string, { comparison: string; row: ev.Row; flipped: boolean }>();
const reviewed = new Set<string>();
on('GET', '/eval/reviews/next', ({ search }) => {
  const comparison = search.get('comparison_id') ?? 'cmp-1';
  const open = scored(comparison).filter((r) => r.a_output && r.b_output && r.a_output !== r.b_output && !reviewed.has(`${comparison}/${r.id}`));
  const row = open[0];
  if (!row) return null;
  const id = `blind-${comparison}-${row.id}`;
  const flipped = Number.parseInt(fakeHash(id)[0]!, 16) % 2 === 1;
  blind.set(id, { comparison, row, flipped });
  return { id, input: row.input, expected_text: row.expected_text, left: { output: flipped ? row.b_output : row.a_output }, right: { output: flipped ? row.a_output : row.b_output }, remaining: open.length } satisfies T.BlindReview;
});
on('POST', '/eval/reviews/:id', ({ params, body }) => {
  const item = blind.get(params[0]!);
  if (!item) throw new Fail(404, 'not_found', 'This review does not exist.');
  const key = `${item.comparison}/${item.row.id}`;
  reviewed.add(key);
  (reviewsByCase[key] ??= []).push({ verdict: String(body.verdict), note: String(body.note ?? '') || null, created_at: new Date().toISOString() });
  return { revealed: item.flipped ? { left: 'b', right: 'a' } : { left: 'a', right: 'b' } } satisfies T.Reveal;
});
on('POST', '/eval/comparisons/:id/report', ({ params, body }) => {
  const c = find(ev.comparisons, params[0], 'comparison');
  const json = body.format === 'json';
  const content = json ? JSON.stringify(c, null, 2) : `# ${c.variants.a.label} and ${c.variants.b.label}\n\nSynthetic data. Dataset ${c.dataset.name} v${c.dataset.version}, \`${c.dataset.sha256.slice(0, 12)}\`.\n\n**Gate: ${c.gate.decision}.** ${c.gate.reasons.join(' ')}\n\n| | A | B |\n|---|---|---|\n| Passed | ${c.variants.a.passes} / ${c.eligible} | ${c.variants.b.passes} / ${c.eligible} |`;
  const artifact: T.Artifact = { id: uid('art'), agent: 'lens', kind: 'eval_report', title: `${c.variants.a.label} and ${c.variants.b.label}`, mime: json ? 'application/json' : 'text/markdown', size: content.length, sha256: fakeHash(content), is_demo: true, created_at: new Date().toISOString(), run_id: c.eval_run_id };
  core.contents[artifact.id] = content;
  core.artifacts.unshift(artifact);
  return artifact;
});

const at = () => new Date().toISOString();
const reply = 'This is a synthetic reply from the mock model, so it carries no advice. In the live app this space shows an answer based on the page you have open, with its sources.';
function eventStream(run: T.Run, lastId: number, signal?: AbortSignal): Response {
  const encoder = new TextEncoder();
  const about = ev.comparisons.find((c) => c.id === attached.get(run.id));
  const gate = about ? [about.gate.decision, ...about.gate.reasons].join('\n') : null;
  const text = `${gate ? `${gate}\n\n` : ''}${reply}`;
  const result: T.RunResult = { summary: text, findings: gate ? [{ text: gate, evidence_ids: [about!.id] }] : [], evidence: gate ? [{ id: about!.id, kind: 'comparison', label: 'Stored evaluation gate', ref: `/lens/compare?comparison_id=${about!.id}`, quote: gate }] : [], assumptions: [], uncertainties: ['No model was called.'], proposed_actions: [], handoffs: [], artifact_ids: [] };
  const live = run.status === 'running';
  const script: [string, object][] = [['status', { status: 'running' }], ['step', { label: 'Read the open page', state: 'done', duration_ms: 12 }], ...(live || run.status === 'succeeded' ? text.match(/\S+\s*/g)!.map((word): [string, object] => ['delta', { text: word }]) : [])];
  if (live) script.push(['result', result], ['status', { status: 'succeeded' }]);
  else { if (run.error) script.push(['error', run.error]); script.push(['status', { status: run.status }]); }
  return new Response(new ReadableStream({
    async start(controller) {
      for (const [index, [event, data]] of script.entries()) {
        if (signal?.aborted) return;
        if (live && (run.status as T.RunStatus) === 'cancelled') { controller.enqueue(encoder.encode(`id: ${index + 1}\nevent: status\ndata: ${JSON.stringify({ seq: index + 1, at: at(), status: 'cancelled' })}\n\n`)); break; }
        if (index + 1 > lastId) controller.enqueue(encoder.encode(`id: ${index + 1}\nevent: ${event}\ndata: ${JSON.stringify({ seq: index + 1, at: at(), ...data })}\n\n`));
        // Paced so that a person can watch it and stop it; tests do not wait.
        if (live && import.meta.env.MODE !== 'test') await new Promise((r) => setTimeout(r, 45));
      }
      if (live && run.status === 'running') {
        Object.assign(run, { status: 'succeeded', finished_at: at(), duration_ms: 1800, result });
        const owner = Object.keys(messages).find((k) => messages[k]!.some((m) => m.run_id === run.id));
        if (owner) messages[owner]!.push({ id: uid('msg'), role: 'assistant', content: text, run_id: run.id, created_at: at() });
      }
      controller.close();
    },
  }), { headers: { 'Content-Type': 'text/event-stream' } });
}

const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });

export const fixtureTransport: Transport = async ({ method, path, headers, body, signal }) => {
  const mode = scenario();
  await new Promise((r) => setTimeout(r, mode === 'slow' ? 2500 : 60));
  if (signal?.aborted) throw new DOMException('Aborted', 'AbortError');
  const url = new URL(path, 'http://fixture');
  if (mode === 'offline' && url.pathname !== '/session') throw new TypeError('Failed to fetch');
  if (mode === 'errors' && url.pathname !== '/session' && url.pathname !== '/health') return json(500, { error: { code: 'internal', message: 'The server could not finish this request (synthetic error).' } });
  const stream = /^\/runs\/([^/]+)\/events$/.exec(url.pathname);
  try {
    if (stream) return eventStream(find(core.runs, stream[1], 'run'), Number(headers['Last-Event-ID'] ?? 0), signal);
    for (const [verb, pattern, handler] of routes) {
      const match = verb === method ? pattern.exec(url.pathname) : null;
      if (!match) continue;
      const result = handler({ params: match.slice(1), search: url.searchParams, body: body ? (JSON.parse(body) as Record<string, unknown>) : {} });
      return result instanceof Response ? result : json(200, result);
    }
    throw new Fail(404, 'not_found', `The fixtures do not answer ${method} ${url.pathname}.`);
  } catch (error) {
    if (error instanceof Fail) return json(error.status, { error: { code: error.code, message: error.message, details: error.details } });
    throw error;
  }
};
