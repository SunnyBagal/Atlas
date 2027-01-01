// Mirrors the FOUNDRY part of .orchestration/API_CONTRACTS.md v3 and v3.1. `null` always means unknown.
import { queryOptions } from '@tanstack/react-query';
import { postOnce, query, request } from './client';
import type { AgentSlug, Artifact, Handoff, Page, Run } from './types';

export type Hours = { low_hours: number; high_hours: number };
export type ProductStatus = 'idea' | 'active' | 'paused' | 'shipped' | 'dropped';
export type Product = {
  id: string; version: number; name: string; outcome: string | null; status: ProductStatus; counts: { open: number; done: number; blocked: number };
  active_milestone_id: string | null; next_items: WorkItem[]; is_demo?: boolean;
};
export type BriefText = 'problem' | 'audience' | 'workaround' | 'privacy' | 'platform' | 'measure' | 'budget_note' | 'time_note' | 'decision_reason';
export type BriefList = 'constraints' | 'must' | 'later' | 'non_goals' | 'assumptions';
export type BriefField = BriefText | BriefList | 'decision';
export type BriefContent = Record<BriefText, string> & Record<BriefList, string[]> & { decision: 'build' | 'reuse' | 'defer' | null };
export type Brief = BriefContent & {
  version: number; locked: BriefField[]; questions: { field: BriefField; question: string }[];
  conflicts: { kind: string; text: string; fields: BriefField[] }[]; versions: { number: number; created_at: string; changed: (BriefField | 'locked')[] }[];
};
export type Part = 'brief' | 'slices' | 'architecture' | 'alternatives';
export type Suggestion = {
  id: string; product_id: string; part: Part; status: 'generating' | 'ready' | 'failed'; provider: string | null; model: string | null; is_mock: boolean;
  items: { id: string; after: Record<string, unknown>; reason: string; decision: 'accept' | 'reject' | null }[]; created_at: string;
  /** Proposals left out because they broke a rule. */
  dropped: number;
  /** Why it failed. */
  reason: string | null;
};
export type MilestoneKind = 'slice' | 'prototype' | 'mvp' | 'later';
export type MilestoneStatus = 'planned' | 'active' | 'done' | 'dropped';
export type Milestone = {
  id: string; version: number; title: string; kind: MilestoneKind; outcome: string; stop_condition: string; estimate: (Hours & { assumptions: string }) | null; due_on: string | null;
  status: MilestoneStatus; hours_available: number | null; fits: 'yes' | 'no' | 'unknown'; gap_hours: number | null; items: { total: number; done: number; cut: number };
};
export type WorkStatus = 'backlog' | 'ready' | 'doing' | 'review' | 'done' | 'cut';
export type WorkKind = 'task' | 'risk' | 'debt' | 'blocker';
export type Criterion = { id: string; text: string; kind: 'test' | 'manual'; state: 'open' | 'passed' | 'failed'; evidence_id: string | null };
export type FileState = 'indexed' | 'missing' | 'changed' | 'not_checked';
export type WorkItem = {
  id: string; version: number; product_id: string; milestone_id: string | null; title: string; detail: string; kind: WorkKind; status: WorkStatus; priority: 1 | 2 | 3; estimate: Hours | null;
  depends_on: string[]; criteria: Criterion[]; files: { path: string; state: FileState }[]; component_ids: string[]; notes: string; is_demo?: boolean;
};
export type WorkInput = Partial<Omit<WorkItem, 'id' | 'version' | 'criteria' | 'files' | 'is_demo'>> & { criteria?: { id?: string; text: string; kind: Criterion['kind'] }[]; files?: { path: string }[] };
export type Reduction = { cuts: { item_id: string; reason: string; saves_hours: number | null; must: boolean }[]; keeps: { item_id: string; reason: string }[]; hours_before: number | null; hours_after: number | null };
export type Applied = { items: { id: string; previous_status: WorkStatus; version: number }[] };
export type NodeKind = 'client' | 'service' | 'store' | 'external' | 'job';
export type Trust = 'owner' | 'app' | 'outside';
export type ArchNode = { id: string; name: string; kind: NodeKind; purpose: string; data_contract: string; trust: Trust; x: number; y: number };
export type ArchEdge = { id: string; from: string; to: string; label: string; data: string; direction: 'one' | 'both' };
export type Architecture = { version: number; nodes: ArchNode[]; edges: ArchEdge[]; text: string; warnings: string[]; /** Only in the answer to a save: tasks that lost a removed component. */ unlinked_tasks?: string[] };
export type AdrOption = { name: string; pros: string[]; cons: string[]; effort: string; reversible: boolean | null };
export type Adr = {
  id: string; version: number; number: number; product_id: string; title: string; context: string; options: AdrOption[]; choice: string | null; reason: string;
  status: 'proposed' | 'accepted' | 'superseded'; supersedes: string | null; revisit_when: string; is_demo?: boolean;
};
export type Repo = {
  id: string; product_id: string; path: string; head: string | null; branch: string | null; dirty: boolean | null; indexed_at: string | null; stale: boolean | null; files: number;
  skipped: { secret: number; ignored: number; binary: number; too_large: number; outside: number }; languages: Record<string, number>; last_error: string | null;
};
export type RepoFile = { path: string; size: number; sha256: string; language: string | null };
export type FileView = { path: string; language: string | null; sha256: string; changed_since_index: boolean; from: number; to: number; total_lines: number; lines: { number: number; text: string }[] };
export type Prompt = { markdown: string; warnings: string[]; files: { path: string; sha256: string | null; state: FileState }[]; commit: string | null };
export type EvidenceKind = 'test_output' | 'commit' | 'link' | 'owner';
export type TestEvidence = {
  id: string; work_item_id: string; criterion_ids: string[]; kind: EvidenceKind; title: string; text: string | null; commit: string | null; known: boolean | null; url: string | null;
  result: 'passed' | 'failed'; attached_at: string; truncated: boolean;
};
export type EvidenceInput = { work_item_id: string; criterion_ids: string[]; kind: EvidenceKind; title: string; result: 'passed' | 'failed'; text?: string; commit?: string; url?: string };
export type Check = { id: string; text: string; state: 'open' | 'ok' | 'not_ok'; source: 'evidence' | 'owner'; ref: string | null };
export type Release = { id: string; version: number; name: string; milestone_id: string | null; checklist: Check[]; ready: boolean; blockers: string[]; shipped_on: string | null };
export type ShareTarget = 'signal' | 'lens' | 'helm' | 'vector';

const read = <R>(key: readonly unknown[], path: string) => queryOptions({ queryKey: ['build', ...key], queryFn: ({ signal }) => request<R>('GET', `/build${path}`, undefined, signal) });
const post = <R>(path: string, body: unknown = {}) => request<R>('POST', `/build${path}`, body);
const patch = <R>(path: string, body: unknown) => request<R>('PATCH', `/build${path}`, body);

/** Work of other agents that the owner approved for Foundry. */
export type InboxItem = { handoff_id: string; from: AgentSlug; note: string; artifacts: Artifact[] };
export const buildQ = {
  inbox: () => read<Page<InboxItem>>(['inbox'], '/inbox?limit=100'),
  products: () => read<Page<Product>>(['products'], '/products?limit=100'),
  brief: (id: string) => read<Brief>(['brief', id], `/products/${id}/brief`),
  /** Asks again while a model is still writing. */
  suggestions: (id: string) => queryOptions({ ...read<Page<Suggestion>>(['suggestions', id], `/products/${id}/suggestions`), refetchInterval: (query) => (query.state.data?.items.some((s: Suggestion) => s.status === 'generating') ? 900 : false) }),
  milestones: (id: string) => read<Page<Milestone>>(['milestones', id], `/products/${id}/milestones?limit=100`),
  work: (product_id: string) => read<Page<WorkItem>>(['work', product_id], `/work${query({ product_id, limit: 200 })}`),
  item: (id: string) => read<WorkItem>(['item', id], `/work/${id}`),
  prompt: (id: string) => read<Prompt>(['prompt', id], `/work/${id}/prompt`),
  evidence: (work_item_id: string) => read<Page<TestEvidence>>(['evidence', work_item_id], `/evidence${query({ work_item_id, limit: 100 })}`),
  architecture: (id: string) => read<Architecture>(['architecture', id], `/products/${id}/architecture`),
  adrs: (product_id: string) => read<Page<Adr>>(['adrs', product_id], `/adrs${query({ product_id, limit: 100 })}`),
  repos: (product_id: string) => read<Page<Repo>>(['repos', product_id], `/repos${query({ product_id })}`),
  files: (id: string, q: string) => read<Page<RepoFile>>(['files', id, q], `/repos/${id}/files${query({ q, limit: 100 })}`),
  file: (id: string, path: string, from: number, to: number) => read<FileView>(['file', id, path, from, to], `/repos/${id}/file${query({ path, from, to })}`),
  releases: (id: string) => read<Page<Release>>(['releases', id], `/products/${id}/releases?limit=100`),
};
export const build = {
  /** Takes shared work out of the inbox. The approval and the work itself stay. */
  putAway: (handoff: string) => post<{ handoff_id: string; handled_at: string }>(`/inbox/${handoff}/done`),
  createProduct: (body: { name: string; outcome: string | null }) => post<Product>('/products', body),
  saveProduct: (id: string, body: Partial<Product>) => patch<Product>(`/products/${id}`, body),
  saveBrief: (id: string, body: Partial<Brief>) => request<Brief>('PUT', `/build/products/${id}/brief`, body),
  suggest: (id: string, part: Part) => postOnce<{ suggestion: Suggestion; run: Run }>(`/build/products/${id}/suggest`, { part }),
  decide: (id: string, item: string, decision: 'accept' | 'reject') => post<Suggestion>(`/suggestions/${id}/items/${item}`, { decision }),
  createMilestone: (id: string, body: Partial<Milestone>) => post<Milestone>(`/products/${id}/milestones`, body),
  saveMilestone: (id: string, body: Partial<Milestone>) => patch<Milestone>(`/milestones/${id}`, body),
  reduce: (id: string, hours: number | null) => post<Reduction>(`/milestones/${id}/reduce`, hours === null ? {} : { hours }),
  applyReduction: (id: string, items: { id: string; version: number }[]) => post<Applied>(`/milestones/${id}/reduce/apply`, { items }),
  createWork: (body: WorkInput) => post<WorkItem>('/work', body),
  saveWork: (id: string, body: WorkInput & { version: number }) => patch<WorkItem>(`/work/${id}`, body),
  deleteWork: (id: string) => request<void>('DELETE', `/build/work/${id}`),
  attach: (body: EvidenceInput) => postOnce<TestEvidence>('/build/evidence', body),
  saveArchitecture: (id: string, body: Pick<Architecture, 'version' | 'nodes' | 'edges'>) => request<Architecture>('PUT', `/build/products/${id}/architecture`, body),
  createAdr: (body: Partial<Adr>) => post<Adr>('/adrs', body),
  saveAdr: (id: string, body: Partial<Adr>) => patch<Adr>(`/adrs/${id}`, body),
  addRepo: (body: { product_id: string; path: string }) => post<Repo>('/repos', body),
  scan: (id: string) => postOnce<{ repo: Repo; run: Run }>(`/build/repos/${id}/scan`, {}),
  removeRepo: (id: string) => request<void>('DELETE', `/build/repos/${id}`),
  createRelease: (id: string, body: { name: string; milestone_id: string | null }) => post<Release>(`/products/${id}/releases`, body),
  saveRelease: (id: string, body: { version: number; name?: string; checklist?: { id?: string; text: string; state: Check['state'] }[] }) => patch<Release>(`/releases/${id}`, body),
  ship: (id: string) => post<Release>(`/releases/${id}/ship`),
  share: (kind: 'work' | 'releases', id: string, body: { to: ShareTarget; note: string }) => postOnce<Handoff>(`/build/${kind}/${id}/share`, body),
};
