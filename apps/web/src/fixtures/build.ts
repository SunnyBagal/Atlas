// Synthetic FOUNDRY data, with the contract's rules in small. Nothing here reads a real folder.
import type * as B from '@/api/build';
import type * as T from '@/api/types';
import * as core from './core';
import { ago, ahead, DAY, Fail, fakeHash, find, type On, page, scenario, uid } from './util';

type Body = Record<string, unknown>;
const fresh = scenario() === 'fresh';
const day = (iso: string) => iso.slice(0, 10);
const now = () => new Date().toISOString();
const bump = <R extends { version: number }>(record: R, body: Body): R => {
  if (body.version !== undefined && body.version !== record.version) throw new Fail(409, 'version_conflict', 'This was changed somewhere else. Reload it and try again.');
  return Object.assign(record, body, { version: record.version + 1 });
};
type Base = Omit<B.Product, 'counts' | 'next_items' | 'active_milestone_id'>;
type Mile = Omit<B.Milestone, 'fits' | 'gap_hours' | 'items'> & { product_id: string };
type Rel = Omit<B.Release, 'ready' | 'blockers'> & { product_id: string };

export const products: Base[] = [
  { id: 'prod-1', version: 2, name: 'Reading Shelf', outcome: 'I find any book I own, or lent out, in under ten seconds', status: 'active', is_demo: true },
  { id: 'prod-2', version: 1, name: 'Tide Runner', outcome: null, status: 'idea', is_demo: true },
];
const emptyBrief = (): B.BriefContent => ({ problem: '', audience: '', workaround: '', constraints: [], privacy: '', platform: '', measure: '', budget_note: '', time_note: '', must: [], later: [], non_goals: [], assumptions: [], decision: null, decision_reason: '' });
type Stored = B.BriefContent & Pick<B.Brief, 'version' | 'locked' | 'versions'>;
export const briefs: Record<string, Stored> = {
  'prod-1': {
    ...emptyBrief(), version: 4, problem: 'I buy books twice and forget who borrowed the good ones.', audience: 'Me, at home and in a bookshop with a weak connection.', workaround: 'A note on the phone that is always out of date.',
    constraints: ['Works without a connection', 'One evening a week to build it'], privacy: 'The list and the names of borrowers stay on my own devices.', platform: 'A web page that installs on the phone', time_note: 'About 20 hours until the end of next month',
    must: ['Add a book by title or barcode', 'Search while offline', 'Record who borrowed a book'], later: ['Reading statistics', 'Share a shelf with a friend'], non_goals: ['A social network', 'Reading statistics'], assumptions: ['Fewer than 2,000 books'],
    decision: 'build', decision_reason: 'The apps I tried need an account, and none records borrowers offline.', locked: ['problem', 'non_goals'],
    versions: [{ number: 4, created_at: ago(2 * DAY), changed: ['non_goals'] }, { number: 3, created_at: ago(4 * DAY), changed: ['must', 'later'] }, { number: 2, created_at: ago(6 * DAY), changed: ['decision', 'decision_reason'] }, { number: 1, created_at: ago(7 * DAY), changed: ['problem'] }],
  },
  'prod-2': { ...emptyBrief(), version: 1, locked: [], versions: [] },
};
const mile = (id: string, title: string, kind: B.MilestoneKind, more: Partial<Mile>): Mile => ({ id, product_id: 'prod-1', version: 1, title, kind, outcome: '', stop_condition: '', estimate: null, due_on: null, status: 'planned', hours_available: null, ...more });
export const milestones: Mile[] = [
  mile('mile-1', 'Add and find one book', 'slice', { outcome: 'One book goes in and is found again, offline', stop_condition: 'Stop if offline search needs more than two evenings', status: 'active', hours_available: 12, due_on: day(ahead(16 * DAY)), estimate: { low_hours: 9, high_hours: 18, assumptions: 'No barcode scanner yet' } }),
  mile('mile-2', 'Lend and get back', 'mvp', { outcome: 'I know who has a book and since when', hours_available: 10, due_on: day(ahead(40 * DAY)) }),
  mile('mile-3', 'Nice to have', 'later', {}),
];
const crit = (id: string, text: string, kind: 'test' | 'manual' = 'test', state: B.Criterion['state'] = 'open', evidence_id: string | null = null): B.Criterion => ({ id, text, kind, state, evidence_id });
const item = (id: string, milestone_id: string | null, title: string, status: B.WorkStatus, more: Partial<B.WorkItem> = {}): B.WorkItem => ({
  id, version: 1, product_id: 'prod-1', milestone_id, title, detail: '', kind: 'task', status, priority: 2, estimate: null, depends_on: [], criteria: [], files: [], component_ids: [], notes: '', is_demo: true, ...more,
});
export const work: B.WorkItem[] = [
  item('work-1', 'mile-1', 'Store books on the device', 'done', { priority: 1, estimate: { low_hours: 2, high_hours: 3 }, criteria: [crit('c-1', 'A saved book survives a reload', 'test', 'passed', 'ev-1')], component_ids: ['node-3'], files: [{ path: 'src/store/books.ts', state: 'indexed' }] }),
  item('work-2', 'mile-1', 'Add a book by title', 'doing', { priority: 1, detail: 'A single field. Author and year are optional.', estimate: { low_hours: 2, high_hours: 4 }, depends_on: ['work-1'], criteria: [crit('c-2', 'An empty title is refused with a message', 'test', 'passed', 'ev-2'), crit('c-3', 'The new book is first in the list'), crit('c-4', 'It works with the keyboard only', 'manual')], component_ids: ['node-1', 'node-3'], files: [{ path: 'src/pages/add-book.tsx', state: 'changed' }, { path: 'src/store/books.ts', state: 'indexed' }, { path: 'src/pages/add-form.css', state: 'missing' }] }),
  item('work-3', 'mile-1', 'Search while offline', 'ready', { priority: 1, estimate: { low_hours: 3, high_hours: 5 }, depends_on: ['work-2'], criteria: [crit('c-5', 'Finds a book with the network off'), crit('c-6', 'Answers in under 100 ms with 2,000 books')], component_ids: ['node-1', 'node-3'], files: [{ path: 'src/store/search.ts', state: 'not_checked' }] }),
  item('work-4', 'mile-1', 'Look up author and year', 'backlog', { priority: 2, estimate: { low_hours: 2, high_hours: 4 }, depends_on: ['work-2'], component_ids: ['node-2', 'node-4'] }),
  item('work-5', 'mile-1', 'Show book covers', 'backlog', { priority: 3, estimate: { low_hours: 1, high_hours: 3 }, depends_on: ['work-4'], component_ids: ['node-5'] }),
  item('work-6', 'mile-1', 'Lookup service may limit requests', 'backlog', { kind: 'risk', priority: 2, estimate: { low_hours: 1, high_hours: 1 }, component_ids: ['node-4'] }),
  item('work-7', 'mile-2', 'Record a borrower', 'backlog', { priority: 1, depends_on: ['work-2'], component_ids: ['node-1'] }),
  item('work-8', 'mile-2', 'Mark a book as returned', 'backlog', { priority: 1, estimate: { low_hours: 1, high_hours: 2 }, depends_on: ['work-7'] }),
  item('work-9', null, 'Two date formats in the store', 'backlog', { kind: 'debt', priority: 3 }),
];
export const evidence: B.TestEvidence[] = [
  { id: 'ev-1', work_item_id: 'work-1', criterion_ids: ['c-1'], kind: 'test_output', title: 'Store tests', text: 'books.test.ts\n  ok  saves a book\n  ok  a saved book survives a reload\n2 passed', commit: null, known: null, url: null, result: 'passed', attached_at: ago(3 * DAY), truncated: false },
  { id: 'ev-2', work_item_id: 'work-2', criterion_ids: ['c-2'], kind: 'commit', title: 'Refuse an empty title', text: null, commit: '4f1c2aa11f6ad8ec52a2984abaafd7c3b5165037', known: true, url: null, result: 'passed', attached_at: ago(DAY), truncated: false },
];
const node = (id: string, name: string, kind: B.NodeKind, trust: B.Trust, x: number, y: number, purpose: string, data_contract: string): B.ArchNode => ({ id, name, kind, trust, x, y, purpose, data_contract });
export const architectures: Record<string, { version: number; nodes: B.ArchNode[]; edges: B.ArchEdge[] }> = {
  'prod-1': {
    version: 3,
    nodes: [
      node('node-1', 'Shelf page', 'client', 'owner', 16, 80, 'Add, search and lend books', 'Book {title, author?, year?, borrower?}'), node('node-3', 'Book store', 'store', 'owner', 16, 288, 'Keeps every book on the device', 'books(id, title, author, year, borrower, lent_on)'),
      node('node-2', 'Lookup proxy', 'service', 'app', 336, 80, 'Hides the key of the lookup service', 'GET /lookup?title= -> {author, year, cover}'), node('node-5', 'Cover job', 'job', 'app', 336, 288, 'Shrinks covers once', 'cover file -> 200 px WebP'),
      node('node-4', 'Book database', 'external', 'outside', 664, 80, 'Public data about books', 'JSON, at most 100 requests a day'),
    ],
    edges: [
      { id: 'edge-1', from: 'node-1', to: 'node-3', label: 'reads and writes', data: 'Book', direction: 'both' }, { id: 'edge-2', from: 'node-1', to: 'node-2', label: 'asks for details', data: 'Title only, never the borrower', direction: 'one' },
      { id: 'edge-3', from: 'node-2', to: 'node-4', label: 'looks up', data: '', direction: 'one' }, { id: 'edge-4', from: 'node-2', to: 'node-5', label: 'sends the cover', data: 'Image', direction: 'one' },
    ],
  },
};
export const adrs: B.Adr[] = [
  {
    id: 'adr-2', version: 1, number: 2, product_id: 'prod-1', title: 'How to search offline', context: 'Search must answer without a connection, with up to 2,000 books.', choice: null, reason: '', status: 'proposed', supersedes: null, revisit_when: '', is_demo: true,
    options: [{ name: 'Scan the whole list', pros: ['No index to maintain', 'A few lines of code'], cons: ['Slower with every book'], effort: '1 hour', reversible: true }, { name: 'Keep a search index', pros: ['Stays fast', 'Forgives typing errors'], cons: ['Another copy of the data', 'One more dependency'], effort: '1 evening', reversible: null }],
  },
  {
    id: 'adr-1', version: 2, number: 1, product_id: 'prod-1', title: 'Keep the books on the device', context: 'The list must work in a shop without a connection.', choice: 'Browser database', reason: 'It works offline and keeps borrowers private. Sync can be added later.', status: 'accepted', supersedes: null, revisit_when: 'I want the same list on two devices', is_demo: true,
    options: [{ name: 'Browser database', pros: ['Offline', 'No account'], cons: ['One device only'], effort: '1 evening', reversible: true }, { name: 'Hosted database', pros: ['Several devices'], cons: ['Needs an account and a connection', 'Borrowers leave the device'], effort: '3 evenings', reversible: false }],
  },
];
type Stub = B.RepoFile & { code: string; now?: string };
const source = (path: string, language: string, code: string, now?: string): Stub => ({ path, language, code, now, size: code.length, sha256: fakeHash(code) });
const files: Stub[] = [
  source('README.md', 'Markdown', '# Reading Shelf\n\nA list of my books that works offline.\n'),
  source('src/pages/add-book.tsx', 'TypeScript', "export function AddBook() {\n  return <form />;\n}\n", "import { save } from '../store/books';\n\nexport function AddBook() {\n  const submit = (title: string) => {\n    if (!title.trim()) return 'Enter a title';\n    return save({ title });\n  };\n  return <Form onSubmit={submit} />;\n}\n"),
  source('src/store/books.ts', 'TypeScript', Array.from({ length: 90 }, (_, i) => (i === 0 ? "import { open } from './db';" : i === 2 ? 'export type Book = { id: string; title: string; author?: string; year?: number };' : i === 4 ? 'export async function save(book: Omit<Book, "id">) {' : i % 9 === 0 ? '' : `  // synthetic line ${i + 1}`)).join('\n')),
  source('src/store/search.ts', 'TypeScript', 'export const search = (books: Book[], text: string) =>\n  books.filter((b) => b.title.toLowerCase().includes(text.toLowerCase()));\n'),
  source('tests/books.test.ts', 'TypeScript', "test('a saved book survives a reload', async () => {\n  await save({ title: 'A' });\n});\n"),
];
export const repos: B.Repo[] = [{
  id: 'repo-1', product_id: 'prod-1', path: '/Users/example/code/reading-shelf', head: '9b2e41c7d05a95cb0bfd2977c761298d9624e4b4', branch: 'main', dirty: true, indexed_at: ago(2 * DAY), stale: true, files: files.length,
  skipped: { secret: 1, ignored: 214, binary: 6, too_large: 1, outside: 0 }, languages: { TypeScript: 4, Markdown: 1 }, last_error: null,
}];
export const releases: Rel[] = [
  { id: 'rel-1', product_id: 'prod-1', version: 1, name: '0.1, first shelf', milestone_id: 'mile-1', shipped_on: null, checklist: [{ id: 'chk-1', text: 'The list can be exported', state: 'ok', source: 'owner', ref: null }, { id: 'chk-2', text: 'Tried on the phone', state: 'open', source: 'owner', ref: null }] },
  { id: 'rel-0', product_id: 'prod-1', version: 3, name: '0.0, clickable sketch', milestone_id: null, shipped_on: day(ago(9 * DAY)), checklist: [{ id: 'chk-0', text: 'I clicked through it once', state: 'ok', source: 'owner', ref: null }] },
];
export const suggestions: B.Suggestion[] = [];
if (fresh) for (const list of [products, milestones, work, evidence, adrs, repos, releases]) list.length = 0;

// Rules
const isOpen = (w: B.WorkItem) => w.status !== 'done' && w.status !== 'cut';
const waits = (w: B.WorkItem) => w.depends_on.some((id) => work.some((o) => o.id === id && isOpen(o)));
const product = (p: Base): B.Product => {
  const own = work.filter((w) => w.product_id === p.id);
  const active = milestones.find((m) => m.product_id === p.id && m.status === 'active')?.id ?? null;
  return {
    ...p, counts: { open: own.filter(isOpen).length, done: own.filter((w) => w.status === 'done').length, blocked: own.filter((w) => isOpen(w) && waits(w)).length }, active_milestone_id: active,
    next_items: own.filter((w) => isOpen(w) && w.kind !== 'risk' && !waits(w) && (!active || w.milestone_id === active)).toSorted((a, b) => a.priority - b.priority).slice(0, 3),
  };
};
const QUESTIONS: [B.BriefField, string][] = [['problem', 'What goes wrong today, and for whom?'], ['measure', 'What will you see or count when it works?'], ['must', 'What is the one thing it must do?'], ['audience', 'Who uses it first?'], ['non_goals', 'What will it not do?']];
const shared = (x: string[], y: string[]) => x.filter((t) => y.some((u) => u.trim().toLowerCase() === t.trim().toLowerCase()));
const brief = (b: Stored): B.Brief => {
  return {
    ...b, questions: QUESTIONS.filter(([f]) => !b[f]?.length).slice(0, 3).map(([field, question]) => ({ field, question })),
    conflicts: [...shared(b.must, b.non_goals).map((t) => ({ kind: 'must_and_non_goal', text: `"${t}" is under both Must do and Not doing.`, fields: ['must', 'non_goals'] as B.BriefField[] })), ...shared(b.later, b.non_goals).map((t) => ({ kind: 'later_and_non_goal', text: `"${t}" is under both Later and Not doing.`, fields: ['later', 'non_goals'] as B.BriefField[] }))],
  };
};
const highs = (items: B.WorkItem[]) => (items.every((w) => w.estimate) ? items.reduce((n, w) => n + w.estimate!.high_hours, 0) : null);
const omit = <R extends object, K extends keyof R>(record: R, ...keys: K[]) => Object.fromEntries(Object.entries(record).filter(([k]) => !keys.includes(k as K))) as Omit<R, K>;
const milestone = (stored: Mile): B.Milestone => {
  const m = omit(stored, 'product_id');
  const own = work.filter((w) => w.milestone_id === m.id);
  const known = own.filter((w) => isOpen(w) && w.estimate).reduce((n, w) => n + w.estimate!.high_hours, 0);
  const all = highs(own.filter(isOpen));
  const gap = m.hours_available === null || (all === null && known <= m.hours_available) ? null : Math.max(0, known - m.hours_available);
  return { ...m, gap_hours: gap, fits: gap === null || !own.length ? 'unknown' : gap > 0 ? 'no' : 'yes', items: { total: own.length, done: own.filter((w) => w.status === 'done').length, cut: own.filter((w) => w.status === 'cut').length } };
};
const reaches = (from: string, to: string): boolean => from === to || (work.find((w) => w.id === from)?.depends_on ?? []).some((id) => reaches(id, to));
function check(w: B.WorkItem) {
  if (w.status === 'ready' && !w.criteria.length) throw new Fail(422, 'criterion_needed', 'Add at least one criterion before this is ready.');
  if (w.status === 'done' && (!w.criteria.length || w.criteria.some((c) => c.state !== 'passed' || !c.evidence_id))) throw new Fail(422, 'evidence_needed', 'Every criterion needs a passed result before this is done.');
  if (w.depends_on.some((id) => reaches(id, w.id))) throw new Fail(409, 'dependency_cycle', 'These tasks would wait for each other.');
}
const shaped = (body: Body, old: B.WorkItem | null): Body => ({
  ...body,
  ...(body.criteria ? { criteria: (body.criteria as { id?: string; text: string; kind: 'test' | 'manual' }[]).map((c) => { const was = old?.criteria.find((x) => x.id === c.id); return was && was.text === c.text ? { ...was, kind: c.kind } : crit(c.id ?? uid('c'), c.text, c.kind); }) } : {}),
  ...(body.files ? { files: (body.files as { path: string }[]).map((f) => old?.files.find((x) => x.path === f.path) ?? { path: f.path, state: !repos.length ? 'not_checked' : files.some((x) => x.path === f.path) ? 'indexed' : 'missing' }) } : {}),
});
const total = (items: B.WorkItem[]) => items.reduce((n, w) => n + (w.estimate?.high_hours ?? 0), 0);
function reduce(id: string, hours: number | null): B.Reduction {
  const own = work.filter((w) => w.milestone_id === id && isOpen(w));
  const target = hours ?? find(milestones, id, 'milestone').hours_available;
  const cut: B.WorkItem[] = [];
  const left = () => own.filter((w) => !cut.includes(w));
  for (const level of [3, 2, 1]) {
    for (;;) {
      if (target !== null && total(left()) <= target) break;
      const next = left().filter((w) => w.priority === level && !left().some((o) => o.depends_on.includes(w.id))).toSorted((a, b) => (b.estimate?.high_hours ?? 0) - (a.estimate?.high_hours ?? 0))[0];
      if (!next || (target === null && level < 3)) break;
      cut.push(next);
    }
  }
  const before = highs(own);
  return {
    cuts: cut.map((w) => ({ item_id: w.id, saves_hours: w.estimate?.high_hours ?? null, must: w.priority === 1, reason: w.priority === 1 ? 'This is a must-have. Without it the time still does not fit.' : w.priority === 3 ? 'Lowest priority, and nothing that stays needs it' : 'Nothing that stays needs it' })),
    keeps: left().map((w) => ({ item_id: w.id, reason: left().some((o) => o.depends_on.includes(w.id)) ? 'Other tasks that stay need it' : w.priority === 1 ? 'Must-have' : 'It fits the time' })), hours_before: before, hours_after: highs(left()),
  };
}
const TRUST: Record<B.Trust, string> = { owner: 'on your device', app: 'in your app', outside: 'outside your control' };
function architecture(id: string): B.Architecture {
  const a = architectures[id] ?? { version: 1, nodes: [], edges: [] };
  const name = (n: string) => a.nodes.find((x) => x.id === n)?.name ?? '?';
  return {
    ...a,
    text: a.nodes.map((n) => [`${n.name} (${n.kind}, ${TRUST[n.trust]}). ${n.purpose || 'No purpose written yet'}.`, `Data: ${n.data_contract || 'not described'}.`, ...a.edges.filter((e) => e.from === n.id).map((e) => `${e.direction === 'both' ? 'Exchanges with' : 'Sends to'} ${name(e.to)}: ${e.data || 'data not described'}${e.label ? ` (${e.label})` : ''}.`)].join('\n')).join('\n\n'),
    warnings: [
      ...a.edges.filter((e) => !e.data && a.nodes.find((n) => n.id === e.from)?.trust !== a.nodes.find((n) => n.id === e.to)?.trust).map((e) => `${name(e.from)} to ${name(e.to)} crosses a trust boundary, and what it carries is not written down.`),
      ...a.nodes.filter((n) => !a.edges.some((e) => e.from === n.id || e.to === n.id)).map((n) => `${n.name} is not connected to anything.`),
    ],
  };
}
/** As the backend: every task that is not cut counts, all of the product when no milestone is named. The checklist stays as it was once shipped. */
function release(stored: Rel): B.Release {
  const r = omit(stored, 'product_id');
  if (r.shipped_on) return { ...r, ready: true, blockers: [] };
  const own = work.filter((w) => w.product_id === stored.product_id && (!r.milestone_id || w.milestone_id === r.milestone_id) && w.status !== 'cut');
  const checklist: B.Check[] = [...r.checklist, ...own.flatMap((w) => w.criteria.map((c): B.Check => ({ id: c.id, text: c.text, state: c.state === 'passed' ? 'ok' : c.state === 'failed' ? 'not_ok' : 'open', source: 'evidence', ref: c.evidence_id })))];
  const blockers = [...new Set([
    own.length ? '' : 'No work with acceptance evidence is included.',
    ...own.flatMap((w) => [w.status === 'done' ? '' : `"${w.title}" is still open.`, waits(w) ? `"${w.title}" has an unfinished dependency.` : '', w.criteria.length ? '' : `"${w.title}" needs acceptance criteria.`, w.criteria.some((c) => c.state !== 'passed') ? `"${w.title}" needs passing evidence.` : '']),
    r.checklist.some((c) => c.state !== 'ok') ? 'Resolve open or failed checklist items.' : '',
  ])].filter(Boolean);
  return { ...r, checklist, blockers, ready: !blockers.length };
}
const list = (title: string, lines: string[]) => (lines.length ? `## ${title}\n${lines.map((l) => `- ${l}`).join('\n')}\n` : '');
function prompt(w: B.WorkItem): B.Prompt {
  const repo = repos.find((r) => r.product_id === w.product_id);
  const b = briefs[w.product_id];
  const accepted = adrs.filter((a) => a.product_id === w.product_id && a.status === 'accepted');
  return {
    commit: repo?.head ?? null, files: w.files.map((f) => ({ ...f, sha256: files.find((x) => x.path === f.path)?.sha256 ?? null })),
    warnings: [...w.files.filter((f) => f.state === 'missing').map((f) => `${f.path} was not found in the repository.`), ...w.files.filter((f) => f.state === 'changed').map((f) => `${f.path} changed after the last scan.`), ...(w.criteria.length ? [] : ['There are no criteria, so nobody can tell when this is done.']), ...(repo ? [] : ['No repository is linked, so no file was checked.'])],
    markdown: [`# ${w.title}\n`, `## Goal\n${w.detail || w.title}\n`, b?.problem ? `## Context\n${b.problem}\n` : '', list('Files', w.files.map((f) => `\`${f.path}\`${f.state === 'missing' ? ' (not found: do not assume its content)' : f.state === 'changed' ? ' (changed after the last scan: read it first)' : ''}`)), list('Not part of this', b?.non_goals ?? []), list('Decisions that hold', accepted.map((a) => `${a.title}: ${a.choice}`)), list('Done when', w.criteria.map((c) => c.text)), '## Do not\n- Commit, push or deploy\n- Install packages without asking\n- Read secret files\n'].filter(Boolean).join('\n'),
  };
}
const SUGGESTED: Record<B.Part, { after: Body; reason: string }[]> = {
  brief: [{ after: { field: 'measure', value: 'I find five random books in under ten seconds each' }, reason: 'The brief has no measure yet' }, { after: { field: 'later', value: ['Share a shelf with a friend'] }, reason: 'Reading statistics is also under Not doing' }, { after: { field: 'non_goals', value: ['A social network'] }, reason: 'Would allow statistics later. This field is locked' }],
  slices: [{ after: { title: 'Lend one book', outcome: 'One borrower is recorded and cleared', stop_condition: 'Stop after one evening', kind: 'slice' }, reason: 'It tests the second need without the rest' }],
  architecture: [{ after: { node: { name: 'Export file', kind: 'store', purpose: 'A copy you can keep', data_contract: 'books.json', trust: 'owner' } }, reason: 'There is no way to get the list out yet' }],
  alternatives: [{ after: { option: 'reuse', text: 'A spreadsheet with an offline copy covers adding and searching, but not barcodes.' }, reason: 'It costs one hour instead of about 20' }],
};
const before = new Map<string, Stored>();
function applySuggestion(s: B.Suggestion, after: Body) {
  const { field, value } = after as { field: B.BriefField; value: never };
  if (s.part === 'brief') { const b = briefs[s.product_id]!; if (b.locked.includes(field)) throw new Fail(409, 'locked', 'This field is locked. Unlock it first.'); if (!same(before.get(s.id)?.[field], b[field])) throw new Fail(409, 'text_changed', 'You changed this field after the suggestion was made. Ask again.'); writeBrief(s.product_id, { [field]: value }); }
  if (s.part === 'slices') milestones.push(mile(uid('mile'), '', 'slice', { ...after, product_id: s.product_id }));
  if (s.part === 'architecture') { const a = (architectures[s.product_id] ??= { version: 1, nodes: [], edges: [] }); a.nodes.push({ id: crypto.randomUUID(), x: 32, y: 440, ...(after.node as object) } as B.ArchNode); a.version++; }
  if (s.part === 'alternatives') writeBrief(s.product_id, { decision: after.option, decision_reason: after.text });
}
const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);
function writeBrief(id: string, body: Body) {
  const b = briefs[id]!;
  const changed = Object.keys(emptyBrief()).filter((k) => k in body && !same(body[k], b[k as B.BriefField])) as B.BriefField[];
  if (body.version !== undefined && body.version !== b.version) throw new Fail(409, 'version_conflict', 'This was changed somewhere else. Reload it and try again.');
  if (changed.some((f) => b.locked.includes(f))) throw new Fail(409, 'locked', 'This field is locked. Unlock it first.');
  const noted = body.locked && !same(body.locked, b.locked) ? [...changed, 'locked' as const] : changed;
  bump(b, { ...Object.fromEntries(changed.map((f) => [f, body[f]])), ...(body.locked ? { locked: body.locked } : {}) });
  if (noted.length) b.versions = [{ number: (b.versions[0]?.number ?? 0) + 1, created_at: now(), changed: noted }, ...b.versions];
  return brief(b);
}
const own = <R extends { product_id: string }>(list: R[], search: URLSearchParams) => list.filter((x) => !search.get('product_id') || x.product_id === search.get('product_id'));

/** The summary the backend writes: approved fields only, never paths, code, output or the notes of a task. */
function share(kind: 'work_item' | 'release', record: { name: string; product_id: string; milestone_id: string | null }, tasks: B.WorkItem[], state: string, ready: boolean, body: Body) {
  if (!ready && (body.to === 'signal' || body.to === 'vector')) throw new Fail(409, 'not_shipped', 'Only a shipped release can go to Signal or Vector.');
  const product = find(products, record.product_id, 'product');
  const milestone = milestones.find((m) => m.id === record.milestone_id);
  const note = String(body.note ?? '');
  const content = [
    `Product — ${product.name}`, `Outcome — ${product.outcome ?? 'Unspecified'}`, state, ...(milestone ? [`Milestone — ${milestone.title}`] : []),
    ...tasks.flatMap((w) => [`\n${w.title} — ${w.criteria.filter((c) => c.state === 'passed').length} of ${w.criteria.length} acceptance criteria passed according to owner evidence.`, ...w.criteria.map((c) => `- ${c.state}: ${c.text}`)]),
    ...adrs.filter((a) => a.product_id === product.id && a.status === 'accepted').map((a) => `\nDecision — ${a.title}\nChoice — ${a.choice ?? 'Unspecified'}\nReason — ${a.reason || 'Unspecified'}`),
    ...(note ? [`\nOwner note — ${note}`] : []),
  ].join('\n');
  const title = `${product.name} — ${record.name}`;
  const artifact: T.Artifact = { id: uid('art'), agent: 'foundry', kind, title, mime: 'text/markdown', size: new TextEncoder().encode(content).length, sha256: fakeHash(content), is_demo: true, created_at: now(), run_id: null };
  core.artifacts.unshift(artifact); core.contents[artifact.id] = content;
  return core.askToShare({ from: 'foundry', to: body.to as T.AgentSlug, title, note, intent: title, expected_output: 'Review the recorded outcome and identify any follow-up questions.', artifact_ids: [artifact.id] });
}

export const hits = (): T.SearchHit[] => [
  ...products.map((p) => ({ kind: 'product', id: p.id, title: p.name, snippet: p.outcome ?? '', agent: 'foundry' as const, href: `/foundry/brief?product=${p.id}` })),
  ...work.map((w) => ({ kind: 'work_item', id: w.id, title: w.title, snippet: w.detail, agent: 'foundry' as const, href: `/foundry/work/${w.id}` })),
  ...adrs.map((a) => ({ kind: 'adr', id: a.id, title: a.title, snippet: a.choice ?? '', agent: 'foundry' as const, href: `/foundry/decisions/${a.id}` })),
];
const handled = new Map<string, string>();
export function register(route: On) {
  route('POST', '/build/inbox/:id/done', ({ params }) => {
    const { id } = find(core.handoffs.filter((h) => h.to === 'foundry' && ['accepted', 'completed'].includes(h.status)), params[0], 'handoff');
    if (!handled.has(id)) handled.set(id, new Date().toISOString());
    return { handoff_id: id, handled_at: handled.get(id), product_id: null, work_item_id: null };
  });
  route('GET', '/build/inbox', () => page(core.handoffs.filter((h) => h.to === 'foundry' && !handled.has(h.id) && ['accepted', 'completed'].includes(h.status)).map((h): B.InboxItem => ({ handoff_id: h.id, from: h.from, note: h.note, artifacts: core.artifacts.filter((a) => h.artifact_ids.includes(a.id)) }))));
  route('GET', '/build/products', () => page(products.map(product)));
  route('POST', '/build/products', ({ body }) => { const p = { id: uid('prod'), version: 1, name: '', outcome: null, status: 'idea', is_demo: false, ...body } as Base; products.unshift(p); briefs[p.id] = { ...emptyBrief(), version: 1, locked: [], versions: [] }; return product(p); });
  route('GET', '/build/products/:id', ({ params }) => product(find(products, params[0], 'product')));
  route('PATCH', '/build/products/:id', ({ params, body }) => product(bump(find(products, params[0], 'product'), body)));
  route('GET', '/build/products/:id/brief', ({ params }) => { find(products, params[0], 'product'); return brief(briefs[params[0]!]!); });
  route('PUT', '/build/products/:id/brief', ({ params, body }) => writeBrief(params[0]!, body));
  route('GET', '/build/products/:id/suggestions', ({ params }) => page(suggestions.filter((s) => s.product_id === params[0])));
  route('POST', '/build/products/:id/suggest', ({ params, body }) => {
    const part = body.part as B.Part;
    const s: B.Suggestion = { id: uid('sug'), product_id: params[0]!, part, status: 'generating', provider: 'mock', model: 'mock', dropped: 0, reason: null, is_mock: true, items: [], created_at: now() };
    const was = part === 'brief' ? structuredClone(briefs[s.product_id]!) : null;
    if (was) before.set(s.id, was);
    suggestions.unshift(s);
    setTimeout(() => Object.assign(s, { status: 'ready', items: SUGGESTED[part].map((x) => ({ id: uid('sgi'), ...x, decision: null })) }), 500);
    return { suggestion: s, run: core.run(uid('run'), 'foundry', 'Suggest', 'running', 0) };
  });
  route('GET', '/build/suggestions/:id', ({ params }) => find(suggestions, params[0], 'suggestion'));
  route('POST', '/build/suggestions/:id/items/:item', ({ params, body }) => { const s = find(suggestions, params[0], 'suggestion'); const i = find(s.items, params[1], 'suggestion'); if (i.decision) throw new Fail(409, 'invalid_state', 'This was decided already.'); if (body.decision === 'accept') applySuggestion(s, i.after); i.decision = body.decision as 'accept'; return s; });
  route('GET', '/build/products/:id/milestones', ({ params }) => page(milestones.filter((m) => m.product_id === params[0]).map(milestone)));
  route('POST', '/build/products/:id/milestones', ({ params, body }) => { const m = mile(uid('mile'), '', 'slice', { ...body, product_id: params[0]! }); milestones.push(m); return milestone(m); });
  route('PATCH', '/build/milestones/:id', ({ params, body }) => { const old = find(milestones, params[0], 'milestone'); const open = work.filter((w) => w.milestone_id === old.id && isOpen(w)); if (body.status === 'done' && open.length) throw new Fail(422, 'items_open', `Still open: ${open.map((w) => w.title).join(', ')}.`, { ids: open.map((w) => w.id) }); const m = bump(old, body); if (body.status === 'active') for (const o of milestones) if (o !== m && o.product_id === m.product_id && o.status === 'active') Object.assign(o, { status: 'planned', version: o.version + 1 }); return milestone(m); });
  route('POST', '/build/milestones/:id/reduce', ({ params, body }) => reduce(params[0]!, (body.hours as number | undefined) ?? null));
  route('POST', '/build/milestones/:id/reduce/apply', ({ body }) => {
    const asked = body.items as { id: string; version: number }[];
    if (asked.some((a) => find(work, a.id, 'task').version !== a.version)) throw new Fail(409, 'version_conflict', 'A task changed after this proposal. Nothing was cut.');
    return { items: asked.map(({ id }) => { const w = find(work, id, 'task'); const previous_status = w.status; Object.assign(w, { status: 'cut', version: w.version + 1 }); return { id, previous_status, version: w.version }; }) } satisfies B.Applied;
  });
  route('GET', '/build/work', ({ search }) => page(own(work, search).filter((w) => !search.get('status') || w.status === search.get('status'))));
  route('POST', '/build/work', ({ body }) => { const w = item(uid('work'), null, '', 'backlog', { is_demo: false, ...shaped(body, null) }); check(w); work.push(w); return w; });
  route('GET', '/build/work/:id', ({ params }) => find(work, params[0], 'task'));
  route('PATCH', '/build/work/:id', ({ params, body }) => { const w = find(work, params[0], 'task'); const next = shaped(body, w); if (body.version === w.version) check({ ...w, ...next } as B.WorkItem); return bump(w, next); });
  route('DELETE', '/build/work/:id', ({ params }) => { const w = find(work, params[0], 'task'); const needed = work.filter((o) => o.depends_on.includes(w.id)); if (needed.length) throw new Fail(409, 'has_dependents', `Other tasks wait for this one: ${needed.map((o) => o.title).join(', ')}.`, { ids: needed.map((o) => o.id) }); if (evidence.some((e) => e.work_item_id === w.id)) throw new Fail(409, 'has_evidence', 'Keep work with attached evidence.'); work.splice(work.indexOf(w), 1); return null; });
  route('GET', '/build/work/:id/prompt', ({ params }) => prompt(find(work, params[0], 'task')));
  route('GET', '/build/evidence', ({ search }) => page(evidence.filter((e) => e.work_item_id === search.get('work_item_id'))));
  route('POST', '/build/evidence', ({ body }) => {
    const w = find(work, String(body.work_item_id), 'task');
    const e = { text: null, commit: null, url: null, ...body, id: uid('ev'), known: body.commit ? (repos.length && String(body.commit).length === 40 ? /^(4f1c2aa|9b2e41c)/.test(String(body.commit)) : null) : null, attached_at: now(), truncated: false } as B.TestEvidence;
    evidence.unshift(e);
    for (const c of w.criteria) if (e.criterion_ids.includes(c.id)) Object.assign(c, { state: e.result, evidence_id: e.id });
    if (e.result === 'failed' && w.status === 'done') w.status = 'review';
    w.version++;
    return e;
  });
  route('GET', '/build/products/:id/architecture', ({ params }) => architecture(params[0]!));
  route('PUT', '/build/products/:id/architecture', ({ params, body }) => {
    const a = (architectures[params[0]!] ??= { version: 1, nodes: [], edges: [] });
    bump(a, { version: body.version, nodes: body.nodes, edges: body.edges });
    const lost = work.filter((w) => w.product_id === params[0] && w.component_ids.some((id) => !a.nodes.some((n) => n.id === id)));
    for (const w of lost) w.component_ids = w.component_ids.filter((id) => a.nodes.some((n) => n.id === id));
    return { ...architecture(params[0]!), unlinked_tasks: lost.map((w) => w.id) };
  });
  route('GET', '/build/adrs', ({ search }) => page(own(adrs, search)));
  route('POST', '/build/adrs', ({ body }) => { const a = { context: '', options: [], choice: null, reason: '', supersedes: null, revisit_when: '', is_demo: false, ...body, id: uid('adr'), version: 1, status: 'proposed', number: Math.max(0, ...adrs.filter((x) => x.product_id === body.product_id).map((x) => x.number)) + 1 } as unknown as B.Adr; adrs.unshift(a); return a; });
  route('PATCH', '/build/adrs/:id', ({ params, body }) => {
    const a = find(adrs, params[0], 'decision');
    if (a.status !== 'proposed') throw new Fail(409, 'invalid_state', `This decision is ${a.status}. Write a new one that replaces it.`);
    if (body.status === 'accepted' && !(body.choice ?? a.choice)) throw new Fail(422, 'validation_error', 'Choose an option first.');
    if (body.status === 'accepted' && !(body.reason ?? a.reason)) throw new Fail(422, 'validation_error', 'Write the reason first.');
    bump(a, body);
    const old = body.status === 'accepted' ? adrs.find((x) => x.id === a.supersedes) : undefined;
    if (old) Object.assign(old, { status: 'superseded', version: old.version + 1 });
    return a;
  });
  route('GET', '/build/repos', ({ search }) => page(own(repos, search)));
  route('POST', '/build/repos', ({ body }) => {
    if (!/^\/Users\/[^/]+\/[^.]/.test(String(body.path))) throw new Fail(422, 'path_refused', 'Choose a git repository inside your home folder. Hidden folders and the home folder itself are refused.');
    const r: B.Repo = { id: uid('repo'), product_id: String(body.product_id), path: String(body.path), head: null, branch: null, dirty: null, indexed_at: null, stale: null, files: 0, skipped: { secret: 0, ignored: 0, binary: 0, too_large: 0, outside: 0 }, languages: {}, last_error: null };
    repos.push(r);
    return r;
  });
  route('GET', '/build/repos/:id', ({ params }) => find(repos, params[0], 'repository'));
  route('POST', '/build/repos/:id/scan', ({ params }) => {
    const r = find(repos, params[0], 'repository');
    const run = core.run(uid('run'), 'foundry', 'Scan the repository', 'running', 0);
    core.runs.unshift(run);
    core.whenDone.set(run.id, () => Object.assign(r, { head: '9b2e41c7d05a95cb0bfd2977c761298d9624e4b4', branch: 'main', dirty: false, indexed_at: now(), stale: false, files: files.length, skipped: { secret: 1, ignored: 214, binary: 6, too_large: 1, outside: 0 }, languages: { TypeScript: 4, Markdown: 1 } }));
    return { repo: r, run };
  });
  route('DELETE', '/build/repos/:id', ({ params }) => { repos.splice(repos.indexOf(find(repos, params[0], 'repository')), 1); return null; });
  route('GET', '/build/repos/:id/files', ({ params, search }) => page(find(repos, params[0], 'repository').indexed_at ? files.filter((f) => f.path.toLowerCase().includes((search.get('q') ?? '').toLowerCase())).map((f) => omit(f, 'code', 'now')) : []));
  route('GET', '/build/repos/:id/file', ({ params, search }) => {
    const repo = find(repos, params[0], 'repository');
    const f = files.find((x) => x.path === search.get('path'));
    if (!f) throw new Fail(404, 'not_found', 'This file is not in the index.');
    const lines = (f.now ?? f.code).split('\n');
    const from = Math.max(1, Number(search.get('from') ?? 1));
    const to = Math.min(lines.length, Number(search.get('to') ?? lines.length));
    return { path: f.path, language: f.language, sha256: fakeHash(f.now ?? f.code), changed_since_index: Boolean(f.now && repo.stale), from, to, total_lines: lines.length, lines: lines.slice(from - 1, to).map((text, i) => ({ number: from + i, text })) } satisfies B.FileView;
  });
  route('GET', '/build/products/:id/releases', ({ params }) => page(releases.filter((r) => r.product_id === params[0]).map(release)));
  route('POST', '/build/products/:id/releases', ({ params, body }) => { const r = { id: uid('rel'), product_id: params[0]!, version: 1, name: '', milestone_id: null, shipped_on: null, checklist: [], ...body } as Rel; releases.unshift(r); return release(r); });
  route('PATCH', '/build/releases/:id', ({ params, body }) => {
    const r = find(releases, params[0], 'release');
    if (r.shipped_on) throw new Fail(409, 'invalid_state', 'This release is shipped and is not edited any more.');
    return release(bump(r, { ...body, ...(body.checklist ? { checklist: (body.checklist as B.Check[]).map((c) => ({ id: c.id ?? uid('chk'), text: c.text, state: c.state, source: 'owner', ref: null })) } : {}) }));
  });
  route('POST', '/build/releases/:id/ship', ({ params }) => { const r = find(releases, params[0], 'release'); const full = release(r); if (!full.ready) throw new Fail(409, 'not_ready', `Not ready: ${full.blockers[0]}`, { blockers: full.blockers }); return release(Object.assign(r, { checklist: full.checklist, shipped_on: day(now()), version: r.version + 1 })); });
  route('POST', '/build/work/:id/share', ({ params, body }) => { const w = find(work, params[0], 'task'); return share('work_item', { ...w, name: w.title }, [w], `Status — ${w.status}.${w.status === 'done' ? '' : ' This item is not done.'}`, false, body); });
  route('POST', '/build/releases/:id/share', ({ params, body }) => {
    const r = find(releases, params[0], 'release');
    const proven = new Set(r.checklist.filter((c) => c.source === 'evidence').map((c) => c.id));
    return share('release', r, r.shipped_on ? work.filter((w) => w.criteria.some((c) => proven.has(c.id))) : [], `Release — ${r.name}\n${r.shipped_on ? `Owner recorded shipment on ${r.shipped_on}.` : 'Shipment has not been recorded.'}`, Boolean(r.shipped_on), body);
  });
}
