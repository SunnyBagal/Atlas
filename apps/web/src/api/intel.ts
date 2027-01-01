// RADAR `/intel`. Mirrors contract v4 and v4.1. `null` always means unknown. Text positions are code points.
import { queryOptions } from '@tanstack/react-query';
import { postOnce, query, request } from './client';
import type { AgentSlug, Artifact, Handoff, Page, Run } from './types';

export type Recommendation = 'build' | 'reuse' | 'investigate' | 'defer' | 'stop';
export type Counts = { records: number; origins: number; /** `n` independent reports out of `of` people in one named group. */ denominator: { n: number; of: number; group: string } | null };
export type Asked = { group: string; of: number };
export type Range = { low: number; high: number };
export type Estimate = {
  build_hours: Range; saved_per_week: Range; upkeep_per_week: Range;
  net_per_week: Range; break_even_weeks: { low: number | null; high: number | null }; verdict: 'pays_back' | 'uncertain' | 'never'; within_ceiling: boolean | null; text: string;
};
export type EstimateInput = Pick<Estimate, 'build_hours' | 'saved_per_week' | 'upkeep_per_week'>;
export type Decision = {
  id: string; version: number; question: string; user: string; situation: string; workaround: string; friction: string; outcome: string;
  objective: { personal: number; learning: number; market: number }; hours_ceiling: number | null; distribution: string; decide_by: string | null;
  hypothesis: string; hypothesis_locked_at: string | null; status: 'open' | 'decided' | 'reopened'; recommendation: Recommendation | null; reason: string | null; wrong_if: string | null; revisit_when: string | null; warnings: { kind: string; text: string }[];
  counts: Counts; evidence: number; memos: number; estimate: Estimate | null; created_at: string; updated_at: string; is_demo: boolean;
};
export type DecisionInput = Partial<Pick<Decision, 'question' | 'user' | 'situation' | 'workaround' | 'friction' | 'outcome' | 'objective' | 'hours_ceiling' | 'distribution' | 'decide_by' | 'hypothesis' | 'revisit_when'>>;
export type HistoryItem = { id: string; at: string; kind: 'opened' | 'hypothesis_locked' | 'decided' | 'reopened' | 'memo' | 'trial_closed' | 'change_marked' | 'corrected'; recommendation: Recommendation | null; reason: string | null; wrong_if: string | null; text: string };

export type AlternativeKind = 'direct' | 'substitute' | 'built_in' | 'manual' | 'nothing';
export type Alternative = { id: string; version: number; decision_id: string; name: string; aliases: string[]; kind: AlternativeKind; url: string | null };
export type Price = { amount: number; currency: string; period: 'month' | 'year' | 'once' | 'free'; per: 'user' | 'team' | 'device' | null };
export type Scope = { plan: string | null; region: string | null; user_type: string | null };
export type Snapshot = Scope & {
  id: string; alternative_id: string; observed_on: string; page_version: string | null; url: string | null; price: Price | null; text: string | null; check: 'ok' | 'failed'; failure: string | null; sha256: string; stale: boolean; created_at: string; is_demo: boolean;
};
export type SnapshotInput = Scope & { alternative_id: string; observed_on: string; page_version: string | null; url: string | null; price: Price | null; text: string; check: 'ok' | 'failed'; failure: string | null };
export type FeatureState = 'observed' | 'vendor_claimed' | 'contradicted' | 'unavailable' | 'unknown';
export type Quote = { start: number; end: number; text: string };
export type CellSource = { snapshot_id: string; observed_on: string; state: FeatureState; text: string; quote: Quote | null };
export type Cell = { state: FeatureState; text: string; snapshot_id: string | null; quote: Quote | null; conflict: boolean; sources: CellSource[] };
export type Column = { key: string; alternative: Alternative; snapshot: (Scope & { id: string; observed_on: string; stale: boolean }) | null; last_check: { observed_on: string; check: 'ok' | 'failed'; failure: string | null } | null };
export type MatrixRow = { task: string; cells: Cell[]; comparable: boolean; why_not: string[] };
export type Matrix = { columns: Column[]; rows: MatrixRow[]; hidden: number; prices: { alternative_id: string; column_key: string; per_month: number | null; shown: string; comparable: boolean; why_not: string[] }[] };

export type Strength = 'observed' | 'independent' | 'vendor' | 'guess';
export type Side = 'for' | 'against' | 'neutral';
export type EvidenceKind = 'release_note' | 'pricing' | 'docs' | 'owner_note' | 'interview' | 'feedback' | 'usage' | 'research';
export type Evidence = { id: string; decision_id: string; kind: EvidenceKind; strength: Strength; side: Side; title: string; excerpt: string; url: string | null; observed_on: string; private: boolean; artifact_id: string | null; from_agent: AgentSlug | null; created_at: string; is_demo: boolean };
export type EvidenceInput = Pick<Evidence, 'decision_id' | 'kind' | 'strength' | 'side' | 'title' | 'excerpt' | 'url' | 'observed_on' | 'private'> & { artifact_id?: string; handoff_id?: string };

export type FeedbackKind = 'request' | 'usage' | 'purchase' | 'opinion' | 'complaint';
export type FeedbackItem = { id: string; version: number; text: string; author_ref: string | null; source: string; url: string | null; posted_on: string | null; kind: FeedbackKind; origin_id: string; cluster_id: string | null; private: boolean; counterexample: boolean; /** Over a year old. Unknown without a date. */ stale: boolean | null };
/** `author` is hashed by the server and never stored. */
export type FeedbackInput = Omit<FeedbackItem, 'id' | 'version' | 'origin_id' | 'cluster_id' | 'stale'> & { author?: string | null };
/** `duplicate_of` and `same_origin_as` name a stored record by its id, or a line of the same paste as "line 4". */
export type ParsedFeedback = { import_id: string; items: (FeedbackInput & { line: number; duplicate_of: string | null; same_origin_as: string | null })[]; problems: { line: number; text: string; reason: string }[]; masked: number; note: string };
export type FeedbackList = Page<FeedbackItem> & { counts: Counts; notes: string[]; can_undo: boolean };
export type Origin = { id: string; item_ids: string[]; by: 'rule' | 'owner'; reason: string };
export type Origins = { items: Origin[]; undone: string | null; can_undo: boolean };
export type Cluster = { id: string; version: number; decision_id: string; task: string; trigger: string; friction: string; consequence: string; item_ids: string[]; counts: Counts; by_kind: Record<FeedbackKind, number>; counterexamples: number; stale: number };
export type ClusterInput = Pick<Cluster, 'task' | 'trigger' | 'friction' | 'consequence' | 'item_ids'>;
export type Clusters = Page<Cluster> & { undone: string | null; can_undo: boolean };

export type MemoInput = { recommendation: Recommendation; best_for: string; best_against: string; decisive_reason: string; wrong_if: string; learning_artifact: string | null; demand_behaviour: string | null; stop_rule: string | null; unresolved: string[]; evidence_ids: string[] };
export type Memo = Omit<MemoInput, 'evidence_ids'> & { id: string; decision_id: string; number: number; created_at: string; sha256: string; evidence: Pick<Evidence, 'id' | 'title' | 'strength' | 'side' | 'private'>[]; counts: Counts; matrix_sha256: string; leads_with: string | null; /** Statements about demand that the owner kept although nothing here supports them. */ unsupported: { field: string; sentence: string }[]; stale: boolean; stale_reasons: string[] };

export type TrialStatus = 'proposed' | 'running' | 'closed' | 'abandoned';
export type Outcome = 'success' | 'stop' | 'inconclusive';
export type TrialInput = { claim: string; unit: string; hours_cap: number | null; success_if: string; stop_if: string; if_success: string; if_failure: string; prediction: string };
export type Trial = TrialInput & { id: string; version: number; decision_id: string; status: TrialStatus; started_on: string | null; closed_on: string | null; result: string | null; outcome: Outcome | null; owner_decision: string | null; created_at: string };
export type Change = { id: string; decision_id: string; alternative: { id: string; name: string }; scope: Scope; kind: 'price' | 'feature' | 'text' | 'cosmetic'; task: string | null; before: { snapshot_id: string; observed_on: string; text: string }; after: { snapshot_id: string; observed_on: string; text: string }; consequential: boolean; changes_decision: boolean | null };

export type Part = 'memo' | 'trial' | 'clusters';
export type Suggestion = { id: string; decision_id: string; part: Part; status: 'generating' | 'ready' | 'failed'; provider: string | null; model: string | null; is_mock: boolean; dropped: number; reason: string | null; items: { id: string; after: Record<string, unknown>; reason: string; decision: 'accept' | 'reject' | null }[]; created_at: string };
export type InboxItem = { handoff_id: string; from: AgentSlug; note: string; artifacts: Artifact[] };

const read = <R>(key: readonly unknown[], path: string) => queryOptions({ queryKey: ['intel', ...key], queryFn: ({ signal }) => request<R>('GET', `/intel${path}`, undefined, signal) });
const of = <R>(name: string, decision_id: string, more: Record<string, string | undefined> = {}) => read<R>([name, decision_id, more], `/${name}${query({ decision_id, ...more, limit: name === 'origins' ? undefined : 1000 })}`);
export const intelQ = {
  decisions: () => read<Page<Decision>>(['decisions'], '/decisions?limit=100'),
  decision: (id: string) => read<Decision>(['decision', id], `/decisions/${id}`),
  history: (id: string) => read<{ items: HistoryItem[] }>(['history', id], `/decisions/${id}/history`),
  matrix: (id: string, only_differences: boolean) => read<Matrix>(['matrix', id, only_differences], `/decisions/${id}/matrix${only_differences ? '?only_differences=true' : ''}`),
  alternatives: (id: string) => of<Page<Alternative>>('alternatives', id),
  snapshots: (alternative_id: string) => read<Page<Snapshot>>(['snapshots', alternative_id], `/snapshots${query({ alternative_id, limit: 100 })}`),
  snapshot: (id: string) => read<Snapshot>(['snapshot', id], `/snapshots/${id}`),
  evidence: (id: string) => of<Page<Evidence>>('evidence', id),
  feedback: (id: string) => of<FeedbackList>('feedback', id),
  origins: (id: string) => of<Origins>('origins', id),
  clusters: (id: string) => of<Clusters>('clusters', id),
  memos: (id: string) => read<Page<Memo>>(['memos', id], `/decisions/${id}/memos`),
  trials: (id: string) => of<Page<Trial>>('trials', id),
  changes: (id: string) => of<Page<Change>>('changes', id),
  suggestions: (id: string) => queryOptions({ ...read<Page<Suggestion>>(['suggestions', id], `/decisions/${id}/suggestions`), refetchInterval: (q) => (q.state.data?.items.some((s: Suggestion) => s.status === 'generating') ? 900 : false) }),
  inbox: () => read<{ items: InboxItem[] }>(['inbox'], '/inbox'),
};

const post = <R>(path: string, body: unknown = {}) => request<R>('POST', `/intel${path}`, body);
const patch = <R>(path: string, body: unknown) => request<R>('PATCH', `/intel${path}`, body);
const remove = (path: string) => request<void>('DELETE', `/intel${path}`);
export const intel = {
  open: (body: DecisionInput) => postOnce<Decision>('/intel/decisions', body),
  saveDecision: (id: string, body: DecisionInput & { version: number }) => patch<Decision>(`/decisions/${id}`, body),
  decide: (id: string, body: { recommendation: Recommendation; reason: string; wrong_if: string }) => post<Decision>(`/decisions/${id}/decide`, body),
  reopen: (id: string, reason: string) => post<Decision>(`/decisions/${id}/reopen`, { reason }),
  estimate: (id: string, body: EstimateInput) => post<Estimate>(`/decisions/${id}/estimate`, body),
  addAlternative: (body: Omit<Alternative, 'id' | 'version'>) => post<Alternative>('/alternatives', body),
  saveAlternative: (id: string, body: { version: number } & Partial<Pick<Alternative, 'name' | 'aliases' | 'kind' | 'url'>>) => patch<Alternative>(`/alternatives/${id}`, body),
  deleteAlternative: (id: string) => remove(`/alternatives/${id}`),
  addSnapshot: (body: SnapshotInput) => post<Snapshot>('/snapshots', body),
  deleteSnapshot: (id: string) => remove(`/snapshots/${id}`),
  putFeature: (body: { snapshot_id: string; task: string; state: FeatureState; text: string; quote: { start: number; end: number } | null }) => request<CellSource>('PUT', '/intel/features', body),
  renameTask: (id: string, from: string, to: string) => patch<void>(`/decisions/${id}/tasks`, { from, to }),
  deleteTask: (id: string, task: string) => remove(`/decisions/${id}/tasks${query({ task })}`),
  addEvidence: (body: EvidenceInput) => post<Evidence>('/evidence', body),
  deleteEvidence: (id: string) => remove(`/evidence/${id}`),
  parseFeedback: (body: { decision_id: string; text?: string; csv?: string }) => post<ParsedFeedback>('/feedback/parse', body),
  addFeedback: (body: { import_id: string; decision_id: string; items: FeedbackInput[]; asked: Asked | null }) => post<{ items: FeedbackItem[]; counts: Counts; added: number; already: number }>('/feedback', body),
  saveFeedback: (id: string, body: { version: number } & Partial<Pick<FeedbackItem, 'kind' | 'private' | 'counterexample'>>) => patch<FeedbackItem>(`/feedback/${id}`, body),
  deleteFeedback: (id: string) => remove(`/feedback/${id}`),
  mergeOrigins: (item_ids: string[], reason: string) => post<Origins>('/origins/merge', { item_ids, reason }),
  splitOrigins: (item_ids: string[]) => post<Origins>('/origins/split', { item_ids }),
  undoOrigins: (decision_id: string) => post<Origins>('/origins/undo', { decision_id }),
  addCluster: (body: ClusterInput & { decision_id: string }) => post<Cluster>('/clusters', body),
  saveCluster: (id: string, body: Partial<ClusterInput> & { version: number }) => patch<Cluster>(`/clusters/${id}`, body),
  deleteCluster: (id: string) => remove(`/clusters/${id}`),
  mergeClusters: (id: string, other_id: string) => post<Clusters>(`/clusters/${id}/merge`, { other_id }),
  splitCluster: (id: string, item_ids: string[], task: string) => post<Clusters>(`/clusters/${id}/split`, { item_ids, task }),
  undoClusters: (decision_id: string) => post<Clusters>('/clusters/undo', { decision_id }),
  saveMemo: (id: string, body: MemoInput & { confirm_unsupported?: true }) => postOnce<Memo>(`/intel/decisions/${id}/memos`, body),
  exportMemo: (id: string) => post<Artifact>(`/memos/${id}/export`),
  shareMemo: (id: string, body: { to: 'foundry' | 'helm'; note: string }) => post<Handoff>(`/memos/${id}/share`, body),
  addTrial: (body: TrialInput & { decision_id: string }) => post<Trial>('/trials', body),
  saveTrial: (id: string, body: Partial<Omit<Trial, 'id' | 'decision_id' | 'version' | 'created_at'>> & { version: number }) => patch<Trial>(`/trials/${id}`, body),
  markChange: (id: string, changes_decision: boolean | null) => patch<Change>(`/changes/${id}`, { changes_decision }),
  suggest: (id: string, part: Part) => postOnce<{ suggestion: Suggestion; run: Run }>(`/intel/decisions/${id}/suggest`, { part }),
  decideSuggestion: (id: string, item: string, decision: 'accept' | 'reject') => post<Suggestion>(`/suggestions/${id}/items/${item}`, { decision }),
};
