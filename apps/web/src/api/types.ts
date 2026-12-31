// Mirrors .orchestration/API_CONTRACTS.md v1. `null` always means unknown or not measured.
export type AgentSlug = 'helm' | 'forge' | 'prism' | 'vector' | 'signal' | 'foundry' | 'radar' | 'lens' | 'loom';
export type Page<T> = { items: T[]; next_cursor: string | null };

export type Health = {
  status: 'ok' | 'degraded'; db: boolean;
  worker: { alive: boolean; last_heartbeat: string | null };
  sandbox: { available: boolean; reason: string | null }; models: { status: 'ok' | 'unconfigured' | 'unreachable'; detail: string }; version: string;
};
export type Session = { csrf_token: string; profile: { name: string; time_zone: string }; workspace_id: string };
export type Agent = {
  slug: AgentSlug; name: string; title: string; accent: string; status: 'active' | 'planned'; description: string;
  tools: { name: string; description: string; access: 'read' | 'write'; requires_approval: boolean }[];
  model_profile: string; prompt: { version: string | number; hash: string };
  budget: { max_calls: number; max_tokens: number; timeout_s: number };
};
export type Usage = { calls: number; input_tokens: number; output_tokens: number; cost_usd: number | null };
export type RunStatus = 'queued' | 'running' | 'awaiting_approval' | 'succeeded' | 'failed' | 'cancelled';
export type RunResult = {
  summary: string; findings: { text: string; evidence_ids: string[] }[];
  evidence: { id: string; kind: string; label: string; ref: string; quote?: string }[];
  assumptions: string[]; uncertainties: string[]; proposed_actions: { title: string; approval_id?: string }[];
  handoffs: string[]; artifact_ids: string[];
};
export type Run = {
  id: string; agent: AgentSlug; kind: string; title: string; status: RunStatus; created_at: string;
  started_at: string | null; finished_at: string | null; duration_ms: number | null; provider: string | null; model: string | null;
  is_mock: boolean; prompt_version: string | number | null; usage: Usage; error: { code: string; message: string } | null;
  parent_run_id: string | null; result: RunResult | null;
};
export type RunEvent =
  | { seq: number; type: 'status'; at: string; status: RunStatus }
  | { seq: number; type: 'step'; at: string; label: string; state: 'started' | 'done' | 'failed'; duration_ms?: number }
  | { seq: number; type: 'tool'; at: string; name: string; state: string; input_summary?: string; output_summary?: string }
  | { seq: number; type: 'delta'; at: string; text: string }
  | ({ seq: number; type: 'result'; at: string } & RunResult)
  | { seq: number; type: 'error'; at: string; code: string; message: string };
export type Message = { id: string; role: 'user' | 'assistant'; content: string; run_id: string | null; created_at: string };
export type ChatSession = { id: string; title?: string | null; created_at: string };
export type Artifact = {
  id: string; agent: AgentSlug; kind: string; title: string; mime: string; size: number; sha256: string;
  is_demo: boolean; created_at: string; run_id: string | null;
};
export type Home = {
  next_actions: { agent: AgentSlug; title: string; detail: string; href: string }[];
  approvals_pending: number; recent_artifacts: Artifact[]; recent_runs: Run[]; usage_today: Usage;
};
export type Preferences = {
  version: number; time_zone: string; theme: 'dark' | 'light' | 'system'; retention_days: number;
  daily_token_budget: number; max_calls_per_run: number; blood_flags: { lens: boolean };
};
export type Provider = {
  id: 'mock' | 'ollama' | 'openai_compatible' | 'anthropic'; label: string; location: 'local' | 'hosted'; configured: boolean;
  enabled: boolean; reachable: boolean | null; reason: string | null; destination: string;
  models: { id: string; kind: 'chat' | 'embedding' }[];
};
export type ModelProfile = { /** No usable model: runs on this profile stop with an error. */ unconfigured: boolean;
  profile: 'fast' | 'balanced' | 'reasoning' | 'local' | 'embedding' | 'judge';
  provider: string; model: string; temperature: number | null; max_tokens: number | null; version: number;
};
export type Approval = {
  id: string; agent: AgentSlug; action: string; title: string; risk: 'low' | 'medium' | 'high'; preview: Record<string, unknown>;
  affected: string[]; payload_hash: string; status: 'pending' | 'approved' | 'rejected' | 'expired';
  expires_at: string; created_at: string; run_id: string | null;
};
export type MemoryKind = 'episodic' | 'semantic' | 'procedural' | 'preference' | 'project';
export type Memory = {
  id: string; version: number; kind: MemoryKind; subject: string; claim: string; source: string;
  status: 'confirmed' | 'inferred' | 'disputed'; sensitivity: 'normal' | 'private'; allowed_agents: string[];
  valid_from: string | null; valid_to: string | null; last_reviewed_at: string | null; created_at: string;
  project_id: string | null; conflicts_with_id: string | null;
};
export type Handoff = {
  id: string; from: AgentSlug; to: AgentSlug; intent: string; note: string; expected_output: string; artifact_ids: string[];
  status: 'needs_approval' | 'queued' | 'accepted' | 'completed' | 'rejected'; created_at: string;
  approval_id: string | null; parent_run_id: string | null; hop_count: number;
};
export type Activity = { id: string; at: string; actor: string; action: string; entity_kind: string; entity_id: string; summary: string };
export type Notification = { id: string; kind: 'approval' | 'run_failed' | 'review_due'; title: string; href: string; at: string };
export type SearchHit = { kind: string; id: string; title: string; snippet: string; agent: AgentSlug | null; href: string };

// FORGE
export type SkillState = 'not_assessed' | 'assisted' | 'independent' | 'retained';
export type Skill = {
  id: string; slug: string; track: string; title: string; description: string; state: SkillState; confidence: number | null;
  attempts: number; last_attempt_at: string | null; next_review_at: string | null; lesson_ids: string[]; position: number;
};
export type SkillGraph = { tracks: { slug: string; title: string }[]; skills: Skill[]; edges: { from: string; to: string }[] };
export type Option = { id: string; text: string };
export type DiagnosticQuestion = { id: string; skill_id: string; kind: 'choice' | 'text'; prompt_md: string; options: Option[] | null };
export type Diagnostic = { completed_at: string | null; questions: DiagnosticQuestion[] };
export type DiagnosticAnswer = { question_id: string; answer: string; confidence: number };
export type RoadmapItem = {
  id: string; skill_id: string; position: number; status: 'next' | 'in_progress' | 'done' | 'later'; reason: string; locked: boolean;
};
export type Roadmap = { version: number; items: RoadmapItem[] };
export type DiagnosticResult = {
  results: { question_id: string; skill_id: string; correct: boolean | null; explanation_md: string }[]; roadmap: Roadmap;
};
export type SectionKind = 'intuition' | 'concept' | 'example' | 'prediction' | 'practice' | 'recap';
export type LessonSection = { id: string; kind: SectionKind; title: string; body_md: string; code: string | null; options: Option[] | null };
export type Lesson = {
  id: string; slug: string; skill_id: string; title: string; objective: string; est_minutes: number;
  progress: { completed_sections: string[] }; sections: LessonSection[]; exercise_ids: string[];
};
export type Exercise = {
  id: string; slug: string; version: number | string; lesson_id: string | null; skill_id: string; title: string; kind: 'code' | 'written';
  prompt_md: string; starter_code: string | null; tests: { name: string; description: string; hidden: boolean }[];
  hint_count: number; hints_revealed: { level: number; body_md: string }[]; solution_revealed: boolean;
  cycle: { id: string; started_at: string | null; assisted: boolean; independent_eligible_at: string | null } | null;
};
export type AttemptStatus = 'queued' | 'running' | 'passed' | 'failed' | 'error' | 'timeout' | 'cancelled' | 'unverified';
export type Explanation = {
  text: string; status: 'pending' | 'graded' | 'unverified';
  rubric: { criterion: string; met: boolean | null; note: string }[]; graded_by: 'model' | 'self' | null;
};
export type TestResult = { name: string; status: 'passed' | 'failed' | 'error' | 'not_run'; message: string | null; hidden: boolean; duration_ms: number | null };
export type Attempt = {
  id: string; exercise_id: string; exercise_version: number | string; mode: 'run' | 'submit'; status: AttemptStatus;
  stdout: string; stderr: string; tests: TestResult[]; duration_ms: number | null;
  environment: { python: string; torch: string | null; device: string } | null; assisted: boolean; hints_used: number;
  solution_viewed: boolean; code: string | null; code_hash: string | null; explanation: Explanation | null; created_at: string; run_id: string | null;
};
export type Review = {
  id: string; skill_id: string; prompt_md: string; due_at: string; interval_days: number; history: { at: string; rating: number }[];
};
export type Evidence = {
  rows: {
    skill_id: string; state: SkillState; independent_passes: number; assisted_passes: number; failed: number; retained_at: string | null;
    items: { attempt_id: string; at: string; kind: string; summary: string }[];
  }[];
};

// LENS
export type Contract = {
  id: string; lineage_id: string; revision: number; version: number; status: 'draft' | 'locked'; name: string; decision: string;
  target_users: string; task_boundary: string; unit_of_analysis: string; primary_metric: 'pass_rate'; slices: string[];
  unacceptable_failures: string[]; max_regressions: number | null; critical_case_ids: string[]; min_matched: number;
  acceptable_drop_pp: number; budget: { max_calls: number; max_cost_usd: number }; decision_rule: string; locked_at: string | null;
};
export type RowError = { line: number | null; field: string | null; code: string; message: string };
export type Validation = {
  valid: boolean; row_count: number; errors: RowError[]; duplicate_ids: string[]; columns: string[]; preview: Record<string, unknown>[];
};
export type DatasetVersion = {
  id: string; number: number; sha256: string; row_count: number;
  splits: { dev: number; calibration: number; holdout: number; unassigned: number };
  duplicate_inputs: number; split_leaks: number; reason: string | null; created_at: string; holdout_exposed_at?: string | null;
};
export type Dataset = { id: string; name: string; origin: 'synthetic' | 'observed'; is_demo: boolean; versions: DatasetVersion[] };
export type DatasetCase = {
  id: string; expected: 0 | 1 | null; a: 0 | 1 | null; b: 0 | 1 | null; input?: string | null; split?: string | null; group?: string | null; tags?: string[] | null;
  expected_text?: string | null; a_output?: string | null; b_output?: string | null; a_status?: string | null; b_status?: string | null;
  a_latency_ms?: number | null; b_latency_ms?: number | null; tools_a?: ToolCall[] | null; tools_b?: ToolCall[] | null;
};
export type EvalRun = {
  id: string; run_id: string; status: RunStatus; kind: 'replay'; total: number; completed: number; comparison_id: string | null;
  estimate: { calls: number; max_cost_usd: number | null }; created_at: string;
};
export type Transition = 'improved' | 'regressed' | 'both_pass' | 'both_fail' | 'unmatched';
export type Variant = {
  label: string; eligible: number; attempted: number; valid: number; failed: number; timeout: number; missing: number; excluded: number;
  passes: number; pass_rate: number | null; conditional_pass_rate: number | null; latency_ms: { p50: number; p95: number; n: number } | null; cost_usd: number | null;
};
export type Comparison = {
  id: string; eval_run_id: string; contract: { id: string; name: string; revision: number; decision_rule: string };
  dataset: { id: string; name: string; version: number; sha256: string }; is_demo: boolean; created_at: string;
  scorer: { engine: 'python' | 'blood'; version: string; fell_back: boolean; reason: string | null };
  variants: { a: Variant; b: Variant }; config_diff: { key: string; a: unknown; b: unknown }[];
  counts: Record<Transition, number>; adjudicated_counts: Record<Transition, number> | null; candidate_lost: number; awaiting_reference: number; eligible: number; matched: number; matched_delta_pp: number | null;
  delta_ci: { low: number; high: number; resamples: number; seed: number; groups: number; method: string } | null;
  ci_unavailable_reason: string | null;
  slices: { name: string; eligible: number; passes_a: number; passes_b: number; matched: number; matched_delta_pp: number | null }[];
  gate: { decision: 'pass' | 'block' | 'inconclusive'; reasons: string[] };
};
export type Override = { variant: 'a' | 'b'; passed: boolean; reason: string; at?: string };
export type CaseRow = {
  /** A case without a reference is listed but never scored, so it belongs to no transition count. */
  case_id: string; transition: Transition | 'awaiting_reference'; expected: 0 | 1 | null; a: 0 | 1 | null; b: 0 | 1 | null; a_latency_ms: number | null;
  b_latency_ms: number | null; tags: string[]; failure_category: string | null; override: Override | null;
};
export type ToolCall = { name?: string; status?: string; duration_ms?: number; summary?: string } | string;
export type CaseDetail = CaseRow & {
  input: string | null; expected_text: string | null; a_output: string | null; b_output: string | null; failed_check: string | null;
  tools_a: ToolCall[] | null; tools_b: ToolCall[] | null; reviews: { verdict: string; note: string | null; at?: string; created_at?: string }[];
};
export type BlindReview = { id: string; input: string | null; expected_text: string | null; left: { output: string | null }; right: { output: string | null }; remaining: number };
export type Verdict = 'left' | 'right' | 'tie' | 'uncertain';
export type Reveal = { revealed: { left: 'a' | 'b'; right: 'a' | 'b' } };
