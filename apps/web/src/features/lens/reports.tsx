import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { Link } from 'react-router';
import { useParam } from '@/app/hooks';
import { api, q } from '@/api/endpoints';
import { bytes, dateTime } from '@/ui/format';
import { FirstVisit } from '@/ui/first-visit';
import { Button, Empty, Field, InlineError, Loaded } from '@/ui/kit';
import './shared';

export default function Reports() {
  const client = useQueryClient();
  const comparisons = useQuery(q.comparisons());
  const artifacts = useQuery(q.artifacts({ agent: 'lens' }));
  const [, open] = useParam('artifact');
  const [chosen, setChosen] = useState('');
  const [format, setFormat] = useState<'markdown' | 'json'>('markdown');
  const current = comparisons.data?.items.find((c) => c.id === chosen) ?? comparisons.data?.items[0];
  const create = useMutation({ mutationFn: () => api.createReport(current!.id, format), onSuccess: (a) => { void client.invalidateQueries({ queryKey: ['artifacts'] }); open(a.id); } });
  if (comparisons.data && !comparisons.data.items.length && artifacts.data && !artifacts.data.items.length) {
    return <FirstVisit title="A result someone else can check" action={<Link className="btn primary lg" to="/lens/compare">Start with a comparison</Link>}
      example={<div className="stack"><strong className="ex-big">Edit prompt v3 and v4</strong><dl className="kv"><dt>Gate</dt><dd>Blocked</dd><dt>Passed</dt><dd>A 8 of 12, B 10 of 12</dd><dt>Reason</dt><dd>One critical case was lost</dd><dt>Dataset</dt><dd><code>59f73e44</code>, version 2</dd></dl></div>}>
      A report carries the counts, the gate decision and the hashes of the data. With them, another person can repeat the result.
    </FirstVisit>;
  }
  return (
    <div className="page reports">
      <div><h1>Reports</h1><p className="muted">A report carries the counts, the gate decision and the hashes someone needs to check it.</p></div>
      <form className="report-form" onSubmit={(e) => { e.preventDefault(); if (current) create.mutate(); }}>
        <Field label="Comparison"><select className="input" value={current?.id ?? ''} onChange={(e) => setChosen(e.target.value)}>{current ? null : <option value="">No comparison yet</option>}{comparisons.data?.items.map((c) => <option key={c.id} value={c.id}>{c.variants.a.label} and {c.variants.b.label}, {dateTime(c.created_at)}</option>)}</select></Field>
        <Field label="Format"><select className="input" value={format} onChange={(e) => setFormat(e.target.value as 'json')}><option value="markdown">Markdown, to read</option><option value="json">JSON, to process</option></select></Field>
        <Button type="submit" variant="primary" why={current ? create.isPending && 'Writing the report' : 'Run a comparison first'}>Write report</Button>
      </form>
      <InlineError error={comparisons.error ?? create.error} />
      <Loaded query={artifacts}>{({ items }) => (items.length ? <div className="table-wrap panel"><table className="table"><thead><tr><th>Report</th><th>Written</th><th>Format</th><th className="num">Size</th><th>SHA-256</th></tr></thead><tbody>{items.map((a) => <tr key={a.id}><td><button type="button" className="link" onClick={() => open(a.id)}>{a.title}</button>{a.is_demo ? <> <span className="tag">synthetic</span></> : null}</td><td className="muted">{dateTime(a.created_at)}</td><td>{a.mime.includes('json') ? 'JSON' : 'Markdown'}</td><td className="num muted">{bytes(a.size)}</td><td><code className="muted">{a.sha256.slice(0, 12)}</code></td></tr>)}</tbody></table></div>
        : <Empty title="No reports yet" action={<Link className="btn" to="/lens/compare">Open Compare</Link>}>Choose a comparison above and write its report.</Empty>)}</Loaded>
    </div>
  );
}
