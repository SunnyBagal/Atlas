// Synthetic workspace data: agents, runs, approvals, memory and settings.
import type * as T from '@/api/types';
import { ago, ahead, DAY, fakeHash, scenario, uid } from './util';

const tool = (name: string, description: string, access: 'read' | 'write' = 'read', requires_approval = false) => ({ name, description, access, requires_approval });
const agent = (slug: T.AgentSlug, title: string, accent: string, description: string, tools: T.Agent['tools'] = []): T.Agent => ({
  slug, name: slug.toUpperCase(), title, accent, status: tools.length ? 'active' : 'planned', description, tools, model_profile: 'balanced',
  prompt: { version: 1, hash: fakeHash(slug) }, budget: { max_calls: 12, max_tokens: 40000, timeout_s: 180 },
});
export const agents: T.Agent[] = [
  agent('helm', 'Chief of staff', '#62DFB1', 'Plans the week and routes work between agents.', [tool('read_day', 'Read the plan of a day'), tool('read_tasks', 'List open tasks with time and deadline')]),
  agent('forge', 'Learning architect', '#A99DF8', 'Teaches PyTorch and LLM evaluation through practice and evidence.', [tool('read_skill_graph', 'Read skills, prerequisites and states'), tool('submit_attempt', 'Run an approved exercise in the sandbox', 'write'), tool('schedule_review', 'Schedule a retrieval question', 'write'), tool('handoff_artifact', 'Offer saved work to another agent', 'write', true)]),
  agent('prism', 'Research scientist', '#62CFEA', 'Finds, reads and compares papers.', [tool('read_papers', 'List saved papers with what is stored of each'), tool('read_review', 'Read one review with its quoted claims'), tool('read_experiments', 'Read experiment plans and their runs')]),
  agent('vector', 'Career strategist', '#80AEFF', 'Matches verified work to roles.', [tool('read_career_profile', 'Read target roles, preferences and skill levels'), tool('read_jobs', 'List saved jobs with their stored recommendation'), tool('read_match', 'Read the newest match of one job'), tool('read_applications', 'List applications with status and follow-up date')]),
  agent('signal', 'Content and growth', '#FC9A9E', 'Drafts posts from work you approve.', [tool('read_ideas', 'List ideas with their privacy and sources'), tool('read_draft', 'Read one draft with its claims and flags'), tool('read_voice', 'Read the voice profile and approved samples')]),
  agent('foundry', 'Product engineer', '#F2BE75', 'Plans and records small products.', [tool('read_products', 'List products with their open work'), tool('read_work', 'Read work items with criteria and evidence'), tool('read_decisions', 'Read architecture decisions')]),
  agent('radar', 'Product intelligence', '#BEDC82', 'Compares what exists before you build.', [tool('read_decisions', 'Read product decisions with their history'), tool('read_matrix', 'Read the alternatives with plan and date'), tool('read_memos', 'Read decision memos and trials')]),
  agent('lens', 'Evaluation critic', '#FFAA78', 'Compares systems on saved cases and applies a declared rule.', [tool('read_contract', 'Read an evaluation contract'), tool('inspect_cases', 'Read development and calibration cases'), tool('compute_metrics', 'Score saved outputs with the reference scorer'), tool('export_report', 'Write a report artifact', 'write')]),
  agent('loom', 'Agent architect', '#96A6FF', 'Shows how the agents ran, and changes one setup at a time.', [tool('inspect_manifest', 'Read what an agent is set up to do'), tool('summarize_spans', 'Read how long the steps of a run took'), tool('diff_versions', 'Compare two versions of one agent')]),
];
export const usage = (calls = 0, input = 0, output = 0): T.Usage => ({ calls, input_tokens: input, output_tokens: output, cost_usd: null });
export const run = (id: string, slug: T.AgentSlug, title: string, status: T.RunStatus, minutes: number, patch: Partial<T.Run> = {}): T.Run => ({
  id, agent: slug, kind: 'chat', title, status, created_at: ago(minutes), started_at: ago(minutes), finished_at: status === 'running' ? null : ago(minutes - 1), duration_ms: status === 'running' ? null : 4200,
  provider: 'mock', model: 'mock-1', is_mock: true, prompt_version: 1, usage: usage(1, 820, 140), error: null, parent_run_id: null, result: null, ...patch,
});
export const runs: T.Run[] = [
  run('run-1', 'lens', 'Replay: edit-prompt v3 and v4', 'succeeded', 181, { kind: 'eval_replay', usage: usage() }),
  run('run-3', 'lens', 'Replay stopped by owner', 'cancelled', 400, { kind: 'eval_replay', usage: usage() }),
  run('run-4', 'forge', 'Explain gradient accumulation', 'failed', 700, { error: { code: 'provider_timeout', message: 'The model did not answer within 60 s.' } }),
  run('run-2', 'lens', 'Replay: saved-output tutorial', 'succeeded', 12 * DAY, { kind: 'eval_replay', usage: usage() }),
];
/** What the API stores with a request to share. `hashes` stand in the order of `artifact_ids`, and the page checks them. */
const preview = (ask: { from: T.AgentSlug; to: T.AgentSlug; intent: string; note: string; expected_output: string }, artifact_ids: string[], hashes: string[]): T.Approval['preview'] => ({ ...ask, artifact_ids, hashes, hop_count: 1 });
export const approvals: T.Approval[] = [
  { id: 'apr-1', agent: 'forge', action: 'handoff', title: 'Share "Centre the columns" with VECTOR', risk: 'medium', preview: preview({ from: 'forge', to: 'vector', intent: 'Use as evidence of tensor debugging', note: 'Includes code and test results.', expected_output: 'Evidence entry' }, ['art-2'], [fakeHash('art-2')]), affected: ['art-2'], payload_hash: fakeHash('apr-1'), status: 'pending', expires_at: ahead(22 * 60), created_at: ago(95), run_id: null },
  { id: 'apr-0', agent: 'forge', action: 'handoff', title: 'Share "Broadcasting, early draft" with SIGNAL', risk: 'medium', preview: preview({ from: 'forge', to: 'signal', intent: 'Use for a post', note: '', expected_output: 'Idea' }, ['art-0'], [fakeHash('art-0')]), affected: ['art-0'], payload_hash: fakeHash('apr-0'), status: 'expired', expires_at: ago(2 * DAY), created_at: ago(3 * DAY), run_id: null },
];
export const handoffs: T.Handoff[] = [
  { id: 'hand-1', from: 'forge', to: 'vector', intent: 'Use as evidence of tensor debugging', note: 'Includes code and test results.', expected_output: 'Evidence entry', artifact_ids: ['art-2'], status: 'needs_approval', created_at: ago(95), approval_id: 'apr-1', parent_run_id: null, hop_count: 1 },
];
const memory = (id: string, kind: T.MemoryKind, subject: string, claim: string, patch: Partial<T.Memory> = {}): T.Memory => ({
  id, version: 1, kind, subject, claim, source: 'owner', status: 'confirmed', sensitivity: 'normal', allowed_agents: ['forge'], valid_from: ago(20 * DAY), valid_to: null, last_reviewed_at: ago(5 * DAY), created_at: ago(20 * DAY), project_id: null, conflicts_with_id: null, ...patch,
});
export const memories: T.Memory[] = [
  memory('mem-1', 'preference', 'Explanations', 'Prefers a small worked example before the general rule.', { allowed_agents: ['forge', 'lens'] }),
  memory('mem-2', 'semantic', 'Autograd', 'Mixes up detach and no_grad when a loss has two terms.', { status: 'inferred', source: 'run-4', last_reviewed_at: null }),
  memory('mem-3', 'project', 'Edit prompt', 'An invented employer is never acceptable, whatever the average says.', { allowed_agents: ['lens'], sensitivity: 'private' }),
];
export const artifacts: T.Artifact[] = [
  { id: 'art-1', agent: 'lens', kind: 'eval_report', title: 'Edit-prompt v3 and v4', mime: 'text/markdown', size: 412, sha256: fakeHash('art-1'), is_demo: true, created_at: ago(170), run_id: 'run-1' },
  { id: 'art-2', agent: 'forge', kind: 'learning_work', title: 'Centre the columns, unaided pass', mime: 'text/markdown', size: 366, sha256: fakeHash('art-2'), is_demo: true, created_at: ago(2 * DAY), run_id: null },
  { id: 'art-0', agent: 'forge', kind: 'learning_work', title: 'Broadcasting, early draft', mime: 'text/markdown', size: 118, sha256: fakeHash('art-0'), is_demo: true, created_at: ago(3 * DAY), run_id: null },
];
export const contents: Record<string, string> = {
  'art-1': '# Edit-prompt v3 and v4\n\nSynthetic data. The gate **blocks** version 4: critical case `res-008` passed on A and did not pass on B.\n\nThe candidate improved more cases than it lost, and the declared rule still blocks it.',
  'art-2': '# Centre the columns\n\nPassed 4 of 4 tests without hints.\n\n```python\ndef center_columns(x):\n    return x - x.mean(dim=0, keepdim=True)\n```',
  'art-0': '# Broadcasting\n\nSynthetic data. A first draft: sizes are compared from the last dimension, and a size of 1 is stretched.',
};
export const activity: T.Activity[] = [
  { id: 'act-3', at: ago(95), actor: 'forge', action: 'approval.requested', entity_kind: 'approval', entity_id: 'apr-1', summary: 'Asked to share one artifact with VECTOR' },
  { id: 'act-2', at: ago(170), actor: 'lens', action: 'artifact.created', entity_kind: 'artifact', entity_id: 'art-1', summary: 'Wrote the report for edit-prompt v3 and v4' },
  { id: 'act-1', at: ago(3 * DAY), actor: 'owner', action: 'contract.locked', entity_kind: 'contract', entity_id: 'con-1', summary: 'Locked "Résumé edit is safe to send", revision 1' },
];
// On the first day no agent has run, asked or saved anything.
if (scenario() === 'fresh') for (const list of [runs, approvals, handoffs, memories, artifacts, activity]) list.length = 0;
export const preferences: T.Preferences = { version: 1, time_zone: Intl.DateTimeFormat().resolvedOptions().timeZone, theme: 'dark', retention_days: 90, daily_token_budget: 200000, max_calls_per_run: 12, blood_flags: { lens: false } };
export const providers: T.Provider[] = [
  { id: 'mock', label: 'Mock', location: 'local', configured: true, enabled: true, reachable: true, reason: null, destination: 'Inside this process', models: [{ id: 'mock-1', kind: 'chat' }] },
  { id: 'ollama', label: 'Ollama', location: 'local', configured: true, enabled: false, reachable: null, reason: 'Not checked in fixture mode', destination: 'http://127.0.0.1:11434', models: [] },
  { id: 'openai_compatible', label: 'OpenAI-compatible', location: 'hosted', configured: false, enabled: false, reachable: null, reason: 'No key in the environment', destination: 'Set by the server environment', models: [] },
  { id: 'anthropic', label: 'Anthropic', location: 'hosted', configured: false, enabled: false, reachable: null, reason: 'No key in the environment', destination: 'https://api.anthropic.com', models: [] },
];
export const profiles: T.ModelProfile[] = (['fast', 'balanced', 'reasoning', 'local', 'embedding', 'judge'] as const).map((profile) => ({
  profile, provider: 'mock', model: 'mock-1', temperature: profile === 'embedding' ? null : profile === 'judge' ? 0 : 0.3, max_tokens: profile === 'embedding' ? null : 2048, version: 1, unconfigured: false,
}));

/** A request to share work, as the approvals page shows it. Approving it makes the handoff `accepted`. */
export function askToShare(ask: { from: T.AgentSlug; to: T.AgentSlug; title: string; note: string; artifact_ids: string[]; intent?: string; expected_output?: string }): T.Handoff {
  const at = new Date().toISOString();
  // The API refuses a request without an artifact, and sorts the ids.
  const ids = [...new Set(ask.artifact_ids)].toSorted();
  const shared = ids.map((id) => artifacts.find((a) => a.id === id));
  if (!ids.length || shared.some((a) => !a)) throw new Error('A request to share names artifacts that exist');
  const words = { from: ask.from, to: ask.to, intent: ask.intent ?? 'Use as evidence', note: ask.note, expected_output: ask.expected_output ?? 'Evidence entry' };
  const approval: T.Approval = { id: uid('apr'), agent: ask.from, action: 'handoff', title: `Share "${ask.title}" with ${ask.to.toUpperCase()}`, risk: 'medium', preview: preview(words, ids, shared.map((a) => a!.sha256)), affected: ids, payload_hash: fakeHash(uid('p')), status: 'pending', created_at: at, expires_at: ahead(DAY), run_id: null };
  approvals.unshift(approval);
  const handoff: T.Handoff = { id: uid('hand'), ...words, artifact_ids: ids, status: 'needs_approval', created_at: at, approval_id: approval.id, parent_run_id: null, hop_count: 1 };
  handoffs.unshift(handoff);
  return handoff;
}
/** What approving or rejecting does besides a handoff. It runs before the decision is stored, so it can refuse. */
export const whenDecided = new Map<string, (approved: boolean) => void>();
/** Run id to what should change when that fixture run succeeds. The page must follow the run's events. */
export const whenDone = new Map<string, () => void>();
