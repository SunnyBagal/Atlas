import { useQuery } from '@tanstack/react-query';
import { Link } from 'react-router';
import { type Comparison, type MetricCell, researchQ } from '@/api/research';
import { Button, Empty, Loaded, Overlay } from '@/ui/kit';
import { amount } from './review';
import { BASIS, FIELD, useGo } from './shared';

export default function Compare() {
  const [params, go] = useGo();
  const ids = [...new Set((params.get('reviews') ?? '').split(',').filter(Boolean))].slice(0, 6);
  const reviews = useQuery(researchQ.reviews());
  const papers = useQuery(researchQ.allPapers());
  const title = (id: string) => papers.data?.items.find((p) => p.id === id)?.title ?? 'Paper';
  const toggle = (id: string) => go({ reviews: (ids.includes(id) ? ids.filter((x) => x !== id) : [...ids, id]).join(',') || null }, true);
  const choose = (list: NonNullable<typeof reviews.data>['items']) => <fieldset className="stack"><legend className="sr">Reviews</legend>{list.map((r) => <label key={r.id} className="check rs-option"><input type="checkbox" checked={ids.includes(r.id)} disabled={!ids.includes(r.id) && ids.length >= 6} onChange={() => toggle(r.id)} /><span>{title(r.paper_id)}<span className="muted rs-below">{r.status === 'final' ? 'Final review' : 'Draft'}, based on {BASIS[r.basis]}</span></span></label>)}</fieldset>;
  return (
    <div className="page rs-wide">
      <div className="page-head"><div><h1>Compare</h1><p>Your reviews side by side. Numbers are only comparable with the same unit, data and split.</p></div>{ids.length >= 2 ? <Button onClick={() => go({ choose: '1' })}>Choose reviews</Button> : null}</div>
      <Loaded query={reviews} lines={6}>{({ items }) => items.length < 2 ? <Empty title="Two reviews are needed" action={<Link className="btn primary" to="/prism/library">Open the library</Link>}>{items.length ? 'You have one review. Review a second paper to compare them.' : 'Review at least two papers first.'}</Empty> : ids.length < 2 ? <section className="stack rs-choose"><h2>Choose 2 to 6 reviews</h2>{choose(items)}{ids.length === 1 ? <p className="muted" role="status">Choose one more.</p> : null}</section> : <><Table ids={ids} />
        <Overlay open={params.has('choose')} onClose={() => go({ choose: null }, true)} title="Choose 2 to 6 reviews"><div className="stack">{choose(items)}<div><Button variant="primary" onClick={() => go({ choose: null }, true)}>Show</Button></div></div></Overlay></>}</Loaded>
    </div>
  );
}
const caveat = (c: MetricCell) => [c.dataset ?? 'data set unknown', c.split ? `${c.split} split` : 'split unknown', c.n === null ? 'n unknown' : `n = ${c.n.toLocaleString()}`].join(', ');
function Table({ ids }: { ids: string[] }) {
  const query = useQuery(researchQ.compare(ids));
  return <Loaded query={query} lines={8}>{(t: Comparison) => (
    // Focusable, so that the keyboard can scroll it sideways.
    // oxlint-disable-next-line jsx-a11y/no-noninteractive-tabindex
    <div className="table-wrap panel" role="region" aria-label="Comparison" tabIndex={0}><table className="table rs-compare"><thead><tr><th scope="col">Measure</th>{t.columns.map((c) => <th key={c.review_id} scope="col"><Link className="link" to={`/prism/library/${c.paper.id}?review=${c.review_id}`}>{c.paper.title}</Link><span>{c.paper.year ?? 'year unknown'}, {c.status === 'draft' ? 'draft' : 'final'}, from {BASIS[c.basis]}</span></th>)}</tr></thead>
      <tbody>{t.metrics.map((m) => <tr key={m.metric}><th scope="row">{m.metric}<span className={m.comparable ? 'good' : 'warn'}>{m.comparable ? 'Comparable' : 'Not comparable'}</span>{m.why_not.map((w) => <span key={w}>{w}</span>)}</th>{m.cells.map((c, i) => <td key={t.columns[i]!.review_id}>{c ? <><strong className="rs-value">{amount(c)}</strong><span>{caveat(c)}</span></> : <span>Not reported</span>}</td>)}</tr>)}
        {t.rows.map((r) => <tr key={r.field}><th scope="row">{FIELD[r.field]}</th>{r.cells.map((c, i) => <td key={t.columns[i]!.review_id}>{c ?? <span>Not written</span>}</td>)}</tr>)}</tbody></table></div>)}</Loaded>;
}
