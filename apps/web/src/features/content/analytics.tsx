import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { useNavigate } from 'react-router';
import { ApiError } from '@/api/client';
import { type Analytics, content, type Experiment, MEASURES, type Publication, type Saved, type Snapshot, type Span, sq } from '@/api/content';
import { useParam } from '@/app/hooks';
import { integer, percent, plural, words } from '@/ui/format';
import { FirstVisit, NextStrip } from '@/ui/first-visit';
import { Button, Empty, Field, InlineError, Loaded, Overlay, toast } from '@/ui/kit';
import { notThePost } from './record';
import { addDays, day, FORMATS, Outside, SaveError, shortDay, today } from './shared';

const NONE = 'unknown';
const rate = (v: number | null) => (v === null ? NONE : percent(v));
const named = (by: 'format' | 'topic', name: string) => (by === 'format' ? (FORMATS[name as keyof typeof FORMATS] ?? name) : name);
type Row = Analytics['posts'][number];
export default function AnalyticsPage() {
  const navigate = useNavigate();
  const [importing, setImporting] = useParam('import');
  const [adding, setAdding] = useState<Publication | null>(null);
  const [seen, setSeen] = useState<{ post: Publication; numbers: Saved } | null>(null);
  const recorded = useQuery(sq.publications());
  const trials = useQuery(sq.experiments());
  const [days, setDays] = useState('90');
  const [format, setFormat] = useState('');
  const [picked, setPicked] = useState<string | null>(null);
  const span: Span = { from: days ? addDays(today(), -Number(days)) : undefined, to: undefined, format: format || undefined };
  const analytics = useQuery({ ...sq.analytics(span), placeholderData: (old) => old });
  if (recorded.data && !recorded.data.items.length && analytics.data && !analytics.data.posts.length) {
    return <><FirstVisit title="See what people answered to" action={<Button variant="primary" className="lg" onClick={() => void navigate('/signal/archive?record=1')}>Record a post</Button>}
      steps={[{ title: 'Record a post', text: 'Its address, after you posted it.' }, { title: 'Add its numbers', text: 'Type them in, or import a CSV file.' }, { title: 'Compare', text: 'Only when there are enough posts to say something.' }]}
      example={<div className="stack"><ul className="sg-ex-bars">{([['A test that cannot fail', 4.1], ['Small batches, large noise', 2.6], ['How I read a matrix', 1.9]] as const).map(([t, v]) => <li key={t}><span>{t}</span><span className="sg-ex-bar" aria-hidden><i style={{ width: `${v * 20}%` }} /></span><span>{v}%</span></li>)}</ul><p className="muted">Three posts are too few to compare, and Signal says so.</p></div>}>
      Engagement is likes, replies, reposts and clicks, divided by impressions. Only numbers that you enter are used.
    </FirstVisit>{trials.data?.items.length ? <div className="page sg-analytics"><Experiments /></div> : null}</>;
  }
  const open = analytics.data?.posts.filter((p) => !p.latest).map((p) => p.publication) ?? [];
  return (
    <div className="page sg-analytics">
      <header className="page-head"><div><h1>Analytics</h1><p>Engagement is likes, replies, reposts and clicks, divided by impressions. Only numbers that you entered are used.</p></div><Button variant={open.length ? 'default' : 'primary'} onClick={() => setImporting('1')}>Import numbers</Button></header>
      {open[0] ? <NextStrip title={open.length === 1 ? 'One post has no numbers yet' : `${open.length} posts have no numbers yet`} action={<Button variant="primary" onClick={() => setAdding(open[0]!)}>Add its numbers</Button>}>{open.length === 1 ? '' : 'Start with '}{open[0].title}, posted {shortDay(open[0].published_on)}.</NextStrip> : null}
      <div className="row wrap sg-tools"><select className="input" aria-label="Period" value={days} onChange={(e) => setDays(e.target.value)}><option value="30">Last 30 days</option><option value="90">Last 90 days</option><option value="365">Last year</option><option value="">All time</option></select>
        <select className="input" aria-label="Format" value={format} onChange={(e) => setFormat(e.target.value)}><option value="">All formats</option>{Object.entries(FORMATS).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select></div>
      <Loaded query={analytics} lines={8}>{(a) => {
        const elsewhere = Boolean((days || format) && recorded.data?.items.length);
        if (!a.posts.length) return <Empty title={elsewhere ? 'No posts in this view' : 'No posts yet'} action={<Button onClick={() => void navigate('/signal/archive?record=1')}>Record a post</Button>}>{elsewhere ? 'Choose a longer period or all formats.' : 'Record a post first. Then you can add its numbers.'}</Empty>;
        const known = a.posts.filter((p) => p.engagement.value !== null);
        return (
          <><section className="stack panel sg-figure"><div className="page-head"><h2>Engagement by date</h2><span className="muted">{known.length} of {plural(a.posts.length, 'post')} measured</span></div>
            {known.length ? <Plot rows={known} picked={picked} onPick={setPicked} /> : <p className="muted">No post has all the numbers that a rate needs.</p>}
            {a.notes.length ? <ul className="sg-notes muted">{a.notes.map((n) => <li key={n}>{n}</li>)}</ul> : null}</section>
            <div className="table-wrap panel"><table className="table sg-numbers"><thead><tr><th>Post</th><th>Posted</th><th>Measured</th>{MEASURES.map((m) => <th key={m} className="num">{words(m)}</th>)}<th className="num">Engagement</th></tr></thead>
              <tbody>{a.posts.map(({ publication: p, latest: s, engagement: e }) => <tr key={p.id} data-picked={picked === p.id || undefined}><td><Outside url={p.url}>{p.title}</Outside></td><td>{shortDay(p.published_on)}</td><td>{s ? <button type="button" className="link" aria-label={`${shortDay(s.measured_on)}, numbers of ${p.title}`} onClick={() => setSeen({ post: p, numbers: s })}>{shortDay(s.measured_on)}</button> : <Button small onClick={() => setAdding(p)}>Add numbers</Button>}</td>
                {MEASURES.map((m) => <td key={m} className="num">{s?.[m] == null ? <span className="muted">{NONE}</span> : integer(s[m])}</td>)}<td className="num">{e.value === null ? <span className="muted">{NONE}</span> : <>{rate(e.value)}<br /><span className="muted">{integer(e.numerator)} of {integer(e.denominator)}</span></>}</td></tr>)}</tbody></table></div>
            <section className="stack"><h2>By format and topic</h2><p className="muted">{a.comparison.allowed ? '' : 'Too early to compare. '}{a.comparison.reason}</p>
              <div className="sg-two">{(['format', 'topic'] as const).map((by) => <table key={by} className="table sg-groups"><thead><tr><th>{words(by)}</th><th className="num">Posts measured</th><th className="num">Middle value</th></tr></thead><tbody>{a.groups.filter((g) => g.by === by).map((g) => <tr key={g.name}><td>{named(by, g.name)}</td><td className="num">{g.n}</td><td className="num">{rate(g.median)}</td></tr>)}</tbody></table>)}</div></section></>);
      }}</Loaded>
      <Experiments />
      <Overlay kind="center wide" title="Import numbers" open={importing !== null} onClose={() => setImporting(null)}>{importing !== null ? <Import onClose={() => setImporting(null)} /> : null}</Overlay>
      <Overlay title="Add numbers" open={adding !== null} onClose={() => setAdding(null)}>{adding ? <Manual post={adding} onClose={() => setAdding(null)} /> : null}</Overlay>
      {seen ? <Numbers {...seen} onClose={() => setSeen(null)} onAdd={() => { setSeen(null); setAdding(seen.post); }} /> : null}
    </div>
  );
}

const nice = (max: number) => { const unit = 10 ** Math.floor(Math.log10(max || 1)); return [1, 2, 2.5, 5, 10].map((s) => s * unit).find((s) => s * 4 >= max)!; };
/** One dot for each measured post. The table below has the same numbers. */
function Plot({ rows, picked, onPick }: { rows: Row[]; picked: string | null; onPick: (id: string | null) => void }) {
  const [hover, setHover] = useState<string | null>(null);
  const time = (r: Row) => new Date(`${r.publication.published_on}T00:00:00Z`).getTime();
  const times = rows.map(time); const [first, last] = [Math.min(...times), Math.max(...times)];
  const step = nice(Math.max(...rows.map((r) => r.engagement.value!)));
  const top = step * Math.max(1, Math.ceil(Math.max(...rows.map((r) => r.engagement.value!)) / step));
  const x = (r: Row) => (last === first ? 50 : ((time(r) - first) / (last - first)) * 100);
  const y = (v: number) => 100 - (v / top) * 100;
  const on = rows.find((r) => r.publication.id === (hover ?? picked));
  const shown = [...new Set(rows.map((r) => r.publication.format))];
  const ticks = Array.from({ length: Math.round(top / step) + 1 }, (_, i) => i * step);
  return (
    <figure className="sg-plot">
      {shown.length > 1 ? <figcaption className="row wrap">{shown.map((f) => <span key={f} className="icon-line"><i className="sg-dot" data-format={f ?? 'unknown'} aria-hidden />{f ? FORMATS[f] : 'Format unknown'}</span>)}</figcaption> : null}
      <div className="sg-field" role="group" aria-label={`Engagement of ${plural(rows.length, 'post')}`}>
        {ticks.map((t) => <div key={t} className="sg-tick" style={{ top: `${y(t)}%` }}><span>{percent(t).replace('.0%', '%')}</span></div>)}
        {rows.map((r) => <button key={r.publication.id} type="button" className="sg-hit" style={{ left: `${x(r)}%`, top: `${y(r.engagement.value!)}%` }} aria-pressed={picked === r.publication.id} aria-label={`${r.publication.title}, ${shortDay(r.publication.published_on)}: ${rate(r.engagement.value)}`}
          onPointerEnter={() => setHover(r.publication.id)} onPointerLeave={() => setHover(null)} onFocus={() => setHover(r.publication.id)} onBlur={() => setHover(null)} onClick={() => onPick(picked === r.publication.id ? null : r.publication.id)}><i className="sg-dot" data-format={r.publication.format ?? 'unknown'} /></button>)}
        {on ? <div className="tooltip sg-tip" data-side={x(on) > 55 ? 'left' : 'right'} style={{ left: `${x(on)}%`, top: `${y(on.engagement.value!)}%` }}><strong>{on.publication.title}</strong><br />{rate(on.engagement.value)}, {integer(on.engagement.numerator)} of {integer(on.engagement.denominator)} impressions</div> : null}
      </div>
      <div className="sg-axis muted"><span>{shortDay(new Date(first).toISOString())}</span>{last === first ? null : <span>{shortDay(new Date(last).toISOString())}</span>}</div>
    </figure>
  );
}

const existing = (e: unknown) => (e instanceof ApiError && e.code === 'duplicate' ? ((e.details as { items?: Snapshot[] } | undefined)?.items ?? []) : []);
function useSave(onClose: () => void) {
  const client = useQueryClient();
  return useMutation({ mutationFn: (rows: Snapshot[]) => content.saveMetrics(rows), onSuccess: ({ items }) => { void client.invalidateQueries({ queryKey: ['content', 'analytics'] }); toast(`Numbers for ${plural(items.length, 'post')} saved`); onClose(); } });
}
const key = (r: Snapshot) => `${r.publication_id} ${r.measured_on}`;
function Import({ onClose }: { onClose: () => void }) {
  const posts = useQuery(sq.publications());
  const [csv, setCsv] = useState('');
  const [left, setLeft] = useState<Set<string>>(new Set());
  const parse = useMutation({ mutationFn: () => content.parseMetrics(csv), onSuccess: () => setLeft(new Set()) });
  const save = useSave(onClose);
  const title = (id: string) => posts.data?.items.find((p) => p.id === id)?.title ?? 'A recorded post';
  const found = parse.data;
  const rows = found?.rows.filter((r) => !left.has(key(r))) ?? [];
  const old = existing(save.error);
  return (
    <div className="stack">
      <form className="stack" onSubmit={(e) => { e.preventDefault(); if (csv.trim() && !parse.isPending) { save.reset(); parse.mutate(); } }}>
        <Field label="Rows" hint="The first row names the columns: url, date, impressions, likes, replies, reposts, clicks. Leave a cell empty when you do not know the number."><textarea className="input mono" rows={6} value={csv} onChange={(e) => { setCsv(e.target.value); parse.reset(); save.reset(); }} placeholder="url,date,impressions,likes,replies,reposts,clicks" /></Field>
        <Field label="Or choose a CSV file"><input type="file" accept=".csv,text/csv" onChange={(e) => { const file = e.target.files?.[0]; if (file) void file.text().then((t) => { setCsv(t); parse.reset(); save.reset(); }); }} /></Field>
        <InlineError error={parse.error} /><div><Button type="submit" variant={found ? 'default' : 'primary'} why={csv.trim() ? parse.isPending && 'Reading' : 'Paste the rows or choose a file'}>Read the rows</Button></div></form>
      {found ? <section className="stack" aria-label="What was found"><p role="status">{plural(found.rows.length, 'row')} {found.rows.length === 1 ? 'matches' : 'match'} a post. Nothing is saved yet.</p>{found.warnings.map((w) => <p key={w} className="note warn-edge">{w}</p>)}
        {found.rows.length ? <div className="table-wrap"><table className="table"><thead><tr><th>Use</th><th>Post</th><th>Measured</th>{MEASURES.map((m) => <th key={m} className="num">{words(m)}</th>)}</tr></thead><tbody>{found.rows.map((r) => <tr key={key(r)}><td><input type="checkbox" aria-label={`Use ${title(r.publication_id)}`} checked={!left.has(key(r))} onChange={(e) => { const next = new Set(left); if (e.target.checked) next.delete(key(r)); else next.add(key(r)); setLeft(next); save.reset(); }} /></td><td>{title(r.publication_id)}</td><td>{day(r.measured_on)}</td>{MEASURES.map((m) => <td key={m} className="num">{r[m] === null ? <span className="muted">{NONE}</span> : integer(r[m])}</td>)}</tr>)}</tbody></table></div> : null}
        {found.unmatched.length ? <div className="stack"><h3>Not matched</h3><ul className="list">{found.unmatched.map((u) => <li key={u.line} style={{ padding: '6px 0' }}>Line {u.line}: {u.reason} <code className="wrap-any muted">{u.text}</code></li>)}</ul></div> : null}
        {old.length ? <div className="note warn-edge stack" role="alert"><p>Numbers for these days exist already, so nothing was saved: {old.map((s) => `${title(s.publication_id)} on ${day(s.measured_on)}`).join('; ')}.</p><div><Button small onClick={() => { setLeft(new Set([...left, ...old.map(key)])); save.reset(); }}>Leave those rows out</Button></div></div> : <InlineError error={save.error} />}
        <div><Button variant="primary" why={rows.length ? save.isPending && 'Saving' : 'No row is chosen'} onClick={() => save.mutate(rows)}>Save {plural(rows.length, 'row')}</Button></div></section> : null}
    </div>
  );
}
function Manual({ post: p, onClose }: { post: Publication; onClose: () => void }) {
  const [on, setOn] = useState(today());
  const [f, setF] = useState<Record<string, string>>({});
  const save = useSave(onClose);
  const num = (m: string) => (f[m]?.trim() ? Number(f[m]) : null);
  const why = !on ? 'Choose the date' : MEASURES.every((m) => num(m) === null) ? 'Enter at least one number' : save.isPending && 'Saving';
  return (
    <form className="stack" onSubmit={(e) => { e.preventDefault(); if (!why) save.mutate([{ publication_id: p.id, measured_on: on, source: 'manual', impressions: num('impressions'), likes: num('likes'), replies: num('replies'), reposts: num('reposts'), clicks: num('clicks') }]); }}>
      <p>{p.title}. Leave a field empty when you do not know the number.</p><Field label="Date you read them"><input className="input" type="date" required min={p.published_on} max={today()} value={on} onChange={(e) => setOn(e.target.value)} /></Field>
      <div className="sg-two">{MEASURES.map((m) => <Field key={m} label={words(m)}><input className="input" type="number" min={0} step={1} value={f[m] ?? ''} onChange={(e) => setF({ ...f, [m]: e.target.value })} /></Field>)}</div>
      {existing(save.error).length ? <p className="note warn-edge" role="alert">There are already numbers for this post on that day. Nothing was saved.</p> : <InlineError error={save.error} />}<div className="row"><Button type="submit" variant="primary" why={why}>Save numbers</Button><Button variant="plain" onClick={onClose}>Cancel</Button></div></form>
  );
}

/** The newest saved numbers of one post: add newer ones, or delete these when they are wrong. */
function Numbers({ post: p, numbers: s, onClose, onAdd }: { post: Publication; numbers: Saved; onClose: () => void; onAdd: () => void }) {
  const client = useQueryClient();
  const [sure, setSure] = useState(false);
  const remove = useMutation({ mutationFn: () => content.deleteMetrics(s.id), onSuccess: () => { void client.invalidateQueries({ queryKey: ['content', 'analytics'] }); toast('Numbers deleted'); onClose(); } });
  return (
    <Overlay title={sure ? 'Delete these numbers?' : 'Saved numbers'} open onClose={onClose}><div className="stack"><p><strong>{p.title}</strong></p>
      <p>Read on {day(s.measured_on)}, {s.source === 'csv' ? 'imported from a file' : 'typed in by you'}: {MEASURES.map((m) => `${words(m).toLowerCase()} ${s[m] === null ? NONE : integer(s[m])}`).join(', ')}.</p>
      {sure ? <p>{notThePost(p.platform)} If you saved earlier numbers for it, those count again. Otherwise its numbers are unknown.</p> : null}<InlineError error={remove.error} />
      <div className="row">{sure ? <><Button key="delete" variant="danger" why={remove.isPending && 'Deleting'} onClick={() => remove.mutate()}>Delete numbers</Button><Button onClick={onClose}>Keep them</Button></> : <><Button variant="primary" onClick={onAdd}>Add newer numbers</Button><Button onClick={() => setSure(true)}>Delete these numbers</Button></>}</div></div></Overlay>
  );
}

const STATUS: Record<Experiment['status'], string> = { planned: 'Planned', running: 'Running', done: 'Done', dropped: 'Dropped' };
function Experiments() {
  const client = useQueryClient();
  const list = useQuery(sq.experiments());
  const [open, setOpen] = useState(false);
  const [f, setF] = useState({ hypothesis: '', one_change: '', measure: '', needed: '10' });
  const add = useMutation({ mutationFn: () => content.addExperiment({ hypothesis: f.hypothesis.trim(), one_change: f.one_change.trim(), measure: f.measure.trim(), needed_posts: Number(f.needed) }), onSuccess: () => { void client.invalidateQueries({ queryKey: ['content', 'experiments'] }); setOpen(false); setF({ hypothesis: '', one_change: '', measure: '', needed: '10' }); } });
  const why = f.hypothesis.trim() && f.one_change.trim() && f.measure.trim() && Number(f.needed) > 0 ? add.isPending && 'Saving' : 'Fill in every field';
  return (
    <section className="stack"><div className="page-head"><div><h2>Experiments</h2><p>Change one thing at a time. A result here is a hint, not a cause.</p></div><Button onClick={() => setOpen(true)}>Plan an experiment</Button></div>
      <Loaded query={list} lines={2}>{({ items }) => (items.length ? <ul className="list">{items.map((e) => <Trial key={e.id} trial={e} />)}</ul> : <p className="muted">None yet.</p>)}</Loaded>
      <Overlay title="Plan an experiment" open={open} onClose={() => setOpen(false)}><form className="stack" onSubmit={(e) => { e.preventDefault(); if (!why) add.mutate(); }}><Field label="What you expect"><textarea className="input" rows={2} value={f.hypothesis} onChange={(e) => setF({ ...f, hypothesis: e.target.value })} /></Field><Field label="The one thing you change"><input className="input" value={f.one_change} onChange={(e) => setF({ ...f, one_change: e.target.value })} /></Field>
        <div className="sg-two"><Field label="What you measure"><input className="input" value={f.measure} onChange={(e) => setF({ ...f, measure: e.target.value })} /></Field><Field label="Posts needed"><input className="input" type="number" min={2} value={f.needed} onChange={(e) => setF({ ...f, needed: e.target.value })} /></Field></div><InlineError error={add.error} /><div className="row"><Button type="submit" variant="primary" why={why}>Save experiment</Button><Button variant="plain" onClick={() => setOpen(false)}>Cancel</Button></div></form></Overlay></section>
  );
}
function Trial({ trial: e }: { trial: Experiment }) {
  const client = useQueryClient();
  const [note, setNote] = useState(e.result_note);
  const save = useMutation({ mutationFn: (body: { status?: Experiment['status']; result_note?: string }) => content.saveExperiment(e.id, { version: e.version, ...body }), onSuccess: () => client.invalidateQueries({ queryKey: ['content', 'experiments'] }) });
  return (
    <li className="sg-trial"><div className="grow"><strong>{e.hypothesis}</strong><p className="muted">{e.is_demo ? 'Synthetic. ' : ''}Changes: {e.one_change}. Measures: {e.measure}. Needs {plural(e.needed_posts, 'post')}.</p></div><select className="input" aria-label={`Status of: ${e.hypothesis}`} value={e.status} disabled={save.isPending} onChange={(x) => save.mutate({ status: x.target.value as Experiment['status'] })}>{Object.entries(STATUS).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select>
      {e.status === 'done' ? <form className="row grow sg-result" onSubmit={(x) => { x.preventDefault(); if (note !== e.result_note && !save.isPending) save.mutate({ result_note: note }); }}><input className="input" aria-label="What you saw" placeholder="What you saw" value={note} onChange={(x) => setNote(x.target.value)} /><Button type="submit" why={note === e.result_note ? 'Nothing changed' : save.isPending && 'Saving'}>Save note</Button></form> : null}
      <SaveError error={save.error} reload={() => { save.reset(); void client.invalidateQueries({ queryKey: ['content', 'experiments'] }); }} /></li>
  );
}
