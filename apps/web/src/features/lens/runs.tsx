import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useEffect, useState } from 'react';
import { Link } from 'react-router';
import { useParam } from '@/app/hooks';
import { TERMINAL } from '@/api/sse';
import { api, q } from '@/api/endpoints';
import type { EvalRun } from '@/api/types';
import { cost, dateTime, plural } from '@/ui/format';
import { Button, Field, InlineError, Loaded, toast, toastError } from '@/ui/kit';
import { Status } from '@/ui/status';
import './shared';

export default function Runs() {
  const client = useQueryClient();
  const runs = useQuery({ ...q.evalRuns(), refetchInterval: ({ state }) => (state.data?.items.some((r) => !TERMINAL.has(r.status)) ? 700 : false) });
  const contracts = useQuery(q.contracts());
  const done = runs.data?.items.filter((r) => r.comparison_id).length ?? 0;
  useEffect(() => { if (done) void client.invalidateQueries({ queryKey: ['eval', 'comparisons'] }); }, [done, client]);
  return (
    <div className="runs">
      <Start />
      <section className="runs-list"><h2>Runs</h2><Loaded query={runs}>{({ items }) => (items.length ? <ul className="run-list">{items.map((r) => <Row key={r.id} run={r} newest={r.id === items.find((x) => x.comparison_id)?.id} />)}</ul> : <div className="runs-empty"><h3>No runs yet</h3><p className="muted">A run scores every case by your locked rule and then shows here. {contracts.data && !contracts.data.items.some((c) => c.status === 'locked') ? <>It needs a <Link className="link" to="/lens/contracts">locked contract</Link> first.</> : 'Start one beside this.'}</p></div>)}</Loaded></section>
    </div>
  );
}
function Row({ run: r, newest }: { run: EvalRun; newest: boolean }) {
  const client = useQueryClient();
  const [, openRun] = useParam('run');
  const refresh = () => client.invalidateQueries({ queryKey: ['eval', 'runs'] });
  const cancel = useMutation({ mutationFn: () => api.cancelEvalRun(r.id), onSuccess: refresh, onError: toastError });
  const resume = useMutation({ mutationFn: () => api.resumeEvalRun(r.id), onSuccess: refresh, onError: toastError });
  const live = !TERMINAL.has(r.status);
  return (
    <li className="run-row panel">
      <Status value={r.status} />
      <div className="grow"><p>{r.completed} of {plural(r.total, 'case')}</p><progress max={r.total || 1} value={r.completed} aria-label={`Progress: ${r.completed} of ${r.total}`} /><p className="muted">{dateTime(r.created_at)}, saved outputs, {plural(r.estimate.calls, 'model call')}, cost {cost(r.estimate.max_cost_usd)}</p></div>
      <div className="row"><Button small variant="plain" onClick={() => openRun(r.run_id)}>Trace</Button>
        {live ? <Button small onClick={() => cancel.mutate()}>Stop</Button> : r.comparison_id ? <Link className={`btn sm ${newest ? 'primary' : ''}`} to={`/lens/compare/${r.comparison_id}`}>Open comparison</Link> : <Button small onClick={() => resume.mutate()} why={resume.isPending && 'Resuming'}>Resume</Button>}</div>
    </li>
  );
}
const parse = (text: string): object | null => { if (!text.trim()) return {}; try { const v: unknown = JSON.parse(text); return v && typeof v === 'object' && !Array.isArray(v) ? v : null; } catch { return null; } };
function Start() {
  const client = useQueryClient();
  const contracts = useQuery(q.contracts());
  const datasets = useQuery(q.datasets());
  const [asked] = useParam('contract');
  const [askedVersion] = useParam('version');
  const [form, setForm] = useState({ contract: asked ?? '', version: askedVersion ?? '', a: 'baseline', b: 'candidate', configA: '', configB: '', holdout: false });
  const locked = contracts.data?.items.filter((c) => c.status === 'locked') ?? [];
  const versions = (datasets.data?.items ?? []).flatMap((d) => d.versions.toSorted((x, y) => y.number - x.number).map((v) => ({ v, label: `${d.name}, version ${v.number}` })));
  const contract = locked.find((c) => c.id === form.contract) ?? locked[0];
  const version = versions.find((x) => x.v.id === form.version) ?? versions[0];
  const [configA, configB] = [parse(form.configA), parse(form.configB)];
  const start = useMutation({
    mutationFn: () => api.createEvalRun({ contract_id: contract!.id, dataset_version_id: version!.v.id, a: { label: form.a.trim(), config: configA! }, b: { label: form.b.trim(), config: configB! }, kind: 'replay', ...(form.holdout ? { splits: ['dev', 'calibration', 'holdout'] } : {}) }),
    onSuccess: (run) => {
      // Listed at once, so the newest row is never an older run.
      client.setQueryData(q.evalRuns().queryKey, (old) => (old ? { ...old, items: [run, ...old.items.filter((r) => r.id !== run.id)] } : old));
      toast('Run started'); void client.invalidateQueries({ queryKey: ['eval', 'runs'] });
    },
  });
  const why = !contract ? 'Lock a contract first' : !version ? 'Import a dataset first' : !form.a.trim() || !form.b.trim() ? 'Name both versions' : !configA || !configB ? 'The settings must be a JSON object' : start.isPending && 'Starting';
  const scored = version ? version.v.row_count - (form.holdout ? 0 : version.v.splits.holdout) : 0;
  const side = (key: 'a' | 'b') => { const config = key === 'a' ? 'configA' : 'configB'; const bad = (key === 'a' ? configA : configB) === null; return <fieldset className="stack"><legend><h2>{key === 'a' ? 'A, the baseline' : 'B, the candidate'}</h2></legend><Field label="Name"><input className="input" value={form[key]} onChange={(e) => setForm({ ...form, [key]: e.target.value })} /></Field><Field label="Settings (optional JSON)" hint={bad ? <span className="bad">This is not a JSON object yet</span> : 'Differences appear under What changed'}><textarea className="input mono" rows={3} aria-invalid={bad} placeholder={'{"prompt": "v3"}'} value={form[config]} onChange={(e) => setForm({ ...form, [config]: e.target.value })} /></Field></fieldset>; };
  return (
    <form className="runs-start" onSubmit={(e) => { e.preventDefault(); if (!why) start.mutate(); }}>
      <div><h1>Score saved outputs</h1><p className="muted runs-lead">Replays answers that are already in the dataset, so it needs no model.</p></div>
      <InlineError error={contracts.error ?? datasets.error} />
      <Field label="Locked contract"><select className="input" value={contract?.id ?? ''} onChange={(e) => setForm({ ...form, contract: e.target.value })}>{contract ? null : <option value="">No locked contract</option>}{locked.map((c) => <option key={c.id} value={c.id}>{c.name}, revision {c.revision}</option>)}</select></Field>
      <Field label="Dataset"><select className="input" value={version?.v.id ?? ''} onChange={(e) => setForm({ ...form, version: e.target.value })}>{version ? null : <option value="">No dataset</option>}{versions.map(({ v, label }) => <option key={v.id} value={v.id}>{label}</option>)}</select></Field>
      <div className="form-row two">{side('a')}{side('b')}</div>
      {version?.v.splits.holdout ? <label className="check"><input type="checkbox" checked={form.holdout} onChange={(e) => setForm({ ...form, holdout: e.target.checked })} />Include {plural(version.v.splits.holdout, 'holdout case')} and mark them as seen</label> : null}
      <p className="note">{version ? `${plural(scored, 'case')} to score, 0 model calls, no cost.` : 'Nothing to score yet.'}</p>
      <InlineError error={start.error} /><div><Button type="submit" variant="primary" why={why}>Start run</Button></div>
    </form>
  );
}
