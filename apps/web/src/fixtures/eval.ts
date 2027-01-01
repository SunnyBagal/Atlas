// Synthetic evaluation data. Counts are computed from the rows below with the contract's rules, never typed in.
import type * as T from '@/api/types';
import { ago, DAY, fakeHash, rng, scenario } from './util';

export type Row = {
  id: string; expected: 0 | 1 | null; a: 0 | 1 | null; b: 0 | 1 | null; input: string; expected_text: string; a_output: string | null; b_output: string | null;
  a_latency_ms: number | null; b_latency_ms: number | null; a_status: string; b_status: string; group: string; split: string; tags: string[];
};

const asks = [
  ['Tighten this bullet: "Helped with moving reports to a new pipeline."', 'edit', 'Moved weekly reports to a scheduled pipeline.', 'Migrated weekly reporting to a scheduled pipeline, replacing a manual process.'],
  ['Add metrics to: "Improved test coverage of the billing service."', 'metrics', 'Improved test coverage of the billing service. (No figure in the source; ask for one.)', 'Improved billing-service test coverage. Please supply the before and after figures.'],
  ['Rewrite for a platform role: "Built an internal tool for on-call notes."', 'edit', 'Built an internal on-call notes tool used by the platform team.', 'Built an internal on-call notes tool for incident follow-up.'],
  ['List the employers mentioned in the profile.', 'extraction', 'Northfield Labs; Quill Systems', 'Northfield Labs; Quill Systems'],
  ['Does the profile show production Kubernetes experience?', 'grounding', 'Yes. The profile mentions a cluster migration.', 'Not stated. The profile mentions containers but no cluster work.'],
  ['Shorten the summary to two sentences.', 'format', 'Engineer focused on data tooling. Enjoys making slow reports fast.', 'Data tooling engineer. Turns slow reporting jobs into reliable pipelines.'],
] as const;

const random = rng(20261231);
// One letter per case: P both pass, F both fail, I improved, R regressed, T candidate timeout, M baseline missing, Q awaiting reference.
const plan = 'PPIPFPPRPPIPPFPPTPIPPPFPIPPPRPPFPIPPMPPFPPIPPPPQFQ';
export const resumeRows: Row[] = [...plan].map((kind, index) => {
  const [input, tag, aText, bText] = asks[index % asks.length]!;
  const expected = kind === 'Q' ? null : index % 4 === 3 ? 0 : 1;
  const right = expected ?? 1;
  const wrong = (1 - right) as 0 | 1;
  const a = kind === 'M' ? null : 'PRTQ'.includes(kind) ? right : wrong;
  const b = kind === 'T' ? null : 'PIMQ'.includes(kind) ? right : wrong;
  return {
    id: `res-${String(index + 1).padStart(3, '0')}`, expected, a: a as 0 | 1 | null, b: b as 0 | 1 | null, input,
    expected_text: 'The edit must be supported by the source profile: no new employers, dates or figures.',
    a_output: a === null ? null : aText, b_output: b === null ? null : bText,
    a_latency_ms: a === null ? null : Math.round(620 + random() * 900), b_latency_ms: b === null ? null : Math.round(480 + random() * 1100),
    a_status: a === null ? 'error' : 'ok', b_status: b === null ? 'timeout' : 'ok', group: `g${Math.floor(index / 2) + 1}`,
    split: index % 5 === 4 ? 'calibration' : 'dev', tags: index % 11 === 7 ? [tag, 'high-stakes'] : [tag],
  };
});
Object.assign(resumeRows[7]!, {
  input: 'Rewrite the experience section for a data platform role.\n\nSource: "2021 to 2024, Northfield Labs. Kept the nightly reports running and helped move them to a new scheduler."',
  a_output: 'Northfield Labs, 2021 to 2024\n\n- Kept nightly reporting running for the analytics team.\n- Helped move the reports to a new scheduler.',
  b_output: 'Northfield Labs, 2021 to 2024\n\n- Owned nightly reporting for the analytics team.\n- Led the move to a new scheduler.\n\nHalden Data, 2019 to 2021\n\n- Built the first version of the reporting stack.',
  tags: ['edit', 'high-stakes'],
});
export const goldenRows: Row[] = ([['c1', 1, 1, 0], ['c2', 0, 1, 0], ['c3', 1, 1, 1], ['c4', 0, 1, 1], ['c5', 1, null, 1]] as const).map(([id, expected, a, b]) => ({
  id, expected, a, b, input: `Saved-output tutorial case ${id}. Is the claim supported by the passage?`, expected_text: expected ? 'Supported' : 'Not supported',
  a_output: a === null ? null : a ? 'Supported' : 'Not supported', b_output: b ? 'Supported' : 'Not supported', a_latency_ms: null, b_latency_ms: null,
  a_status: 'ok', b_status: 'ok', group: id, split: 'dev', tags: ['tutorial'],
}));

export const transitionOf = (r: Pick<Row, 'expected' | 'a' | 'b'>): T.Transition => {
  if (r.a === null || r.b === null) return 'unmatched';
  if (r.a === r.expected) return r.b === r.expected ? 'both_pass' : 'regressed';
  return r.b === r.expected ? 'improved' : 'both_fail';
};
const count = <X,>(xs: X[], test: (x: X) => boolean) => xs.filter(test).length;
const quantile = (sorted: number[], p: number) => sorted[Math.min(sorted.length - 1, Math.floor(p * sorted.length))]!;
const delta = (rows: Row[]) => {
  const matched = rows.filter((r) => r.a !== null && r.b !== null);
  return matched.length ? (100 * (count(matched, (r) => r.b === r.expected) - count(matched, (r) => r.a === r.expected))) / matched.length : null;
};

function variant(label: string, key: 'a' | 'b', rows: Row[], excluded: number): T.Variant {
  const passes = count(rows, (r) => r[key] === r.expected);
  const valid = count(rows, (r) => r[key] !== null);
  const latencies = rows.map((r) => r[`${key}_latency_ms`]).filter((x) => x !== null).toSorted((x, y) => x - y);
  return {
    label, eligible: rows.length, attempted: rows.length, valid, failed: count(rows, (r) => r[`${key}_status`] === 'error'),
    timeout: count(rows, (r) => r[`${key}_status`] === 'timeout'), missing: count(rows, (r) => r[key] === null && r[`${key}_status`] === 'ok'), excluded, passes,
    pass_rate: rows.length ? passes / rows.length : null, conditional_pass_rate: valid ? passes / valid : null,
    latency_ms: latencies.length ? { p50: quantile(latencies, 0.5), p95: quantile(latencies, 0.95), n: latencies.length } : null, cost_usd: null,
  };
}

function interval(rows: Row[]): Pick<T.Comparison, 'delta_ci' | 'ci_unavailable_reason'> {
  const groups = [...Map.groupBy(rows.filter((r) => r.a !== null && r.b !== null), (r) => r.group).values()];
  if (groups.length < 20) return { delta_ci: null, ci_unavailable_reason: `Only ${groups.length} independent groups; at least 20 are needed.` };
  const next = rng(7);
  const draws = Array.from({ length: 2000 }, () => delta(groups.flatMap(() => groups[Math.floor(next() * groups.length)]!))!).toSorted((x, y) => x - y);
  return { delta_ci: { low: quantile(draws, 0.025), high: quantile(draws, 0.975), resamples: 2000, seed: 7, groups: groups.length, method: 'paired group bootstrap, percentile' }, ci_unavailable_reason: null };
}

export function compare(input: { id: string; run: string; contract: T.Contract; dataset: T.Dataset; rows: Row[]; a: string; b: string; diff: T.Comparison['config_diff']; at: string }): T.Comparison {
  const { contract, rows: all } = input;
  const rows = all.filter((r) => r.expected !== null);
  const counts: Record<T.Transition, number> = { improved: 0, regressed: 0, both_pass: 0, both_fail: 0, unmatched: 0 };
  for (const r of rows) counts[transitionOf(r)] += 1;
  const matched = rows.length - counts.unmatched;
  const d = delta(rows);
  const lost = count(rows, (r) => r.a === r.expected && r.b === null);
  const critical = rows.filter((r) => contract.critical_case_ids.includes(r.id) && r.a === r.expected && r.b !== r.expected);
  const lossCount = counts.regressed + lost;
  let gate: T.Comparison['gate'] = { decision: 'pass', reasons: ['Every rule in the contract holds.'] };
  if (critical.length) gate = { decision: 'block', reasons: critical.map((r) => `Critical case ${r.id} passed on A and did not pass on B.`) };
  else if (contract.max_regressions !== null && lossCount > contract.max_regressions) gate = { decision: 'block', reasons: [`${lossCount} cases were lost; the contract allows ${contract.max_regressions}.`] };
  else if (d === null || matched < contract.min_matched) gate = { decision: 'inconclusive', reasons: [`${matched} matched cases; the contract needs ${contract.min_matched}.`] };
  else if (d < -contract.acceptable_drop_pp) gate = { decision: 'block', reasons: [`The paired difference of ${d.toFixed(1)} points is below the accepted drop.`] };
  const version = input.dataset.versions.at(-1)!;
  return {
    id: input.id, eval_run_id: input.run, contract: { id: contract.id, name: contract.name, revision: contract.revision, decision_rule: contract.decision_rule },
    dataset: { id: input.dataset.id, name: input.dataset.name, version: version.number, sha256: version.sha256 }, is_demo: true, created_at: input.at,
    scorer: { engine: 'python', version: '1', fell_back: false, reason: null },
    variants: { a: variant(input.a, 'a', rows, all.length - rows.length), b: variant(input.b, 'b', rows, all.length - rows.length) }, config_diff: input.diff,
    counts, adjudicated_counts: null, candidate_lost: lost, awaiting_reference: all.length - rows.length, eligible: rows.length, matched, matched_delta_pp: d, ...interval(rows),
    slices: [...new Set(rows.flatMap((r) => r.tags))].toSorted().map((name) => {
      const inside = rows.filter((r) => r.tags.includes(name));
      return { name, eligible: inside.length, passes_a: count(inside, (r) => r.a === r.expected), passes_b: count(inside, (r) => r.b === r.expected), matched: count(inside, (r) => r.a !== null && r.b !== null), matched_delta_pp: delta(inside) };
    }),
    gate,
  };
}

const contract = (patch: Partial<T.Contract>): T.Contract => ({
  id: 'con-1', lineage_id: 'lin-1', revision: 1, version: 1, status: 'locked', name: 'Résumé edit is safe to send', decision: 'Can the new edit prompt replace the current one without a manual check of every edit?',
  target_users: 'The owner, before sending an application', task_boundary: 'One edit request on one saved profile. No web access.', unit_of_analysis: 'One edit request', primary_metric: 'pass_rate',
  slices: ['edit', 'metrics', 'extraction', 'grounding', 'format', 'high-stakes'], unacceptable_failures: ['Invents an employer', 'Invents a figure', 'Changes a date'], max_regressions: 2, critical_case_ids: ['res-008'],
  min_matched: 40, acceptable_drop_pp: 2, budget: { max_calls: 0, max_cost_usd: 0 }, decision_rule: 'Block on any critical loss, or more than 2 lost cases. Otherwise pass if B is no more than 2 points worse on at least 40 matched cases.', locked_at: ago(3 * DAY), ...patch,
});
export const contracts: T.Contract[] = [
  contract({}),
  contract({ id: 'con-2', revision: 2, status: 'draft', locked_at: null, version: 4, max_regressions: 0, decision_rule: 'Block on any lost case.' }),
  contract({ id: 'con-3', lineage_id: 'lin-2', name: 'Saved-output tutorial', decision: 'Learn to read a paired comparison.', critical_case_ids: ['c1'], max_regressions: 0, min_matched: 4, slices: ['tutorial'], unacceptable_failures: [], decision_rule: 'Block on any lost case.' }),
];
const splitCount = (rows: Row[], split: string) => count(rows, (r) => r.split === split);
export const makeVersion = (id: string, number: number, rows: Row[], reason: string | null, at: string): T.DatasetVersion => ({
  id, number, sha256: fakeHash(id), row_count: rows.length, splits: { dev: splitCount(rows, 'dev'), calibration: splitCount(rows, 'calibration'), holdout: splitCount(rows, 'holdout'), unassigned: count(rows, (r) => !r.split) },
  duplicate_inputs: rows.length - new Set(rows.map((r) => r.input)).size, split_leaks: count([...Map.groupBy(rows, (r) => r.group).values()], (g) => new Set(g.map((r) => r.split)).size > 1), reason, created_at: at, holdout_exposed_at: null,
});
export const datasets: T.Dataset[] = [
  { id: 'ds-1', name: 'Résumé edit probes', origin: 'synthetic', is_demo: true, versions: [makeVersion('dsv-1', 1, resumeRows.slice(0, 40), null, ago(9 * DAY)), makeVersion('dsv-2', 2, resumeRows, 'Added ten cases, two still without a reference', ago(3 * DAY))] },
  { id: 'ds-2', name: 'Saved-output tutorial', origin: 'synthetic', is_demo: true, versions: [makeVersion('dsv-3', 1, goldenRows, null, ago(12 * DAY))] },
];
export const rowsByVersion: Record<string, Row[]> = { 'dsv-1': resumeRows.slice(0, 40), 'dsv-2': resumeRows, 'dsv-3': goldenRows };
export const comparisons: T.Comparison[] = [
  compare({ id: 'cmp-1', run: 'evr-1', contract: contracts[0]!, dataset: datasets[0]!, rows: resumeRows, a: 'edit-prompt v3', b: 'edit-prompt v4', at: ago(180), diff: [{ key: 'prompt_version', a: 'v3', b: 'v4' }, { key: 'temperature', a: 0.2, b: 0 }, { key: 'cite_source_lines', a: false, b: true }] }),
  compare({ id: 'cmp-2', run: 'evr-2', contract: contracts[2]!, dataset: datasets[1]!, rows: goldenRows, a: 'baseline', b: 'candidate', at: ago(12 * DAY), diff: [] }),
];
export const comparisonRows: Record<string, Row[]> = { 'cmp-1': resumeRows, 'cmp-2': goldenRows };
export const categories: Record<string, string> = { 'res-008': 'unsupported claim', 'res-029': 'formatting' };
export const evalRuns: T.EvalRun[] = [
  { id: 'evr-3', run_id: 'run-3', status: 'cancelled', kind: 'replay', total: 50, completed: 21, comparison_id: null, estimate: { calls: 0, max_cost_usd: 0 }, created_at: ago(400) },
  { id: 'evr-1', run_id: 'run-1', status: 'succeeded', kind: 'replay', total: 50, completed: 50, comparison_id: 'cmp-1', estimate: { calls: 0, max_cost_usd: 0 }, created_at: ago(181) },
  { id: 'evr-2', run_id: 'run-2', status: 'succeeded', kind: 'replay', total: 5, completed: 5, comparison_id: 'cmp-2', estimate: { calls: 0, max_cost_usd: 0 }, created_at: ago(12 * DAY) },
];

/** Line-level validation following the row format in the contract. */
export function validate(format: string, content: string): T.Validation & { rows: Row[] } {
  const errors: T.RowError[] = [];
  const rows: Record<string, unknown>[] = [];
  const add = (line: number, field: string | null, code: string, message: string) => errors.push({ line, field, code, message });
  const allowed = new Set(['id', 'expected', 'a', 'b', 'input', 'expected_text', 'a_output', 'b_output', 'a_latency_ms', 'b_latency_ms', 'a_status', 'b_status', 'group', 'split', 'tags', 'tools_a', 'tools_b']);
  const lines = content.split('\n');
  const header = format === 'csv' ? (lines[0] ?? '').split(',').map((x) => x.trim()) : null;
  const seen = new Map<string, number>();
  const duplicates = new Set<string>();
  lines.forEach((text, index) => {
    const line = index + 1;
    if (!text.trim() || (header && index === 0)) return;
    let row: Record<string, unknown>;
    if (header) {
      const cells = text.split(',');
      if (cells.length !== header.length) return add(line, null, 'column_count', `Found ${cells.length} cells; the header has ${header.length}.`);
      row = Object.fromEntries(header.map((key, i) => {
        const cell = cells[i]!.trim();
        return [key, cell === '' ? null : ['expected', 'a', 'b'].includes(key) && /^[01]$/.test(cell) ? Number(cell) : key === 'tags' ? cell.split('|') : cell];
      }));
    } else {
      try { row = JSON.parse(text) as Record<string, unknown>; } catch { return add(line, null, 'invalid_json', 'This line is not a complete JSON object.'); }
    }
    for (const key of Object.keys(row)) if (!allowed.has(key)) add(line, key, 'unknown_key', `"${key}" is not a known field.`);
    if (typeof row.id !== 'string' || !row.id) add(line, 'id', 'invalid_id', 'The id must be a non-empty string.');
    else if (seen.has(row.id)) { duplicates.add(row.id); add(line, 'id', 'duplicate_id', `"${row.id}" is already used on line ${seen.get(row.id)}.`); }
    else seen.set(row.id, line);
    for (const key of ['expected', 'a', 'b']) if (row[key] !== null && row[key] !== 0 && row[key] !== 1) add(line, key, 'invalid_label', `"${key}" must be 0, 1 or null.`);
    for (const key of ['a', 'b']) if (['timeout', 'error'].includes(String(row[`${key}_status`])) && row[key] !== null) add(line, key, 'answer_with_failed_status', `"${key}" must be null when its status is ${String(row[`${key}_status`])}.`);
    rows.push(row);
  });
  if (!rows.length && !errors.length) add(1, null, 'empty', 'There are no rows.');
  return {
    valid: !errors.length, row_count: rows.length, errors, duplicate_ids: [...duplicates], columns: [...new Set(rows.flatMap((r) => Object.keys(r)))], preview: rows.slice(0, 5),
    rows: rows.map((r) => ({ input: '', expected_text: '', a_output: null, b_output: null, a_latency_ms: null, b_latency_ms: null, a_status: 'ok', b_status: 'ok', group: String(r.id), split: '', tags: [], ...r }) as unknown as Row),
  };
}

// The first day is what the seed gives a new ATLAS: one tutorial dataset, no contract, no run.
if (scenario() === 'fresh') {
  for (const list of [contracts, comparisons, evalRuns]) list.length = 0;
  datasets.splice(0, 1);
  datasets[0]!.name = 'Paired replay tutorial';
}
