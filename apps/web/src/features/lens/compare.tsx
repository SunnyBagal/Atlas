import { useInfiniteQuery, useQuery } from '@tanstack/react-query';
import { Check, Minus, Search, X } from 'lucide-react';
import { useRef } from 'react';
import { Link, useNavigate, useParams, useSearchParams } from 'react-router';
import { useHotkeys, useMedia, useParam, useSubject } from '@/app/hooks';
import { api, type CaseFilter, q } from '@/api/endpoints';
import type { CaseRow, Comparison, Variant } from '@/api/types';
import { cost, date, dateTime, duration, percent, plural, points, value } from '@/ui/format';
import { Button, Empty, Loaded } from '@/ui/kit';
import { DECISIONS, Status } from '@/ui/status';
import { CaseReader } from './case-reader';
import { FAILURES, transitionLabel, TransitionLabel, TRANSITIONS } from './shared';
import { PairStrip } from './strip';

export default function Compare() {
  const { id } = useParams();
  const [asked] = useParam('comparison_id');
  const comparisons = useQuery(q.comparisons());
  return <Loaded query={comparisons} lines={8}>{({ items }) => {
    const current = id ?? asked ?? items[0]?.id;
    if (!current) return <Empty title="Nothing to compare yet" action={<div className="row wrap"><Link className="btn primary" to="/lens/datasets?import=tutorial">Try the five-case tutorial</Link><Link className="btn" to="/lens/contracts">Write a contract</Link></div>}>Import saved outputs from two versions, lock a contract that says what counts as good enough, then run them. The tutorial uses synthetic data.</Empty>;
    return <Bench key={current} id={current} all={items} />;
  }}</Loaded>;
}
function Bench({ id, all }: { id: string; all: Comparison[] }) {
  const comparison = useQuery(q.comparison(id));
  const c = comparison.data;
  useSubject('comparison', c?.id, c ? `the comparison of ${c.variants.a.label} and ${c.variants.b.label}` : undefined);
  return <Loaded query={comparison} lines={8}>{(data) => <Laboratory comparison={data} all={all} />}</Loaded>;
}

function Laboratory({ comparison: c, all }: { comparison: Comparison; all: Comparison[] }) {
  const [transition, setTransition] = useParam('transition');
  const phone = useMedia('(max-width: 720px)');
  const ci = c.delta_ci;
  const gate = <section className={`gate-box ${c.gate.decision}`}><h2>Gate</h2><p className="decision"><Status value={c.gate.decision} label={DECISIONS[c.gate.decision]} /></p><ul>{c.gate.reasons.map((r) => <li key={r}>{r}</li>)}</ul><details><summary>The rule</summary><p className="muted">{c.contract.decision_rule}</p><Link className="link" to={`/lens/contracts/${c.contract.id}`}>{c.contract.name}, revision {c.contract.revision}</Link></details></section>;
  return (
    <div className="compare-box"><div className="compare">
      <h1 className="sr">Compare {c.variants.a.label} and {c.variants.b.label}</h1>
      <div className="compare-main">
        <Versions comparison={c} all={all} />
        <section className="figure" aria-label="Primary metric">
          <PairStrip comparison={c} selected={transition} onSelect={setTransition} below={phone ? gate : null} />
          <p className="delta"><strong>{points(c.matched_delta_pp)}</strong> paired difference on {plural(c.matched, 'matched case')}. <span className="muted">{ci ? `Interval ${points(ci.low)} to ${points(ci.high)} (${ci.method}, ${ci.resamples.toLocaleString()} resamples, ${ci.groups} groups, seed ${ci.seed}).` : `No interval: ${c.ci_unavailable_reason ?? 'not measured'}`}</span></p>
          {c.candidate_lost || c.awaiting_reference ? <p className="muted">{c.candidate_lost ? `B gave no answer on ${plural(c.candidate_lost, 'case')} that A passed; ${c.candidate_lost === 1 ? 'it counts' : 'they count'} as lost. ` : ''}{c.awaiting_reference ? `${plural(c.awaiting_reference, 'case')} awaiting a reference, not scored.` : ''}</p> : null}
          {c.adjudicated_counts ? <p className="note">With your overrides: {TRANSITIONS.map((t) => `${c.adjudicated_counts![t.id]} ${t.label.toLowerCase()}`).join(', ')}. The result and the gate above keep the original grades.</p> : null}
        </section>
        <Cases comparison={c} />
      </div>
      <aside className="compare-side">
        {phone ? null : gate}
        <Slices comparison={c} />
        <details className="side-block"><summary>All counts by version</summary><Accounting a={c.variants.a} b={c.variants.b} /></details>
        <details className="side-block"><summary>How to replay this</summary><dl className="kv"><dt>Dataset</dt><dd><Link className="link" to={`/lens/datasets/${c.dataset.id}`}>{c.dataset.name}</Link>, version {c.dataset.version}{c.is_demo ? ', synthetic' : ''}</dd><dt>SHA-256</dt><dd><code>{c.dataset.sha256.slice(0, 16)}</code></dd><dt>Scorer</dt><dd>{c.scorer.engine === 'blood' ? 'Blood' : 'Python'} {c.scorer.version}{c.scorer.fell_back ? `, used because Blood failed: ${c.scorer.reason ?? 'no reason given'}` : ''}</dd><dt>Scored</dt><dd>{dateTime(c.created_at)}</dd></dl></details>
      </aside>
    </div></div>
  );
}

/** Both selectors list versions that were actually compared; there is no way to pick a pair without a result. */
function Versions({ comparison: c, all }: { comparison: Comparison; all: Comparison[] }) {
  const navigate = useNavigate();
  const open = (id: string | undefined) => { if (id) void navigate(`/lens/compare/${id}`); };
  const pool = all.some((x) => x.id === c.id) ? all : [c, ...all];
  const starts = [...new Map(pool.map((x) => [`${x.dataset.name}|${x.variants.a.label}`, x])).entries()];
  const here = `${c.dataset.name}|${c.variants.a.label}`;
  const partners = pool.filter((x) => `${x.dataset.name}|${x.variants.a.label}` === here);
  return (
    <section className="versions" aria-label="Versions">
      <div className="versions-head"><span className="muted">What changed</span>
        <label className="version"><b>A</b><select className="input" aria-label="Version A" value={here} onChange={(e) => open(starts.find(([key]) => key === e.target.value)?.[1].id)}>{starts.map(([key, x]) => <option key={key} value={key}>{x.variants.a.label} on {x.dataset.name}</option>)}</select></label>
        <label className="version"><b>B</b><select className="input" aria-label="Version B" value={c.id} onChange={(e) => open(e.target.value)}>{partners.map((x) => <option key={x.id} value={x.id}>{x.variants.b.label}, {date(x.created_at)}</option>)}</select></label>
      </div>
      {c.config_diff.length ? c.config_diff.map((d) => <div key={d.key} className="diff-row"><code>{d.key}</code><code>{value(d.a)}</code><code>{value(d.b)}</code></div>) : <p className="muted diff-none">No configuration difference was recorded for this pair.</p>}
    </section>
  );
}
function Slices({ comparison: c }: { comparison: Comparison }) {
  const [slice, setSlice] = useParam('slice');
  if (!c.slices.length) return null;
  return (
    <section><h2>Slices</h2>
      <table className="slices"><thead><tr><th>Slice</th><th className="num">A</th><th className="num">B</th><th className="num">of</th><th className="num">Paired</th></tr></thead><tbody>{c.slices.map((s) => (
        <tr key={s.name} className={slice === s.name ? 'on' : ''}><td><button type="button" className="link" aria-pressed={slice === s.name} onClick={() => setSlice(slice === s.name ? null : s.name)}>{s.name}</button></td><td className="num">{s.passes_a}</td><td className="num">{s.passes_b}</td><td className="num muted">{s.eligible}</td><td className="num">{s.matched_delta_pp === null ? 'n/a' : points(s.matched_delta_pp).replace(' pp', '')}</td></tr>))}</tbody></table>
      <p className="muted" style={{ fontSize: 12.5, marginTop: 6 }}>Paired difference in points. Small slices show direction only.</p>
    </section>
  );
}
function Accounting({ a, b }: { a: Variant; b: Variant }) {
  const rows: [string, (v: Variant) => string][] = [
    ['Eligible', (v) => String(v.eligible)], ['Attempted', (v) => String(v.attempted)], ['Valid answers', (v) => String(v.valid)], ['Errors', (v) => String(v.failed)], ['Timeouts', (v) => String(v.timeout)], ['Missing', (v) => String(v.missing)], ['Excluded', (v) => String(v.excluded)],
    ['Passed, of eligible', (v) => percent(v.pass_rate)], ['Passed, of valid', (v) => percent(v.conditional_pass_rate)],
    ['Latency p50', (v) => duration(v.latency_ms?.p50)], ['Latency p95', (v) => duration(v.latency_ms?.p95)], ['Latency samples', (v) => (v.latency_ms ? String(v.latency_ms.n) : 'none')], ['Cost', (v) => cost(v.cost_usd)],
  ];
  return <table className="slices"><thead><tr><th>Count</th><th className="num">A</th><th className="num">B</th></tr></thead><tbody>{rows.map(([label, get]) => <tr key={label}><td>{label}</td><td className="num">{get(a)}</td><td className="num">{get(b)}</td></tr>)}</tbody></table>;
}

export function Grade({ answer, expected }: { answer: 0 | 1 | null; expected: 0 | 1 | null }) {
  if (answer === null) return <span className="icon-line muted"><Minus aria-hidden />No answer</span>;
  if (expected === null) return <span className="muted">Not scored</span>;
  return answer === expected ? <span className="icon-line"><Check className="good" aria-hidden />Passed</span> : <span className="icon-line"><X className="bad" aria-hidden />Failed</span>;
}

export function useCases(comparisonId: string, filter: CaseFilter) {
  return useInfiniteQuery({ queryKey: ['eval', 'cases', comparisonId, filter], queryFn: ({ pageParam, signal }) => api.cases(comparisonId, filter, pageParam, signal), initialPageParam: null as string | null, getNextPageParam: (last) => last.next_cursor, placeholderData: (old) => old });
}
function Cases({ comparison: c }: { comparison: Comparison }) {
  const [params, setParams] = useSearchParams();
  const [caseId, openCase] = useParam('case');
  const filter: CaseFilter = { transition: params.get('transition') ?? undefined, slice: params.get('slice') ?? undefined, category: params.get('category') ?? undefined, q: params.get('q') ?? undefined };
  const cases = useCases(c.id, filter);
  const body = useRef<HTMLTableSectionElement>(null);
  const rows = cases.data?.pages.flatMap((p) => p.items) ?? [];
  const set = (key: string, text: string | null) => setParams((old) => { const next = new URLSearchParams(old); if (text) next.set(key, text); else next.delete(key); return next; }, { replace: true });
  const reset = () => setParams((old) => { const next = new URLSearchParams(old); for (const key of ['transition', 'slice', 'category', 'q']) next.delete(key); return next; });
  const active = Object.values(filter).some(Boolean);
  const move = (by: number) => {
    const buttons = [...(body.current?.querySelectorAll<HTMLButtonElement>('button[data-case]') ?? [])];
    const at = buttons.findIndex((b) => b === document.activeElement);
    buttons[at < 0 ? 0 : Math.max(0, Math.min(buttons.length - 1, at + by))]?.focus();
  };
  useHotkeys({ j: () => move(1), k: () => move(-1) });
  const describe = [filter.transition && transitionLabel(filter.transition as CaseRow['transition']).toLowerCase(), filter.slice && `slice "${filter.slice}"`, filter.category && `"${filter.category}"`, filter.q && `matching "${filter.q}"`].filter(Boolean).join(', ');
  return (
    <section className="cases" aria-label="Cases">
      <div className="cases-bar">
        <h2 aria-live="polite">{active ? <>{rows.length}{cases.hasNextPage ? '+' : ''} {rows.length === 1 ? 'case' : 'cases'}: {describe}</> : plural(cases.data && !cases.hasNextPage ? rows.length : c.eligible + c.awaiting_reference, 'case')}</h2>
        {active ? <Button small onClick={reset}><X />Show all cases</Button> : null}
        <span className="grow" />
        <select className="input" aria-label="Failure category" value={filter.category ?? ''} onChange={(e) => set('category', e.target.value)}><option value="">Any failure category</option>{FAILURES.map((f) => <option key={f}>{f}</option>)}</select>
        <span className="search-field"><Search aria-hidden /><input className="input" type="search" aria-label="Search cases" placeholder="Search cases" value={filter.q ?? ''} onChange={(e) => set('q', e.target.value)} /></span>
      </div>
      <Loaded query={cases}>{() => (rows.length ? (
        <div className="table-wrap cases-table"><table className="table"><thead><tr><th className="freeze">Case</th><th>Result</th><th>Expected</th><th>A</th><th>B</th><th>Failure category</th><th className="num">A latency</th><th className="num">B latency</th></tr></thead>
          <tbody ref={body}>{rows.map((r) => (
            <tr key={r.case_id} className={r.case_id === caseId ? 'on' : ''} onClick={(e) => { if (!(e.target as HTMLElement).closest('button')) openCase(r.case_id); }}>
              <th scope="row" className="freeze"><button type="button" className="link mono" data-case={r.case_id} onClick={() => openCase(r.case_id)}>{r.case_id}</button></th>
              <td><TransitionLabel id={r.transition} />{r.override ? <span className="tag" style={{ marginLeft: 8 }}>override on {r.override.variant.toUpperCase()}</span> : null}</td><td>{r.expected ?? <span className="muted">none</span>}</td><td><Grade answer={r.a} expected={r.expected} /></td><td><Grade answer={r.b} expected={r.expected} /></td>
              <td className={r.failure_category ? '' : 'muted'}>{r.failure_category ?? 'not set'}</td><td className="num muted">{r.a_latency_ms === null ? 'n/a' : duration(r.a_latency_ms)}</td><td className="num muted">{r.b_latency_ms === null ? 'n/a' : duration(r.b_latency_ms)}</td>
            </tr>))}</tbody></table>
          {cases.hasNextPage ? <div style={{ padding: 12 }}><Button small onClick={() => void cases.fetchNextPage()} why={cases.isFetchingNextPage && 'Loading'}>Load more cases</Button></div> : null}
        </div>) : <Empty title="No case matches">Remove a filter to see more.</Empty>)}</Loaded>
      <CaseReader comparison={c} rows={rows} caseId={caseId} onOpen={openCase} />
    </section>
  );
}
