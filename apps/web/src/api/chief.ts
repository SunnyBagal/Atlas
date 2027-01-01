// Mirrors the HELM part of .orchestration/API_CONTRACTS.md v2. `null` always means unknown.
import { queryOptions } from '@tanstack/react-query';
import { postOnce, query, request } from './client';
import type { AgentSlug, Handoff, Page, Run } from './types';

export const DAYS = ['mon', 'tue', 'wed', 'thu', 'fri', 'sat', 'sun'] as const;
export type Weekday = (typeof DAYS)[number];
export type Availability = { version: number; weekly_minutes: Record<Weekday, number | null>; day_start: string | null; buffer_percent: number };
export type DayAvailability = { minutes: number | null; overridden: boolean };
export type Evidence = { title: string; ref: string };
export type GoalStatus = 'active' | 'paused' | 'done' | 'dropped';
export type Goal = { id: string; version: number; title: string; why: string; measure: string; target_on: string | null; status: GoalStatus; impact: 1 | 2 | 3; evidence: Evidence[]; is_demo?: boolean };
export type Project = { id: string; version: number; goal_id: string | null; title: string; status: GoalStatus; paused_reason: string | null; revisit_on: string | null; open_tasks: number; done_tasks: number; is_demo?: boolean };
export type Proposal = { title: string; project_id: string | null; due_on: string | null; due_ambiguous: boolean; due_text: string | null; estimate_minutes: number | null; confidence: 'high' | 'low'; duplicate_of: string | null };
export type TaskStatus = 'inbox' | 'open' | 'blocked' | 'done' | 'dropped';
export type TaskSummary = { id: string; title: string; status: TaskStatus; finish_condition: string | null; estimate_minutes: number | null; due_on: string | null; project_id: string | null; pinned: boolean; private: boolean; is_demo: boolean };
export type Task = TaskSummary & {
  version: number; notes: string; blocked_reason: string | null; goal_id: string | null; actual_minutes: number; depends_on: string[];
  source: { agent: AgentSlug; kind: string; external_id: string; href: string | null } | null; completed_at: string | null; completion_evidence: string | null;
};
export type TaskInput = Partial<Pick<Task, 'title' | 'finish_condition' | 'notes' | 'status' | 'blocked_reason' | 'project_id' | 'goal_id' | 'estimate_minutes' | 'due_on' | 'pinned' | 'private' | 'depends_on'>>;
export type Commitment = { id: string; version: number; title: string; start_at: string; end_at: string; private: boolean; note: string; project_id: string | null; is_demo?: boolean; /** Only in the answer to a save. */ conflicts?: { id: string; title: string; start_at: string; end_at: string }[] };
export type PlanBlock = { id: string; kind: 'task' | 'commitment' | 'break' | 'buffer'; task_id: string | null; title: string; start_at: string | null; minutes: number; locked: boolean };
export type Outcome = { task_id: string; title: string; finish_condition: string | null; minutes: number; why: string; next_action: string; components: { pinned: boolean; impact: number; urgency: number; unblocks: number; effort: number } };
export type DiffItem = { block_id: string; task_id: string | null; title: string };
export type Slot = { start_at: string | null; minutes: number };
/** `block_id` is a block of the base plan in `removed`, and of this plan everywhere else. */
export type PlanDiff = { base_plan_id: string; added: DiffItem[]; removed: DiffItem[]; moved: (DiffItem & { from: Slot; to: Slot })[]; kept_locked: DiffItem[] };
/** Only what changes. `position` orders blocks that have no start time. */
export type BlockPatch = { id: string; start_at?: string | null; minutes?: number; locked?: boolean; position?: number };
export type Plan = {
  id: string; version: number; date: string; number: number; status: 'proposed' | 'accepted' | 'superseded' | 'discarded';
  capacity_minutes: number | null; rough: boolean; buffer_minutes: number; scheduled_minutes: number; overbooked_minutes: number;
  top_outcomes: Outcome[]; blocks: PlanBlock[]; deferred: { task_id: string; title: string; reason: string }[];
  conflicts: { kind: string; text: string; refs: string[] }[]; assumptions: string[]; suggested_handoffs: { to: AgentSlug; intent: string; reason: string }[]; diff: PlanDiff | null;
};
export type WeekDay = { date: string; capacity_minutes: number | null; scheduled_minutes: number; committed_minutes: number; overbooked_minutes: number; plan_id: string | null; due: TaskSummary[] };
export type Review = {
  id: string; version: number; week_start: string; status: 'draft' | 'final';
  facts: { /** `completed` also counts tasks that were not planned. The estimate covers finished tasks, the logged time all work of the week. */ planned: number; completed: number; carried: number; estimated_minutes: number; actual_minutes: number; /** Tasks that were due in the week, and those finished on time. */ commitments_met: number; commitments_total: number; by_goal: { goal_id: string; title: string; completed: number; evidence: Evidence[] }[] };
  achievement: string | null; improvement: string | null; stop_doing: string | null; notes: string;
};
export type Decision = {
  id: string; version: number; title: string; context: string; options: { title: string; pros: string; cons: string }[]; choice: string; criteria: string[]; evidence: Evidence[];
  reversibility: 'easy' | 'hard'; decided_on: string; revisit_on: string | null; outcome: string | null; outcome_at: string | null; is_demo?: boolean;
};
export type BoardHandoff = Handoff & { title: string; run: Run | null; href: string; task_id: string | null };
export type FollowUp = { title: string; due_on: string | null; href: string; agent: AgentSlug };
export type Today = {
  date: string; availability: DayAvailability & { weekly: Availability }; plan: Plan | null; proposed: Plan | null;
  overdue: TaskSummary[]; due_today: TaskSummary[]; follow_ups: FollowUp[]; pending_handoffs: number; first_run: boolean;
};

const read = <R>(key: readonly unknown[], path: string) => queryOptions({ queryKey: ['chief', ...key], queryFn: ({ signal }) => request<R>('GET', `/chief${path}`, undefined, signal) });
const post = <R>(path: string, body: unknown = {}) => request<R>('POST', `/chief${path}`, body);
const patch = <R>(path: string, body: unknown) => request<R>('PATCH', `/chief${path}`, body);

export const helmQ = {
  today: () => read<Today>(['today'], '/today'),
  week: (start: string) => read<{ days: WeekDay[] }>(['week', start], `/week${query({ start })}`),
  availability: () => read<Availability>(['availability'], '/availability'),
  goals: () => read<Page<Goal>>(['goals'], '/goals?limit=100'),
  projects: () => read<Page<Project>>(['projects'], '/projects?limit=100'),
  tasks: (params: { status?: string; project_id?: string; q?: string } = {}) => read<Page<Task>>(['tasks', params], `/tasks${query({ ...params, limit: 100 })}`),
  task: (id: string) => read<Task>(['task', id], `/tasks/${id}`),
  commitments: (from: string, to: string) => read<Page<Commitment>>(['commitments', from, to], `/commitments${query({ from, to, limit: 100 })}`),
  plans: (date: string) => read<Page<Plan>>(['plans', date], `/plans${query({ date })}`),
  reviews: () => read<Page<Review>>(['reviews'], '/reviews?limit=100'),
  decisions: () => read<Page<Decision>>(['decisions'], '/decisions?limit=100'),
  handoffs: () => read<Page<BoardHandoff>>(['handoffs'], '/handoffs?limit=100'),
};

export const helm = {
  saveAvailability: (body: Availability) => request<Availability>('PUT', '/chief/availability', body),
  saveDay: (date: string, minutes: number | null) => request<DayAvailability & { date: string }>('PUT', `/chief/availability/${date}`, { minutes }),
  clearDay: (date: string) => request<void>('DELETE', `/chief/availability/${date}`),
  createGoal: (body: Partial<Goal>) => post<Goal>('/goals', body),
  saveGoal: (id: string, body: Partial<Goal>) => patch<Goal>(`/goals/${id}`, body),
  createProject: (body: Partial<Project>) => post<Project>('/projects', body),
  saveProject: (id: string, body: Partial<Project>) => patch<Project>(`/projects/${id}`, body),
  pauseProject: (id: string, body: { reason: string; revisit_on: string | null }) => post<Project & { affected_commitments: Commitment[]; affected_tasks: TaskSummary[] }>(`/projects/${id}/pause`, body),
  resumeProject: (id: string) => post<Project>(`/projects/${id}/resume`),
  capture: (text: string) => post<{ items: Proposal[] }>('/capture', { text }),
  createTask: (body: TaskInput) => postOnce<Task>('/chief/tasks', body),
  saveTask: (id: string, body: TaskInput & { version: number }) => patch<Task>(`/tasks/${id}`, body),
  deleteTask: (id: string) => request<void>('DELETE', `/chief/tasks/${id}`),
  completeTask: (id: string, body: { evidence: string; minutes?: number }) => post<Task>(`/tasks/${id}/complete`, body),
  reopenTask: (id: string) => post<Task>(`/tasks/${id}/reopen`),
  splitTask: (id: string, titles: string[]) => post<{ items: Task[] }>(`/tasks/${id}/split`, { titles }),
  logTime: (id: string, body: { minutes: number; on: string }) => post<unknown>(`/tasks/${id}/time`, body),
  createCommitment: (body: Partial<Commitment>) => post<Commitment>('/commitments', body),
  saveCommitment: (id: string, body: Partial<Commitment>) => patch<Commitment>(`/commitments/${id}`, body),
  deleteCommitment: (id: string) => request<void>('DELETE', `/chief/commitments/${id}`),
  propose: (date: string) => post<Plan>('/plans/propose', { date }),
  /** Only for today. `minutes` is time for work from now on, beside what the day already held. */
  proposeFromNow: (date: string, minutes: number) => post<Plan>('/plans/propose', { date, minutes, from_now: true }),
  plan: (id: string) => request<Plan>('GET', `/chief/plans/${id}`),
  acceptPlan: (id: string) => post<Plan>(`/plans/${id}/accept`),
  discardPlan: (id: string) => post<Plan>(`/plans/${id}/discard`),
  savePlan: (id: string, body: { version: number; blocks: BlockPatch[] }) => patch<Plan>(`/plans/${id}`, body),
  startReview: (week_start: string) => post<Review>('/reviews', { week_start }),
  saveReview: (id: string, body: Partial<Review>) => patch<Review>(`/reviews/${id}`, body),
  finalizeReview: (id: string) => post<Review>(`/reviews/${id}/finalize`),
  createDecision: (body: Partial<Decision>) => post<Decision>('/decisions', body),
  saveDecision: (id: string, body: Partial<Decision>) => patch<Decision>(`/decisions/${id}`, body),
  recordOutcome: (id: string, outcome: string) => post<Decision>(`/decisions/${id}/outcome`, { outcome }),
  taskFromHandoff: (id: string, body: { title: string; finish_condition: string; due_on?: string }) => postOnce<Task>(`/chief/handoffs/${id}/task`, body),
};
