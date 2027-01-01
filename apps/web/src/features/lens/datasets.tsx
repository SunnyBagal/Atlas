import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Upload } from 'lucide-react';
import { useRef, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router';
import { useParam } from '@/app/hooks';
import { api, q } from '@/api/endpoints';
import type { Dataset, DatasetVersion, Validation } from '@/api/types';
import { date, plural, words } from '@/ui/format';
import { FirstVisit } from '@/ui/first-visit';
import { Button, Empty, Field, InlineError, Loaded, Overlay, Partial, toast } from '@/ui/kit';
import './shared';

const tutorial = ['{"id":"c1","expected":1,"a":1,"b":0}', '{"id":"c2","expected":0,"a":1,"b":0}', '{"id":"c3","expected":1,"a":1,"b":1}', '{"id":"c4","expected":0,"a":1,"b":1}', '{"id":"c5","expected":1,"a":null,"b":1}'].join('\n');
export default function Datasets() {
  const { id } = useParams();
  const navigate = useNavigate();
  const datasets = useQuery(q.datasets());
  const [importing, setImporting] = useParam('import');
  return <Loaded query={datasets} lines={7}>{({ items }) => {
    const current = items.find((d) => d.id === id) ?? items[0];
    const target = items.find((d) => d.id === importing) ?? null;
    return (
      <>
        {current ? <div className="split">
          <div><div className="pick-head"><h2>Datasets</h2><Button small onClick={() => setImporting('new')}><Upload />Import</Button></div>
            {items.map((d) => <button type="button" key={d.id} className="pick" aria-current={d.id === current?.id} onClick={() => void navigate(`/lens/datasets/${d.id}`)}><span>{d.name}</span><span className="muted">{plural(d.versions.at(-1)?.row_count ?? 0, 'case')}, {d.origin}</span></button>)}</div>
          <Detail key={current.id} dataset={current} onAdd={() => setImporting(current.id)} />
        </div> : <FirstVisit title="The same cases for both versions" action={<div className="row wrap"><Button variant="primary" className="lg" onClick={() => setImporting('tutorial')}>Use the tutorial</Button><Button className="lg" onClick={() => setImporting('new')}>Import my own</Button></div>}
          example={<div className="stack"><table className="slices"><thead><tr><th>Case</th><th>Expected</th><th>A</th><th>B</th></tr></thead><tbody>{[['c1', 1, 1, 0], ['c2', 0, 1, 0], ['c3', 1, 1, 1]].map((r) => <tr key={r[0]}>{r.map((x, i) => <td key={i}>{x}</td>)}</tr>)}</tbody></table><p className="muted">One row per case: what was right, and what each version answered.</p></div>}>
          A dataset holds the saved answers of two versions as JSONL or CSV. The tutorial is five synthetic cases, one for each kind of result.
        </FirstVisit>}
        <Overlay kind="center wide" title={target ? `New version of ${target.name}` : 'Import a dataset'} open={Boolean(importing)} onClose={() => setImporting(null)}>{importing ? <Import key={importing} dataset={target} example={importing === 'tutorial'} done={(d) => { setImporting(null); if (d) void navigate(`/lens/datasets/${d}`); }} /> : null}</Overlay>
      </>
    );
  }}</Loaded>;
}
const splits = ['dev', 'calibration', 'holdout', 'unassigned'] as const;
const splitName = (s: string) => ({ dev: 'Development', calibration: 'Calibration', holdout: 'Holdout', unassigned: 'No split' })[s] ?? s;
function Detail({ dataset: d, onAdd }: { dataset: Dataset; onAdd: () => void }) {
  const [versionId, setVersionId] = useState<string | null>(null);
  const v = d.versions.find((x) => x.id === versionId) ?? d.versions.toSorted((a, b) => b.number - a.number)[0];
  return (
    <div className="page">
      <div className="page-head"><div><h1>{d.name}</h1><p>{words(d.origin)} data{d.is_demo ? ', supplied with Atlas as an example' : ''}.</p></div><div className="row"><select className="input" aria-label="Version" value={v?.id} onChange={(e) => setVersionId(e.target.value)}>{d.versions.map((x) => <option key={x.id} value={x.id}>Version {x.number}, {date(x.created_at)}</option>)}</select><Button onClick={onAdd}>Add a version</Button>{v ? <Link className="btn primary" to={`/lens/runs?version=${v.id}`}>Score it</Link> : null}</div></div>
      {v ? <VersionDetail key={v.id} version={v} /> : <Empty title="This dataset has no versions" />}
    </div>
  );
}
function VersionDetail({ version: v }: { version: DatasetVersion }) {
  const [split, setSplit] = useState('');
  const [text, setText] = useState('');
  const [duplicates, setDuplicates] = useState(false);
  const [reveal, setReveal] = useState(false);
  const [asking, setAsking] = useState(false);
  const cases = useQuery(q.datasetCases(v.id, { split: split || undefined, q: text || undefined, reveal_holdout: reveal || undefined }));
  return (
    <>
      <section className="stack">
        <div className="splits" role="group" aria-label="Splits">{splits.filter((s) => v.splits[s]).map((s) => <button type="button" key={s} aria-pressed={split === s} style={{ flexGrow: v.splits[s] }} className={`split-${s}`} onClick={() => setSplit(split === s ? '' : s)}><i aria-hidden /><span><b>{v.splits[s]}</b> {splitName(s)}</span></button>)}</div>
        <dl className="kv"><dt>Repeated inputs</dt><dd>{v.duplicate_inputs ? <>{v.duplicate_inputs} <button type="button" className="link" aria-pressed={duplicates} onClick={() => setDuplicates(!duplicates)}>{duplicates ? 'Show all cases' : 'Show only repeated'}</button></> : 'none'}</dd><dt>Groups in two splits</dt><dd>{v.split_leaks ? <span className="warn">{plural(v.split_leaks, 'group')}. Related cases can leak answers between splits.</span> : 'none'}</dd><dt>Reason</dt><dd>{v.reason ?? 'first version'}</dd><dt>SHA-256</dt><dd><code>{v.sha256.slice(0, 16)}</code></dd>{v.holdout_exposed_at ? <><dt>Holdout</dt><dd className="warn">Seen on {date(v.holdout_exposed_at)}. Do not use it for a blind comparison.</dd></> : null}</dl>
      </section>
      <section className="stack">
        <div className="row wrap"><h2 className="grow">Cases{split ? `: ${splitName(split).toLowerCase()}` : ''}</h2>{split ? <Button small onClick={() => setSplit('')}>Show all splits</Button> : null}{v.splits.holdout && !reveal ? <Button small variant="plain" onClick={() => setAsking(true)}>Reveal holdout</Button> : null}<input className="input" style={{ width: 200 }} type="search" aria-label="Search cases" placeholder="Search cases" value={text} onChange={(e) => setText(e.target.value)} /></div>
        <Loaded query={cases}>{({ items, next_cursor }) => {
          const seen = new Map<string, number>();
          for (const c of items) if (c.input) seen.set(c.input, (seen.get(c.input) ?? 0) + 1);
          const shown = duplicates ? items.filter((c) => c.input && seen.get(c.input)! > 1).toSorted((a, b) => a.input!.localeCompare(b.input!)) : items;
          return shown.length ? <>{/* oxlint-disable-next-line jsx-a11y/no-noninteractive-tabindex -- a table without controls must still scroll from the keyboard */}
              <div className="table-wrap panel dataset-table" tabIndex={0} role="region" aria-label="Cases"><table className="table"><thead><tr><th>Case</th><th>Input</th><th>Expected</th><th>A</th><th>B</th><th>Split</th><th>Group</th></tr></thead><tbody>{shown.map((c) => <tr key={c.id}><td><code>{c.id}</code></td><td className="cell-text"><span className="clip">{c.input || <span className="muted">not recorded</span>}</span></td><td>{c.expected ?? <span className="warn">awaiting reference</span>}</td><td>{c.a ?? <span className="muted">none</span>}</td><td>{c.b ?? <span className="muted">none</span>}</td><td className="muted">{c.split ? splitName(c.split) : 'none'}</td><td className="muted">{c.group ?? 'none'}</td></tr>)}</tbody></table></div><Partial more={next_cursor} /></>
            : <p className="muted">{split === 'holdout' && !reveal ? 'Holdout cases stay hidden so that the final check is fair.' : 'No case matches.'}</p>;
        }}</Loaded>
      </section>
      <Overlay title="Reveal the holdout cases?" open={asking} onClose={() => setAsking(false)}><div className="stack"><p>This version is then marked as seen, for good. Results on it are no longer a blind test.</p><div className="row"><Button variant="danger" onClick={() => { setReveal(true); setSplit('holdout'); setAsking(false); }}>Reveal and mark as seen</Button><Button variant="plain" onClick={() => setAsking(false)}>Keep hidden</Button></div></div></Overlay>
    </>
  );
}

export function Import({ dataset, example, done }: { dataset: Dataset | null; example?: boolean; done: (id: string | null) => void }) {
  const client = useQueryClient();
  const area = useRef<HTMLTextAreaElement>(null);
  const [content, setContent] = useState(example ? tutorial : '');
  const [format, setFormat] = useState<'jsonl' | 'csv'>('jsonl');
  const [name, setName] = useState(example ? 'Five-case tutorial' : '');
  const [origin, setOrigin] = useState('synthetic');
  const [notes, setNotes] = useState(example ? 'Synthetic tutorial data' : '');
  const [problem, setProblem] = useState<string | null>(null);
  const check = useMutation({ mutationFn: () => api.validateDataset(format, content) });
  const save = useMutation({
    mutationFn: async () => (dataset ? (await api.addDatasetVersion(dataset.id, { format, content, reason: notes }), dataset.id) : (await api.createDataset({ name, origin, format, content, notes })).id),
    onSuccess: (id) => { toast('Imported'); void client.invalidateQueries({ queryKey: ['eval', 'datasets'] }); done(id); },
  });
  const edit = (text: string) => { setContent(text); check.reset(); save.reset(); };
  const load = async (file: File | undefined) => {
    setProblem(null);
    if (!file) return;
    if (file.size > 20_000_000) { setProblem('This file is over 20 MB. Split it into smaller versions.'); return; }
    edit(await file.text());
    if (/\.csv$/i.test(file.name)) setFormat('csv'); else setFormat('jsonl');
    if (!name) setName(file.name.replace(/\.\w+$/, ''));
  };
  const select = (line: number) => {
    const lines = content.split('\n');
    const start = lines.slice(0, line - 1).reduce((n, l) => n + l.length + 1, 0);
    const node = area.current;
    if (!node) return;
    node.focus();
    node.setSelectionRange(start, start + (lines[line - 1]?.length ?? 0));
    node.scrollTop = Math.max(0, (line - 3) * 20);
  };
  const result = check.data;
  const needs = dataset ? !notes.trim() && 'Say why this version exists' : !name.trim() && 'Give the dataset a name';
  return (
    <form className="stack" onSubmit={(e) => { e.preventDefault(); if (result?.valid && !needs) save.mutate(); else if (content.trim()) check.mutate(); }}>
      <div className="form-row">{dataset ? null : <><Field label="Name"><input className="input" value={name} onChange={(e) => setName(e.target.value)} /></Field><Field label="Where the cases come from"><select className="input" value={origin} onChange={(e) => setOrigin(e.target.value)}><option value="synthetic">Synthetic, written for testing</option><option value="observed">Observed, from real use</option></select></Field></>}<Field label="Format"><select className="input" value={format} onChange={(e) => { setFormat(e.target.value as 'csv'); check.reset(); }}><option value="jsonl">JSONL, one object per line</option><option value="csv">CSV with a header row</option></select></Field></div>
      <Field label="Rows" hint={<>Required: <code>id</code>, <code>expected</code>, <code>a</code>, <code>b</code>. Labels are 0 or 1, or null when there is no answer.</>}><textarea ref={area} className="input mono import-area" wrap="off" spellCheck={false} rows={9} value={content} onChange={(e) => edit(e.target.value)} /></Field>
      <div className="row wrap"><input type="file" accept=".jsonl,.csv,.json,.txt" aria-label="Choose a file" onChange={(e) => void load(e.target.files?.[0])} /></div>
      <InlineError error={problem ? new Error(problem) : check.error} />
      {result ? <ValidationResult result={result} content={content} onSelect={select} /> : null}
      <Field label={dataset ? 'Reason for this version' : 'Notes (optional)'}><input className="input" value={notes} onChange={(e) => setNotes(e.target.value)} /></Field>
      <InlineError error={save.error} />
      <div className="row"><Button variant={result?.valid ? 'default' : 'primary'} onClick={() => check.mutate()} why={content.trim() ? check.isPending && 'Checking' : 'Paste rows or choose a file first'}>Check rows</Button><Button variant={result?.valid ? 'primary' : 'default'} onClick={() => save.mutate()} why={!result ? 'Check the rows first' : !result.valid ? 'Fix the errors first. Nothing is imported until every row is valid.' : needs || (save.isPending && 'Importing')}>Import{result?.valid ? ` ${plural(result.row_count, 'case')}` : ''}</Button></div>
    </form>
  );
}
function ValidationResult({ result: r, content, onSelect }: { result: Validation; content: string; onSelect: (line: number) => void }) {
  const lines = content.split('\n');
  if (r.valid) return <p className="note good-edge" role="status">{plural(r.row_count, 'row')} valid. Columns: {r.columns.join(', ')}.</p>;
  return (
    <section className="note bad-edge" role="alert"><h3>{plural(r.errors.length, 'problem')} found. Nothing has been imported.</h3>
      <div className="table-wrap" style={{ maxHeight: 220, marginTop: 8 }}><table className="slices"><thead><tr><th>Line</th><th>Field</th><th>Problem</th><th>Text</th></tr></thead><tbody>{r.errors.slice(0, 100).map((e, i) => <tr key={i}><td>{e.line === null ? 'file' : <button type="button" className="link" onClick={() => onSelect(e.line!)}>Line {e.line}</button>}</td><td><code>{e.field ?? ''}</code></td><td>{e.message}</td><td className="cell-text"><code className="clip">{e.line === null ? '' : lines[e.line - 1]}</code></td></tr>)}</tbody></table></div>
      {r.errors.length > 100 ? <p className="muted">The first 100 are shown.</p> : null}</section>
  );
}
