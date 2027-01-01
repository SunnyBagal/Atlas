import { useQuery } from '@tanstack/react-query';
import { Check, Plus } from 'lucide-react';
import { useEffect, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router';
import { type Experiment, type LabRun, moving, type Observation, type Outcome, type Plan, type RecordedRun, research, researchQ } from '@/api/research';
import { useParam, useSubject } from '@/app/hooks';
import { useEdit } from '@/features/chief/shared';
import { dateTime, plural } from '@/ui/format';
import { FirstVisit } from '@/ui/first-visit';
import { Button, Field, InlineError, Loaded, Loading, Overlay, SaveError } from '@/ui/kit';
import { Code } from '@/ui/markdown';
import { again, Options, readNumber, Share, useAct, useSettled } from './shared';

const STATUS: Record<Experiment['status'], string> = { design: 'Design', locked: 'Plan locked', finished: 'Finished', abandoned: 'Stopped' };
export const OUTCOME: Record<Outcome, string> = { success: 'Success rule met', failure: 'Failure rule met', inconclusive: 'Inconclusive', not_run: 'Not run' };
/** A run that Atlas did itself has taken place. */
const HAPPENED = { success: OUTCOME.success, failure: OUTCOME.failure, inconclusive: OUTCOME.inconclusive };
const TONE: Record<Outcome, string> = { success: 'good', failure: 'bad', inconclusive: 'warn', not_run: 'muted' };
export default function Lab() {
  const { id } = useParams();
  const list = useQuery(researchQ.experiments());
  
  const [form, setForm] = useParam('form');
  const navigate = useNavigate();
  const sheet = <Overlay open={form === 'new'} onClose={() => setForm(null)} title="Plan an experiment"><NewPlan done={(e) => void navigate(`/prism/lab/${e.id}`)} /></Overlay>;
  if (!id && list.data && !list.data.items.length) return <><FirstVisit title="Test a claim before you trust it" action={<Button variant="primary" className="lg" onClick={() => setForm('new')}>Plan an experiment</Button>}
    example={<div className="stack"><strong className="rs-lead">A walk of ten minutes helps me find more mistakes</strong><div className="rs-against"><div><p className="muted">You decided before</p><p>It holds if I find two more mistakes on four of five days.</p></div><div><p className="muted">What happened</p><p><strong className="bad">Failure rule met.</strong> More mistakes on two of five days.</p></div></div></div>}
    steps={[{ title: 'Write the plan', text: 'What you expect, what you measure, and what would prove you wrong.' }, { title: 'Lock it', text: 'From then on the rules stay, and a change is recorded with its reason.' }, { title: 'Run it', text: 'In the sandbox with code that you approve, or by yourself. Then write the finding.' }]}>Write down what would prove you wrong, before you run anything. Then the result can surprise you.</FirstVisit>{sheet}</>;
  const shown = id ?? list.data?.items.find((e) => e.status === 'locked')?.id ?? list.data?.items[0]?.id;
  return (
    <div className="split rs-lab"><div><div className="pick-head"><h2>Experiments</h2><Button small onClick={() => setForm('new')}><Plus />Plan</Button></div>
      <Loaded query={list} lines={5}>{({ items }) => <>{items.map((e) => <Link key={e.id} className="pick" aria-current={e.id === shown} to={`/prism/lab/${e.id}`}><span>{e.title}</span><span className="muted">{STATUS[e.status]}, {ran(e) ? plural(ran(e), 'run') : 'not run'}</span></Link>)}</>}</Loaded></div>
      {shown ? <Open key={shown} id={shown} /> : list.isError ? <h1 className="sr">Lab</h1> : <Loading lines={9} />}
      {sheet}</div>
  );
}
function Open({ id }: { id: string }) {
  return <Loaded query={useQuery(researchQ.experiment(id))} lines={9}>{(e) => <Notebook experiment={e} />}</Loaded>;
}
/** A run that is planned only, or that did not take place, does not count. */
const ran = (e: Experiment) => e.runs.filter((r) => r.outcome !== 'not_run').length;
function NewPlan({ done }: { done: (e: Experiment) => void }) {
  const [title, setTitle] = useState(''); const [hypothesis, setHypothesis] = useState('');
  const act = useAct(() => research.addExperiment({ title: title.trim(), hypothesis: hypothesis.trim() }), { quiet: true, after: done });
  return <form className="stack" onSubmit={(e) => { e.preventDefault(); if (title.trim() && !act.isPending) act.mutate(undefined); }}><Field label="Title"><input className="input" value={title} onChange={(e) => setTitle(e.target.value)} /></Field><Field label="Hypothesis" hint="What you expect, as a statement that can be wrong. You can add it later."><textarea className="input" rows={3} value={hypothesis} onChange={(e) => setHypothesis(e.target.value)} /></Field><InlineError error={act.error} /><div><Button type="submit" variant="primary" why={!title.trim() && 'Enter a title'}>Start the plan</Button></div></form>;
}
const PLAN: [keyof Plan, string, string][] = [
  ['falsified_by', 'Wrong if', 'The result that would prove the hypothesis wrong'], ['metric', 'Metric', 'What you measure, with its unit'], ['baselines', 'Compared with', 'The simplest thing it must beat'], ['controls', 'Controls', 'What you keep the same'], ['data_source', 'Data', 'Where the data comes from'],
  ['analysis_plan', 'Analysis', 'How you turn the measurements into an answer'], ['success_rule', 'Success rule', 'Decided before the run'], ['failure_rule', 'Failure rule', 'Decided before the run'],
];
const LABEL: Record<string, string> = { hypothesis: 'Hypothesis', ...Object.fromEntries(PLAN.map(([key, label]) => [key, label])) };
/** The server names the field ("Add falsified by."). The page uses the label that the form has. */
export const toWrite = (blocker: string) => { const label = LABEL[/^Add (.+)\.$/.exec(blocker)?.[1]?.replaceAll(' ', '_') ?? '']; return label ? `Fill in "${label}".` : blocker; };
type Panel = 'plan' | 'lock' | 'deviation' | 'record' | 'code' | 'finish' | 'abandon' | 'share';
function Notebook({ experiment: e }: { experiment: Experiment }) {
  const [open, setOpen] = useState<Panel | null>(null);
  const close = () => setOpen(null);
  useSettled(e.runs.some((r) => moving(r.status)));
  const papers = useQuery(researchQ.allPapers());
  useSubject('experiment', e.id, `the experiment ${e.title}`);
  const locked = e.status === 'locked'; const ended = e.status === 'finished' || e.status === 'abandoned';
  const decided = e.runs.some((r) => r.outcome && r.outcome !== 'not_run');
  return (
    <article className="page rs-notebook">
      <div className="page-head"><div><h1>{e.title}</h1><p>{STATUS[e.status]}{e.estimate_minutes === null ? '' : `, about ${e.estimate_minutes} min`}</p></div><div className="row wrap">{e.status === 'design' ? <><Button onClick={() => setOpen('plan')}>Edit plan</Button><Button variant="primary" why={e.blockers[0] && toWrite(e.blockers[0])} onClick={() => setOpen('lock')}>Lock plan</Button></> : null}{locked ? <Button onClick={() => setOpen('share')}>Share</Button> : null}</div></div>
      <ol className="rs-stages" aria-label="Where this experiment is">{STAGES.map(([name, at]) => { const now = stage(e); return <li key={name} data-state={at < now ? 'past' : at === now ? 'now' : undefined} aria-current={at === now ? 'step' : undefined}>{at < now ? <Check aria-hidden /> : null}{name}</li>; })}</ol>
      {/* The plan stands beside what happened, so that one is judged by the other. */}
      <div className="rs-book">
        <div className="panel rs-planned"><section className="stack tight"><h2>Hypothesis</h2>{e.hypothesis ? <p className="rs-lead">{e.hypothesis}</p> : <p className="muted">Not written</p>}{e.paper_ids.length ? <p className="muted">From {e.paper_ids.map((id, i) => <span key={id}>{i ? ', ' : ''}<Link className="link" to={`/prism/library/${id}`}>{papers.data?.items.find((p) => p.id === id)?.title ?? 'a paper'}</Link></span>)}</p> : null}</section>
          <section className="stack"><h2>Design</h2><dl className="rs-plan">{PLAN.map(([k, label]) => <div key={k}><dt>{label}</dt><dd>{String(e[k]) || <span className="muted">Not written</span>}</dd></div>)}<div><dt>Seeds</dt><dd>{e.seeds.join(', ') || <span className="muted">None</span>}</dd></div></dl>
          {e.status === 'design' && e.blockers.length ? <div className="note"><p>Before you can lock the plan:</p><ul className="rs-dots">{e.blockers.map((b) => <li key={b}>{toWrite(b)}</li>)}</ul></div> : null}
          {e.plan_sha256 ? <p className="muted">The plan is locked with the checksum <code title={e.plan_sha256}>{e.plan_sha256.slice(0, 12)}</code>. Changes are recorded as deviations.</p> : null}
          {e.deviations.length ? <><h3>Deviations</h3><ul className="rs-rows">{e.deviations.map((d) => <li key={d.at + d.text}><p>{d.text}</p><p className="muted">{dateTime(d.at)}</p></li>)}</ul></> : null}{locked ? <div><Button small onClick={() => setOpen('deviation')}>Record a deviation</Button></div> : null}</section></div>
        <div className="rs-happened"><section className="stack"><h2>Runs</h2>{e.runs.length && e.seeds.length ? <p className="rs-tally"><strong>{clear(e).length} of {plural(e.seeds.length, 'planned seed')} {clear(e).length === 1 ? 'has' : 'have'} a clear result.</strong> <span className="muted">{clear(e).length < e.seeds.length ? 'Judge your rules when the others have one too.' : 'You can judge your rules now.'}</span></p> : null}{e.runs.length ? <ul className="rs-runs">{e.runs.map((r) => <Run key={r.id} run={r} open={locked} />)}</ul> : <p className="rs-notrun">Not run. {e.status === 'design' ? 'Lock the plan first, so that the result cannot change it.' : e.status === 'abandoned' ? 'This experiment stopped before its first run.' : 'There is no result yet.'}</p>}
          {locked ? <div className="row wrap"><Button onClick={() => setOpen('code')}>Run code in the sandbox</Button><Button onClick={() => setOpen('record')}>Record a run</Button></div> : null}</section>
          <section className="stack"><h2>{e.status === 'abandoned' ? 'Why it stopped' : 'Finding'}</h2>{e.finding ? <p className="rs-lead">{e.finding}</p> : <p className="muted">{ended ? 'Not written' : 'Open'}</p>}
          {ended ? null : <div className="row wrap">{locked ? <Button why={!decided && 'Give at least one run an outcome first'} onClick={() => setOpen('finish')}>Write the finding</Button> : null}<Button variant="plain" onClick={() => setOpen('abandon')}>Stop this experiment</Button></div>}</section></div>
      </div>
      <Overlay open={open === 'plan'} onClose={close} title="Edit plan" kind="sheet"><PlanForm experiment={e} close={close} /></Overlay>
      <Overlay open={open === 'record'} onClose={close} title="Record a run" kind="sheet"><RecordForm experiment={e} close={close} /></Overlay>
      <Overlay open={open === 'code'} onClose={close} title="Run code in the sandbox" kind="center wide"><Sandbox experiment={e} close={close} /></Overlay>
      <Overlay open={open === 'lock'} onClose={close} title="Lock the plan?"><Say label="Lock plan" act={() => research.lock(e)} close={close}>The plan cannot be edited afterwards. You can still record deviations with a reason. This keeps you from changing the rules after you see the result.</Say></Overlay>
      <Overlay open={open === 'deviation'} onClose={close} title="Record a deviation"><Say label="Record deviation" field="What changed, and why" act={(t) => research.deviate(e, t)} close={close} /></Overlay>
      <Overlay open={open === 'finish'} onClose={close} title="Write the finding"><Say label="Finish experiment" field="Finding" act={(t) => research.finish(e, t)} close={close}>Judge it by your rules. Success: {e.success_rule} Failure: {e.failure_rule} After this, runs and deviations can no longer be added.</Say></Overlay>
      <Overlay open={open === 'abandon'} onClose={close} title="Stop this experiment?"><Say label="Stop experiment" field="Why you stop" act={(t) => research.abandon(e, t)} close={close}>The plan and its runs stay readable. It cannot be continued.</Say></Overlay>
      {open === 'share' ? <Share kind="experiments" id={e.id} title={e.title} close={close} /> : null}
    </article>
  );
}
const STAGES = [['Plan', 0], ['Lock the rules', 1], ['Run', 2], ['Finding', 3]] as const;
/** The planned seeds with a run that met one of the rules. Inconclusive and not run are no result. */
const clear = (e: Experiment) => e.seeds.filter((s) => e.runs.some((r) => r.seed === s && (r.outcome === 'success' || r.outcome === 'failure')));
/** The stage that is open now. 4 means that all are behind. */
const stage = (e: Experiment) => (e.status === 'finished' ? 4 : e.status === 'design' ? (e.blockers.length ? 0 : 1) : (e.seeds.length ? clear(e).length === e.seeds.length : e.runs.some((r) => r.outcome === 'success' || r.outcome === 'failure')) ? 3 : 2);
/** One question, one answer: a text that is kept, or only a confirmation. */
function Say({ label, field, act: save, close, children }: { label: string; field?: string; act: (text: string) => Promise<unknown>; close: () => void; children?: React.ReactNode }) {
  const [text, setText] = useState('');
  const act = useAct(() => save(text.trim()), { quiet: true, after: close });
  return <form className="stack" onSubmit={(e) => { e.preventDefault(); if ((!field || text.trim()) && !act.isPending) act.mutate(undefined); }}>{children ? <p>{children}</p> : null}{field ? <Field label={field}><textarea className="input" rows={4} value={text} onChange={(e) => setText(e.target.value)} /></Field> : null}<InlineError error={again(act.error)} /><div><Button type="submit" variant="primary" why={field && !text.trim() ? 'Write it first' : act.isPending && 'Saving'}>{label}</Button></div></form>;
}
function PlanForm({ experiment, close }: { experiment: Experiment; close: () => void }) {
  const edit = useEdit(experiment); const f = edit.form;
  const papers = useQuery(researchQ.allPapers());
  const [seeds, setSeeds] = useState(f.seeds.join(', ')); const [minutes, setMinutes] = useState(f.estimate_minutes === null ? '' : String(f.estimate_minutes));
  const list = seeds.split(/[\s,]+/).filter(Boolean).map(Number); const time = readNumber(minutes);
  const badSeeds = list.some((n) => !Number.isInteger(n) || n < 0); const badTime = time === undefined || (time !== null && (!Number.isInteger(time) || time < 1));
  const act = useAct(() => research.saveExperiment(experiment.id, { version: edit.base.version, ...edit.changes, seeds: list, estimate_minutes: time ?? null }), { quiet: true, done: 'Plan saved', after: close });
  const why = !f.title.trim() ? 'Enter a title' : badSeeds ? 'Correct the seeds' : badTime ? 'Correct the time' : act.isPending && 'Saving';
  return (
    <form className="stack" onSubmit={(e) => { e.preventDefault(); if (!why) act.mutate(undefined); }}>
      <Field label="Title"><input className="input" value={f.title} onChange={(e) => edit.change({ title: e.target.value })} /></Field><Field label="Hypothesis"><textarea className="input" rows={3} value={f.hypothesis} onChange={(e) => edit.change({ hypothesis: e.target.value })} /></Field>
      {PLAN.map(([k, label, hint]) => <Field key={k} label={label} hint={hint}><textarea className="input" rows={2} value={String(f[k])} onChange={(e) => edit.change({ [k]: e.target.value })} /></Field>)}
      <div className="rs-pair"><Field label="Seeds" hint={badSeeds ? 'Whole numbers, with commas' : 'For example 1, 2, 3'}><input className="input" aria-invalid={badSeeds} value={seeds} onChange={(e) => setSeeds(e.target.value)} /></Field><Field label="Time in minutes" hint={badTime ? 'Enter a whole number' : 'Empty if unknown'}><input className="input" inputMode="numeric" aria-invalid={badTime} value={minutes} onChange={(e) => setMinutes(e.target.value)} /></Field></div>
      <fieldset className="field"><legend>Papers it comes from</legend>{papers.data?.items.map((p) => <label key={p.id} className="check"><input type="checkbox" checked={f.paper_ids.includes(p.id)} onChange={(e) => edit.change({ paper_ids: e.target.checked ? [...f.paper_ids, p.id] : f.paper_ids.filter((x) => x !== p.id) })} /><span className="rs-title">{p.title}</span></label>)}</fieldset>
      <SaveError error={act.error} reload={() => { edit.reset(); act.reset(); close(); }} /><div><Button type="submit" variant="primary" why={why}>Save plan</Button></div>
    </form>
  );
}
const observed = (o: Observation) => `${o.name}: ${o.value === null ? 'no value' : `${o.value}${o.unit ? ` ${o.unit}` : ''}`}`;
function Run({ run: r, open }: { run: LabRun; open: boolean }) {
  const [judge, setJudge] = useState(false);
  const going = moving(r.status);
  const state = going ? (r.status === 'queued' ? 'Waiting for the sandbox' : 'Running') : r.outcome ? OUTCOME[r.outcome] : 'Outcome not decided';
  return (
    <li className="panel stack tight"><div className="row spread wrap"><strong className={r.outcome && !going ? TONE[r.outcome] : undefined} role={going ? 'status' : undefined}>{state}</strong><span className="muted">{r.origin === 'sandbox' ? 'Run by Atlas in the sandbox' : r.outcome === 'not_run' ? 'Planned, did not take place' : 'Recorded by you'}{r.seed === null ? '' : `, seed ${r.seed}`}</span></div>
      {r.observations.length ? <p>{r.observations.map(observed).join(', ')}</p> : null}{r.problem ? <p className="bad">{r.problem}</p> : r.status === 'failed' ? <p className="bad">The run ended with an error.</p> : r.status === 'cancelled' ? <p className="warn">The run was cancelled.</p> : null}{r.note ? <p>{r.note}</p> : null}
      <p className="muted">{[r.outcome === 'not_run' ? null : r.environment, r.started_at ? dateTime(r.started_at) : null].filter(Boolean).join(', ')}</p>
      {r.code !== null ? <details><summary className="link">Code and output</summary><div className="stack"><Code code={r.code} label="Code that ran" />{r.stdout ? <Code code={r.stdout} label="Output" plain /> : <p className="muted">No output</p>}<p className="muted">Checksum of the code: <code className="wrap-any">{r.code_sha256}</code></p></div></details> : null}
      {open && !going ? <div><Button small variant={r.outcome ? 'plain' : 'default'} onClick={() => setJudge(true)}>{r.outcome ? 'Change outcome' : 'Decide the outcome'}</Button></div> : null}
      <Overlay open={judge} onClose={() => setJudge(false)} title="Outcome of this run"><Judge run={r} close={() => setJudge(false)} /></Overlay></li>
  );
}
function Judge({ run: r, close }: { run: LabRun; close: () => void }) {
  const [outcome, setOutcome] = useState<Outcome | ''>(r.outcome ?? ''); const [note, setNote] = useState(r.note);
  const act = useAct(() => research.saveRun(r.id, { outcome: outcome as Outcome, note: note.trim() }), { quiet: true, done: 'Outcome saved', after: close });
  return <form className="stack" onSubmit={(e) => { e.preventDefault(); if (outcome && !act.isPending) act.mutate(undefined); }}>{r.observations.length ? <p>{r.observations.map(observed).join(', ')}</p> : null}<Field label="Outcome" hint="You decide, by the rules in your plan"><select className="input" value={outcome} onChange={(e) => setOutcome(e.target.value as Outcome)}><option value="">Choose</option><Options of={r.origin === 'sandbox' ? HAPPENED : OUTCOME} /></select></Field><Field label="Note"><textarea className="input" rows={3} value={note} onChange={(e) => setNote(e.target.value)} /></Field><InlineError error={act.error} /><div><Button type="submit" variant="primary" why={!outcome && 'Choose an outcome'}>Save outcome</Button></div></form>;
}
/** "gap = 4.2 points" per line. "gap = ?" is an observation without a value. */
export function readObservations(text: string): Observation[] | null {
  const out: Observation[] = [];
  for (const line of text.split('\n').map((l) => l.trim()).filter(Boolean)) {
    const m = /^(.+?)\s*=\s*(\?|[-+]?\d+(?:[.,]\d+)?(?:e[-+]?\d+)?)\s*(.*)$/i.exec(line);
    if (!m) return null;
    out.push({ name: m[1]!, value: m[2] === '?' ? null : Number(m[2]!.replace(',', '.')), unit: m[3] || null });
  }
  return out;
}
const local = (t: string) => (t ? new Date(t).toISOString() : null);
function RecordForm({ experiment: e, close }: { experiment: Experiment; close: () => void }) {
  const [form, setForm] = useState({ outcome: '' as Outcome | '', environment: '', seed: '', start: '', end: '', results: '', note: '' });
  const set = (p: Partial<typeof form>) => setForm({ ...form, ...p });
  const skipped = form.outcome === 'not_run'; const seed = readNumber(form.seed); const results = readObservations(form.results);
  const act = useAct(() => { const body: RecordedRun = { outcome: form.outcome || null, environment: form.environment.trim(), seed: seed ?? null, observations: skipped ? [] : results!, note: form.note.trim(), started_at: skipped ? null : local(form.start), finished_at: skipped ? null : local(form.end) }; return research.recordRun(e.id, body); }, { quiet: true, done: 'Run recorded', after: close });
  const why = !form.outcome ? 'Choose an outcome' : seed === undefined || (seed !== null && !Number.isInteger(seed)) ? 'Correct the seed' : !skipped && !results ? 'Correct the measurements' : skipped && !form.note.trim() ? 'Write why it did not take place' : form.start && form.end && form.end < form.start ? 'It ends before it starts' : act.isPending && 'Saving';
  return (
    <form className="stack" onSubmit={(x) => { x.preventDefault(); if (!why) act.mutate(undefined); }}>
      <p className="muted">For a run you did yourself. It is marked as recorded by you, because Atlas did not see it.</p>
      <Field label="Outcome"><select className="input" value={form.outcome} onChange={(x) => set({ outcome: x.target.value as Outcome })}><option value="">Choose</option><Options of={OUTCOME} /></select></Field>
      {skipped ? null : <><Field label="Measurements" hint={results ? 'One per line, for example: gap = 4.2 points. Write gap = ? if there is no value.' : 'Each line needs a name, = and a number or ?'}><textarea className="input" rows={3} aria-invalid={!results} value={form.results} onChange={(x) => set({ results: x.target.value })} /></Field>
        <div className="rs-pair"><Field label="Started"><input className="input" type="datetime-local" value={form.start} onChange={(x) => set({ start: x.target.value })} /></Field><Field label="Ended"><input className="input" type="datetime-local" value={form.end} onChange={(x) => set({ end: x.target.value })} /></Field></div>
        <Field label="Environment" hint="Computer, versions"><input className="input" value={form.environment} onChange={(x) => set({ environment: x.target.value })} /></Field></>}
      <Field label="Seed"><input className="input" inputMode="numeric" value={form.seed} onChange={(x) => set({ seed: x.target.value })} /></Field><Field label={skipped ? 'Why it did not take place' : 'Note'}><textarea className="input" rows={2} value={form.note} onChange={(x) => set({ note: x.target.value })} /></Field>
      <InlineError error={act.error} /><div><Button type="submit" variant="primary" why={why}>Record run</Button></div>
    </form>
  );
}
const hash = async (code: string) => [...new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(code)))].map((b) => b.toString(16).padStart(2, '0')).join('');
const START = 'import json\n\n# Print the measurements as the last line.\nprint(json.dumps({"observations": [{"name": "gap", "value": None, "unit": "points"}]}))\n';
/** Two steps: write, then read exactly what will run. The checksum is made from the code that is on the screen. */
function Sandbox({ experiment: e, close }: { experiment: Experiment; close: () => void }) {
  const last = e.runs.findLast((r) => r.code !== null)?.code;
  const [code, setCode] = useState(last ?? START); const [seed, setSeed] = useState(e.seeds.length ? String(e.seeds[0]) : '');
  const [shown, setShown] = useState<{ code: string; sha: string | null } | null>(null);
  const number = readNumber(seed); const bad = number === undefined || (number !== null && !Number.isInteger(number));
  const wanted = shown?.code;
  useEffect(() => { let on = true; if (wanted !== undefined) void hash(wanted).then((sha) => { if (on) setShown({ code: wanted, sha }); }); return () => { on = false; }; }, [wanted]);
  const act = useAct(() => research.sandbox(e.id, { code: shown!.code, seed: number ?? null, approved_sha256: shown!.sha! }), { quiet: true, after: close });
  if (shown) return (
    <div className="stack"><p>This is exactly what will run{number === null ? '' : `, with seed ${number}`}. It runs without network and cannot read your files.</p><Code code={shown.code} label="Code to approve" />
      {shown.sha ? <p className="muted">Checksum: <code className="wrap-any">{shown.sha}</code></p> : <Loading lines={1} label="Computing the checksum" />}<InlineError error={act.error} />
      <div className="row wrap"><Button variant="primary" why={!shown.sha ? 'Computing the checksum' : act.isPending && 'Starting'} onClick={() => act.mutate(undefined)}>Approve and run this code</Button><Button onClick={() => { act.reset(); setShown(null); }}>Back to editing</Button></div></div>
  );
  return <form className="stack" onSubmit={(x) => { x.preventDefault(); if (code.trim() && !bad) setShown({ code, sha: null }); }}><Field label="Python code" hint="The last line must be one JSON object with observations"><textarea className="input rs-code" rows={14} spellCheck={false} value={code} onChange={(x) => setCode(x.target.value)} /></Field><div className="rs-seed"><Field label="Seed" hint={bad ? 'Enter a whole number' : 'Empty for none'}><input className="input" inputMode="numeric" aria-invalid={bad} value={seed} onChange={(x) => setSeed(x.target.value)} /></Field></div><div><Button type="submit" variant="primary" why={!code.trim() ? 'Write the code' : bad && 'Correct the seed'}>Read before running</Button></div></form>;
}
