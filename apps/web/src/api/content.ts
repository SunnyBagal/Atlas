// SIGNAL `/content`. Mirrors contract v3 and v3.1. `null` always means unknown. Text positions are code points.
import { queryOptions } from '@tanstack/react-query';
import { ApiError, postOnce, query, request, send } from './client';
import type { AgentSlug, Artifact, Page, Run } from './types';

export type Voice = {
  version: number; audience: string; topics: string[]; tone: string[]; avoid: string[]; prefer_words: string[]; never_words: string[]; claim_boundaries: string[];
  posts_per_week: number | null; x_limit: number; completeness: { missing: string[] };
};
export type Sample = { id: string; title: string; text: string; approved: boolean; created_at: string; is_demo: boolean };
export type Samples = Page<Sample> & { conflicts: { setting: string; text: string; sample_ids: string[] }[] };
export type Privacy = 'private' | 'ok_to_publish' | 'unsure';
export type Source = { id: string; kind: 'note' | 'artifact' | 'link'; title: string; artifact_id: string | null; url: string | null; from_agent: AgentSlug | null; private: boolean };
export type SourceInput = { id?: string; kind: Source['kind']; title: string; artifact_id?: string | null; url?: string | null; private?: boolean };
export type IdeaStatus = 'inbox' | 'drafting' | 'used' | 'dropped';
export type Idea = {
  id: string; version: number; title: string; note: string; audience: string | null; angle: string | null; topic: string | null; privacy: Privacy; status: IdeaStatus;
  sources: Source[]; duplicate_of: string | null; created_at: string; is_demo: boolean;
};
export type InboxItem = { handoff_id: string; from: AgentSlug; note: string; artifacts: Artifact[] };
export type Format = 'post' | 'thread' | 'log' | 'linkedin';
export type DraftStatus = 'generating' | 'editing' | 'ready' | 'published' | 'failed';
export type Count = { used: number; limit: number | null; over: boolean; certain: boolean };
export type Block = { id: string; text: string; alt_text: string | null; count: Count };
export type Hook = { id: string; text: string; kind: 'observation' | 'question' | 'result' };
export type ClaimKind = 'measured' | 'experience' | 'opinion' | 'hypothesis' | 'unsorted';
export type ClaimSource = { artifact_id: string | null; url: string | null; note: string | null };
export type Claim = { id: string; block_id: string; text: string; kind: ClaimKind; status: 'open' | 'confirmed' | 'reworded' | 'stale'; source: ClaimSource | null; mismatch: string[] };
export type FlagKind = 'secret' | 'contact' | 'private_path' | 'private_source' | 'never_word' | 'hype' | 'over_limit' | 'missing_alt';
export type Flag = { id: string; kind: FlagKind; block_id: string | null; start: number | null; end: number | null; label: string; blocking: boolean; resolved: boolean };
export type Blocker = { kind: 'claim' | 'flag' | 'privacy' | 'empty'; text: string; id: string | null };
/** A sentence that the rules did not list. That says nothing about whether it is true. */
export type Unlisted = { block_id: string; start: number; end: number };
export type Draft = {
  id: string; version: number; idea_id: string | null; title: string; format: Format; status: DraftStatus; privacy: Privacy; hooks: Hook[]; chosen_hook_id: string | null; blocks: Block[]; claims: Claim[]; unlisted: Unlisted[]; flags: Flag[];
  blockers: Blocker[]; content_sha256: string; ready_sha256: string | null; versions: { number: number; created_at: string; reason: string; sha256: string }[];
  provider: string | null; model: string | null; is_mock: boolean; is_demo: boolean; run_id: string | null; created_at: string; updated_at: string;
};
export type DraftSummary = Pick<Draft, 'id' | 'version' | 'title' | 'idea_id' | 'format' | 'status' | 'ready_sha256' | 'is_mock' | 'is_demo' | 'updated_at'> & { blocks: number; open_claims: number; blocking_flags: number };
export type EditAction = 'precise' | 'evidence' | 'shorten';
export type Proposal = {
  id: string; draft_id: string; block_id: string; action: EditAction; start: number; end: number; before: string; after: string; new_claims: string[];
  status: 'generating' | 'open' | 'accepted' | 'rejected' | 'failed' | 'stale'; provider: string | null; model: string | null; is_mock: boolean;
};
export type Platform = 'x' | 'linkedin' | 'other';
export type Publication = {
  id: string; draft_id: string | null; title: string; platform: Platform; post_id: string | null; url: string; published_on: string; text_changed: boolean; approved_sha256: string | null;
  format: Format | null; topic: string | null; created_at: string; is_demo: boolean;
};
export type Slot = { id: string; version: number; date: string; draft_id: string | null; idea_id: string | null; title: string | null; state: 'note' | 'idea' | 'editing' | 'ready' | 'published'; note: string };
export type Calendar = { slots: Slot[]; publications: Publication[]; warnings: { week_of: string; text: string }[]; posts_per_week: number | null; note: string };
export const MEASURES = ['impressions', 'likes', 'replies', 'reposts', 'clicks'] as const;
export type Measure = (typeof MEASURES)[number];
export type Snapshot = { publication_id: string; measured_on: string; source: 'csv' | 'manual' } & Record<Measure, number | null>;
/** Only saved numbers have an id. Parsed rows are not saved yet. */
export type Saved = Snapshot & { id: string };
export type ParsedMetrics = { rows: Snapshot[]; unmatched: { line: number; text: string; reason: string }[]; warnings: string[] };
export type Engagement = { value: number | null; numerator: number | null; denominator: number | null };
export type Analytics = {
  posts: { publication: Publication; latest: Saved | null; engagement: Engagement }[]; groups: { by: 'format' | 'topic'; name: string; n: number; median: number | null }[];
  comparison: { allowed: boolean; reason: string }; notes: string[];
};
export type Experiment = { id: string; version: number; hypothesis: string; one_change: string; measure: string; needed_posts: number; status: 'planned' | 'running' | 'done' | 'dropped'; result_note: string; created_at: string; is_demo: boolean };

const read = <R>(key: readonly unknown[], path: string) => queryOptions({ queryKey: ['content', ...key], queryFn: ({ signal }) => request<R>('GET', `/content${path}`, undefined, signal) });
const post = <R>(path: string, body: unknown = {}) => request<R>('POST', `/content${path}`, body);
const patch = <R>(path: string, body: unknown) => request<R>('PATCH', `/content${path}`, body);
const remove = (path: string) => request<void>('DELETE', `/content${path}`);
/** Asks again every second while the worker writes. */
const until = <D extends { status: string }>(query: { state: { data?: D } }) => (query.state.data?.status === 'generating' ? 1000 : (false as const));

export type Span = { from?: string; to?: string; format?: string };
export const sq = {
  voice: () => read<Voice>(['voice'], '/voice'),
  samples: () => read<Samples>(['samples'], '/samples?limit=100'),
  ideas: (filter: { status?: string; q?: string } = {}) => read<Page<Idea>>(['ideas', filter], `/ideas${query({ ...filter, limit: 100 })}`),
  idea: (id: string) => read<Idea>(['idea', id], `/ideas/${id}`),
  inbox: () => read<{ items: InboxItem[] }>(['inbox'], '/inbox'),
  drafts: () => read<Page<DraftSummary>>(['drafts'], '/drafts?limit=100'),
  draft: (id: string) => ({ ...read<Draft>(['draft', id], `/drafts/${id}`), refetchInterval: until<Draft> }),
  version: (id: string, number: number) => read<{ number: number; blocks: { text: string; alt_text: string | null }[] }>(['version', id, number], `/drafts/${id}/versions/${number}`),
  proposal: (id: string) => ({ ...read<Proposal>(['proposal', id], `/proposals/${id}`), refetchInterval: until<Proposal> }),
  /** Keyed by the approved hash, and refused when the server sends the text of another one. */
  exported: (id: string, sha: string, format: 'text' | 'md') => queryOptions({ queryKey: ['content', 'export', id, sha, format], queryFn: async ({ signal }) => {
    const res = await send('GET', `/content/drafts/${id}/export?format=${format}`, { signal });
    if (res.headers.get('X-Approved-SHA256') !== sha) throw new ApiError(409, 'not_ready', 'This is not the text you checked. Reload the page and check it again.');
    return res.text();
  } }),
  publications: () => read<Page<Publication>>(['publications'], '/publications?limit=100'),
  calendar: (from: string, to: string) => read<Calendar>(['calendar', from, to], `/calendar${query({ from, to })}`),
  analytics: (span: Span) => read<Analytics>(['analytics', span], `/analytics${query(span)}`),
  experiments: () => read<Page<Experiment>>(['experiments'], '/experiments?limit=100'),
};

export type IdeaInput = { title: string; note: string; audience?: string | null; angle?: string | null; topic?: string | null; sources?: SourceInput[] };
export type BlockInput = { id?: string; text: string; alt_text: string | null };
export const content = {
  // The API works out `completeness` and refuses it in the body.
  saveVoice: ({ completeness: _completeness, ...body }: Voice) => request<Voice>('PUT', '/content/voice', body),
  addSample: (body: { title: string; text: string; approved: boolean }) => post<Sample>('/samples', body),
  approveSample: (id: string, approved: boolean) => patch<Sample>(`/samples/${id}`, { approved }),
  deleteSample: (id: string) => remove(`/samples/${id}`),
  addIdea: (body: IdeaInput & { allow_similar?: true }) => post<Idea>('/ideas', body),
  saveIdea: (id: string, body: Partial<Omit<IdeaInput, 'sources'>> & { version: number; privacy?: Privacy; status?: IdeaStatus; sources?: SourceInput[] }) => patch<Idea>(`/ideas/${id}`, body),
  deleteIdea: (id: string) => remove(`/ideas/${id}`),
  writeDraft: (ideaId: string, body: { format: Format; instructions?: string }) => postOnce<{ draft: Draft; run: Run }>(`/content/ideas/${ideaId}/drafts`, body),
  startDraft: (body: { format: Format; idea_id?: string; blocks: { text: string; alt_text: string | null }[] }) => postOnce<Draft>('/content/drafts', body),
  deleteDraft: (id: string) => remove(`/drafts/${id}`),
  saveBlocks: (id: string, body: { version: number; blocks: BlockInput[] }) => request<Draft>('PUT', `/content/drafts/${id}/blocks`, body),
  patchDraft: (id: string, body: { version: number; chosen_hook_id?: string; privacy?: Privacy }) => patch<Draft>(`/drafts/${id}`, body),
  restore: (id: string, body: { version: number; number: number }) => post<Draft>(`/drafts/${id}/restore`, body),
  edit: (id: string, body: { block_id: string; start: number; end: number; action: EditAction }) => postOnce<{ proposal: Proposal; run: Run }>(`/content/drafts/${id}/edit`, body),
  decide: (id: string, decision: 'accept' | 'reject') => post<Draft>(`/proposals/${id}`, { decision }),
  saveClaim: (id: string, body: { kind?: ClaimKind; status?: Claim['status']; source?: ClaimSource | null; confirm_mismatch?: true }) => patch<Draft>(`/claims/${id}`, body),
  addClaim: (id: string, { block_id, start, end }: Unlisted) => post<Draft>(`/drafts/${id}/claims`, { block_id, start, end }),
  resolveFlag: (id: string, resolved: boolean) => patch<Draft>(`/flags/${id}`, { resolved }),
  ready: (id: string, version: number) => post<Draft>(`/drafts/${id}/ready`, { version }),
  publish: (body: { draft_id: string | null; platform: Platform; url: string; published_on: string; text_changed: boolean }) => post<Publication>('/publications', body),
  /** Removes the owner's record and its numbers. The post itself stays where it is. */
  forgetPost: (id: string) => remove(`/publications/${id}`),
  deleteMetrics: (id: string) => remove(`/metrics/${id}`),
  addSlot: (body: { date: string; draft_id: string | null; idea_id: string | null; note: string }) => post<Slot>('/slots', body),
  saveSlot: (id: string, body: { version: number; date?: string; note?: string }) => patch<Slot>(`/slots/${id}`, body),
  deleteSlot: (id: string) => remove(`/slots/${id}`),
  parseMetrics: (csv: string) => post<ParsedMetrics>('/metrics/parse', { csv }),
  saveMetrics: (rows: Snapshot[]) => post<{ items: Saved[] }>('/metrics', { rows }),
  addExperiment: (body: Pick<Experiment, 'hypothesis' | 'one_change' | 'measure' | 'needed_posts'>) => post<Experiment>('/experiments', body),
  saveExperiment: (id: string, body: { version: number; status?: Experiment['status']; result_note?: string }) => patch<Experiment>(`/experiments/${id}`, body),
};
