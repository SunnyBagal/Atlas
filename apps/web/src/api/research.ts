import { queryOptions } from '@tanstack/react-query';
import { postOnce, query, request, send } from './client';
import type { Artifact, Handoff, Page, Run } from './types';

// PRISM. Contract v4 and v4.1 (.orchestration/API_CONTRACTS.md, T-403-contract.md A to M).
export type Access = 'full_text' | 'abstract_only' | 'metadata_only';
export type PaperKind = 'preprint' | 'article' | 'report' | 'other';
export type Publication = 'current' | 'superseded' | 'withdrawn' | 'unknown';
export type ReadState = 'unread' | 'reading' | 'read';
export type Score = { score: number | null; reason: string };
export type TriagePart = 'relevance' | 'rigor' | 'novelty' | 'reproducible';
export type Triage = Record<TriagePart, Score> & { checked: string[]; based_on: 'abstract' | 'full_text' | 'metadata'; total: number | null };
export type Extraction = { status: 'running' | 'ready' | 'failed'; reason: string | null; run_id: string | null };
export type PaperVersion = {
  id: string; label: string; published_on: string | null; retrieved_at: string; sha256: string | null; access: Access;
  pages: number | null; empty_pages: number[]; file: boolean; extraction: Extraction | null; merged_from: { title: string } | null;
};
export type Paper = {
  id: string; version: number; title: string; authors: string[]; year: number | null; kind: PaperKind; doi: string | null; arxiv_id: string | null; url: string | null;
  venue: string | null; abstract: string | null; published_on: string | null; updated_on: string | null; retrieved_at: string | null; source: 'manual' | 'arxiv' | 'openalex' | 'crossref' | 'pdf';
  identifiers: 'verified' | 'unverified'; publication_status: Publication; access: Access; read: ReadState; topics: string[]; triage: Triage | null; versions: PaperVersion[]; reviews: number; is_demo: boolean;
};
export type PaperInput = Partial<Pick<Paper, 'title' | 'authors' | 'year' | 'kind' | 'doi' | 'arxiv_id' | 'url' | 'venue' | 'abstract' | 'published_on' | 'read' | 'topics' | 'publication_status'>>;
export type Passage = { id: string; version_id: string; page: number | null; section: string | null; position: number; text: string; sha256: string };
export type Colour = 'yellow' | 'green' | 'blue' | 'red';
export type Annotation = {
  id: string; version: number; passage_id: string; paper_id: string; paper_title: string; version_id: string; page: number | null;
  start: number; end: number; quote: string; note: string; colour: Colour; created_at: string;
};
export type Topics = { version: number; watch: string[]; exclude: string[] };
export type Collection = { id: string; version: number; name: string; paper_ids: string[] };
export type Source = { id: string; name: string; enabled: boolean; last_success_at: string | null; last_error: string | null; sends: string };
export type Candidate = {
  id: string; title: string; authors: string[]; year: number | null; arxiv_id: string | null; doi: string | null; abstract: string | null; published_on: string | null; updated_on: string | null;
  publication_status: Publication; watch: string[]; excluded_by: string[]; paper_id: string | null;
};
export type Search = { id: string; source: string; query: string; status: 'running' | 'ready' | 'failed'; reason: string | null; searched_at: string | null; total: number | null; candidates: Candidate[] };

export type Relation = 'supports' | 'contradicts';
/** `start` and `end` are code points of the passage text, `end` excluded. The server reads `quote`. */
export type Evidence = { passage_id: string; start: number; end: number; quote: string; relation: Relation; paper_id: string; paper_title: string; version_id: string; page: number | null; section: string | null };
export type EvidenceInput = Pick<Evidence, 'passage_id' | 'start' | 'end' | 'relation'>;
export type ClaimKind = 'claim' | 'result' | 'limitation' | 'hypothesis';
export type Stance = 'supported' | 'contradicted' | 'unclear';
export type Claim = { id: string; review_id: string; text: string; by: 'authors' | 'owner'; kind: ClaimKind; stance: Stance; evidence: Evidence[]; missing_numbers: string[] };
export type ClaimInput = Pick<Claim, 'text' | 'by' | 'kind' | 'stance'> & { evidence: EvidenceInput[] };
export type Result = { id: string; metric: string; value: number | null; unit: string | null; dataset: string | null; split: string | null; n: number | null; baseline: string | null; evidence: Evidence | null };
export type ResultInput = Omit<Result, 'id' | 'evidence'> & { id?: string; evidence: EvidenceInput | null };
export type ReviewField = 'question' | 'background' | 'method' | 'data' | 'baselines' | 'metrics' | 'assumptions' | 'limitations' | 'critique' | 'replication';
export type Review = Record<ReviewField, string> & {
  id: string; version: number; paper_id: string; version_id: string; status: 'draft' | 'final'; basis: 'full_text' | 'abstract' | 'metadata';
  claims: Claim[]; results: Result[]; blockers: string[]; updated_at: string;
};
export type SuggestPart = 'review' | 'claims';
export type Suggestion = {
  id: string; paper_id: string; review_id: string; part: SuggestPart; status: 'generating' | 'ready' | 'failed'; provider: string | null; model: string | null; is_mock: boolean; created_at: string;
  items: { id: string; after: Record<string, unknown>; reason: string; decision: 'accept' | 'reject' | null }[]; dropped: number; reason: string | null;
};
export type MetricCell = { value: number | null; unit: string | null; dataset: string | null; split: string | null; n: number | null };
export type Comparison = {
  columns: { review_id: string; paper: { id: string; title: string; year: number | null }; basis: Review['basis']; status: Review['status'] }[];
  rows: { field: ReviewField; cells: (string | null)[] }[]; metrics: { metric: string; cells: (MetricCell | null)[]; comparable: boolean; why_not: string[] }[];
};

export type Observation = { name: string; value: number | null; unit: string | null };
export type Outcome = 'success' | 'failure' | 'inconclusive' | 'not_run';
export type LabRun = {
  id: string; origin: 'recorded' | 'sandbox'; status: Run['status']; started_at: string | null; finished_at: string | null; environment: string; code_sha256: string | null; code: string | null; stdout: string | null;
  problem: string | null; seed: number | null; observations: Observation[]; artifact_ids: string[]; outcome: Outcome | null; note: string;
};
export type Plan = {
  title: string; hypothesis: string; falsified_by: string; baselines: string; controls: string; seeds: number[]; data_source: string; metric: string; analysis_plan: string; success_rule: string; failure_rule: string;
  estimate_minutes: number | null; paper_ids: string[];
};
export type Experiment = Plan & {
  id: string; version: number; status: 'design' | 'locked' | 'finished' | 'abandoned'; plan_sha256: string | null; deviations: { at: string; text: string }[]; runs: LabRun[]; finding: string | null; blockers: string[];
};
export type RecordedRun = Pick<LabRun, 'environment' | 'seed' | 'observations' | 'outcome' | 'note'> & { started_at: string | null; finished_at: string | null };
export type Note = { id: string; version: number; title: string; text: string; paper_ids: string[]; updated_at: string };
export type ShareTarget = 'forge' | 'lens' | 'signal' | 'radar';

const at = '/research';
const read = <R>(key: readonly unknown[], path: string) => queryOptions({ queryKey: ['research', ...key], queryFn: ({ signal }) => request<R>('GET', `${at}${path}`, undefined, signal) });
const post = <R>(path: string, body: unknown = {}) => request<R>('POST', `${at}${path}`, body);
const put = <R>(path: string, body: unknown) => request<R>('PUT', `${at}${path}`, body);
const patch = <R>(path: string, body: unknown) => request<R>('PATCH', `${at}${path}`, body);
const drop = <R = void>(path: string) => request<R>('DELETE', `${at}${path}`);
const SOON = 900;
const reading = (p: Paper) => p.versions.some((v) => v.extraction?.status === 'running');
export const moving = (status: Run['status']) => status === 'queued' || status === 'running';

export type PaperFilter = { q?: string; read?: string; collection_id?: string; topic?: string };
export const researchQ = {
  papers: (f: PaperFilter = {}) => read<Page<Paper>>(['papers', f], `/papers${query({ ...f, limit: 200 })}`),
  /** For names, counts and choices. The list itself shows its first 200. */
  allPapers: () => read<Page<Paper>>(['papers', 'all'], '/papers?limit=1000'),
  /** Asks again while a PDF is being read. */
  paper: (id: string) => queryOptions({ ...read<Paper>(['paper', id], `/papers/${id}`), refetchInterval: (q) => (q.state.data && reading(q.state.data as Paper) ? SOON : false) }),
  /** A whole version. Evidence can be anywhere in it, so all pages of the list are read, up to 4,000 passages. */
  passages: (id: string, version_id: string) => queryOptions({
    queryKey: ['research', 'passages', id, version_id],
    queryFn: async ({ signal }) => {
      const items: Passage[] = []; let cursor: string | null = null;
      for (let i = 0; i < 20; i++) {
        const next: Page<Passage> = await request<Page<Passage>>('GET', `${at}/papers/${id}/passages${query({ version_id, limit: 200, cursor: cursor ?? undefined })}`, undefined, signal);
        items.push(...next.items); cursor = next.next_cursor;
        if (!cursor) break;
      }
      return { items, next_cursor: cursor } satisfies Page<Passage>;
    },
  }),
  annotations: (f: { paper_id?: string; q?: string }) => read<Page<Annotation>>(['annotations', f], `/annotations${query({ ...f, limit: 200 })}`),
  topics: () => read<Topics>(['topics'], '/topics'),
  collections: () => read<Page<Collection>>(['collections'], '/collections?limit=100'),
  sources: () => read<{ items: Source[] }>(['sources'], '/sources'),
  searches: () => read<Page<Search>>(['searches'], '/searches'),
  search: (id: string) => queryOptions({ ...read<Search>(['search', id], `/searches/${id}`), refetchInterval: (q) => ((q.state.data as Search | undefined)?.status === 'running' ? SOON : false) }),
  reviews: (f: { paper_id?: string; status?: string } = {}) => read<Page<Review>>(['reviews', f], `/reviews${query({ ...f, limit: 200 })}`),
  suggestions: (paper: string) => queryOptions({ ...read<Page<Suggestion>>(['suggestions', paper], `/papers/${paper}/suggestions`), refetchInterval: (q) => ((q.state.data as Page<Suggestion> | undefined)?.items.some((s) => s.status === 'generating') ? SOON : false) }),
  compare: (ids: string[]) => read<Comparison>(['compare', ids], `/compare${query({ review_ids: ids.join(',') })}`),
  experiments: () => read<Page<Experiment>>(['experiments'], '/experiments?limit=100'),
  experiment: (id: string) => queryOptions({ ...read<Experiment>(['experiment', id], `/experiments/${id}`), refetchInterval: (q) => ((q.state.data as Experiment | undefined)?.runs.some((r) => moving(r.status)) ? SOON : false) }),
  notes: () => read<Page<Note>>(['notes'], '/notes?limit=200'),
};
export const research = {
  addPaper: (body: PaperInput & { title: string; allow_similar?: boolean }) => post<Paper>('/papers', body),
  savePaper: (id: string, body: PaperInput & { version: number; allow_similar?: boolean }) => patch<Paper>(`/papers/${id}`, body),
  deletePaper: (id: string) => drop(`/papers/${id}`),
  merge: (id: string, other_id: string) => post<Paper>(`/papers/${id}/merge`, { other_id }),
  unmerge: (id: string, version_id: string) => post<Paper>(`/papers/${id}/unmerge`, { version_id }),
  uploadPdf: (id: string, file: File) => { const body = new FormData(); body.append('file', file); return postOnce<{ paper: Paper; run: Run }>(`${at}/papers/${id}/pdf`, body); },
  file: async (id: string) => (await send('GET', `${at}/papers/${id}/file`, { headers: { Accept: '*/*' } })).blob(),
  addPassage: (id: string, body: { text: string; page: number | null; section: string | null }) => post<Passage>(`/papers/${id}/passages`, body),
  triage: (id: string, body: Record<TriagePart, Score> & { checked: string[] }) => put<Triage>(`/papers/${id}/triage`, body),
  saveTopics: (body: Topics) => put<Topics>('/topics', body),
  addCollection: (name: string) => post<Collection>('/collections', { name }),
  saveCollection: (id: string, body: { version: number; name: string }) => patch<Collection>(`/collections/${id}`, body),
  deleteCollection: (id: string) => drop(`/collections/${id}`),
  fillCollection: (id: string, paper_ids: string[]) => put<Collection>(`/collections/${id}/papers`, { paper_ids }),
  enableSource: (id: string, enabled: boolean) => patch<Source>(`/sources/${id}`, { enabled }),
  search: (body: { source: string; query: string; max: number }) => postOnce<{ search: Search; run: Run }>(`${at}/search`, body),
  fromSearch: (search_id: string, candidate_ids: string[]) => post<{ added: Paper[]; skipped: { candidate_id: string; paper_id: string }[] }>('/papers/from-search', { search_id, candidate_ids }),
  annotate: (body: { passage_id: string; start: number; end: number; note: string; colour: Colour }) => post<Annotation>('/annotations', body),
  saveAnnotation: (id: string, body: { version: number; note: string; colour: Colour }) => patch<Annotation>(`/annotations/${id}`, body),
  deleteAnnotation: (id: string) => drop(`/annotations/${id}`),
  /** Without a version the server takes the newest one with text. */
  addReview: (paper: string, version_id?: string) => post<Review>(`/papers/${paper}/reviews`, { version_id }),
  saveReview: (id: string, body: Partial<Record<ReviewField, string>> & { version: number; results?: ResultInput[] }) => patch<Review>(`/reviews/${id}`, body),
  finalReview: (r: Review) => post<Review>(`/reviews/${r.id}/final`, { version: r.version }),
  reopenReview: (r: Review) => post<Review>(`/reviews/${r.id}/reopen`, { version: r.version }),
  addClaim: (r: Review, body: ClaimInput) => post<Review>('/claims', { review_id: r.id, version: r.version, ...body }),
  saveClaim: (r: Review, id: string, body: ClaimInput) => patch<Review>(`/claims/${id}`, { version: r.version, ...body }),
  deleteClaim: (r: Review, id: string) => drop<Review>(`/claims/${id}${query({ version: r.version })}`),
  suggest: (paper: string, review_id: string, part: SuggestPart) => postOnce<{ suggestion: Suggestion; run: Run }>(`${at}/papers/${paper}/suggest`, { part, review_id }),
  decide: (id: string, item: string, decision: 'accept' | 'reject') => post<Suggestion>(`/suggestions/${id}/items/${item}`, { decision }),
  addExperiment: (body: Partial<Plan> & { title: string }) => post<Experiment>('/experiments', body),
  saveExperiment: (id: string, body: Partial<Plan> & { version: number }) => patch<Experiment>(`/experiments/${id}`, body),
  lock: (e: Experiment) => post<Experiment>(`/experiments/${e.id}/lock`, { version: e.version }),
  deviate: (e: Experiment, text: string) => post<Experiment>(`/experiments/${e.id}/deviations`, { version: e.version, text }),
  finish: (e: Experiment, finding: string) => post<Experiment>(`/experiments/${e.id}/finish`, { version: e.version, finding }),
  abandon: (e: Experiment, reason: string) => post<Experiment>(`/experiments/${e.id}/abandon`, { version: e.version, reason }),
  recordRun: (id: string, body: RecordedRun) => postOnce<LabRun>(`${at}/experiments/${id}/runs`, body),
  sandbox: (id: string, body: { code: string; seed: number | null; approved_sha256: string }) => postOnce<{ experiment_run: LabRun; run: Run }>(`${at}/experiments/${id}/runs/sandbox`, body),
  saveRun: (id: string, body: { outcome: Outcome; note: string }) => patch<LabRun>(`/runs/${id}`, body),
  addNote: (body: { title: string; text: string; paper_ids: string[] }) => post<Note>('/notes', body),
  saveNote: (id: string, body: Partial<Omit<Note, 'id'>> & { version: number }) => patch<Note>(`/notes/${id}`, body),
  deleteNote: (id: string) => drop(`/notes/${id}`),
  export: (paper_ids: string[], format: 'bibtex' | 'csv' | 'md') => post<Artifact>('/exports', { paper_ids, format }),
  share: (kind: 'reviews' | 'experiments', id: string, body: { to: ShareTarget; note: string }) => postOnce<Handoff>(`${at}/${kind}/${id}/share`, body),
};
