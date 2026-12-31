// VECTOR `/career`. Mirrors contract v2 to v2.3. `null` always means unknown.
import { queryOptions } from '@tanstack/react-query';
import { postOnce, query, request } from './client';
import type { Artifact, Handoff, Page, Run } from './types';

export type WorkMode = 'remote' | 'hybrid' | 'onsite';
export type Profile = {
  version: number; headline: string; target_roles: string[]; seniority: string | null; locations: string[]; work_modes: WorkMode[];
  eligibility: { region: string; status: 'yes' | 'no' | 'unknown'; note: string }[]; compensation_note: string | null; constraints: string[];
  links: { label: string; url: string }[]; completeness: { missing: string[] };
};
export type Evidence = {
  id: string; kind: 'artifact' | 'link' | 'owner'; title: string; artifact_id: string | null; url: string | null; note: string;
  source_agent: string | null; confirmed_at: string | null; created_at: string;
};
export type CareerSkill = { id: string; version: number; name: string; level: 'unverified' | 'claimed' | 'evidenced'; evidence: Evidence[] };
export type InboxItem = { handoff_id: string; from: string; note: string; artifacts: Artifact[] };
export type Claim = { id: string; text: string; status: 'confirmed' | 'unconfirmed'; evidence_ids: string[] };
export type Resume = {
  id: string; name: string; versions: { id: string; number: number; sha256: string; created_at: string; reason: string }[];
  current: { id: string; content_md: string; claims: Claim[] };
};
export type Requirement = { id: string; text: string; kind: 'required' | 'preferred'; skill_id: string | null; years: number | null };
export type Availability = 'unknown' | 'open' | 'closed';
export type Recommendation = 'apply' | 'investigate' | 'stretch' | 'skip';
export type MatchSummary = { id: string; fit: number | null; confidence: number; recommendation: Recommendation; stale: boolean };
export type JobInput = {
  title: string; employer: string; location: string | null; work_mode: WorkMode | null; seniority: string | null; source_url: string | null; source_name: string;
  external_id: string | null; posted_on: string | null; closes_on: string | null; compensation: string | null; description: string;
  requirements: (Omit<Requirement, 'id'> & { id?: string })[]; eligibility_note: string | null;
};
export type Job = Omit<JobInput, 'requirements'> & {
  id: string; version: number; checked_at: string | null; availability: Availability; stale: boolean; requirements: Requirement[]; is_demo: boolean;
  match: MatchSummary | null; application_id: string | null;
};
/** What was not found in the text is null, even the title. */
export type Proposal = Omit<JobInput, 'title' | 'employer'> & { title: string | null; employer: string | null };
export type Parsed = { jobs: Proposal[]; warnings: string[]; duplicates: { index: number; job_id: string; reason: string }[] };
export type ComponentName = 'skills' | 'scope' | 'location' | 'learning' | 'preference';
export type Weights = Record<ComponentName, number>;
export type Criteria = { version: number; weights: Weights };
export type MatchComponent = { name: ComponentName; weight: number; score: number | null; reason: string; evidence_ids: string[] };
export type HardCheck = { name: 'eligibility' | 'availability' | 'deadline'; status: 'ok' | 'fail' | 'unknown'; reason: string };
export type RequirementState = 'evidence' | 'claimed' | 'gap' | 'unknown';
export type Match = {
  id: string; job_id: string; created_at: string; stale: boolean; hard: HardCheck[]; components: MatchComponent[]; fit: number | null; confidence: number;
  requirements: { requirement_id: string; state: RequirementState; evidence_ids: string[] }[]; recommendation: Recommendation; reasons: string[]; closing_step: string | null;
};
export type Stage = 'saved' | 'preparing' | 'applied' | 'interview' | 'offer' | 'rejected' | 'withdrawn';
export type DraftKind = 'resume' | 'cover' | 'outreach';
export type DraftStatus = 'generating' | 'review' | 'final' | 'failed';
export type DraftSummary = { id: string; kind: DraftKind; status: DraftStatus; created_at: string };
export type AppEvent = { id: string; from: Stage | null; to: Stage; on: string; note: string; undone: boolean; created_at: string };
export type Application = {
  id: string; version: number; job: { id: string; title: string; employer: string }; status: Stage; applied_on: string | null; follow_up_on: string | null;
  notes: string; events: AppEvent[]; drafts: DraftSummary[];
};
export type Change = { id: string; before: string; after: string; claim_status: 'supported' | 'unsupported'; reason: string; evidence_ids: string[]; decision: 'accept' | 'reject' | null };
export type Draft = {
  id: string; version: number; kind: DraftKind; status: DraftStatus; base_version_id: string; content_md: string; changes: Change[];
  provider: string | null; model: string | null; is_mock: boolean;
};
export type Feedback = { criteria: { name: string; met: boolean | null; note: string }[]; explanation: string; exercise_hint: string | null; graded_by: 'model' | 'self' };
export type Question = { id: string; prompt: string; kind: 'concept' | 'design' | 'behavioral'; answer: string | null; feedback: Feedback | null };
export type Interview = { id: string; status: 'generating' | 'ready' | 'failed'; job_id: string | null; skill_id: string | null; rubric_version: string | number; created_at: string; questions: Question[] };
export type Gap = { skill: string; jobs: number; required: number; state: RequirementState; job_ids: string[] };
export type Rate = { value: number | null; numerator: number; denominator: number };
export type Stats = {
  period: { from: string | null; to: string | null }; saved: number; applied: number; responses: number; interviews: number; offers: number;
  response_rate: Rate; interview_rate: Rate;
};

const read = <R>(key: readonly unknown[], path: string) => queryOptions({ queryKey: ['career', ...key], queryFn: ({ signal }) => request<R>('GET', `/career${path}`, undefined, signal) });
const post = <R>(path: string, body: unknown = {}) => request<R>('POST', `/career${path}`, body);
const patch = <R>(path: string, body: unknown) => request<R>('PATCH', `/career${path}`, body);

export type JobFilter = { q?: string; status?: string; recommendation?: string };
export const cq = {
  profile: () => read<Profile>(['profile'], '/profile'),
  skills: () => read<Page<CareerSkill>>(['skills'], '/skills?limit=100'),
  evidence: () => read<Page<Evidence>>(['evidence'], '/evidence?limit=100'),
  inbox: () => read<{ items: InboxItem[] }>(['inbox'], '/inbox'),
  resumes: () => read<Page<Resume>>(['resumes'], '/resumes?limit=100'),
  resume: (id: string) => read<Resume>(['resume', id], `/resumes/${id}`),
  jobs: (filter: JobFilter = {}) => read<Page<Job>>(['jobs', filter], `/jobs${query({ ...filter, limit: 100 })}`),
  job: (id: string) => read<Job>(['job', id], `/jobs/${id}`),
  criteria: () => read<Criteria>(['criteria'], '/criteria'),
  match: (id: string) => read<Match>(['match', id], `/matches/${id}`),
  compare: (a: string, b: string) => read<{ a: Match; b: Match }>(['compare', a, b], `/matches/compare${query({ a, b })}`),
  applications: () => read<Page<Application>>(['applications'], '/applications?limit=100'),
  application: (id: string) => read<Application>(['application', id], `/applications/${id}`),
  draft: (id: string) => ({ ...read<Draft>(['draft', id], `/drafts/${id}`), refetchInterval: (query: { state: { data?: Draft } }) => (query.state.data?.status === 'generating' ? 1000 : false as const) }),
  interviews: () => read<Page<Interview>>(['interviews'], '/interviews?limit=100'),
  interview: (id: string) => ({ ...read<Interview>(['interview', id], `/interviews/${id}`), refetchInterval: (query: { state: { data?: Interview } }) => (waiting(query.state.data) ? 1000 : false as const) }),
  gaps: () => read<{ items: Gap[] }>(['gaps'], '/gaps'),
  stats: () => read<Stats>(['stats'], '/stats'),
};
/** An answer is being graded. When grading fails the status is `failed`, and the answers stay. */
export const waiting = (i: Interview | undefined) => i?.status === 'generating';

export const career = {
  // The API works out `completeness` and refuses it in the body.
  saveProfile: ({ completeness: _completeness, ...body }: Profile) => request<Profile>('PUT', '/career/profile', body),
  addSkill: (name: string) => post<CareerSkill>('/skills', { name }),
  deleteSkill: (id: string) => request<void>('DELETE', `/career/skills/${id}`),
  addEvidence: (body: { skill_ids: string[]; kind: Evidence['kind']; title: string; artifact_id?: string; url?: string; note: string }) => post<Evidence>('/evidence', body),
  confirmEvidence: (id: string) => post<Evidence>(`/evidence/${id}/confirm`),
  deleteEvidence: (id: string) => request<void>('DELETE', `/career/evidence/${id}`),
  createResume: (body: { name: string; content_md: string }) => post<Resume>('/resumes', body),
  addVersion: (id: string, body: { content_md: string; reason: string }) => post<Resume>(`/resumes/${id}/versions`, body),
  saveClaim: (id: string, body: { status: Claim['status']; evidence_ids: string[] }) => patch<Claim>(`/claims/${id}`, body),
  parse: (body: { text: string } | { csv: string }) => post<Parsed>('/jobs/parse', body),
  createJob: (body: JobInput & { allow_similar?: boolean }) => post<Job>('/jobs', body),
  saveJob: (id: string, body: Partial<JobInput> & { version: number }) => patch<Job>(`/jobs/${id}`, body),
  checkJob: (id: string, body: { availability: Availability; note: string }) => post<Job>(`/jobs/${id}/check`, body),
  saveCriteria: (body: Criteria) => request<Criteria>('PUT', '/career/criteria', body),
  match: (jobId: string) => post<Match>(`/jobs/${jobId}/match`),
  apply: (job_id: string) => post<Application>('/applications', { job_id }),
  saveApplication: (id: string, body: { version: number; follow_up_on?: string | null; notes?: string }) => patch<Application>(`/applications/${id}`, body),
  move: (id: string, body: { to: Stage; on: string; note: string }) => post<Application>(`/applications/${id}/events`, body),
  undo: (id: string) => post<Application>(`/applications/${id}/undo`),
  createDraft: (id: string, body: { kind: DraftKind; resume_id: string; instructions?: string }) => postOnce<{ draft: Draft; run: Run }>(`/career/applications/${id}/drafts`, body),
  saveDraft: (id: string, body: { version: number; content_md: string }) => patch<Draft>(`/drafts/${id}`, body),
  decide: (id: string, changeId: string, body: { decision: 'accept' | 'reject'; confirm_claim?: true }) => post<Draft>(`/drafts/${id}/changes/${changeId}`, body),
  finalize: (id: string) => post<Artifact>(`/drafts/${id}/finalize`),
  startInterview: (body: { job_id?: string; skill_id?: string; count: number }) => postOnce<{ interview: Interview; run: Run | null }>('/career/interviews', body),
  answer: (id: string, body: { question_id: string; text: string }) => postOnce<{ interview: Interview; run: Run | null }>(`/career/interviews/${id}/answers`, body),
  requestGap: (body: { skill: string; note: string }) => postOnce<Handoff>('/career/gaps/request', body),
  share: (id: string, note: string) => postOnce<Handoff>(`/career/applications/${id}/share`, { note }),
};
