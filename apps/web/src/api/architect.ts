// LOOM `/architect`. Mirrors contract v5 to v5.2. `null` always means unknown.
import { queryOptions } from '@tanstack/react-query';
import { query, request } from './client';
import type { AgentSlug, Approval, ModelProfile, Page, Run, RunStatus, Usage } from './types';

export type Profile = ModelProfile['profile'];
export type Budget = { max_calls: number; max_tokens: number; timeout_s: number };
export type Verdict = 'pass' | 'blocked' | 'inconclusive';
export type RevisionRef = { revision_id: string; number: number; sha256: string };
export type Manifest = {
  agent: AgentSlug; title: string; status: 'active' | 'planned'; purpose: string; active: RevisionRef | null; prompt_version: string | number | null; model_profile: Profile;
  /** Every tool that the code registers. `enabled` is the choice of the active revision. */
  tools: { name: string; description: string; access: 'read' | 'write'; requires_approval: boolean; enabled: boolean }[];
  budget: Budget; budget_limits: Budget; jobs: string[]; contexts: string[]; sends_to: AgentSlug[]; gaps: { kind: string; text: string }[];
  /** The jobs that each setting reaches. The prompt and the tools reach only the chat. */
  applies_to: Record<'prompt' | 'tools' | 'model_profile' | 'budget', string[]>;
  /** What is left of `budget.max_calls` after the preference of the owner. */
  effective_max_calls: number;
  /** `mock_30d` of the runs used the mock model. `failed_steps_30d` ended well although a model step failed. */
  runs_30d: number; failed_30d: number; mock_30d: number; failed_steps_30d: number;
};

export type Port = { name: string; type: string };
export type NodeType = 'start' | 'step' | 'check' | 'model' | 'tool' | 'handoff' | 'stop';
export type FlowNode = { id: string; name: string; type: NodeType; inputs: Port[]; outputs: Port[]; tool: string | null; destination: AgentSlug | null; max_calls: number; timeout_s: number | null; retries: number };
export type FlowEdge = { id: string; from: { node: string; port: string }; to: { node: string; port: string } };
export type IssueCode = 'duplicate_id' | 'missing_reference' | 'type_mismatch' | 'unreachable' | 'cycle' | 'no_start' | 'no_stop' | 'dead_end' | 'no_limit' | 'too_many_calls' | 'unknown_tool' | 'unauthorized_destination';
export type Issue = { code: IssueCode; text: string; node_ids: string[]; edge_ids: string[] };
export type OptionKind = 'function' | 'prompt' | 'assistant' | 'workflow';
export type Flow = { nodes: FlowNode[]; edges: FlowEdge[]; max_calls: number };
export type Workflow = Flow & { id: string; version: number; agent: AgentSlug | null; title: string; purpose: string; kind: OptionKind; source: 'code' | 'owner'; issues: Issue[]; is_demo: boolean };
export type WorkflowInput = Partial<Flow & Pick<Workflow, 'agent' | 'title' | 'purpose' | 'kind'>>;
export type Validation = { valid: boolean; issues: Issue[]; order: string[] | null; calls: { most: number } };
export type Need = 'fixed_rules' | 'language' | 'tools' | 'several_steps';
export type CompareInput = { task: { text: string; needs: Need[] }; options: { kind: OptionKind; model_calls: number; steps: number; maintenance_hours: number | null }[] };
export type Compared = { rows: { kind: OptionKind; meets: boolean; missing: Need[]; model_calls: number; steps: number; maintenance_hours: number | null; cost_usd: number | null }[]; simplest: OptionKind | null; why: string };

export type Failure = 'model_error' | 'tool_error' | 'timeout' | 'budget' | 'cancelled' | 'invalid_output' | 'other';
export type SpanKind = 'queue' | 'model' | 'tool' | 'local' | 'unknown';
export type Span = { id: string; parent: string | null; label: string; kind: SpanKind; start_ms: number; end_ms: number | null; state: 'done' | 'failed' | 'running' | 'cancelled' | 'lost' | 'unknown'; simulated: boolean };
export type RunLabel = { id: string; run_id: string; failure: Failure; note: string };
/** A run without its title and result, because those hold the owner's text. */
export type TraceRun = Pick<Run, 'id' | 'agent' | 'kind' | 'status' | 'created_at' | 'started_at' | 'finished_at' | 'duration_ms' | 'provider' | 'model' | 'is_mock' | 'parent_run_id'> & { label: string; usage: Usage; error_code: string | null };
type Analysis = { spans: Span[]; wall_ms: number | null; by_kind: Record<SpanKind, number | null>; critical_path: string[]; overlaps: boolean; missing: string[]; repeated: { label: string; count: number }[]; failure: Failure | null };
export type Trace = Analysis & { run: TraceRun; revision_id: string | null; revision_number: number | null; label: RunLabel | null };
export type Simulation = Analysis & { run: null; outcome: 'finished' | 'failed' | 'limit'; calls: number; text: string };
export type TraceSummary = { run: TraceRun; revision_number: number | null; wall_ms: number | null; failure: Failure | null; label: RunLabel | null; spans: number; missing: string[] };
export type TraceFilter = { agent?: string | null; status?: RunStatus | '' | null; failure?: string | null; from?: string; to?: string };
export type WhatIf = { wall_ms: number; saved_ms: number; saved_percent: number; text: string };

export type PermissionChange = { kind: 'added' | 'removed'; tool: string; text: string };
export type Change = { field: string; old: unknown; new: unknown };
export type Evaluation = { verdict: Verdict; kind: 'comparison' | 'owner_report'; covers_revision: boolean; title: string; reasons: string[]; comparison_id: string | null; report_artifact_id: string | null; linked_at: string };
export type RevisionStatus = 'draft' | 'evaluated' | 'awaiting_approval' | 'active' | 'retired';
export type Revision = {
  id: string; agent: AgentSlug; number: number; parent_id: string | null; status: RevisionStatus; prompt: string; model_profile: Profile; budget: Budget; tools: string[]; note: string; sha256: string; created_by: 'seed' | 'owner' | 'model'; created_at: string;
  permission_changes: PermissionChange[]; evaluation: Evaluation | null; blockers: { code: string; text: string }[]; approval_id: string | null; activated_at: string | null;
};
export type RevisionPatch = { expected_sha256: string } & Partial<Pick<Revision, 'prompt' | 'model_profile' | 'budget' | 'tools' | 'note'>>;
export type Candidate = { comparison_id: string; title: string; verdict: Verdict; covers_revision: boolean; created_at: string };
/** `linked` holds every evaluation of this version, newest first. Only the first one counts. */
export type Evaluations = { items: Candidate[]; linked: Evaluation[] };
export type DiffPart = { kind: 'same' | 'old' | 'new'; text: string };
export type Diff = { prompt: DiffPart[]; settings: Change[]; permission_changes: PermissionChange[]; budget_change: Change[] };

export type ProposalStatus = 'open' | 'tested' | 'accepted' | 'rejected';
export type ProposalInput = { failure_run_ids: string[]; diagnosis: string; change: string; prediction: string; competing_explanation: string; regression_cases: string[]; evaluation_plan: string; rollback: string; revision_id: string | null; result: string | null };
export type Proposal = ProposalInput & { id: string; version: number; agent: AgentSlug; status: ProposalStatus; decision: 'change' | 'keep' | null; note: string | null; created_at: string };
export type Suggestion = { id: string; proposal_id: string; status: 'generating' | 'ready' | 'failed'; provider: string | null; model: string | null; is_mock: boolean; dropped: number; reason: string | null; items: { id: string; after: { field: string; value: unknown }; reason: string; decision: 'accept' | 'reject' | null }[]; created_at: string };
export type Release = { id: string; agent: AgentSlug; from: RevisionRef | null; to: RevisionRef; kind: 'promotion' | 'rollback'; at: string; reason: string; evaluation: Evaluation | null; running_on_old: number; permission_changes: PermissionChange[]; budget_change: Change[] };
export type Releases = { items: Release[]; can_roll_back_to: { agent: AgentSlug; revision_id: string; number: number }[] };

// Runs start and versions are approved outside Loom too, so each visit reads again. What is known shows meanwhile.
const read = <R>(key: readonly unknown[], path: string) => queryOptions({ queryKey: ['architect', ...key], queryFn: ({ signal }) => request<R>('GET', `/architect${path}`, undefined, signal), staleTime: 0 });
const moving = (t?: { run: TraceRun }) => t?.run.status === 'running' || t?.run.status === 'queued';
export const architectQ = {
  manifests: () => read<{ items: Manifest[] }>(['manifests'], '/manifests'),
  workflows: (agent: string) => read<Page<Workflow>>(['workflows', agent], `/workflows${query({ agent })}`),
  workflow: (id: string) => read<Workflow>(['workflow', id], `/workflows/${id}`),
  /** A pure check of what is on the page, saved or not. */
  check: (flow: Flow & { agent: AgentSlug | null }) => queryOptions({ queryKey: ['architect', 'check', flow], queryFn: ({ signal }) => request<Validation>('POST', '/architect/validate', { ...flow, agent: flow.agent ?? undefined }, signal), staleTime: Infinity }),
  traces: (filter: TraceFilter) => queryOptions({ ...read<Page<TraceSummary>>(['traces', filter], `/traces${query({ ...filter, limit: 100 })}`), refetchInterval: (q) => ((q.state.data as Page<TraceSummary> | undefined)?.items.some(moving) ? 1500 : false) }),
  trace: (run_id: string) => queryOptions({ ...read<Trace>(['trace', run_id], `/traces/${run_id}`), refetchInterval: (q) => (moving(q.state.data as Trace | undefined) ? 1500 : false) }),
  revisions: (agent: string) => read<Page<Revision>>(['revisions', agent], `/revisions${query({ agent })}`),
  candidates: (id: string) => read<Evaluations>(['candidates', id], `/revisions/${id}/evaluations`),
  diff: (a: string, b: string) => read<Diff>(['diff', a, b], `/diff${query({ a, b })}`),
  proposals: (agent: string) => read<Page<Proposal>>(['proposals', agent], `/proposals${query({ agent })}`),
  suggestions: (id: string) => queryOptions({ ...read<Page<Suggestion>>(['suggestions', id], `/proposals/${id}/suggestions`), refetchInterval: (q) => (q.state.data?.items.some((s: Suggestion) => s.status === 'generating') ? 900 : false) }),
  releases: (agent: string) => read<Releases>(['releases', agent], `/releases${query({ agent })}`),
};

const post = <R>(path: string, body: unknown = {}) => request<R>('POST', `/architect${path}`, body);
const patch = <R>(path: string, body: unknown) => request<R>('PATCH', `/architect${path}`, body);
const remove = (path: string) => request<void>('DELETE', `/architect${path}`);
export const architect = {
  addWorkflow: (body: WorkflowInput | { copy_of: string }) => post<Workflow>('/workflows', body),
  saveWorkflow: (id: string, body: WorkflowInput & { version: number }) => patch<Workflow>(`/workflows/${id}`, body),
  deleteWorkflow: (id: string) => remove(`/workflows/${id}`),
  simulate: (id: string, body: { fail: { node: string; kind: 'error' | 'timeout'; times: number }[]; clock: string }) => post<Simulation>(`/workflows/${id}/simulate`, body),
  compare: (body: CompareInput) => post<Compared>('/compare', body),
  whatIf: (run_id: string, remove_: string[]) => post<WhatIf>(`/traces/${run_id}/what-if`, { remove: remove_ }),
  label: (body: Omit<RunLabel, 'id'>) => post<RunLabel>('/labels', body),
  deleteLabel: (id: string) => remove(`/labels/${id}`),
  addRevision: (agent: AgentSlug, from_id: string) => post<Revision>('/revisions', { agent, from_id }),
  saveRevision: (id: string, body: RevisionPatch) => patch<Revision>(`/revisions/${id}`, body),
  deleteRevision: (id: string) => remove(`/revisions/${id}`),
  evaluate: (id: string, body: { comparison_id: string } | { report_artifact_id: string; verdict: Verdict }) => post<Revision>(`/revisions/${id}/evaluation`, body),
  requestPromotion: (id: string, without_evaluation_reason?: string) => post<Approval>(`/revisions/${id}/request`, without_evaluation_reason ? { without_evaluation_reason } : {}),
  rollback: (agent: AgentSlug, body: { to_revision_id: string; expected_active_id: string; reason: string }) => post<Release>(`/agents/${agent}/rollback`, body),
  addProposal: (body: Partial<ProposalInput> & { agent: AgentSlug; diagnosis: string }) => post<Proposal>('/proposals', body),
  saveProposal: (id: string, body: Partial<ProposalInput> & { version: number; status?: ProposalStatus; decision?: 'change' | 'keep' }) => patch<Proposal>(`/proposals/${id}`, body),
  suggest: (id: string) => post<{ suggestion: Suggestion; run: Run }>(`/proposals/${id}/suggest`),
  decideSuggestion: (id: string, item: string, decision: 'accept' | 'reject') => post<Suggestion>(`/suggestions/${id}/items/${item}`, { decision }),
};
