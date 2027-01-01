// Synthetic SIGNAL data. The rules run on the text, so the screens behave as they will with the real server.
import type * as C from '@/api/content';
import type * as T from '@/api/types';
import { count, numbers, sentences } from '@/features/content/text';
import * as core from './core';
import { ago, type Ctx, DAY, Fail, fakeHash, find, type On, page, scenario, uid } from './util';

const fresh = scenario() === 'fresh';
const now = () => new Date().toISOString();
const local = new Intl.DateTimeFormat('sv-SE');
const dayFrom = (days: number) => local.format(new Date(Date.now() + days * DAY * 60_000));
const TEST = import.meta.env.MODE === 'test';
const versioned = <R extends { version: number }>(record: R, { version, ...body }: Record<string, unknown>): R => {
  if (version !== record.version) throw new Fail(409, 'version_conflict', 'This was changed somewhere else. Reload it and try again.');
  return Object.assign(record, body, { version: record.version + 1 });
};

// Work that other agents shared. `art-c1` waits in the inbox.
core.contents['art-c1'] = '# Batch size and the last partial batch\n\nSynthetic data. With 103 rows and a batch size of 20, the last batch has 3 rows. Its gradient had 2.6 times the variance of a full batch over 200 seeds.';
if (!fresh) core.artifacts.push({ id: 'art-c1', agent: 'forge', kind: 'learning_work', title: 'The last partial batch is noisy', mime: 'text/markdown', size: 210, sha256: fakeHash('art-c1'), is_demo: true, created_at: ago(DAY), run_id: null });
core.contents['art-c2'] = '# Saved-output replay, 48 cases\n\nSynthetic data. Version 4 improved 9 cases and regressed 2. The mean score rose from 0.71 to 0.83. One critical case failed: the edit named an employer that is not in the source.';
if (!fresh) core.artifacts.push({ id: 'art-c2', agent: 'lens', kind: 'eval_report', title: 'Saved-output replay, 48 cases', mime: 'text/markdown', size: 260, sha256: fakeHash('art-c2'), is_demo: true, created_at: ago(4 * DAY), run_id: null });
if (!fresh) core.handoffs.push({ id: 'hand-c1', from: 'forge', to: 'signal', intent: 'Use for a post', note: 'The surprise was how large the effect is for such a small batch.', expected_output: 'Idea', artifact_ids: ['art-c1'], status: 'accepted', created_at: ago(DAY), approval_id: null, parent_run_id: null, hop_count: 1 });

export const voice: C.Voice = fresh
  ? { version: 1, audience: '', topics: [], tone: [], avoid: [], prefer_words: [], never_words: [], claim_boundaries: [], posts_per_week: null, x_limit: 280, completeness: { missing: ['audience', 'topics', 'samples'] } }
  : { version: 1, audience: 'Engineers who ship models and have to defend the numbers', topics: ['Evaluation', 'PyTorch', 'Small tools'], tone: ['Plain', 'Specific', 'Says what did not work'], avoid: ['Advice without an example', 'Predictions about the field'], prefer_words: ['case', 'measured'], never_words: ['game changer', 'unlock'], claim_boundaries: ['Nothing about employers or job applications'], posts_per_week: 2, x_limit: 280, completeness: { missing: [] } };
export const samples: C.Sample[] = fresh ? [] : [
  { id: 'smp-1', title: 'Post about a failed test', text: 'My test passed for the wrong reason. Both tensors were empty, so the comparison was true. I now check the shape first.', approved: true, created_at: ago(30 * DAY), is_demo: true },
  { id: 'smp-2', title: 'Old newsletter intro', text: 'Hey everyone!! So much exciting news this week, you are going to love it.', approved: false, created_at: ago(60 * DAY), is_demo: true },
];
const source = (id: string, kind: C.Source['kind'], title: string, patch: Partial<C.Source> = {}): C.Source => ({ id, kind, title, artifact_id: null, url: null, from_agent: null, private: false, ...patch });
const idea = (id: string, title: string, note: string, days: number, patch: Partial<C.Idea> = {}): C.Idea => ({ id, version: 1, title, note, audience: null, angle: null, topic: null, privacy: 'unsure', status: 'inbox', sources: [], duplicate_of: null, created_at: ago(days * DAY), is_demo: true, ...patch });
export const ideas: C.Idea[] = fresh ? [] : [
  idea('ide-1', 'The average went up and the release was still wrong', 'The mean score improved. Two cases got worse, and one of them invented an employer. The average hid exactly the case that mattered.', 3, { audience: 'People who approve model changes', angle: 'Show the one case, then the average', topic: 'Evaluation', privacy: 'ok_to_publish', status: 'drafting', sources: [source('src-1', 'artifact', 'Saved-output replay, 48 cases', { artifact_id: 'art-c2', from_agent: 'lens' })] }),
  idea('ide-2', 'keepdim is a promise about shape', 'Centring columns worked on a square matrix and failed on the real one. The bug was there all along.', 2, { topic: 'PyTorch', status: 'drafting', sources: [source('src-2', 'artifact', 'Centre the columns, unaided pass', { artifact_id: 'art-2', from_agent: 'forge', private: true })] }),
  idea('ide-3', 'I deleted half of my notes app', 'It did too much. What stayed is a list and a search box.', 9, { topic: 'Small tools', privacy: 'ok_to_publish', status: 'drafting', sources: [source('src-3', 'note', 'Own note')] }),
  idea('ide-4', 'A test that could not fail', 'Both tensors were empty.', 31, { topic: 'PyTorch', privacy: 'ok_to_publish', status: 'used' }),
];

// Rules
const SECRET = /\b(?:sk|pk)[-_][\w-]{16,}|\bgh[opsur]_\w{20,}/g;
const CONTACT = /[\w.+-]+@[\w-]+\.[\w.-]+\w/g;
const PATH = /\/(?:Users|home)\/[^\s"']+/g;
const HYPE = /\b(?:revolutionary|mind-blowing|insane|10x|breakthrough)\b/gi;
const split = (text: string) => sentences(text).map((s) => s.segment.trim()).filter(Boolean);
const claimKind = (s: string): C.ClaimKind | null => (/\d/.test(s) ? 'measured' : /\b(?:first|only|never|always|best|better|worse|faster|most)\b/i.test(s) ? 'unsorted' : /\bI\b.*\b(?:built|deleted|ran|wrote|shipped|tested|fixed|found|changed)\b/.test(s) ? 'experience' : null);
const points = (text: string, at: number) => Array.from(text.slice(0, at)).length;
type Stored = C.Draft & { asked: Set<string>; history: Map<number, { text: string; alt_text: string | null }[]> };
const hash = (d: Pick<C.Draft, 'format' | 'blocks'>) => fakeHash(JSON.stringify([d.format, d.blocks.map((b) => [b.text, b.alt_text])]));
const ideaOf = (d: C.Draft) => ideas.find((i) => i.id === d.idea_id);
function mismatch(c: Pick<C.Claim, 'text' | 'source'>): string[] {
  const text = c.source?.artifact_id ? core.contents[c.source.artifact_id] : undefined;
  if (text === undefined) return [];
  const known = new Set(numbers(text));
  return numbers(c.text).filter((n) => !known.has(n));
}
/** Everything that follows from the text: counts, claims, flags, the hash and the reasons. */
function settle(d: Stored): Stored {
  const resolved = new Set(d.flags.filter((f) => f.resolved).map((f) => `${f.kind} ${f.label} ${f.block_id}`));
  const flags: C.Flag[] = []; const claims: C.Claim[] = []; const unlisted: C.Unlisted[] = [];
  const raise = (kind: C.FlagKind, block: C.Block | null, label: string, start: number | null = null, end: number | null = null) => {
    const blocking = kind === 'secret' || kind === 'private_source' || kind === 'over_limit';
    flags.push({ id: `flg-${fakeHash(`${d.id}${kind}${block?.id}${start}`).slice(0, 10)}`, kind, block_id: block?.id ?? null, start, end, label, blocking, resolved: !blocking && resolved.has(`${kind} ${label} ${block?.id ?? null}`) });
  };
  for (const b of d.blocks) {
    b.count = count(b.text, d.format, voice.x_limit);
    const all = (kind: C.FlagKind, pattern: RegExp, label: (hit: string) => string) => { for (const m of b.text.matchAll(pattern)) raise(kind, b, label(m[0]), points(b.text, m.index), points(b.text, m.index + m[0].length)); };
    all('secret', SECRET, () => 'Service key'); all('contact', CONTACT, () => 'Email address'); all('private_path', PATH, () => 'Folder on this computer'); all('hype', HYPE, (hit) => `“${hit}” sounds like hype`);
    for (const word of voice.never_words) all('never_word', new RegExp(`\\b${word}\\w*`, 'gi'), () => `You never use “${word}”`);
    if (b.count.over) raise('over_limit', b, `${b.count.used - b.count.limit!} over the limit of ${b.count.limit}`);
    if (b.alt_text !== null && !b.alt_text.trim()) raise('missing_alt', b, 'The image has no description');
    const old = d.claims.filter((c) => c.block_id === b.id);
    const found = split(b.text).flatMap((text) => { const kind = claimKind(text) ?? (d.asked.has(text) ? 'unsorted' as const : null); return kind ? [{ text, kind }] : []; });
    for (const s of sentences(b.text)) { const t = s.segment.trim(); if (!t || found.some((f) => f.text === t)) continue; const at = points(b.text, s.index + s.segment.indexOf(t)); unlisted.push({ block_id: b.id, start: at, end: at + Array.from(t).length }); }
    const lost = old.filter((c) => !found.some((f) => f.text === c.text));
    for (const f of found) {
      const same = old.find((c) => c.text === f.text); const was = same ? undefined : lost.shift();
      const c: C.Claim = same ?? (was ? { ...was, text: f.text, status: 'stale' } : { id: uid('clm'), block_id: b.id, text: f.text, kind: f.kind, status: 'open', source: null, mismatch: [] });
      claims.push({ ...c, mismatch: mismatch(c) });
    }
  }
  const work = ideaOf(d)?.sources.find((s) => s.private);
  if (work) raise('private_source', null, `“${work.title}” is still marked private`);
  const privacy = ideaOf(d)?.privacy ?? d.privacy;
  const waiting = claims.filter((c) => c.status === 'open' || c.status === 'stale');
  const blockers: C.Blocker[] = [
    ...(d.blocks.some((b) => b.text.trim()) ? [] : [{ kind: 'empty' as const, text: 'There is no text yet', id: null }]),
    ...waiting.map((c) => ({ kind: 'claim' as const, text: `${c.status === 'stale' ? 'Changed, so check it again' : 'Not confirmed'}: ${c.text}`, id: c.id })),
    ...flags.filter((f) => f.blocking && !f.resolved).map((f) => ({ kind: 'flag' as const, text: f.label, id: f.id })),
    ...(privacy === 'ok_to_publish' ? [] : [{ kind: 'privacy' as const, text: 'You have not said that this may be public', id: null }]),
  ];
  const content_sha256 = hash(d);
  const holds = d.ready_sha256 === content_sha256 && !blockers.length;
  return Object.assign(d, { flags, claims, unlisted, blockers, content_sha256, privacy, ready_sha256: holds || d.status === 'published' ? d.ready_sha256 : null, status: d.status === 'ready' && !holds ? 'editing' : d.status, title: ideaOf(d)?.title ?? (d.blocks[0]?.text.split('\n')[0]!.slice(0, 80) || 'Untitled') });
}
function snapshot(d: Stored, reason: string) {
  const number = (d.versions[0]?.number ?? 0) + 1;
  d.history.set(number, d.blocks.map(({ text, alt_text }) => ({ text, alt_text })));
  d.versions.unshift({ number, created_at: now(), reason, sha256: d.content_sha256 });
  d.updated_at = now();
}
function make(id: string, format: C.Format, texts: string[], patch: Partial<C.Draft> = {}): Stored {
  const d: Stored = { id, version: 1, idea_id: null, title: '', format, status: 'editing', privacy: 'unsure', hooks: [], chosen_hook_id: null, blocks: texts.map((text, i) => ({ id: `${id}-b${i + 1}`, text, alt_text: null, count: count(text, format, voice.x_limit) })), claims: [], unlisted: [], asked: new Set(), flags: [], blockers: [], content_sha256: '', ready_sha256: null, versions: [], provider: null, model: null, is_mock: false, is_demo: false, run_id: null, created_at: now(), updated_at: now(), history: new Map(), ...patch };
  settle(d); snapshot(d, 'First version'); Object.assign(d, patch.updated_at ? { updated_at: patch.updated_at } : {}); return d;
}
const mock = { provider: 'mock', model: 'mock-1', is_mock: true };
const HOOKS: C.Hook[] = [
  { id: 'hok-1', kind: 'result', text: 'Version 4 scored higher on average and I did not ship it.' },
  { id: 'hok-2', kind: 'question', text: 'Would you approve a model change that improves 9 cases and breaks 2?' },
  { id: 'hok-3', kind: 'observation', text: 'An average can go up because of the cases nobody worries about.' },
];
const confirmAll = (d: Stored) => { for (const c of d.claims) Object.assign(c, { status: 'confirmed', source: { artifact_id: null, url: null, note: 'I did this myself' } }); return settle(d); };
const approve = (d: Stored, status: 'ready' | 'published') => { confirmAll(d); d.ready_sha256 = d.content_sha256; d.status = status; return settle(d); };
export const drafts: Stored[] = fresh ? [] : [
  make('drf-s1', 'thread', [
    `${HOOKS[0]!.text}\n\nThe mean went from 0.71 to 0.83 on 48 saved cases.`,
    'Then I looked at the cases one by one. 12 got better and 2 got worse. One of the 2 invented an employer that was never in the résumé.',
    'So the rule is now simple. Some cases are never allowed to fail, whatever the average says. I wrote them down before the next run.',
  ], { idea_id: 'ide-1', hooks: HOOKS, chosen_hook_id: 'hok-1', ...mock, updated_at: ago(40) }),
  approve(make('drf-s2', 'post', ['I deleted half of my notes app. What stayed is a list and a search box.\n\nI have not missed anything yet, and that is the part I find hard to explain.'], { idea_id: 'ide-3', updated_at: ago(DAY) }), 'ready'),
  make('drf-s3', 'linkedin', ['A matrix that happens to be square hides shape bugs.\n\nI centred the columns of a 3 by 3 input and everything passed. On 3 by 5 it failed at once. The mistake was there from the start: I had dropped the dimension that the subtraction needed.'], { idea_id: 'ide-2', updated_at: ago(2 * DAY) }),
  approve(make('drf-s4', 'post', ['My test passed for the wrong reason. Both tensors were empty.'], { idea_id: 'ide-4', updated_at: ago(30 * DAY) }), 'published'),
];
if (!fresh) Object.assign(drafts[0]!.claims.find((c) => c.text.startsWith('The mean'))!, { status: 'confirmed', source: { artifact_id: 'art-c2', url: null, note: null } } satisfies Partial<C.Claim>);
for (const d of drafts) { settle(d); d.is_demo = true; }
const visible = ({ history: _history, asked: _asked, ...d }: Stored): C.Draft => structuredClone(d);
const summary = (d: Stored): C.DraftSummary => ({ id: d.id, version: d.version, title: d.title, idea_id: d.idea_id, format: d.format, status: d.status, ready_sha256: d.ready_sha256, is_mock: d.is_mock, is_demo: d.is_demo, updated_at: d.updated_at, blocks: d.blocks.length, open_claims: d.claims.filter((c) => c.status === 'open' || c.status === 'stale').length, blocking_flags: d.flags.filter((f) => f.blocking && !f.resolved).length });

const TITLES: [string, C.Format, string, number, (number | null)[]][] = [
  ['My test passed for the wrong reason', 'post', 'PyTorch', 29, [1840, 31, 6, 4, 12]], ['How I read a confusion matrix', 'thread', 'Evaluation', 26, [3120, 74, 15, 22, 41]], ['A script of 40 lines replaced a service', 'post', 'Small tools', 23, [960, 11, 2, 1, 5]],
  ['Detach and no_grad are different questions', 'thread', 'PyTorch', 19, [2450, 66, 9, 17, 38]], ['I logged every prompt for a week', 'post', 'Evaluation', 15, [1310, 19, 7, 2, null]], ['What a holdout set is for', 'thread', 'Evaluation', 12, [2890, 58, 21, 13, 30]],
  ['The bug was in the plot', 'post', 'Small tools', 8, [1120, 24, 5, 3, 9]], ['Seeds do not make a result true', 'post', 'Evaluation', 5, [2060, 47, 11, 9, 16]], ['Small batches, large noise', 'post', 'PyTorch', 1, []],
];
export const publications: C.Publication[] = fresh ? [] : TITLES.map(([title, format, topic, days], i) => ({ id: `pub-${i + 1}`, draft_id: i === 0 ? 'drf-s4' : null, title, platform: 'x', post_id: String(1900000000000000000n + BigInt(i)), url: `https://x.com/example/status/${1900000000000000000n + BigInt(i)}`, published_on: dayFrom(-days), text_changed: i === 3, approved_sha256: i === 0 ? drafts[3]!.ready_sha256 : null, format, topic, created_at: ago(days * DAY), is_demo: true }));
const snap = (publication_id: string, measured_on: string, v: (number | null)[], from: C.Snapshot['source'] = 'csv'): C.Saved => ({ id: `num-${publication_id}-${measured_on}`, publication_id, measured_on, impressions: v[0] ?? null, likes: v[1] ?? null, replies: v[2] ?? null, reposts: v[3] ?? null, clicks: v[4] ?? null, source: from });
export const snapshots: C.Saved[] = fresh ? [] : TITLES.flatMap(([, , , , v], i) => (v.length ? [snap(`pub-${i + 1}`, dayFrom(-2), v)] : []));
export const slots: C.Slot[] = [];
const slotOf = (id: string, date: string, patch: Partial<C.Slot>): C.Slot => {
  const d = drafts.find((x) => x.id === patch.draft_id); const i = ideas.find((x) => x.id === patch.idea_id);
  return { id, version: 1, date, draft_id: null, idea_id: null, note: '', ...patch, title: d?.title ?? i?.title ?? null, state: d ? (d.status === 'generating' || d.status === 'failed' ? 'editing' : d.status) : i ? 'idea' : 'note' };
};
if (!fresh) slots.push(slotOf('slt-1', dayFrom(1), { draft_id: 'drf-s2' }), slotOf('slt-2', dayFrom(4), { draft_id: 'drf-s1' }), slotOf('slt-3', dayFrom(9), { idea_id: 'ide-2' }), slotOf('slt-4', dayFrom(12), { note: 'Something about seeds' }));
export const experiments: C.Experiment[] = fresh ? [] : [{ id: 'exp-1', version: 1, hypothesis: 'A concrete case in the first line gets more replies than a general statement', one_change: 'The first line', measure: 'Replies per impression', needed_posts: 10, status: 'running', is_demo: true, result_note: '', created_at: ago(10 * DAY) }];
export const proposals: C.Proposal[] = [];

const median = (list: number[]) => { const s = list.toSorted((a, b) => a - b); const m = s.length / 2; return s.length ? (Number.isInteger(m) ? (s[m - 1]! + s[m]!) / 2 : s[Math.floor(m)]!) : null; };
function engagement(s: C.Snapshot | null): C.Engagement {
  const parts = s ? [s.likes, s.replies, s.reposts, s.clicks] : [null];
  const numerator = parts.includes(null) ? null : parts.reduce<number>((a, b) => a + b!, 0);
  return { numerator, denominator: s?.impressions ?? null, value: numerator === null || !s?.impressions ? null : numerator / s.impressions };
}
function rewrite(action: C.EditAction, text: string, d: Stored): string {
  const from = ideaOf(d)?.sources.find((s) => s.artifact_id);
  if (action === 'evidence') return `${text.replace(/[.!?]$/, '')}, as measured in “${from?.title ?? 'my own note'}”.`;
  if (action === 'shorten') return text.replace('Then I looked at the cases one by one.', 'Then I read every case.').replace('So the rule is now simple.', 'The rule is simple.').replaceAll(/\b(?:now|really|very|just|simply|at once|from the start) ?/g, '').replace(/,[^,]*([.!?])$/, '$1').trim();
  return text.replace('12 got better and 2 got worse.', '9 of 48 got better and 2 got worse.').replace('Some cases', 'Critical cases').replace('one by one', 'one by one, all 48 of them').replace(/\ba lot\b/g, 'in 9 of 48 cases');
}
const twin = (title: string) => ideas.find((i) => i.title.toLowerCase().replaceAll(/\W+/g, ' ').trim() === title.toLowerCase().replaceAll(/\W+/g, ' ').trim());
const sourcesFrom = (list: C.SourceInput[] = [], old: C.Source[] = []) => list.map((s): C.Source => {
  const artifact = s.artifact_id ? find(core.artifacts, s.artifact_id, 'artifact') : null; const was = old.find((o) => o.id === s.id);
  return { id: s.id ?? uid('src'), kind: s.kind, title: s.title, artifact_id: s.artifact_id ?? null, url: s.url ?? null, from_agent: artifact?.agent ?? null, private: s.private ?? was?.private ?? Boolean(artifact && artifact.agent !== 'signal') };
});
const later = (fn: () => void, ms: number) => setTimeout(fn, TEST ? 20 : ms);
const editable = (d: Stored) => { if (d.status === 'published') throw new Fail(409, 'invalid_state', 'This draft was published. Start a new one to change the text.'); if (d.status === 'generating') throw new Fail(409, 'invalid_state', 'The draft is still being written.'); return d; };
const checkVersion = (d: Stored, body: Ctx['body']) => { if (body.version !== d.version) throw new Fail(409, 'version_conflict', 'This was changed somewhere else. Reload it and try again.'); };
function saved(d: Stored, blocks: { id?: string; text: string; alt_text?: string | null }[], reason: string) {
  const before = new Map(d.blocks.map((b) => [b.id, b.text]));
  d.blocks = blocks.map((b) => ({ id: b.id && before.has(b.id) ? b.id : uid('blk'), text: b.text, alt_text: b.alt_text ?? null, count: count(b.text, d.format, voice.x_limit) }));
  for (const p of proposals) if (p.draft_id === d.id && p.status === 'open' && before.get(p.block_id) !== d.blocks.find((b) => b.id === p.block_id)?.text) p.status = 'stale';
  settle(d); d.version += 1; snapshot(d, reason); return visible(d);
}

export const hits = (): T.SearchHit[] => [
  ...ideas.map((i) => ({ kind: 'idea', id: i.id, title: i.title, snippet: i.note, agent: 'signal' as const, href: `/signal/ideas/${i.id}` })),
  ...drafts.map((d) => ({ kind: 'content_draft', id: d.id, title: d.title, snippet: d.blocks[0]?.text ?? '', agent: 'signal' as const, href: `/signal/studio/${d.id}` })),
];
export function register(on: On) {
  on('GET', '/content/voice', () => voice);
  on('PUT', '/content/voice', ({ body }) => { versioned(voice, body); voice.completeness.missing = [...(voice.audience ? [] : ['audience']), ...(voice.topics.length ? [] : ['topics']), ...(samples.some((s) => s.approved) ? [] : ['samples'])]; for (const d of drafts) { settle(d); d.is_demo = true; } return voice; });
  on('GET', '/content/samples', () => ({ ...page(samples), conflicts: samples.length > 1 ? [{ setting: 'tone', text: 'One sample is plain and one uses exclamation marks. The voice profile wins: plain.', sample_ids: ['smp-1', 'smp-2'] }] : [] }));
  on('POST', '/content/samples', ({ body }) => { const s = { id: uid('smp'), created_at: now(), is_demo: false, ...body } as C.Sample; samples.unshift(s); voice.completeness.missing = voice.completeness.missing.filter((m) => m !== 'samples' || !s.approved); return s; });
  on('PATCH', '/content/samples/:id', ({ params, body }) => Object.assign(find(samples, params[0], 'sample'), body));
  on('DELETE', '/content/samples/:id', ({ params }) => { samples.splice(samples.indexOf(find(samples, params[0], 'sample')), 1); return null; });

  on('GET', '/content/ideas', ({ search }) => { const text = (search.get('q') ?? '').toLowerCase(); return page(ideas.filter((i) => (!search.get('status') || i.status === search.get('status')) && `${i.title} ${i.note}`.toLowerCase().includes(text))); });
  on('POST', '/content/ideas', ({ body }) => {
    const input = body as unknown as C.IdeaInput & { allow_similar?: boolean };
    const same = ideas.find((i) => i.sources.some((s) => s.artifact_id && input.sources?.some((x) => x.artifact_id === s.artifact_id))); if (same) return same;
    const like = twin(input.title); if (like && !input.allow_similar) throw new Fail(409, 'similar', 'An idea with almost the same title exists.', { id: like.id });
    const i = { ...idea(uid('ide'), input.title, input.note, 0), audience: input.audience ?? null, angle: input.angle ?? null, topic: input.topic ?? null, sources: sourcesFrom(input.sources), duplicate_of: like?.id ?? null, created_at: now(), is_demo: false };
    ideas.unshift(i);
    for (const h of core.handoffs) if (h.to === 'signal' && h.status === 'accepted' && h.artifact_ids.every((a) => ideas.some((x) => x.sources.some((s) => s.artifact_id === a)))) h.status = 'completed';
    return i;
  });
  on('GET', '/content/ideas/:id', ({ params }) => find(ideas, params[0], 'idea'));
  on('PATCH', '/content/ideas/:id', ({ params, body }) => { const i = find(ideas, params[0], 'idea'); versioned(i, { ...body, ...(body.sources ? { sources: sourcesFrom(body.sources as C.SourceInput[], i.sources) } : {}) }); for (const d of drafts) if (d.idea_id === i.id) settle(d); return i; });
  on('DELETE', '/content/ideas/:id', ({ params }) => { const i = find(ideas, params[0], 'idea'); if (drafts.some((d) => d.idea_id === i.id)) throw new Fail(409, 'invalid_state', 'This idea has a draft. Delete the draft first, or drop the idea.'); ideas.splice(ideas.indexOf(i), 1); return null; });
  on('GET', '/content/inbox', () => ({ items: core.handoffs.filter((h) => h.to === 'signal' && h.status === 'accepted').map((h): C.InboxItem => ({ handoff_id: h.id, from: h.from, note: h.note, artifacts: core.artifacts.filter((a) => h.artifact_ids.includes(a.id)) })) }));

  on('POST', '/content/ideas/:id/drafts', ({ params, body }) => {
    const i = find(ideas, params[0], 'idea'); const format = body.format as C.Format;
    const run = core.run(uid('run'), 'signal', `Draft: ${i.title}`, 'running', 0, { kind: 'content_draft' }); core.runs.unshift(run);
    const d = make(uid('drf'), format, [], { idea_id: i.id, status: 'generating', run_id: run.id, ...mock }); d.versions = []; drafts.unshift(d); i.status = 'drafting';
    later(() => {
      const hook = `${i.title}.`; const text = i.note || i.title;
      const texts = format === 'thread' ? [hook, ...split(text)] : [`${hook}\n\n${text}`];
      Object.assign(d, { status: 'editing', hooks: [{ id: uid('hok'), kind: 'observation', text: hook }], blocks: texts.map((t) => ({ id: uid('blk'), text: t, alt_text: null, count: count(t, format, voice.x_limit) })) });
      d.chosen_hook_id = d.hooks[0]!.id; settle(d); d.version += 1; snapshot(d, 'Written by the mock model'); Object.assign(run, { status: 'succeeded', finished_at: now(), duration_ms: 900 });
    }, 1200);
    return { draft: visible(d), run };
  });
  on('GET', '/content/drafts', () => page(drafts.toSorted((a, b) => b.updated_at.localeCompare(a.updated_at)).map(summary)));
  on('POST', '/content/drafts', ({ body }) => { const d = make(uid('drf'), body.format as C.Format, (body.blocks as { text: string }[]).map((b) => b.text), { idea_id: (body.idea_id as string | undefined) ?? null }); const i = ideaOf(d); if (i) i.status = 'drafting'; drafts.unshift(d); return visible(d); });
  on('GET', '/content/drafts/:id', ({ params }) => visible(find(drafts, params[0], 'draft')));
  on('DELETE', '/content/drafts/:id', ({ params }) => { const d = find(drafts, params[0], 'draft'); if (d.status === 'published') throw new Fail(409, 'invalid_state', 'A published draft stays in the archive.'); drafts.splice(drafts.indexOf(d), 1); return null; });
  on('PATCH', '/content/drafts/:id', ({ params, body }) => {
    const d = editable(find(drafts, params[0], 'draft')); checkVersion(d, body);
    if (body.privacy) { if (d.idea_id) throw new Fail(409, 'invalid_state', 'The idea decides this.'); d.privacy = body.privacy as C.Privacy; settle(d); d.version += 1; return visible(d); }
    const hook = find(d.hooks, String(body.chosen_hook_id), 'opening'); const old = d.hooks.find((h) => h.id === d.chosen_hook_id)?.text; const [first, ...rest] = d.blocks; d.chosen_hook_id = hook.id;
    const text = first?.text ?? ''; const body1 = old && text.startsWith(old) ? text.slice(old.length) : text ? `\n\n${text}` : '';
    return saved(d, [{ id: first?.id, text: hook.text + body1, alt_text: first?.alt_text ?? null }, ...rest], 'Another opening');
  });
  on('PUT', '/content/drafts/:id/blocks', ({ params, body }) => {
    const d = editable(find(drafts, params[0], 'draft')); checkVersion(d, body);
    return saved(d, body.blocks as C.BlockInput[], 'Edited by you');
  });
  on('GET', '/content/drafts/:id/versions/:number', ({ params }) => { const blocks = find(drafts, params[0], 'draft').history.get(Number(params[1])); if (!blocks) throw new Fail(404, 'not_found', 'This version does not exist.'); return { number: Number(params[1]), blocks }; });
  on('POST', '/content/drafts/:id/restore', ({ params, body }) => { const d = editable(find(drafts, params[0], 'draft')); checkVersion(d, body); const old = d.history.get(Number(body.number)); if (!old) throw new Fail(404, 'not_found', 'This version does not exist.'); return saved(d, old.map((b, i) => ({ ...b, id: d.blocks[i]?.id })), `Version ${String(body.number)} again`); });
  on('POST', '/content/drafts/:id/edit', ({ params, body }) => {
    const d = editable(find(drafts, params[0], 'draft')); const b = find(d.blocks, String(body.block_id), 'block'); const action = body.action as C.EditAction;
    const [start, end] = [Number(body.start), Number(body.end)]; const before = [...b.text].slice(start, end).join('');
    if (new RegExp(SECRET).test(before)) throw new Fail(409, 'secret_in_text', 'The selection contains a secret. Remove it first; it was not sent to a model.');
    if (action === 'evidence' && !ideaOf(d)?.sources.length) throw new Fail(409, 'no_source', 'The idea has no source to take evidence from. Add one to the idea first.');
    const run = core.run(uid('run'), 'signal', 'Edit one passage', 'running', 0, { kind: 'content_edit' }); core.runs.unshift(run);
    for (const p of proposals) if (p.block_id === b.id && p.status === 'open') p.status = 'stale';
    const p: C.Proposal = { id: uid('prp'), draft_id: d.id, block_id: b.id, action, start, end, before, after: '', new_claims: [], status: 'generating', provider: 'mock', model: 'mock-1', is_mock: true }; proposals.push(p);
    later(() => { const after = rewrite(action, before, d); Object.assign(p, { status: 'open', after, new_claims: split(after).filter((x) => claimKind(x) && !split(before).includes(x)) }); Object.assign(run, { status: 'succeeded', finished_at: now(), duration_ms: 700 }); }, 900);
    return { proposal: { ...p }, run };
  });
  on('GET', '/content/proposals/:id', ({ params }) => ({ ...find(proposals, params[0], 'proposal') }));
  on('POST', '/content/proposals/:id', ({ params, body }) => {
    const p = find(proposals, params[0], 'proposal'); const d = editable(find(drafts, p.draft_id, 'draft'));
    if (body.decision === 'reject') { p.status = 'rejected'; return visible(d); }
    const b = d.blocks.find((x) => x.id === p.block_id); const chars = [...(b?.text ?? '')];
    if (!b || p.status !== 'open' || chars.slice(p.start, p.end).join('') !== p.before) throw new Fail(409, 'text_changed', 'The text changed after this was suggested, so it no longer fits.');
    p.status = 'accepted';
    return saved(d, d.blocks.map((x) => (x === b ? { ...x, text: [...chars.slice(0, p.start), p.after, ...chars.slice(p.end)].join('') } : x)), { precise: 'Made more precise', evidence: 'Evidence added', shorten: 'Shortened' }[p.action]);
  });
  on('PATCH', '/content/claims/:id', ({ params, body }) => {
    const d = drafts.find((x) => x.claims.some((c) => c.id === params[0])); const c = find(d?.claims ?? [], params[0], 'claim');
    const next = { ...c, ...body } as C.Claim & { confirm_mismatch?: true }; delete next.confirm_mismatch;
    if (body.status === 'confirmed') {
      if (next.kind === 'unsorted') throw new Fail(422, 'kind_needed', 'Say what kind of statement this is first.');
      if (next.kind === 'measured' && !next.source) throw new Fail(422, 'source_needed', 'A measured result needs a source.');
      const wrong = mismatch(next); if (wrong.length && !body.confirm_mismatch) throw new Fail(422, 'number_not_in_source', `The source does not contain ${wrong.join(', ')}.`, { numbers: wrong });
    }
    Object.assign(c, next); settle(d!); d!.version += 1; return visible(d!);
  });
  on('POST', '/content/drafts/:id/claims', ({ params, body }) => { const d = editable(find(drafts, params[0], 'draft')); const b = find(d.blocks, String(body.block_id), 'block'); d.asked.add(Array.from(b.text).slice(Number(body.start), Number(body.end)).join('')); settle(d); d.version += 1; return visible(d); });
  on('PATCH', '/content/flags/:id', ({ params, body }) => { const d = drafts.find((x) => x.flags.some((f) => f.id === params[0])); const f = find(d?.flags ?? [], params[0], 'flag'); if (f.blocking) throw new Fail(409, 'invalid_state', 'This cannot be waved through.'); f.resolved = Boolean(body.resolved); settle(d!); d!.version += 1; return visible(d!); });
  on('POST', '/content/drafts/:id/ready', ({ params, body }) => { const d = editable(find(drafts, params[0], 'draft')); checkVersion(d, body); settle(d); if (d.blockers.length) throw new Fail(409, 'not_ready', 'This draft is not ready yet.', { reasons: d.blockers }); d.status = 'ready'; d.ready_sha256 = d.content_sha256; d.version += 1; return visible(d); });
  on('GET', '/content/drafts/:id/export', ({ params, search }) => { const d = settle(find(drafts, params[0], 'draft')); if (!d.ready_sha256) throw new Fail(409, 'not_ready', 'Only a checked draft can be exported.'); const md = search.get('format') === 'md'; return new Response(`${md ? `# ${d.title}\n\n` : ''}${d.blocks.map((b) => b.text + (b.alt_text ? `\n\n[Image: ${b.alt_text}]` : '')).join('\n\n---\n\n')}`, { headers: { 'X-Approved-SHA256': d.ready_sha256 } }); });

  on('GET', '/content/publications', () => page(publications));
  on('POST', '/content/publications', ({ body }) => {
    const url = String(body.url); const post_id = /(?:status\/|activity[:-])(\d+)/.exec(url)?.[1] ?? null;
    const same = publications.find((p) => p.platform === body.platform && (post_id ? p.post_id === post_id : p.url === url)); if (same) return same;
    if (String(body.published_on) > dayFrom(0)) throw new Fail(422, 'validation_error', 'The date cannot be in the future.');
    const d = body.draft_id ? find(drafts, String(body.draft_id), 'draft') : null; if (d && !d.ready_sha256) throw new Fail(409, 'not_ready', 'Check the draft before you record it as posted.');
    const p: C.Publication = { id: uid('pub'), draft_id: d?.id ?? null, title: d?.title ?? url.replace(/^https?:\/\//, ''), platform: body.platform as C.Platform, post_id, url, published_on: String(body.published_on), text_changed: Boolean(body.text_changed), approved_sha256: d?.ready_sha256 ?? null, format: d?.format ?? null, topic: d ? (ideaOf(d)?.topic ?? null) : null, created_at: now(), is_demo: false };
    publications.unshift(p); if (d) { d.status = 'published'; d.version += 1; const i = ideaOf(d); if (i) i.status = 'used'; } return p;
  });
  on('DELETE', '/content/publications/:id', ({ params }) => {
    const p = find(publications, params[0], 'publication'); publications.splice(publications.indexOf(p), 1); for (const s of snapshots.filter((x) => x.publication_id === p.id)) snapshots.splice(snapshots.indexOf(s), 1);
    const d = drafts.find((x) => x.id === p.draft_id); if (!d || publications.some((x) => x.draft_id === d.id)) return null;
    d.status = 'editing'; d.ready_sha256 = null; settle(d); d.version += 1; if (d.content_sha256 === p.approved_sha256 && !d.blockers.length) { d.status = 'ready'; d.ready_sha256 = p.approved_sha256; }
    const i = ideaOf(d); if (i && !drafts.some((x) => x.idea_id === i.id && x.status === 'published')) i.status = 'drafting'; return null;
  });
  on('GET', '/content/calendar', ({ search }) => {
    const [from, to] = [search.get('from')!, search.get('to')!]; const list = slots.filter((s) => s.date >= from && s.date <= to).map((s) => slotOf(s.id, s.date, s));
    const weeks = new Map<string, number>(); for (const s of list) { const d = new Date(`${s.date}T00:00:00Z`); d.setUTCDate(d.getUTCDate() - ((d.getUTCDay() + 6) % 7)); const w = d.toISOString().slice(0, 10); weeks.set(w, (weeks.get(w) ?? 0) + 1); }
    return { slots: list, publications: publications.filter((p) => p.published_on >= from && p.published_on <= to), posts_per_week: voice.posts_per_week, note: 'A plan only. Nothing will be posted.', warnings: [...weeks].filter(([, n]) => voice.posts_per_week !== null && n > voice.posts_per_week).map(([week_of, n]) => ({ week_of, text: `${n} planned, and you want ${voice.posts_per_week} a week.` })) } satisfies C.Calendar;
  });
  on('POST', '/content/slots', ({ body }) => { const s = slotOf(uid('slt'), String(body.date), body as Partial<C.Slot>); slots.push(s); return s; });
  on('PATCH', '/content/slots/:id', ({ params, body }) => versioned(find(slots, params[0], 'slot'), body));
  on('DELETE', '/content/slots/:id', ({ params }) => { slots.splice(slots.indexOf(find(slots, params[0], 'slot')), 1); return null; });

  on('POST', '/content/metrics/parse', ({ body }) => {
    const [head = '', ...lines] = String(body.csv).trim().split('\n'); const names = head.split(',').map((h) => h.trim().toLowerCase());
    if (!names.includes('url') || !names.includes('date')) throw new Fail(422, 'validation_error', 'The first row must name at least the columns url and date.');
    const out: C.ParsedMetrics = { rows: [], unmatched: [], warnings: [] };
    lines.forEach((text, i) => {
      const cells = text.split(',').map((c) => c.trim()); const get = (n: string) => cells[names.indexOf(n)] || null; const num = (n: string) => { const v = get(n); return v === null || Number.isNaN(Number(v)) ? null : Number(v); };
      const post_id = /status\/(\d+)/.exec(get('url') ?? '')?.[1]; const p = publications.find((x) => x.post_id === post_id);
      if (!p) { out.unmatched.push({ line: i + 2, text, reason: 'No recorded post has this address.' }); return; }
      out.rows.push(snap(p.id, get('date') ?? dayFrom(0), ['impressions', 'likes', 'replies', 'reposts', 'clicks'].map(num)));
    });
    if (['impressions', 'likes', 'replies', 'reposts', 'clicks'].some((n) => !names.includes(n))) out.warnings.push('Some columns are missing. Their values stay unknown.');
    return out;
  });
  on('POST', '/content/metrics', ({ body }) => { const rows = body.rows as C.Snapshot[]; const old = snapshots.filter((s) => rows.some((r) => r.publication_id === s.publication_id && r.measured_on === s.measured_on)); if (old.length) throw new Fail(409, 'duplicate', 'There are already numbers for this post on this day. Nothing was saved.', { items: old }); const items = rows.map((r) => ({ ...r, id: uid('num') })); snapshots.push(...items); return { items }; });
  on('DELETE', '/content/metrics/:id', ({ params }) => { snapshots.splice(snapshots.indexOf(find(snapshots, params[0], 'measurement')), 1); return null; });
  on('GET', '/content/analytics', ({ search }) => {
    const [from, to, format] = ['from', 'to', 'format'].map((k) => search.get(k));
    const posts = publications.filter((p) => (!from || p.published_on >= from) && (!to || p.published_on <= to) && (!format || p.format === format)).toSorted((a, b) => b.published_on.localeCompare(a.published_on)).map((publication) => { const latest = snapshots.filter((s) => s.publication_id === publication.id).toSorted((a, b) => b.measured_on.localeCompare(a.measured_on))[0] ?? null; return { publication, latest, engagement: engagement(latest) }; });
    const groups = (['format', 'topic'] as const).flatMap((by) => [...new Set(posts.map((p) => p.publication[by]))].filter((n) => n !== null).map((name) => { const v = posts.filter((p) => p.publication[by] === name && p.engagement.value !== null).map((p) => p.engagement.value!); return { by, name, n: v.length, median: median(v) }; }));
    const sides = groups.filter((g) => g.by === 'format'); const allowed = sides.length > 1 && sides.every((g) => g.n >= 5);
    return { posts, groups, comparison: { allowed, reason: allowed ? 'Each side has at least 5 posts.' : 'A comparison needs 5 measured posts on each side.' }, notes: posts.length ? ['This is a small sample, so one post can move the middle value a lot.', 'The posts are from different dates and were measured at different ages.'] : [] } satisfies C.Analytics;
  });
  on('GET', '/content/experiments', () => page(experiments));
  on('POST', '/content/experiments', ({ body }) => { const e = { id: uid('exp'), version: 1, status: 'planned', is_demo: false, result_note: '', created_at: now(), ...body } as C.Experiment; experiments.unshift(e); return e; });
  on('PATCH', '/content/experiments/:id', ({ params, body }) => versioned(find(experiments, params[0], 'experiment'), body));
}
