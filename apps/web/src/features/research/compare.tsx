import { useQuery } from '@tanstack/react-query';
import { Link } from 'react-router';
import { type Comparison, type MetricCell, researchQ } from '@/api/research';
import { FirstVisit, NextStrip } from '@/ui/first-visit';
import { Button, Loaded, Overlay } from '@/ui/kit';
import { amount } from './review';
import { BASIS, FIELD, useGo } from './shared';

export default function Compare() {
  const [params, go] = useGo();
  const reviews = useQuery(researchQ.reviews());
  const asked = [...new Set((params.get('reviews') ?? '').split(',').filter(Boolean))].slice(0, 6);
  /** Without a choice two papers are shown, those with numbers before empty reviews, so that the page starts with a comparison. */
  const first = (reviews.data?.items ?? []).toSorted((a, b) => Number(b.results.length > 0) - Number(a.results.length > 0)).filter((r, i, all) => all.findIndex((x) => x.paper_id === r.paper_id) === i);
  const ids = asked.length ? asked : (first.length > 1 ? first : reviews.data?.items ?? []).slice(0, 2).map((r) => r.id);
  const papers = useQuery(researchQ.allPapers());
  const title = (id: string) => papers.data?.items.find((p) => p.id === id)?.title ?? 'Paper';
  const toggle = (id: string) => go({ reviews: (ids.includes(id) ? ids.filter((x) => x !== id) : [...ids, id]).join(',') || null }, true);
  const choose = (list: NonNullable<typeof reviews.data>['items']) => <fieldset className="stack"><legend className="sr">Reviews</legend>{list.map((r) => <label key={r.id} className="check rs-option"><input type="checkbox" checked={ids.includes(r.id)} disabled={!ids.includes(r.id) && ids.length >= 6} onChange={() => toggle(r.id)} /><span>{title(r.paper_id)}<span className="muted rs-below">{r.status === 'final' ? 'Final review' : 'Draft'}, based on {BASIS[r.basis]}</span></span></label>)}</fieldset>;
  return (
    <div className="page rs-wide">
      {reviews.data && reviews.data.items.length < 2 ? null : <div className="page-head"><div><h1>Compare</h1><p>{asked.length || (reviews.data?.items.length ?? 0) < 3 ? 'Your reviews side by side.' : `Two of your ${reviews.data!.items.length} reviews.`} Numbers are only comparable with the same unit, data and split.</p></div>{ids.length >= 2 ? <Button onClick={() => go({ choose: '1' })}>Choose reviews</Button> : null}</div>}
      <Loaded query={reviews} lines={6}>{({ items }) => items.length < 2 ? <FirstVisit title="See if two papers really agree" action={<Link className="btn primary lg" to="/prism/library">{items.length ? 'Review a second paper' : 'Review the first paper'}</Link>}
        example={<div className="rs-example-table"><table><thead><tr><th scope="col">Measure</th><th scope="col">Walks at work</th><th scope="col">Breaks and focus</th></tr></thead><tbody><tr><th scope="row">Mistakes found<span className="warn">Not comparable</span><span>Different texts</span></th><td><strong className="rs-value">12%</strong><span>one office, n = 40</span></td><td><strong className="rs-value">5%</strong><span>students, n = 210</span></td></tr><tr><th scope="row">Limitations</th><td>One day only</td><td>No sitting group</td></tr></tbody></table></div>}
        steps={[{ title: 'Review two papers', text: items.length ? 'You have one review. One more is enough.' : 'A draft is enough to compare.' }, { title: 'Put them side by side', text: 'Two to six reviews in one table.' }, { title: 'See what may be compared', text: 'Prism says when unit, data or split are different, and why.' }]}>Two numbers with the same name often measure different things. Here you see the numbers together with what they were measured on.</FirstVisit> : ids.length < 2 ? <section className="stack rs-choose"><h2>Choose 2 to 6 reviews</h2>{choose(items)}{ids.length === 1 ? <p className="muted" role="status">Choose one more.</p> : null}</section> : <><Table ids={ids} />
        <Overlay open={params.has('choose')} onClose={() => go({ choose: null }, true)} title="Choose 2 to 6 reviews"><div className="stack">{choose(items)}<div><Button variant="primary" onClick={() => go({ choose: null }, true)}>Show</Button></div></div></Overlay></>}</Loaded>
    </div>
  );
}
/** The first number that cannot be compared because a review does not say what it was measured on. */
function Gap({ table: t }: { table: Comparison }) {
  for (const m of t.metrics) for (const [i, c] of m.cells.entries()) {
    const open = c && !m.comparable ? [c.dataset ? '' : 'the data set', c.split ? '' : 'the split', c.n === null ? 'the number of cases' : ''].filter(Boolean) : [];
    const column = t.columns[i]!;
    if (open.length) return <NextStrip title={`${m.metric} cannot be compared yet`} action={<Link className="btn primary" to={`/prism/library/${column.paper.id}?view=review&review=${column.review_id}`}>Open this review</Link>}>The review of "{column.paper.title}" does not say {open.join(' and ')}.</NextStrip>;
  }
  return null;
}
const caveat = (c: MetricCell) => [c.dataset ?? 'data set unknown', c.split ? `${c.split} split` : 'split unknown', c.n === null ? 'n unknown' : `n = ${c.n.toLocaleString()}`].join(', ');
function Table({ ids }: { ids: string[] }) {
  const query = useQuery(researchQ.compare(ids));
  return <Loaded query={query} lines={8}>{(t: Comparison) => <><Gap table={t} />{(
    // Focusable, so that the keyboard can scroll it sideways.
    // oxlint-disable-next-line jsx-a11y/no-noninteractive-tabindex
    <div className="table-wrap panel" role="region" aria-label="Comparison" tabIndex={0}><table className="table rs-compare"><thead><tr><th scope="col">Measure</th>{t.columns.map((c) => <th key={c.review_id} scope="col"><Link className="link" to={`/prism/library/${c.paper.id}?review=${c.review_id}`}>{c.paper.title}</Link><span>{c.paper.year ?? 'year unknown'}, {c.status === 'draft' ? 'draft' : 'final'}, from {BASIS[c.basis]}</span></th>)}</tr></thead>
      <tbody>{t.metrics.map((m) => <tr key={m.metric}><th scope="row">{m.metric}<span className={m.comparable ? 'good' : 'warn'}>{m.comparable ? 'Comparable' : 'Not comparable'}</span>{m.why_not.map((w) => <span key={w}>{w}</span>)}</th>{m.cells.map((c, i) => <td key={t.columns[i]!.review_id}>{c ? <><strong className="rs-value">{amount(c)}</strong><span>{caveat(c)}</span></> : <span>Not reported</span>}</td>)}</tr>)}
        {t.rows.map((r) => <tr key={r.field}><th scope="row">{FIELD[r.field]}</th>{r.cells.map((c, i) => <td key={t.columns[i]!.review_id}>{c ?? <span>Not written</span>}</td>)}</tr>)}</tbody></table></div>)}</>}</Loaded>;
}
