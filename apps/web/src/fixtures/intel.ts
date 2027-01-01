// Synthetic RADAR data, with the contract's rules in small. Products, people and quotes are invented. Nothing is fetched.
import type * as I from '@/api/intel';
import type * as T from '@/api/types';
import * as core from './core';
import { ago, DAY, Fail, fakeHash, find, type On, page, scenario, uid } from './util';

type Body = Record<string, unknown>;
const TEST = import.meta.env.MODE === 'test';
const fresh = scenario() === 'fresh';
const now = () => new Date().toISOString();
const dayFrom = (days: number) => new Intl.DateTimeFormat('sv-SE').format(new Date(Date.now() + days * 86_400_000));
const daysBetween = (a: string, b: string) => Math.abs(Date.parse(a) - Date.parse(b)) / 86_400_000;
const points = (text: string) => Array.from(text);
const plain = (text: string) => text.normalize('NFKC').toLowerCase().replaceAll(/[\p{P}\p{S}\s]+/gu, ' ').trim();
const taskKey = (text: string) => text.trim().replaceAll(/\s+/g, ' ').toLowerCase();
const invalid = (message: string, details?: unknown): never => { throw new Fail(422, 'validation_error', message, details); };
const bump = <R extends { version: number }>(record: R, body: Body): R => {
  if (body.version !== record.version) throw new Fail(409, 'version_conflict', 'This was changed somewhere else. Reload it and try again.');
  return Object.assign(record, body, { version: record.version + 1 });
};

// ---- Records
type StoredDecision = Omit<I.Decision, 'counts' | 'evidence' | 'memos' | 'warnings'>;
type StoredItem = I.FeedbackItem & { decision_id: string; import_id: string };
type StoredCluster = Pick<I.Cluster, 'id' | 'version' | 'decision_id' | 'task' | 'trigger' | 'friction' | 'consequence' | 'item_ids'>;
type Feature = I.CellSource & { task: string };
type StoredMemo = Omit<I.Memo, 'stale' | 'stale_reasons'> & { based_on: { counts: string; matrix: string; evidence: number }; snapshot_ids: string[] };
const decision = (id: string, question: string, patch: Partial<StoredDecision>): StoredDecision => ({
  id, version: 1, question, user: '', situation: '', workaround: '', friction: '', outcome: '', objective: { personal: 100, learning: 0, market: 0 }, hours_ceiling: null, distribution: '', decide_by: null,
  hypothesis: '', hypothesis_locked_at: null, status: 'open', recommendation: null, reason: null, wrong_if: null, revisit_when: null, estimate: null, created_at: now(), updated_at: now(), is_demo: false, ...patch,
});
export const decisions: StoredDecision[] = fresh ? [] : [
  decision('dec-1', 'Would a local rewrite tool save me time?', {
    version: 4, is_demo: true, created_at: ago(16 * DAY), updated_at: ago(300), user: 'Me, when I shorten long notes into a message', situation: 'I rewrite about ten passages a week and check each one by hand.', workaround: 'I paste the passage into a chat window and compare it line by line.',
    friction: 'The chat sometimes changes a fact, and I find it late.', outcome: 'A shorter passage with every fact kept, in under a minute', objective: { personal: 70, learning: 20, market: 10 }, hours_ceiling: 16, distribution: 'Only for me at first', decide_by: dayFrom(9),
    hypothesis: 'A local tool that marks every changed fact saves me at least half an hour a week.', hypothesis_locked_at: ago(15 * DAY),
  }),
  decision('dec-2', 'Should my reading list get its own app?', {
    version: 6, is_demo: true, created_at: ago(70 * DAY), updated_at: ago(40 * DAY), user: 'Me, on the phone', situation: 'Articles pile up in three places.', workaround: 'A note with links', friction: 'I forget what I saved.', outcome: 'I find a saved article in ten seconds', hours_ceiling: 10,
    hypothesis: 'A separate app would make me read more of what I save.', hypothesis_locked_at: ago(68 * DAY), status: 'decided', recommendation: 'reuse', reason: 'The browser already syncs a reading list, and it has search.', wrong_if: 'I still lose saved articles after a month with it.', revisit_when: 'The note holds more than 300 links',
  }),
];
export const history: (I.HistoryItem & { decision_id: string })[] = [];
const note = (decision_id: string, kind: I.HistoryItem['kind'], text: string, more: Partial<I.HistoryItem> = {}) => { history.unshift({ id: uid('his'), decision_id, at: now(), kind, recommendation: null, reason: null, wrong_if: null, text, ...more }); };
if (!fresh) {
  note('dec-2', 'opened', 'Should my reading list get its own app?', { at: ago(70 * DAY) }); note('dec-2', 'hypothesis_locked', 'A separate app would make me read more of what I save.', { at: ago(68 * DAY) });
  note('dec-2', 'decided', 'Decided', { at: ago(40 * DAY), recommendation: 'reuse', reason: 'The browser already syncs a reading list, and it has search.', wrong_if: 'I still lose saved articles after a month with it.' });
  note('dec-1', 'opened', 'Would a local rewrite tool save me time?', { at: ago(16 * DAY) }); note('dec-1', 'hypothesis_locked', decisions.find((d) => d.id === 'dec-1')!.hypothesis, { at: ago(15 * DAY) });
}
const alt = (id: string, decision_id: string, name: string, kind: I.AlternativeKind, patch: Partial<I.Alternative> = {}): I.Alternative => ({ id, version: 1, decision_id, name, aliases: [], kind, url: null, ...patch });
export const alternatives: I.Alternative[] = fresh ? [] : [
  alt('alt-1', 'dec-1', 'Chat window and compare by hand', 'manual'), alt('alt-2', 'dec-1', 'Leave passages long', 'nothing'),
  alt('alt-3', 'dec-1', 'Clearline', 'direct', { aliases: ['Clearline Desktop'], url: 'https://clearline.example' }), alt('alt-4', 'dec-1', 'Redraft Studio', 'direct', { url: 'https://redraft.example' }),
  alt('alt-5', 'dec-1', 'Rewrite in the text editor', 'built_in'), alt('alt-6', 'dec-2', 'A note with links', 'manual'), alt('alt-7', 'dec-2', 'Stop saving articles', 'nothing'),
];
type StoredSnapshot = Omit<I.Snapshot, 'stale'>;
const snap = (id: string, alternative_id: string, days: number, text: string | null, patch: Partial<StoredSnapshot> = {}): StoredSnapshot => ({
  id, alternative_id, plan: null, region: null, user_type: null, observed_on: dayFrom(-days), page_version: null, url: null, price: null, text, check: text === null ? 'failed' : 'ok', failure: null, sha256: fakeHash(`${id} ${text}`), created_at: ago(days * DAY), is_demo: true, ...patch,
});
const ONE = { plan: 'Personal', region: 'India', user_type: 'One person' };
const price = (amount: number, period: I.Price['period']): I.Price => ({ amount, currency: 'USD', period, per: 'user' });
export const snapshots: StoredSnapshot[] = fresh ? [] : [
  snap('snp-1', 'alt-1', 6, 'Timed five passages. Each took about seven minutes. I found one changed number only on the second reading. It does not work offline.', { user_type: 'One person' }),
  snap('snp-2', 'alt-3', 41, 'Clearline Personal. Rewrite any passage in one click. It does not work offline. USD 8 a month. Changed facts are not marked.', { ...ONE, url: 'https://clearline.example/pricing', price: price(8, 'month'), page_version: 'November' }),
  snap('snp-3', 'alt-3', 3, 'Clearline Personal. Rewrite any passage in one click. It does not work offline. USD 10 a month. New: numbers and names that changed are marked in the margin.', { ...ONE, url: 'https://clearline.example/pricing', price: price(10, 'month'), page_version: 'December' }),
  snap('snp-4', 'alt-4', 5, 'Redraft Studio Personal. Works offline on your own computer. USD 96 a year. Undo every rewrite. Our checker keeps your facts safe.', { ...ONE, url: 'https://redraft.example/plans', price: price(96, 'year') }),
  snap('snp-5', 'alt-4', 5, 'Help page, Personal plan: rewriting does not work without an internet connection.', { ...ONE, url: 'https://redraft.example/help' }),
  snap('snp-6', 'alt-4', 120, 'Redraft Studio Team. Shared style guide. USD 20 per team member a month.', { plan: 'Team', region: 'India', user_type: 'A team', url: 'https://redraft.example/plans', price: price(20, 'month') }),
  snap('snp-7', 'alt-5', 2, null, { failure: 'The page asked for a sign-in, so nothing could be read.', url: 'https://editor.example/help/rewrite' }),
];
const cite = (snapshot_id: string, quote: string) => { const text = snapshots.find((s) => s.id === snapshot_id)?.text ?? ''; const at = text.indexOf(quote); const start = points(text.slice(0, at)).length; return { start, end: start + points(quote).length, text: quote }; };
const feature = (snapshot_id: string, task: string, state: I.FeatureState, text: string, quote: string): Feature => ({ snapshot_id, task, state, text, quote: cite(snapshot_id, quote), observed_on: snapshots.find((s) => s.id === snapshot_id)?.observed_on ?? '' });
export const features: Feature[] = fresh ? [] : [
  feature('snp-1', 'Mark every changed fact', 'observed', 'By eye, one missed', 'I found one changed number only on the second reading.'), feature('snp-3', 'Mark every changed fact', 'vendor_claimed', 'Numbers and names', 'numbers and names that changed are marked in the margin'),
  feature('snp-2', 'Mark every changed fact', 'unavailable', 'Not marked', 'Changed facts are not marked.'), feature('snp-4', 'Mark every changed fact', 'vendor_claimed', 'A checker, no detail', 'Our checker keeps your facts safe.'),
  feature('snp-1', 'Work without a connection', 'unavailable', 'Only with a connection', 'It does not work offline.'), feature('snp-3', 'Work without a connection', 'unavailable', 'Only with a connection', 'It does not work offline.'),
  feature('snp-4', 'Work without a connection', 'vendor_claimed', 'Offline', 'Works offline on your own computer.'), feature('snp-5', 'Work without a connection', 'unavailable', 'Needs a connection', 'rewriting does not work without an internet connection'),
  feature('snp-1', 'Rewrite one passage', 'observed', 'About seven minutes', 'Each took about seven minutes.'), feature('snp-3', 'Rewrite one passage', 'vendor_claimed', 'One click', 'Rewrite any passage in one click.'),
  feature('snp-4', 'Undo a rewrite', 'vendor_claimed', 'Every rewrite', 'Undo every rewrite.'),
];
export const evidence: I.Evidence[] = fresh ? [] : [
  { title: 'Five timed rewrites', kind: 'usage', strength: 'observed', side: 'for', excerpt: 'Seven minutes each. Comparing took more than half of it.', days: 6, private: true } as const,
  { title: 'Clearline now marks changed numbers', kind: 'release_note', strength: 'vendor', side: 'against', excerpt: 'New: numbers and names that changed are marked in the margin.', days: 3, private: false } as const,
  { title: 'I rewrite less in quiet weeks', kind: 'owner_note', strength: 'guess', side: 'against', excerpt: 'Some weeks it is only two or three passages.', days: 12, private: true } as const,
].map(({ days, ...e }, i) => ({ id: `evi-${i + 1}`, decision_id: 'dec-1', url: null, observed_on: dayFrom(-days), artifact_id: null, from_agent: null, created_at: ago(days * DAY), is_demo: true, ...e }));
const COPY = 'The rewrite changed a date in my report and I only saw it after sending.';
const said = (id: string, text: string, kind: I.FeedbackKind, origin_id: string, days: number | null, patch: Partial<StoredItem> = {}): StoredItem => ({ id, version: 1, cluster_id: null, decision_id: 'dec-1', import_id: 'imp-1', text, author_ref: fakeHash(id).slice(0, 32), source: 'Writing forum', url: null, posted_on: days === null ? null : dayFrom(-days), kind, origin_id, private: false, counterexample: false, stale: days === null ? null : days > 365, ...patch });
export const feedback: StoredItem[] = fresh ? [] : [
  said('fbk-1', COPY, 'complaint', 'org-1', 30, { url: 'https://forum.example/t/812' }), said('fbk-2', COPY, 'complaint', 'org-1', 28, { source: 'Link list', url: 'https://forum.example/t/812' }), said('fbk-3', COPY, 'complaint', 'org-1', 27, { source: 'Newsletter', url: 'https://forum.example/t/812' }),
  said('fbk-4', 'A name was swapped in a summary. I now read every line twice.', 'usage', 'org-2', 55, { source: 'Interview', private: true }),
  said('fbk-5', 'I rewrite a lot and never saw a changed fact.', 'usage', 'org-3', 44, { counterexample: true }), said('fbk-6', 'Please let it run on my own machine.', 'request', 'org-4', 400), said('fbk-7', 'I would love to have this.', 'opinion', 'org-5', null, { source: 'Chat' }),
];
export const origins: (I.Origin & { decision_id: string })[] = fresh ? [] : [
  { id: 'org-1', decision_id: 'dec-1', item_ids: ['fbk-1', 'fbk-2', 'fbk-3'], by: 'rule', reason: 'Same address' }, ...['fbk-4', 'fbk-5', 'fbk-6', 'fbk-7'].map((id, i) => ({ id: `org-${i + 2}`, decision_id: 'dec-1', item_ids: [id], by: 'rule' as const, reason: 'Only report' })),
];
export const clusters: StoredCluster[] = fresh ? [] : [
  { id: 'clu-1', version: 1, decision_id: 'dec-1', task: 'Keep the facts when shortening', trigger: 'A passage is rewritten in one step', friction: 'A date, name or number changes without a mark', consequence: 'The mistake is found after sending', item_ids: ['fbk-1', 'fbk-2', 'fbk-3', 'fbk-4', 'fbk-5'] },
  { id: 'clu-2', version: 1, decision_id: 'dec-1', task: 'Keep the text private', trigger: 'The passage is confidential', friction: 'The tool runs in the cloud', consequence: 'It cannot be used at work', item_ids: ['fbk-6'] },
];
const asked = new Map<string, I.Asked | null>();
export const memos: StoredMemo[] = [];
export const trials: I.Trial[] = fresh ? [] : [
  { id: 'tri-1', version: 2, decision_id: 'dec-1', claim: 'Marking changed numbers and names is enough to trust a rewrite', unit: 'One passage that I would have rewritten anyway', hours_cap: 3, success_if: 'I find every planted change in 10 of 10 passages', stop_if: 'Two planted changes are missed', if_success: 'Build a slice with only the marking', if_failure: 'Use Clearline and stop', prediction: 'I expect to miss one change in ten passages.', status: 'running', started_on: dayFrom(-2), closed_on: null, result: null, outcome: null, owner_decision: null, created_at: ago(4 * DAY) },
  { id: 'tri-2', version: 4, decision_id: 'dec-1', claim: 'A checklist on paper catches changed facts', unit: 'One passage', hours_cap: 1, success_if: 'No changed fact is missed in 5 passages', stop_if: 'One is missed', if_success: 'Keep the checklist and build nothing', if_failure: 'Try marking by a program', prediction: 'The checklist will be enough.', status: 'closed', started_on: dayFrom(-11), closed_on: dayFrom(-9), result: 'One changed number was missed in the fourth passage.', outcome: 'stop', owner_decision: 'The checklist is not enough. Test marking next.', created_at: ago(13 * DAY) },
];
const marks = new Map<string, boolean | null>();
export const suggestions: I.Suggestion[] = [];
const undo: Record<'origins' | 'clusters', { decision_id: string; text: string; back: () => void }[]> = { origins: [], clusters: [] };

// ---- Rules
const itemsOf = (ids: string[]) => feedback.filter((f) => ids.includes(f.id));
function countsOf(items: StoredItem[]): I.Counts {
  const n = new Set(items.map((f) => f.origin_id)).size;
  const groups = [...new Set(items.map((f) => f.import_id))].map((id) => asked.get(id) ?? null); const [first] = groups;
  return { records: items.length, origins: n, denominator: first && groups.every((g) => g?.group === first.group && g.of === first.of) ? { n, of: first.of, group: first.group } : null };
}
const scopeKey = (s: I.Scope) => [s.plan, s.region, s.user_type].map((x) => x?.trim().toLowerCase() ?? '').join('|');
const scopeOf = ({ plan, region, user_type }: I.Scope): I.Scope => ({ plan, region, user_type });
const view = (s: StoredSnapshot): I.Snapshot => ({ ...s, stale: daysBetween(s.observed_on, dayFrom(0)) > 90 });
const newest = <S extends { observed_on: string; created_at: string }>(list: S[]) => list.toSorted((a, b) => b.observed_on.localeCompare(a.observed_on) || b.created_at.localeCompare(a.created_at));
const ORDER: I.AlternativeKind[] = ['manual', 'nothing'];
const ALONE: I.AlternativeKind[] = ['manual', 'nothing'];
type Full = I.Column & { snaps: StoredSnapshot[] };
const check = (s: StoredSnapshot | undefined): I.Column['last_check'] => (s ? { observed_on: s.observed_on, check: s.check, failure: s.failure } : null);
/** An empty field contradicts nothing. */
const fits = (a: I.Scope, b: I.Scope) => (['plan', 'region', 'user_type'] as const).every((k) => !a[k] || !b[k] || a[k].trim().toLowerCase() === b[k].trim().toLowerCase());
function columnsOf(decision_id: string): Full[] {
  const list = alternatives.filter((a) => a.decision_id === decision_id).toSorted((a, b) => (ORDER.indexOf(a.kind) + 1 || 9) - (ORDER.indexOf(b.kind) + 1 || 9));
  return list.flatMap((alternative): Full[] => {
    const all = newest(snapshots.filter((s) => s.alternative_id === alternative.id)); const good = all.filter((s) => s.check === 'ok');
    if (!good.length) return [{ key: `${alternative.id}|`, alternative, snapshot: null, last_check: check(all[0]), snaps: [] }];
    return [...new Set(good.map(scopeKey))].map((key) => { const snaps = good.filter((s) => scopeKey(s) === key); const s = view(snaps[0]!); return { key: `${alternative.id}|${key}`, alternative, snapshot: { id: s.id, ...scopeOf(s), observed_on: s.observed_on, stale: s.stale }, last_check: check(all.find((x) => scopeKey(x) === key || (x.check === 'failed' && fits(x, s)))), snaps }; });
  });
}
const UNKNOWN: I.Cell = { state: 'unknown', text: '', snapshot_id: null, quote: null, conflict: false, sources: [] };
const yes = (s: I.FeatureState) => s === 'observed' || s === 'vendor_claimed';
function cellOf(column: Full, task: string): I.Cell {
  const found = features.filter((f) => taskKey(f.task) === taskKey(task) && f.state !== 'unknown' && column.snaps.some((s) => s.id === f.snapshot_id));
  const last = found.map((f) => f.observed_on).toSorted().at(-1); const sources = found.filter((f) => f.observed_on === last).map(({ task: _task, ...f }) => f); const [first] = sources;
  if (!first) return UNKNOWN;
  // Only the same day is a contradiction. Another day is a change.
  const conflict = sources.some((f) => f.state === 'contradicted' || yes(f.state) !== yes(first.state));
  return { state: conflict ? 'contradicted' : first.state, text: conflict ? '' : first.text, snapshot_id: first.snapshot_id, quote: first.quote, conflict, sources };
}
function whyNot(columns: I.Column[]): string[] {
  const list = columns.filter((c) => c.snapshot && !ALONE.includes(c.alternative.kind)).map((c) => c.snapshot!); if (list.length < 2) return ['Fewer than two alternatives were checked'];
  const why = ([['plan', 'plan'], ['region', 'region'], ['user_type', 'user type']] as const).flatMap(([k, label]) => (list.some((s) => !s[k]) ? [`A ${label} is not known`] : new Set(list.map((s) => s[k]!.toLowerCase())).size > 1 ? [`The ${label}s differ`] : []));
  const days = list.map((s) => s.observed_on).toSorted(); return daysBetween(days[0]!, days.at(-1)!) > 30 ? [...why, 'The dates are more than 30 days apart'] : why;
}
const money = (n: number) => n.toFixed(2).replace('.00', '');
const shown = (p: I.Price) => { const who = p.per ? ` for each ${p.per}` : ''; return p.period === 'free' ? 'Free' : `${p.currency} ${money(p.amount)} ${p.period === 'once' ? 'once' : `a ${p.period}`}${who}${p.period === 'year' ? `, that is ${(p.amount / 12).toFixed(2)} a month when paid yearly` : ''}`; };
const same = (r: I.MatrixRow) => r.cells.every((c) => c.state !== 'unknown' && !c.conflict && c.state === r.cells[0]!.state && plain(c.text) === plain(r.cells[0]!.text));
export function matrixOf(decision_id: string, only: boolean): I.Matrix {
  const full = columnsOf(decision_id); const ids = new Set(snapshots.filter((s) => full.some((c) => c.alternative.id === s.alternative_id)).map((s) => s.id));
  const names = new Map(features.filter((f) => ids.has(f.snapshot_id)).map((f) => [taskKey(f.task), f.task]));
  const rows = [...names.values()].map((task): I.MatrixRow => { const cells = full.map((c) => cellOf(c, task)); const why_not = whyNot(full.filter((_, i) => cells[i]!.state !== 'unknown')); return { task, cells, comparable: !why_not.length, why_not }; });
  const priced = full.flatMap((c) => { const s = c.snaps.find((x) => x.price); return s ? [{ c, s, p: s.price! }] : []; });
  const prices = priced.map(({ c, s, p }) => {
    const per_month = p.period === 'month' ? p.amount : p.period === 'year' ? Math.round((p.amount / 12) * 100) / 100 : p.period === 'free' ? 0 : null; const others = priced.filter((o) => o.c !== c);
    const why_not = [...(p.period === 'once' ? ['A single payment has no monthly price'] : []), ...(others.some((o) => o.p.currency !== p.currency) ? ['The currencies differ'] : []), ...(others.some((o) => o.p.per !== p.per) ? ['They are priced for different units'] : []), ...whyNot(priced.map((o) => o.c))];
        return { alternative_id: c.alternative.id, column_key: c.key, per_month, shown: shown(p), comparable: !why_not.length, why_not, s };
  }).map(({ s: _s, ...rest }) => rest);
  return { columns: full.map(({ snaps: _snaps, ...c }) => c), rows: only ? rows.filter((r) => !same(r)) : rows, hidden: only ? rows.filter(same).length : 0, prices };
}
const side = (s: StoredSnapshot, text: string) => ({ snapshot_id: s.id, observed_on: s.observed_on, text });
const phrase = (f: Feature) => `${f.state.replace('_', ' ')}${f.text ? `: ${f.text}` : ''}`;
function changesOf(decision_id: string): I.Change[] {
  return columnsOf(decision_id).flatMap((c) => {
    const [after, before] = c.snaps.filter((s, i, all) => i === 0 || s.observed_on !== all[0]!.observed_on); if (!after || !before) return [];
    const base = { decision_id, alternative: { id: c.alternative.id, name: c.alternative.name }, scope: scopeOf(after) };
    const make = (kind: I.Change['kind'], task: string | null, a: string, b: string): I.Change => { const id = `chg-${before.id}-${after.id}-${kind}${task ? `-${[...names].indexOf(taskKey(task))}` : ''}`; return { id, ...base, kind, task, before: side(before, a), after: side(after, b), consequential: kind === 'price' || kind === 'feature', changes_decision: marks.get(id) ?? null }; };
    const in2 = features.filter((f) => f.snapshot_id === before.id || f.snapshot_id === after.id); const names = new Set(in2.map((f) => taskKey(f.task)));
    const list: I.Change[] = [];
    if (before.price && after.price && shown(before.price) !== shown(after.price)) list.push(make('price', null, shown(before.price), shown(after.price)));
    for (const name of names) { const a = in2.find((f) => f.snapshot_id === before.id && taskKey(f.task) === name); const b = in2.find((f) => f.snapshot_id === after.id && taskKey(f.task) === name); if (a && b && (a.state !== b.state || plain(a.text) !== plain(b.text))) list.push(make('feature', a.task, phrase(a), phrase(b))); }
    if (!list.length && before.text !== after.text) list.push(make(plain(before.text!) === plain(after.text!) ? 'cosmetic' : 'text', null, before.text!, after.text!));
    return list;
  });
}
const tidy = (n: number) => Math.round(n * 1000) / 1000;
const up = (n: number) => Math.ceil(tidy(n * 10)) / 10;
export function estimateOf(input: I.EstimateInput, ceiling: number | null): I.Estimate {
  for (const [name, r] of Object.entries(input)) if (!(Number.isFinite(r.low) && Number.isFinite(r.high) && r.low >= 0 && r.low <= r.high)) invalid(`${name.replaceAll('_', ' ')} needs two numbers from 0, the lower one first.`);
  const { build_hours: b, saved_per_week: s, upkeep_per_week: u } = input; 
  const net = { low: tidy(s.low - u.high), high: tidy(s.high - u.low) }; const verdict = net.high <= 0 ? 'never' : net.low <= 0 ? 'uncertain' : 'pays_back';
  const weeks = { low: verdict === 'never' ? null : up(b.low / net.high), high: verdict === 'pays_back' ? up(b.high / net.low) : null };
  const text = verdict === 'never' ? 'It never pays back: after upkeep it saves no time, even at best.' : verdict === 'uncertain' ? `At best it pays back after ${weeks.low} weeks. At worst it never does.` : `It pays back after ${weeks.low} to ${weeks.high} weeks.`;
  return { ...input, net_per_week: net, break_even_weeks: weeks, verdict, within_ceiling: ceiling === null || (b.low <= ceiling && b.high > ceiling) ? null : b.high <= ceiling, text };
}
const matrixHash = (id: string) => fakeHash(JSON.stringify(matrixOf(id, false)));
const evidenceOf = (id: string) => evidence.filter((e) => e.decision_id === id);
function memoView(m: StoredMemo): I.Memo {
  const { based_on, snapshot_ids: _ids, ...rest } = m; const mine = feedback.filter((f) => f.decision_id === m.decision_id);
  const stale_reasons = [...(JSON.stringify(countsOf(mine)) === based_on.counts ? [] : ['The feedback changed']), ...(matrixHash(m.decision_id) === based_on.matrix ? [] : ['The alternatives changed']), ...(evidenceOf(m.decision_id).length === based_on.evidence ? [] : ['The evidence changed'])];
  return { ...rest, stale: stale_reasons.length > 0, stale_reasons };
}
function show(d: StoredDecision): I.Decision {
  const marked = changesOf(d.id).filter((c) => c.changes_decision); const mine = memos.filter((m) => m.decision_id === d.id);
  const warnings = [
    ...(d.status !== 'decided' && d.decide_by && d.decide_by < dayFrom(0) ? [{ kind: 'overdue', text: 'The date to decide has passed' }] : []),
    ...(marked.length ? [{ kind: 'change', text: 'You marked a change that affects this decision' }] : []),
    ...(trials.filter((t) => t.decision_id === d.id && t.status === 'running').length > 1 ? [{ kind: 'trials', text: `${trials.filter((t) => t.decision_id === d.id && t.status === 'running').length} trials run at the same time` }] : []),
  ];
  return structuredClone({ ...d, warnings, counts: countsOf(feedback.filter((f) => f.decision_id === d.id)), evidence: evidenceOf(d.id).length, memos: mine.length });
}
function lockHypothesis(id: string) {
  const d = find(decisions, id, 'decision'); if (d.hypothesis_locked_at) return;
  if (!d.hypothesis.trim()) throw new Fail(409, 'hypothesis_missing', 'Write what you expect first. It is locked with the first evidence.');
  d.hypothesis_locked_at = now(); d.version += 1; note(id, 'hypothesis_locked', d.hypothesis);
}
const webAddress = /^https?:\/\/\S+$/i;
const ABSENT = /\b(?:no|not|none|never|without|cannot|unavailable|unsupported|excluded|removed|lacks?|missing)\b|n't\b/i;
const MASKS: [RegExp, string][] = [[/[\w.+-]+@[\w-]+\.[\w.]+/g, '[removed]'], [/(?<![\w/])@\w{2,}/g, '[removed]'], [/\+?\d[\d ()-]{8,}\d/g, '[removed]']];
const mask = (text: string) => { let masked = 0; let out = text; for (const [re, as] of MASKS) out = out.replace(re, () => { masked += 1; return as; }); return { text: out, masked }; };
const canonical = (url: string | null | undefined) => { if (!url) return null; try { const u = new URL(url); for (const k of Array.from(u.searchParams.keys())) if (/^(utm_.*|ref|fbclid)$/.test(k)) u.searchParams.delete(k); u.hash = ''; const path = u.pathname.replace(/\/$/, ''); return path || u.search ? `${u.host.replace(/^www\./, '')}${path}${u.search}` : null; } catch { return null; } };
type Known = { text: string; url: string | null; author_ref: string | null };
/** The same address, unless two known people wrote different things there. Equal words alone never join two people. */
const sameOrigin = (a: Known, b: Known) => { const url = canonical(a.url); return url !== null && url === canonical(b.url) && !(a.author_ref && b.author_ref && a.author_ref !== b.author_ref && plain(a.text) !== plain(b.text)); };
const KINDS: I.FeedbackKind[] = ['request', 'usage', 'purchase', 'opinion', 'complaint'];
const cells = (line: string) => [...line.matchAll(/("(?:[^"]|"")*"|[^,]*)(?:,|$)/g)].map((m) => m[1]!.replace(/^"|"$/g, '').replaceAll('""', '"').trim());
const lineOf = (i: { line: number } | undefined) => (i ? `line ${i.line}` : null);
function parse(decision_id: string, csv: string | undefined, text: string | undefined): I.ParsedFeedback {
  const out: I.ParsedFeedback = { import_id: uid('imp'), items: [], problems: [], masked: 0, note: 'Names can remain in the text. Read every comment before you save it.' }; const known = feedback.filter((f) => f.decision_id === decision_id);
  const add = (line: number, get: (name: string) => string) => {
    const words = mask(get('text')); const fail = (reason: string) => void out.problems.push({ line, text: words.text, reason }); const kind = (get('kind') || 'opinion').toLowerCase() as I.FeedbackKind; const date = get('date');
    if (!words.text) return fail('There is no text'); if (!KINDS.includes(kind)) return fail(`"${kind}" is not one of ${KINDS.join(', ')}`); if (date && !/^\d{4}-\d\d-\d\d$/.test(date)) return fail('The date is not written as 2027-01-31'); if (date > dayFrom(0)) return fail('The date is in the future'); if (get('url') && !webAddress.test(get('url'))) return fail('The address is not valid');
    out.masked += words.masked; const author = get('author'); const item = { text: words.text, url: get('url') || null, author_ref: author ? fakeHash(author.toLowerCase()).slice(0, 32) : null };
    const twin = known.find((k) => plain(k.text) === plain(item.text) && canonical(k.url) === canonical(item.url) && k.author_ref === item.author_ref)?.id ?? (item.url || item.author_ref ? lineOf(out.items.find((k) => plain(k.text) === plain(item.text) && canonical(k.url) === canonical(item.url) && k.author_ref === item.author_ref)) : null);
    const before = known.find((k) => sameOrigin(k, item))?.id ?? lineOf(out.items.find((k) => sameOrigin(k, item))); return void out.items.push({ line, ...item, source: get('source') || (item.url ? new URL(item.url).host : 'pasted'), posted_on: date || null, kind, private: !item.url, counterexample: false, duplicate_of: twin, same_origin_as: before });
  };
  if (csv !== undefined) { const [head = '', ...rows] = csv.split(/\r?\n/); const names = cells(head).map((c) => c.toLowerCase()); if (!names.includes('text')) invalid('The first line must name the columns, and one of them is "text".'); rows.forEach((row, i) => { if (row.trim()) { const list = cells(row); add(i + 2, (name) => list[names.indexOf(name)] ?? ''); } }); } else (text ?? '').split(/\n\s*\n/).forEach((t, i) => { if (t.trim()) add(i + 1, (name) => (name === 'text' ? t.trim() : '')); });
  return out;
}
const regroup = (decision_id: string) => { for (let i = origins.length - 1; i >= 0; i -= 1) { const o = origins[i]!; if (o.decision_id === decision_id && !(o.item_ids = o.item_ids.filter((id) => feedback.some((f) => f.id === id && f.origin_id === o.id))).length) origins.splice(i, 1); } };
function remember(what: 'origins' | 'clusters', decision_id: string, text: string) {
  if (what === 'clusters') { const was = structuredClone(clusters.filter((c) => c.decision_id === decision_id)); undo.clusters.push({ decision_id, text, back: () => { const rest = clusters.filter((c) => c.decision_id !== decision_id); clusters.splice(0, clusters.length, ...rest, ...was); } }); return; }
  const groups = structuredClone(origins.filter((o) => o.decision_id === decision_id)); undo.origins.push({ decision_id, text, back: () => { const rest = origins.filter((o) => o.decision_id !== decision_id); origins.splice(0, origins.length, ...rest, ...groups); for (const o of groups) for (const f of itemsOf(o.item_ids)) f.origin_id = o.id; } });
}
const takeBack = (what: 'origins' | 'clusters', decision_id: string) => { const at = undo[what].findLastIndex((u) => u.decision_id === decision_id); if (at < 0) return null; const [u] = undo[what].splice(at, 1); u!.back(); return u!.text; };
const showCluster = (c: StoredCluster): I.Cluster => { const items = itemsOf(c.item_ids); return structuredClone({ ...c, counts: countsOf(items), by_kind: Object.fromEntries(KINDS.map((k) => [k, items.filter((f) => f.kind === k).length])) as Record<I.FeedbackKind, number>, counterexamples: items.filter((f) => f.counterexample).length, stale: items.filter((f) => f.stale).length }); };
const clusterList = (id: string, undone?: string | null): I.Clusters => ({ ...page(clusters.filter((c) => c.decision_id === id).map(showCluster)), undone: undone ?? null, can_undo: undo.clusters.some((u) => u.decision_id === id) });
const originList = (id: string, undone?: string | null): I.Origins => ({ items: structuredClone(origins.filter((o) => o.decision_id === id).map(({ decision_id: _d, ...o }) => o)), undone: undone ?? null, can_undo: undo.origins.some((u) => u.decision_id === id) });
const leave = (ids: string[], keep?: string) => { for (const c of clusters) if (c.id !== keep) c.item_ids = c.item_ids.filter((id) => !ids.includes(id)); };
const DEMAND = /[^.!?]*(?:\bmarket (?:size|share)\b|\bwould pay\b|\bwilling to pay\b|\bpeople want\b|\d+ ?% of (?:the )?(?:users|people|market))[^.!?]*[.!?]?/gi;
const DOUBT = /\b(?:not|no|never|unknown|unclear|whether|if anyone)\b|n't\b/i;
const LOCKED = ['claim', 'unit', 'hours_cap', 'success_if', 'stop_if', 'if_success', 'if_failure', 'prediction'] as const;

// ---- Suggestions of the mock model, and what accepting does
const SUGGESTED: Record<I.Part, { after: Body; reason: string }[]> = {
  memo: [{ after: { field: 'best_for', value: 'Comparing by hand took more than half of the seven minutes in five timed rewrites.' }, reason: 'It is the only thing here that was measured.' }, { after: { field: 'best_against', value: 'Clearline says that it now marks changed numbers and names.' }, reason: 'It addresses the same task.' }],
  trial: [{ after: { claim: 'Clearline marks every changed number in my own passages', unit: 'One passage with a planted change', hours_cap: 2, success_if: 'It marks 10 of 10 planted changes', stop_if: 'It misses two', if_success: 'Use Clearline and stop', if_failure: 'Build a slice with only the marking' }, reason: 'It tests the claim of the vendor before you build. The limits are proposals.' }],
  clusters: [{ after: { task: 'Wish without a reason', trigger: '', friction: '', consequence: '', item_ids: ['fbk-7'] }, reason: 'An opinion without a task. It should not count as use.' }],
};

if (!fresh) {
  const text = '# Paper review: marking changed facts\n\nSynthetic data. In one study with 40 readers, marked changes were found twice as often as unmarked ones. The passages were short, and nobody repeated the study.';
  core.artifacts.push({ id: 'art-r1', agent: 'prism', kind: 'paper_review', title: 'Paper review: marking changed facts', mime: 'text/markdown', size: new Blob([text]).size, sha256: fakeHash(text), is_demo: true, created_at: ago(2 * DAY), run_id: null }); core.contents['art-r1'] = text;
  core.handoffs.push({ id: 'hand-r1', from: 'prism', to: 'radar', intent: 'Use as evidence', note: 'One study, not repeated', expected_output: 'Evidence entry', artifact_ids: ['art-r1'], status: 'accepted', created_at: ago(2 * DAY), approval_id: null, parent_run_id: null, hop_count: 1 });
  evidence.push({ id: 'evi-4', decision_id: 'dec-2', kind: 'usage', strength: 'observed', side: 'against', title: 'Four weeks with the browser reading list', excerpt: 'I found 11 of 12 saved articles with its search.', url: null, observed_on: dayFrom(-41), private: false, artifact_id: null, from_agent: null, created_at: ago(41 * DAY), is_demo: true });
  const counts = countsOf([]); const memo = (number: number, days: number, patch: Partial<StoredMemo>): StoredMemo => ({ id: `mem-${number}`, decision_id: 'dec-2', number, created_at: ago(days * DAY), sha256: fakeHash(`memo ${number}`), recommendation: 'investigate', best_for: 'Articles pile up in three places.', best_against: 'The browser already has a reading list.', decisive_reason: 'I have not tried what already exists.', wrong_if: 'The reading list has no search.', learning_artifact: null, demand_behaviour: null, stop_rule: null, unresolved: ['Does it work on the phone?'], evidence: [], counts, matrix_sha256: matrixHash('dec-2'), leads_with: 'No credible evidence yet', unsupported: [], based_on: { counts: JSON.stringify(counts), matrix: matrixHash('dec-2'), evidence: 0 }, snapshot_ids: [], ...patch });
  memos.push(memo(2, 40, { recommendation: 'reuse', best_against: 'With the browser reading list I found 11 of 12 saved articles.', decisive_reason: 'The browser already syncs a reading list, and it has search.', wrong_if: 'I still lose saved articles after a month with it.', unresolved: [], leads_with: null, evidence: [{ id: 'evi-4', title: 'Four weeks with the browser reading list', strength: 'observed', side: 'against', private: false }], based_on: { counts: JSON.stringify(counts), matrix: matrixHash('dec-2'), evidence: 1 } }), memo(1, 66, {}));
  Object.assign(decisions[1]!, { estimate: estimateOf({ build_hours: { low: 12, high: 30 }, saved_per_week: { low: 0, high: 0.2 }, upkeep_per_week: { low: 0.2, high: 0.5 } }, 10) });
}

export const hits = (): T.SearchHit[] => decisions.map((d) => ({ kind: 'product_decision', id: d.id, title: d.question, snippet: d.hypothesis, agent: 'radar', href: `/radar/decisions/${d.id}` }));
const mine = <R extends { decision_id: string }>(list: R[], search: URLSearchParams) => list.filter((r) => r.decision_id === search.get('decision_id'));
const checkDecision = (body: Body) => { const o = body.objective as I.Decision['objective'] | undefined; if (o && o.personal + o.learning + o.market !== 100) invalid('The three weights must add up to 100.'); if (body.question !== undefined && !String(body.question).trim()) invalid('Write the question.'); };
const names = (a: { name: string; aliases?: string[] }) => [a.name, ...(a.aliases ?? [])].map(taskKey);
const chosen = (body: Body) => { const items = itemsOf(body.item_ids as string[]); if (!items.length || new Set(items.map((f) => f.decision_id)).size > 1) invalid('Choose records of one decision.'); return items; };
const write = (m: StoredMemo) => {
  const d = find(decisions, m.decision_id, 'decision'); const open = m.evidence.filter((e) => !e.private); const hidden = m.evidence.length - open.length;
  const content = [`# ${d.question}`, `Memo ${m.number}`, m.leads_with, `**Recommendation:** ${m.recommendation}`, `**Decisive reason:** ${m.decisive_reason}`, `**Strongest support:** ${m.best_for}`, `**Strongest objection:** ${m.best_against}`, `**Wrong if:** ${m.wrong_if}`, `**Feedback:** ${m.counts.records} records, ${m.counts.origins} origins`, ...m.unsupported.map((u) => `**Not supported:** ${u.sentence}`), ...open.map((e) => `- ${e.title} (${e.strength})`), hidden ? `- ${hidden} private` : null].filter(Boolean).join('\n\n');
  const artifact: T.Artifact = { id: uid('art'), agent: 'radar', kind: 'memo', title: `Decision memo ${m.number}`, mime: 'text/markdown', size: new Blob([content]).size, sha256: fakeHash(content), is_demo: d.is_demo, created_at: now(), run_id: null }; core.artifacts.unshift(artifact); core.contents[artifact.id] = content; return artifact;
};
const showItem = ({ decision_id: _d, import_id: _i, ...f }: StoredItem): I.FeedbackItem => ({ ...f, cluster_id: clusters.find((c) => c.item_ids.includes(f.id))?.id ?? null });
/** The API refuses a field that it does not know, so a wrong name cannot pass here either. */
const KNOWN: Record<string, string> = {
  '/intel/decisions': 'version question user situation workaround friction outcome objective hours_ceiling distribution decide_by hypothesis revisit_when', '/intel/alternatives': 'version decision_id name aliases kind url',
  '/intel/snapshots': 'alternative_id plan region user_type observed_on page_version url price text check failure', '/intel/features': 'snapshot_id task state text quote', '/intel/evidence': 'decision_id kind strength side title excerpt url observed_on private artifact_id handoff_id',
  '/intel/feedback': 'import_id decision_id items asked version kind private counterexample', '/intel/clusters': 'version decision_id task trigger friction consequence item_ids', '/intel/trials': 'version decision_id claim unit hours_cap success_if stop_if if_success if_failure prediction status result outcome owner_decision',
};
const ITEM = 'text author author_ref source url posted_on kind private counterexample';
const strict = (body: Body, known: string) => { const extra = Object.keys(body).filter((k) => !known.split(' ').includes(k)); if (extra.length) invalid(`Extra inputs are not permitted: ${extra.join(', ')}`); if (body.url && !webAddress.test(String(body.url))) invalid('The address must start with http:// or https://'); };
const needed = (a: I.Alternative) => { if (a.kind === 'nothing' || (a.kind === 'manual' && alternatives.filter((x) => x.decision_id === a.decision_id && x.kind === 'manual').length < 2)) throw new Fail(409, 'required', 'This alternative is part of every decision'); };
export function register(plainOn: On) {
  const on: On = (method, path, handler) => plainOn(method, path, (ctx) => { const known = KNOWN[path.replace(/\/:id$/, '')]; if (known && method !== 'GET') { strict(ctx.body, known); for (const i of (ctx.body.items as Body[] | undefined) ?? []) strict(i, ITEM); } return handler(ctx); });
  const deletes = <R extends { id: string }>(path: string, list: R[], what: string, check: (r: R) => void = () => {}) => on('DELETE', `${path}/:id`, ({ params }) => { const r = find(list, params[0], what); check(r); list.splice(list.indexOf(r), 1); return null; });

  on('GET', '/intel/decisions', () => page(decisions.map(show)));
  on('GET', '/intel/decisions/:id', ({ params }) => show(find(decisions, params[0], 'decision')));
  on('POST', '/intel/decisions', ({ body }) => {
    checkDecision(body); if (!String(body.question ?? '').trim()) invalid('Write the question.');
    const d = decision(uid('dec'), String(body.question), body as Partial<StoredDecision>); decisions.unshift(d); note(d.id, 'opened', d.question);
    alternatives.push(alt(uid('alt'), d.id, d.workaround || 'What I do today', 'manual'), alt(uid('alt'), d.id, 'Do nothing', 'nothing')); return show(d);
  });
  on('PATCH', '/intel/decisions/:id', ({ params, body }) => {
    const d = find(decisions, params[0], 'decision'); const { version: _v, ...changes } = body;
    if (d.status === 'decided' && Object.keys(changes).some((k) => k !== 'revisit_when')) throw new Fail(409, 'decided', 'This is decided. Open it again to change it.');
    if (d.hypothesis_locked_at && changes.hypothesis !== undefined && changes.hypothesis !== d.hypothesis) throw new Fail(409, 'locked', 'The hypothesis was locked with the first evidence.');
    checkDecision(body); bump(d, body); d.updated_at = now(); return show(d);
  });
  on('POST', '/intel/decisions/:id/decide', ({ params, body }) => {
    const d = find(decisions, params[0], 'decision'); if (d.status === 'decided') throw new Fail(409, 'decided', 'This is decided already. Open it again first.');
    if (!String(body.reason ?? '').trim() || !String(body.wrong_if ?? '').trim()) invalid('Give the reason, and what would show that you are wrong.');
    Object.assign(d, { status: 'decided', ...body, version: d.version + 1, updated_at: now() }); note(d.id, 'decided', 'Decided', { recommendation: body.recommendation as I.Recommendation, reason: String(body.reason), wrong_if: String(body.wrong_if) }); return show(d);
  });
  on('POST', '/intel/decisions/:id/reopen', ({ params, body }) => {
    const d = find(decisions, params[0], 'decision'); if (d.status !== 'decided') throw new Fail(409, 'invalid_state', 'Only a decided question can be opened again.'); if (!String(body.reason ?? '').trim()) invalid('Say what changed.');
    Object.assign(d, { status: 'reopened', recommendation: null, reason: null, wrong_if: null, version: d.version + 1, updated_at: now() }); note(d.id, 'reopened', 'Reopened', { reason: String(body.reason) }); return show(d);
  });
  on('GET', '/intel/decisions/:id/history', ({ params }) => ({ items: history.filter((h) => h.decision_id === params[0]).map(({ decision_id: _d, ...h }) => h) }));
  on('POST', '/intel/decisions/:id/estimate', ({ params, body }) => { const d = find(decisions, params[0], 'decision'); if (d.status === 'decided') throw new Fail(409, 'decided', 'This is decided. Open it again to change it.'); d.estimate = estimateOf(body as unknown as I.EstimateInput, d.hours_ceiling); d.version += 1; return d.estimate; });
  on('GET', '/intel/decisions/:id/matrix', ({ params, search }) => matrixOf(find(decisions, params[0], 'decision').id, search.get('only_differences') === 'true'));
  const taskFeatures = (id: string, task: string) => { const snaps = new Set(snapshots.filter((s) => alternatives.some((a) => a.id === s.alternative_id && a.decision_id === id)).map((s) => s.id)); return features.filter((f) => snaps.has(f.snapshot_id) && taskKey(f.task) === taskKey(task)); };
  on('PATCH', '/intel/decisions/:id/tasks', ({ params, body }) => { const to = String(body.to).trim(); if (!to) invalid('Write the task.'); if (taskKey(to) !== taskKey(String(body.from)) && taskFeatures(params[0]!, to).length) throw new Fail(409, 'duplicate', 'There is a row with this task already.'); for (const f of taskFeatures(params[0]!, String(body.from))) f.task = to; return {}; });
  on('DELETE', '/intel/decisions/:id/tasks', ({ params, search }) => { for (const f of taskFeatures(params[0]!, search.get('task')!)) features.splice(features.indexOf(f), 1); return null; });

  on('GET', '/intel/alternatives', ({ search }) => page(mine(alternatives, search)));
  const unique = (decision_id: string, a: { name: string; aliases?: string[] }, self?: string) => { if (!a.name?.trim()) invalid('Write a name.'); const same = alternatives.find((x) => x.decision_id === decision_id && x.id !== self && names(x).some((n) => names(a).includes(n))); if (same) throw new Fail(409, 'duplicate', 'Another alternative already has this name', { id: same.id }); };
  on('POST', '/intel/alternatives', ({ body }) => { const a = { id: uid('alt'), version: 1, ...body } as I.Alternative; unique(a.decision_id, a); alternatives.push(a); return a; });
  on('PATCH', '/intel/alternatives/:id', ({ params, body }) => { const a = find(alternatives, params[0], 'alternative'); unique(a.decision_id, { ...a, ...body }, a.id); if (body.kind !== undefined && body.kind !== a.kind) needed(a); return bump(a, body); });
  deletes('/intel/alternatives', alternatives, 'alternative', (a) => { needed(a); if (snapshots.some((s) => s.alternative_id === a.id)) throw new Fail(409, 'has_sources', 'It has saved pages. Delete those first.'); });

  on('GET', '/intel/snapshots', ({ search }) => page(newest(snapshots.filter((s) => s.alternative_id === search.get('alternative_id') || alternatives.some((a) => a.id === s.alternative_id && a.decision_id === search.get('decision_id')))).map(view)));
  on('GET', '/intel/snapshots/:id', ({ params }) => view(find(snapshots, params[0], 'page')));
  on('POST', '/intel/snapshots', ({ body }) => {
    find(alternatives, String(body.alternative_id), 'alternative'); const failed = body.check === 'failed'; if (String(body.observed_on) > dayFrom(0)) invalid('The date is in the future.');
    const p = body.price as I.Price | null; if (p && (failed || (p.period === 'free') !== (p.amount === 0) || !/^[A-Z]{3}$/.test(p.currency))) invalid('The price is not valid.');
    if (failed && !String(body.failure ?? '').trim()) invalid('Say why the page could not be read.'); if (failed && String(body.text ?? '').trim()) invalid('A failed check has no text.'); if (!failed && !String(body.text ?? '').trim()) invalid('Paste the text of the page.');
    const s = { ...body, id: uid('snp'), text: failed ? null : String(body.text), failure: failed ? String(body.failure) : null, sha256: fakeHash(JSON.stringify(body)), created_at: now(), is_demo: false } as StoredSnapshot; const twin = snapshots.find((x) => x.alternative_id === s.alternative_id && x.sha256 === s.sha256); if (twin) throw new Fail(409, 'duplicate', 'This snapshot is already saved', { id: twin.id }); snapshots.push(s); return view(s);
  });
  deletes('/intel/snapshots', snapshots, 'page', (s) => { if (memos.some((m) => m.snapshot_ids.includes(s.id))) throw new Fail(409, 'in_use', 'A memo is based on this snapshot'); for (const f of features.filter((x) => x.snapshot_id === s.id)) features.splice(features.indexOf(f), 1); });
  on('PUT', '/intel/features', ({ body }) => {
    const s = find(snapshots, String(body.snapshot_id), 'page'); const task = String(body.task ?? '').trim(); const q = body.quote as { start: number; end: number } | null; if (!task) invalid('Write the task.'); if (s.check === 'failed') invalid('This page could not be read, so it says nothing.');
    const all = points(s.text!); if (body.state !== 'unknown' && (!q || q.start < 0 || q.end > all.length || q.start >= q.end)) throw new Fail(422, 'quote_needed', 'Select the words on the page that say so.');
    if (body.state === 'unavailable' && !ABSENT.test(all.slice(q!.start, q!.end).join(''))) throw new Fail(422, 'absence_not_stated', 'The quote does not say that this is missing. If the page says nothing, it is unknown');
    lockHypothesis(alternatives.find((a) => a.id === s.alternative_id)!.decision_id);
    const old = features.findIndex((f) => f.snapshot_id === s.id && taskKey(f.task) === taskKey(task)); if (old >= 0) features.splice(old, 1);
    const f: Feature = { snapshot_id: s.id, observed_on: s.observed_on, task, state: body.state as I.FeatureState, text: body.state === 'unknown' ? '' : String(body.text ?? ''), quote: q && body.state !== 'unknown' ? { ...q, text: all.slice(q.start, q.end).join('') } : null }; features.push(f); const { task: _task, ...out } = f; return out;
  });

  on('GET', '/intel/evidence', ({ search }) => page(mine(evidence, search)));
  on('POST', '/intel/evidence', ({ body }) => {
    if (!String(body.title ?? '').trim()) invalid('Write a title.'); if (points(String(body.excerpt ?? '')).length > 600) invalid('The excerpt is longer than 600 characters.'); lockHypothesis(String(body.decision_id));
    const { handoff_id, ...rest } = body; if (handoff_id && !body.artifact_id) invalid('Say which artifact of the handoff this is'); const from = core.handoffs.find((h) => h.id === handoff_id); if (handoff_id && !from) throw new Fail(404, 'not_found', 'This request does not exist.'); if (handoff_id) used.add(String(handoff_id));
    const e = { artifact_id: null, ...rest, id: uid('evi'), from_agent: from?.from ?? null, created_at: now(), is_demo: false } as I.Evidence; evidence.unshift(e); return e;
  });
  deletes('/intel/evidence', evidence, 'evidence');

  on('GET', '/intel/feedback', ({ search }) => {
    const items = mine(feedback, search).filter((f) => (!search.get('kind') || f.kind === search.get('kind')) && (!search.get('origin_id') || f.origin_id === search.get('origin_id'))); const decision_id = search.get('decision_id');
    const notes = items.length ? ['These reports were not collected at random. Their number says nothing about how many people have the problem.', ...(items.some((f) => f.posted_on === null) ? [`${items.filter((f) => f.posted_on === null).length} without a date`] : [])] : [];
    return { ...page(items.map(showItem)), counts: countsOf(items), notes, can_undo: undo.origins.some((u) => u.decision_id === decision_id) } satisfies I.FeedbackList;
  });
  on('POST', '/intel/feedback/parse', ({ body }) => parse(String(body.decision_id), body.csv as string | undefined, body.text as string | undefined));
  on('POST', '/intel/feedback', ({ body }) => {
    const decision_id = String(body.decision_id); const import_id = String(body.import_id); const group = body.asked as I.Asked | null; const done = (added: number, already: number, items: StoredItem[]) => ({ items: items.map(showItem), counts: countsOf(feedback.filter((f) => f.decision_id === decision_id)), added, already });
    if (group && (!group.group.trim() || !Number.isInteger(group.of) || group.of < 1)) invalid('Name the group and how many people are in it.');
    const input = body.items as I.FeedbackInput[]; if (asked.has(import_id)) return done(0, input.length, feedback.filter((f) => f.import_id === import_id)); lockHypothesis(decision_id); asked.set(import_id, group);
    const items = input.map((x): StoredItem => {
      const f: StoredItem = { id: uid('fbk'), version: 1, cluster_id: null, decision_id, import_id, text: mask(x.text).text, author_ref: x.author ? fakeHash(x.author.toLowerCase()).slice(0, 32) : x.author_ref, source: x.source, url: x.url, posted_on: x.posted_on, kind: x.kind, origin_id: '', private: x.private, counterexample: x.counterexample, stale: x.posted_on === null ? null : daysBetween(x.posted_on, dayFrom(0)) > 365 };
      const same = feedback.find((k) => k.decision_id === decision_id && sameOrigin(k, f)); const o = same && origins.find((g) => g.id === same.origin_id);
      if (o) { o.item_ids.push(f.id); if (o.by === 'rule') o.reason = 'Same address'; f.origin_id = o.id; } else { f.origin_id = uid('org'); origins.push({ id: f.origin_id, decision_id, item_ids: [f.id], by: 'rule', reason: 'Only report' }); }
      feedback.push(f); return f;
    });
    return done(items.length, 0, items);
  });
  on('PATCH', '/intel/feedback/:id', ({ params, body }) => { const f = find(feedback, params[0], 'record'); bump(f, body); note(f.decision_id, 'corrected', 'A feedback record was corrected'); return showItem(f); });
  on('DELETE', '/intel/feedback/:id', ({ params }) => { const f = find(feedback, params[0], 'record'); feedback.splice(feedback.indexOf(f), 1); leave([f.id]); regroup(f.decision_id); note(f.decision_id, 'corrected', 'A feedback record was deleted'); return null; });

  on('GET', '/intel/origins', ({ search }) => originList(search.get('decision_id')!));
  on('POST', '/intel/origins/merge', ({ body }) => {
    const items = chosen(body); const id = items[0]!.decision_id; if (new Set(items.map((f) => f.origin_id)).size < 2) invalid('Choose records from two origins.'); if (!String(body.reason ?? '').trim()) invalid('Say why they come from one person or post.');
    remember('origins', id, 'The records were joined'); const moved = new Set(items.map((f) => f.origin_id)); const all = feedback.filter((f) => moved.has(f.origin_id)); const o = { id: uid('org'), decision_id: id, item_ids: all.map((f) => f.id), by: 'owner' as const, reason: String(body.reason) }; for (const f of all) f.origin_id = o.id; origins.push(o); regroup(id); return originList(id);
  });
  on('POST', '/intel/origins/split', ({ body }) => { const items = chosen(body); const id = items[0]!.decision_id; if (new Set(items.map((f) => f.origin_id)).size > 1) invalid('Choose records of one origin'); if (feedback.filter((f) => f.origin_id === items[0]!.origin_id).length === items.length) throw new Fail(409, 'invalid_state', 'Nothing would be left in this origin'); remember('origins', id, 'The records were separated'); const o = { id: uid('org'), decision_id: id, item_ids: items.map((f) => f.id), by: 'owner' as const, reason: 'Split by the owner' }; for (const f of items) f.origin_id = o.id; origins.push(o); regroup(id); return originList(id); });
  on('POST', '/intel/origins/undo', ({ body }) => { const id = String(body.decision_id); return originList(id, takeBack('origins', id)); });

  on('GET', '/intel/clusters', ({ search }) => clusterList(search.get('decision_id')!));
  on('POST', '/intel/clusters', ({ body }) => { if (!String(body.task ?? '').trim()) invalid('Write the task.'); if (clusters.some((x) => x.item_ids.some((i) => (body.item_ids as string[]).includes(i)))) throw new Fail(409, 'in_cluster', 'A record is already in another group'); const c = { ...body, id: uid('clu'), version: 1 } as StoredCluster; clusters.push(c); return showCluster(c); });
  on('PATCH', '/intel/clusters/:id', ({ params, body }) => { const c = find(clusters, params[0], 'group'); if (body.task !== undefined && !String(body.task).trim()) invalid('Write the task.'); bump(c, body); if (body.item_ids) leave(body.item_ids as string[], c.id); return showCluster(c); });
  deletes('/intel/clusters', clusters, 'group');
  on('POST', '/intel/clusters/undo', ({ body }) => { const id = String(body.decision_id); const undone = takeBack('clusters', id); return clusterList(id, undone); });
  on('POST', '/intel/clusters/:id/merge', ({ params, body }) => { const a = find(clusters, params[0], 'group'); const b = find(clusters, String(body.other_id), 'group'); if (a === b || a.decision_id !== b.decision_id) invalid('Choose another group of this decision.'); remember('clusters', a.decision_id, 'The groups were joined'); a.item_ids = [...new Set([...a.item_ids, ...b.item_ids])]; a.version += 1; clusters.splice(clusters.indexOf(b), 1); return clusterList(a.decision_id); });
  on('POST', '/intel/clusters/:id/split', ({ params, body }) => { const c = find(clusters, params[0], 'group'); const ids = (body.item_ids as string[]).filter((i) => c.item_ids.includes(i)); if (!ids.length || ids.length === c.item_ids.length) invalid('Choose some of its records, not all.'); if (!String(body.task ?? '').trim()) invalid('Write the task of the new group.'); remember('clusters', c.decision_id, 'The group was split'); c.item_ids = c.item_ids.filter((i) => !ids.includes(i)); c.version += 1; clusters.push({ id: uid('clu'), version: 1, decision_id: c.decision_id, task: String(body.task), trigger: '', friction: '', consequence: '', item_ids: ids }); return clusterList(c.decision_id); });

  on('GET', '/intel/decisions/:id/memos', ({ params }) => page(memos.filter((m) => m.decision_id === params[0]).map(memoView)));
  on('POST', '/intel/decisions/:id/memos', ({ params, body }) => {
    const d = find(decisions, params[0], 'decision'); const { confirm_unsupported, ...b } = body as unknown as I.MemoInput & { confirm_unsupported?: true };
    for (const k of ['recommendation', 'best_for', 'best_against', 'decisive_reason', 'wrong_if', ...(d.objective.market ? ['demand_behaviour', 'stop_rule'] : [])] as const) if (!String(b[k as keyof I.MemoInput] ?? '').trim()) invalid(`${k.replaceAll('_', ' ')} is needed.`, { field: k });
    const unsupported = (['best_for', 'best_against', 'decisive_reason', 'learning_artifact'] as const).flatMap((field) => [...(b[field] ?? '').matchAll(DEMAND)].map((m) => m[0].trim()).filter((s) => !DOUBT.test(s)).map((sentence) => ({ field, sentence })));
    if (unsupported.length && !confirm_unsupported) throw new Fail(422, 'unsupported_demand', `${unsupported[0]!.field}: counts of records do not show this`, { items: unsupported });
    const { evidence_ids, ...words } = b; const used2 = evidenceOf(d.id).filter((e) => evidence_ids.includes(e.id)); const counts = countsOf(feedback.filter((f) => f.decision_id === d.id)); const number = memos.filter((m) => m.decision_id === d.id).length + 1;
    const m: StoredMemo = { ...words, id: uid('mem'), decision_id: d.id, number, created_at: now(), sha256: fakeHash(JSON.stringify(b) + number), evidence: used2.map(({ id, title, strength, side, private: p }) => ({ id, title, strength, side, private: p })), counts, matrix_sha256: matrixHash(d.id), unsupported, leads_with: used2.some((e) => e.strength === 'observed' || e.strength === 'independent') ? null : 'No credible evidence yet', based_on: { counts: JSON.stringify(counts), matrix: matrixHash(d.id), evidence: evidenceOf(d.id).length }, snapshot_ids: columnsOf(d.id).flatMap((c) => c.snaps.map((s) => s.id)) };
    memos.unshift(m); note(d.id, 'memo', `Memo ${number}`, { recommendation: b.recommendation, reason: b.decisive_reason, wrong_if: b.wrong_if }); return memoView(m);
  });
  on('POST', '/intel/memos/:id/export', ({ params }) => write(find(memos, params[0], 'memo')));
  on('POST', '/intel/memos/:id/share', ({ params, body }) => { const a = write(find(memos, params[0], 'memo')); return core.askToShare({ from: 'radar', to: body.to as T.AgentSlug, title: a.title, note: String(body.note ?? ''), intent: 'Consider this product decision', expected_output: 'A product brief or a plan', artifact_ids: [a.id] }); });

  on('GET', '/intel/trials', ({ search }) => page(mine(trials, search)));
  on('POST', '/intel/trials', ({ body }) => { if (!String(body.claim ?? '').trim()) invalid('Write the claim.'); const t = { ...body, id: uid('tri'), version: 1, status: 'proposed', started_on: null, closed_on: null, result: null, outcome: null, owner_decision: null, created_at: now() } as unknown as I.Trial; trials.unshift(t); return t; });
  on('PATCH', '/intel/trials/:id', ({ params, body }) => {
    const t = find(trials, params[0], 'trial'); if (body.version !== undefined && body.version !== t.version) bump(t, body); const next = { ...t, ...body } as I.Trial; if (t.status === 'closed' || t.status === 'abandoned') throw new Fail(409, 'locked', 'This trial has ended.'); if (t.status === 'running' && LOCKED.some((k) => next[k] !== t[k])) throw new Fail(409, 'locked', 'The claim, rules and prediction were locked at the start.');
    if (next.hours_cap !== null && next.hours_cap <= 0) invalid('The hours must be above 0.');
    const missing = (keys: readonly (keyof I.Trial)[]) => keys.filter((k) => next[k] === null || next[k] === ''); const need = next.status === 'running' ? missing(LOCKED) : next.status === 'closed' ? missing(['result', 'outcome', 'owner_decision']) : []; if (need.length) invalid(`Still missing: ${need.join(', ').replaceAll('_', ' ')}.`, { fields: need });
    if (next.status === 'closed' && t.status !== 'running') throw new Fail(409, 'invalid_state', 'Start the trial first.');
    const began = t.status === 'proposed' && next.status === 'running'; const ends = next.status === 'closed'; bump(t, body); if (began) t.started_on = dayFrom(0); if (ends) { t.closed_on = dayFrom(0); note(t.decision_id, 'trial_closed', `Trial closed: ${t.outcome}. ${t.claim}`, { reason: t.owner_decision }); } return t;
  });
  on('GET', '/intel/changes', ({ search }) => page(changesOf(search.get('decision_id')!)));
  on('PATCH', '/intel/changes/:id', ({ params, body }) => { const c = find(decisions.flatMap((d) => changesOf(d.id)), params[0], 'change'); marks.set(c.id, body.changes_decision as boolean | null); note(c.decision_id, 'change_marked', body.changes_decision ? `A change at ${c.alternative.name} was marked as changing the decision` : `A change at ${c.alternative.name} was marked as not changing the decision`); return { ...c, changes_decision: body.changes_decision }; });

  on('GET', '/intel/decisions/:id/suggestions', ({ params }) => page(suggestions.filter((s) => s.decision_id === params[0])));
  on('POST', '/intel/decisions/:id/suggest', ({ params, body }) => {
    const s: I.Suggestion = { id: uid('sug'), decision_id: find(decisions, params[0], 'decision').id, part: body.part as I.Part, status: 'generating', provider: 'mock', model: 'mock-1', is_mock: true, dropped: 0, reason: null, items: [], created_at: now() }; suggestions.unshift(s);
    const fits = (x: { after: Body }) => s.part !== 'clusters' || (x.after.item_ids as string[]).every((i) => feedback.some((f) => f.id === i && f.decision_id === s.decision_id && !clusters.some((c) => c.item_ids.includes(i))));
    setTimeout(() => Object.assign(s, { status: 'ready', items: SUGGESTED[s.part].filter(fits).map((x) => ({ id: uid('sgi'), ...structuredClone(x), decision: null })) }), TEST ? 20 : 600); return { suggestion: s, run: core.run(uid('run'), 'radar', 'Suggest', 'running', 0) };
  });
  on('POST', '/intel/suggestions/:id/items/:item', ({ params, body }) => {
    const s = find(suggestions, params[0], 'suggestion'); const i = find(s.items, params[1], 'suggestion'); if (i.decision) throw new Fail(409, 'invalid_state', 'This was decided already.');
    if (body.decision === 'accept' && s.part === 'clusters') { leave(i.after.item_ids as string[]); clusters.push({ ...(i.after as unknown as I.ClusterInput), id: uid('clu'), version: 1, decision_id: s.decision_id }); }
    if (body.decision === 'accept' && s.part === 'trial') trials.unshift({ ...(i.after as unknown as I.TrialInput), prediction: '', id: uid('tri'), version: 1, decision_id: s.decision_id, status: 'proposed', started_on: null, closed_on: null, result: null, outcome: null, owner_decision: null, created_at: now() });
    i.decision = body.decision as 'accept'; return s;
  });
  const used = new Set<string>();
  on('GET', '/intel/inbox', () => ({ items: core.handoffs.filter((h) => h.to === 'radar' && h.status === 'accepted' && !used.has(h.id)).map((h): I.InboxItem => ({ handoff_id: h.id, from: h.from, note: h.note, artifacts: core.artifacts.filter((a) => h.artifact_ids.includes(a.id)) })) }));
}
