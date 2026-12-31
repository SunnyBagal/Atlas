import { queryOptions } from '@tanstack/react-query';
import { postOnce, query, request, send } from './client';
import type * as T from './types';

const get = <R>(path: string) => ({ signal }: { signal: AbortSignal }) => request<R>('GET', path, undefined, signal);
const read = <R>(key: readonly unknown[], path: string) => queryOptions({ queryKey: key, queryFn: get<R>(path) });
const post = <R>(path: string, body: unknown = {}) => request<R>('POST', path, body);

/** Reads: query options, so keys and types live in one place. */
export const q = {
  health: () => read<T.Health>(['health'], '/health'),
  agents: () => read<T.Page<T.Agent>>(['agents'], '/agents'),
  home: () => read<T.Home>(['home'], '/home'),
  preferences: () => read<T.Preferences>(['preferences'], '/preferences'),
  providers: () => read<T.Page<T.Provider>>(['providers'], '/providers'),
  modelProfiles: () => read<{ items: T.ModelProfile[] }>(['model-profiles'], '/model-profiles'),
  sessions: (agent: string) => read<T.Page<T.ChatSession>>(['sessions', agent], `/agents/${agent}/sessions`),
  messages: (id: string) => read<T.Page<T.Message>>(['messages', id], `/sessions/${id}/messages?limit=100`),
  runs: (params: { agent?: string; status?: string } = {}) => read<T.Page<T.Run>>(['runs', params], `/runs${query({ ...params, limit: 50 })}`),
  run: (id: string) => read<T.Run>(['run', id], `/runs/${id}`),
  approvals: (status?: string) => read<T.Page<T.Approval>>(['approvals', status ?? 'all'], `/approvals${query({ status, limit: 100 })}`),
  memories: () => read<T.Page<T.Memory>>(['memories'], '/memories?limit=100'),
  artifacts: (params: { agent?: string; kind?: string } = {}) => read<T.Page<T.Artifact>>(['artifacts', params], `/artifacts${query({ ...params, limit: 100 })}`),
  artifact: (id: string) => read<T.Artifact>(['artifact', id], `/artifacts/${id}`),
  artifactContent: (id: string) =>
    queryOptions({ queryKey: ['artifact', id, 'content'], queryFn: async ({ signal }) => (await send('GET', `/artifacts/${id}/content`, { signal, headers: { Accept: '*/*' } })).text() }),
  handoffs: (params: { from?: string; to?: string } = {}) => read<T.Page<T.Handoff>>(['handoffs', params], `/handoffs${query(params)}`),
  activity: () => read<T.Page<T.Activity>>(['activity'], '/activity?limit=100'),
  notifications: () => read<{ items: T.Notification[] }>(['notifications'], '/notifications'),
  search: (text: string) => read<{ items: T.SearchHit[] }>(['search', text], `/search${query({ q: text })}`),
  usage: (days: number) => read<{ days: (T.Usage & { date: string })[] }>(['usage', days], `/usage?days=${days}`),

  skills: () => read<T.SkillGraph>(['learn', 'skills'], '/learn/skills'),
  diagnostic: () => read<T.Diagnostic>(['learn', 'diagnostic'], '/learn/diagnostic'),
  roadmap: () => read<T.Roadmap>(['learn', 'roadmap'], '/learn/roadmap'),
  lessons: () => read<T.Page<Omit<T.Lesson, 'sections'>>>(['learn', 'lessons'], '/learn/lessons?limit=100'),
  lesson: (id: string) => read<T.Lesson>(['learn', 'lesson', id], `/learn/lessons/${id}`),
  exercise: (id: string) => read<T.Exercise>(['learn', 'exercise', id], `/learn/exercises/${id}`),
  attempts: (exerciseId: string) => read<T.Page<T.Attempt>>(['learn', 'attempts', exerciseId], `/learn/attempts${query({ exercise_id: exerciseId })}`),
  attempt: (id: string) => read<T.Attempt>(['learn', 'attempt', id], `/learn/attempts/${id}`),
  reviews: (due: boolean) => read<T.Page<T.Review>>(['learn', 'reviews', due], `/learn/reviews${query({ due: due || undefined })}`),
  evidence: () => read<T.Evidence>(['learn', 'evidence'], '/learn/evidence'),

  contracts: () => read<T.Page<T.Contract>>(['eval', 'contracts'], '/eval/contracts?limit=100'),
  datasets: () => read<T.Page<T.Dataset>>(['eval', 'datasets'], '/eval/datasets?limit=100'),
  datasetCases: (versionId: string, params: { split?: string; q?: string; reveal_holdout?: boolean }) =>
    read<T.Page<T.DatasetCase>>(['eval', 'dataset-cases', versionId, params], `/eval/dataset-versions/${versionId}/cases${query({ ...params, limit: 100 })}`),
  evalRuns: () => read<T.Page<T.EvalRun>>(['eval', 'runs'], '/eval/runs?limit=50'),
  comparisons: () => read<T.Page<T.Comparison>>(['eval', 'comparisons'], '/eval/comparisons?limit=100'),
  comparison: (id: string) => read<T.Comparison>(['eval', 'comparison', id], `/eval/comparisons/${id}`),
  caseDetail: (comparisonId: string, caseId: string) =>
    read<T.CaseDetail>(['eval', 'case', comparisonId, caseId], `/eval/comparisons/${comparisonId}/cases/${encodeURIComponent(caseId)}`),
};

export type CaseFilter = { transition?: string; slice?: string; category?: string; q?: string };

/** Writes. */
export const api = {
  exchangeToken: (token: string) => post<T.Session>('/session', { token }),
  session: () => request<T.Session>('GET', '/session'),
  signOut: () => request<void>('DELETE', '/session'),
  savePreferences: (patch: Partial<T.Preferences>) => request<T.Preferences>('PATCH', '/preferences', patch),
  enableProvider: (id: string, enabled: boolean) => request<T.Provider>('PATCH', `/providers/${id}`, { enabled }),
  saveProfile: (profile: T.ModelProfile) => request<T.ModelProfile>('PUT', `/model-profiles/${profile.profile}`, profile),
  createSession: (agent: string) => post<T.ChatSession>(`/agents/${agent}/sessions`),
  sendMessage: (sessionId: string, body: { content: string; context?: { kind: string; id: string } }) =>
    postOnce<{ message: T.Message; run: T.Run }>(`/sessions/${sessionId}/messages`, body),
  cancelRun: (id: string) => post<T.Run>(`/runs/${id}/cancel`),
  retryRun: (id: string) => post<T.Run>(`/runs/${id}/retry`),
  decideApproval: (approval: T.Approval, decision: 'approve' | 'reject', note: string) =>
    post<T.Approval>(`/approvals/${approval.id}/decision`, { decision, payload_hash: approval.payload_hash, note: note || undefined }),
  createMemory: (body: Partial<T.Memory>) => post<T.Memory>('/memories', body),
  saveMemory: (id: string, patch: Partial<T.Memory>) => request<T.Memory>('PATCH', `/memories/${id}`, patch),
  deleteMemory: (id: string) => request<void>('DELETE', `/memories/${id}`),
  exportMemories: async () => (await send('GET', '/memories/export')).text(),

  submitDiagnostic: (answers: T.DiagnosticAnswer[]) => post<T.DiagnosticResult>('/learn/diagnostic', { answers }),
  saveRoadmap: (roadmap: T.Roadmap) => request<T.Roadmap>('PUT', '/learn/roadmap', roadmap),
  completeSection: (lessonId: string, sectionId: string) => post<unknown>(`/learn/lessons/${lessonId}/progress`, { section_id: sectionId }),
  predict: (lessonId: string, sectionId: string, answer: string) =>
    post<{ correct: boolean | null; explanation_md: string }>(`/learn/lessons/${lessonId}/predictions`, { section_id: sectionId, answer }),
  revealHint: (exerciseId: string, level: number) => post<{ level: number; body_md: string }>(`/learn/exercises/${exerciseId}/hints`, { level }),
  revealSolution: (exerciseId: string) => post<{ code: string | null; explanation_md: string }>(`/learn/exercises/${exerciseId}/solution`, { confirm: true }),
  createAttempt: (body: { exercise_id: string; mode: 'run' | 'submit'; code?: string; answer?: string; no_ai: boolean }) => postOnce<T.Attempt>('/learn/attempts', body),
  cancelAttempt: (id: string) => post<T.Attempt>(`/learn/attempts/${id}/cancel`),
  resetExercise: (id: string) => post<T.Exercise>(`/learn/exercises/${id}/reset`),
  manualResult: (attemptId: string, output: string) => post<T.Attempt>(`/learn/attempts/${attemptId}/manual-result`, { output }),
  explain: (attemptId: string, text: string) => post<T.Explanation>(`/learn/attempts/${attemptId}/explanation`, { text }),
  revealReview: (id: string, answer: string) => post<{ reference_md: string }>(`/learn/reviews/${id}/reveal`, { answer }),
  gradeReview: (id: string, rating: number) =>
    post<{ next_due_at: string; interval_days: number; skill_state: T.SkillState }>(`/learn/reviews/${id}/grade`, { rating }),
  saveWork: (body: { attempt_id: string; title: string; note: string }) => post<T.Artifact>('/learn/artifacts', body),
  shareWork: (id: string, to: 'vector' | 'signal', note: string) => postOnce<T.Handoff>(`/learn/artifacts/${id}/share`, { to, note }),

  createContract: (body: Partial<T.Contract>) => post<T.Contract>('/eval/contracts', body),
  saveContract: (id: string, body: Partial<T.Contract>) => request<T.Contract>('PATCH', `/eval/contracts/${id}`, body),
  lockContract: (id: string) => post<T.Contract>(`/eval/contracts/${id}/lock`),
  reviseContract: (id: string) => post<T.Contract>(`/eval/contracts/${id}/revise`),
  validateDataset: (format: string, content: string) => post<T.Validation>('/eval/datasets/validate', { format, content }),
  createDataset: (body: { name: string; origin: string; format: string; content: string; notes: string }) => post<T.Dataset>('/eval/datasets', body),
  addDatasetVersion: (id: string, body: { format: string; content: string; reason: string }) => post<unknown>(`/eval/datasets/${id}/versions`, body),
  createEvalRun: (body: { contract_id: string; dataset_version_id: string; a: { label: string; config: object }; b: { label: string; config: object }; kind: 'replay'; splits?: string[] }) =>
    postOnce<T.EvalRun>('/eval/runs', body),
  cancelEvalRun: (id: string) => post<T.EvalRun>(`/eval/runs/${id}/cancel`),
  resumeEvalRun: (id: string) => post<T.EvalRun>(`/eval/runs/${id}/resume`),
  cases: (comparisonId: string, filter: CaseFilter, cursor: string | null, signal?: AbortSignal) =>
    request<T.Page<T.CaseRow>>('GET', `/eval/comparisons/${comparisonId}/cases${query({ ...filter, limit: 200, cursor })}`, undefined, signal),
  categorise: (comparisonId: string, caseId: string, category: string | null) =>
    request<unknown>('PATCH', `/eval/comparisons/${comparisonId}/cases/${encodeURIComponent(caseId)}`, { failure_category: category }),
  override: (comparisonId: string, caseId: string, body: { variant: 'a' | 'b'; passed: boolean; reason: string }) =>
    post<unknown>(`/eval/comparisons/${comparisonId}/cases/${encodeURIComponent(caseId)}/override`, body),
  nextBlind: (comparisonId: string) => request<T.BlindReview | null>('GET', `/eval/reviews/next${query({ comparison_id: comparisonId })}`),
  submitBlind: (id: string, verdict: T.Verdict, note: string) => post<T.Reveal>(`/eval/reviews/${id}`, { verdict, note }),
  createReport: (comparisonId: string, format: 'markdown' | 'json') => post<T.Artifact>(`/eval/comparisons/${comparisonId}/report`, { format }),
};
