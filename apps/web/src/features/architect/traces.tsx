import { useQuery } from '@tanstack/react-query';
import { ArrowLeft } from 'lucide-react';
import { useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router';
import { architect, architectQ, type Failure, type Manifest, type Trace, type TraceFilter, type TraceSummary } from '@/api/architect';
import type { RunStatus } from '@/api/types';
import { agentName } from '@/app/agents';
import { useHotkeys, useMedia, useParam, useSubject } from '@/app/hooks';
import { dateTime, duration, fromNow, plural } from '@/ui/format';
import { Button, Empty, InlineError, Loaded, Loading, Partial } from '@/ui/kit';
import { Status } from '@/ui/status';
import { Ruler, Shares } from './ruler';
import { Area, Belongs, Choice, FAILURE, Frame, Line, Start, useAct } from './shared';

const STATUS: Partial<Record<RunStatus, string>> = { succeeded: 'Succeeded', failed: 'Failed', cancelled: 'Cancelled', running: 'Running' };
export default function Traces() { return <Frame>{(m) => <List m={m} />}</Frame>; }
/** A date field names a whole day in the time zone of this computer. */
const edge = (day: string, end: boolean) => (day ? new Date(`${day}T${end ? '23:59:59.999' : '00:00:00'}`).toISOString() : undefined);

function List({ m }: { m: Manifest }) {
  const { id } = useParams();
  const navigate = useNavigate();
  const [status, setStatus] = useParam('status');
  const [failure, setFailure] = useParam('failure');
  const [days, setDays] = useState({ from: '', to: '' });
  const phone = useMedia('(max-width: 720px)');
  const filter: TraceFilter = { agent: m.agent, status: status as RunStatus | null, failure, from: edge(days.from, false), to: edge(days.to, true) };
  const list = useQuery(architectQ.traces(filter));
  const filtered = Boolean(status || failure || days.from || days.to);
  const items = list.data?.items ?? [];
  const current = id ?? (phone ? undefined : items[0]?.run.id);
  const search = new URLSearchParams({ agent: m.agent, ...(status ? { status } : {}), ...(failure ? { failure } : {}) }).toString();
  const move = (by: number) => { const at = items.findIndex((t) => t.run.id === current); const next = items[Math.min(items.length - 1, Math.max(0, at + by))]; if (next) void navigate({ pathname: `/loom/traces/${next.run.id}`, search }, { replace: true }); };
  useHotkeys({ j: () => move(1), k: () => move(-1) });
  const clear = () => { setDays({ from: '', to: '' }); void navigate({ pathname: '/loom/traces', search: `agent=${m.agent}` }); };
  if (!id && !filtered && list.data && !items.length) return (
    <Start title={`${agentName(m.agent)} has no runs yet`} about="What a run will show you here" action={<Link className="btn primary" to={`/${m.agent}`}>Open {agentName(m.agent)}</Link>} steps={[
      { title: 'Where the time went', text: 'Model, tools and waiting, each with its share. What was not measured is named too.' },
      { title: 'What went wrong', text: 'The step that failed and the reason. Your own label stands beside it.' },
      { title: 'What a change could save', text: 'Choose a step to see how much shorter the run could be at most.' },
    ]}>Ask it a question or give it some work. Its steps are recorded by themselves, and you can open them here.</Start>);
  if (phone && id) return <div className="lm-phone"><Link className="lm-back" to={{ pathname: '/loom/traces', search }}><ArrowLeft aria-hidden />All runs</Link><Load id={id} m={m} /></div>;
  return (
    <div className="split lm-wide">
      <div>
        {current ? null : <h1 className="sr">Runs of {agentName(m.agent)}</h1>}
        <div className="lm-filter"><div className="lm-pair"><Choice label="State" value={(status ?? '') as string} options={{ '': 'All', ...STATUS } as Record<string, string>} onChange={(v) => setStatus(v || null)} /><Choice label="Problem" value={(failure ?? '') as string} options={{ '': 'All', ...FAILURE } as Record<string, string>} onChange={(v) => setFailure(v || null)} /></div>
          <details><summary>Dates</summary><div className="lm-pair"><Line label="From" type="date" value={days.from} onChange={(from) => setDays({ ...days, from })} /><Line label="To" type="date" value={days.to} onChange={(to) => setDays({ ...days, to })} /></div></details></div>
        <Loaded query={list}>{(page) => (page.items.length ? <><nav aria-label="Runs">{page.items.map((t) => <Row key={t.run.id} t={t} current={t.run.id === current} search={search} />)}</nav><Partial more={page.next_cursor} /></> : <Empty title="No run fits" action={filtered ? <Button onClick={clear}>Show all runs</Button> : undefined} />)}</Loaded>
      </div>
      {current ? <Load key={current} id={current} m={m} /> : phone ? null : <div />}
    </div>
  );
}
function Row({ t, current, search }: { t: TraceSummary; current: boolean; search: string }) {
  const problem = t.label?.failure ?? t.failure;
  return <Link className="pick" aria-current={current} to={{ pathname: `/loom/traces/${t.run.id}`, search }}><span className="row spread"><strong className="clip">{t.run.label}</strong><span className="muted">{duration(t.wall_ms)}</span></span>
    <span className="row spread"><Status value={t.run.status} /><span className="muted">{fromNow(t.run.created_at)}</span></span>{problem ? <span className={t.run.status === 'succeeded' ? 'warn' : 'muted'}>{FAILURE[problem]}{t.label ? ', as you labelled it' : ''}</span> : null}</Link>;
}
function Load({ id, m }: { id: string; m: Manifest }) {
  return <div className="lm-trace-load"><Loaded query={useQuery(architectQ.trace(id))} lines={9}>{(t) => <><Belongs to={t.run.agent} shown={m.agent} /><Detail key={id} t={t} /></>}</Loaded></div>;
}
function Detail({ t }: { t: Trace }) {
  const [, openRun] = useParam('run');
  const [chosen, setChosen] = useState<string[]>([]);
  const r = t.run;
  useSubject('trace', r.id, `the trace of "${r.label}"`);
  const none = t.missing.includes('spans');
  const spans = t.spans.filter((s) => chosen.includes(s.id));
  return (
    <article className="page lm-trace">
      <div className="page-head"><div><h1>{r.label}</h1><p>{dateTime(r.created_at)}. {r.model ?? 'No model'}{t.revision_id ? <>, <Link className="link" to={`/loom/versions/${t.revision_id}?agent=${r.agent}`}>version {t.revision_number ?? 'unknown'}</Link></> : ', the version is unknown'}</p></div>
        <div className="row wrap"><Button onClick={() => openRun(r.id)}>Open the run</Button><Link className="btn primary" to={`/loom/experiments?agent=${r.agent}&form=new&run_id=${r.id}`}>Propose a change</Link></div></div>
      <div className="lm-outcome"><Status value={r.status} />{t.failure ? <span className={r.status === 'succeeded' ? 'warn' : ''}>{FAILURE[t.failure]}{r.status === 'succeeded' ? ', although the run ended well' : ''}</span> : null}{r.is_mock ? <span className="tag">Mock model</span> : null}</div>
      {none ? <div className="note warn-edge"><p>This run did not record its steps. It took {duration(r.duration_ms)}, and what happened in that time is unknown.</p></div> : <>
        <section className="stack"><div className="row wrap spread"><h2>{t.wall_ms === null ? 'The total time is unknown' : `${duration(t.wall_ms)} in total`}</h2><span className="muted">{t.overlaps ? 'Steps at the same time are counted once' : ''}</span></div><Shares trace={t} /></section>
        <section className="stack"><h2>Steps</h2><Ruler trace={t} chosen={chosen} toggle={(id) => setChosen(chosen.includes(id) ? chosen.filter((x) => x !== id) : [...chosen, id])} />
          <p className="muted lm-key"><i aria-hidden />The underlined steps are the critical path: the run waits for them.</p>
          {spans.length ? <Without t={t} chosen={chosen} clear={() => setChosen([])} /> : <p className="muted">Choose one or more steps to see what the run would gain without them.</p>}</section>
        {t.repeated.length || t.missing.length ? <section className="stack tight"><h2>Worth a look</h2><ul className="lm-dots">{t.repeated.map((x) => <li key={x.label}>{x.label} ran {plural(x.count, 'time')}</li>)}{t.missing.map((x) => <li key={x}>Not measured: {x.charAt(0).toLowerCase() + x.slice(1)}</li>)}</ul></section> : null}</>}
      <Labelled t={t} />
    </article>
  );
}
function Without({ t, chosen, clear }: { t: Trace; chosen: string[]; clear: () => void }) {
  const measured = t.wall_ms !== null;
  const gain = useQuery({ queryKey: ['architect', 'what-if', t.run.id, chosen], queryFn: () => architect.whatIf(t.run.id, chosen), enabled: measured });
  const names = t.spans.filter((s) => chosen.includes(s.id));
  const critical = names.filter((s) => t.critical_path.includes(s.id)).length;
  return (
    <div className="lm-without" role="status">
      <div className="row spread"><h3>Without {names.map((s) => s.label).join(' and ')}</h3><Button small variant="plain" onClick={clear}>Clear</Button></div>
      {measured ? <><p>{critical === names.length ? 'On the critical path.' : critical ? `${critical} of ${names.length} on the critical path.` : 'Not on the critical path, because a longer step runs at the same time.'}</p>{gain.data ? <p className="lm-gain">{gain.data.text}</p> : gain.error ? <InlineError error={gain.error} /> : <Loading lines={1} label="Calculating" />}</> : <p className="muted">The end of this run was not measured, so the gain is unknown.</p>}
    </div>
  );
}
function Labelled({ t }: { t: Trace }) {
  const [failure, setFailure] = useState<Failure | ''>(t.label?.failure ?? t.failure ?? '');
  const [note, setNote] = useState(t.label?.note ?? '');
  const save = useAct(() => architect.label({ run_id: t.run.id, failure: failure as Failure, note: note.trim() }), { done: 'Label saved' });
  const drop = useAct(() => architect.deleteLabel(t.label!.id), { done: 'Label removed', after: () => { setFailure(t.failure ?? ''); setNote(''); } });
  const same = t.label?.failure === failure && t.label.note === note.trim();
  return (
    <section className="stack lm-label"><div><h2>Your label</h2><p className="muted">{t.failure ? `Atlas read this as "${FAILURE[t.failure].toLowerCase()}". Your label stands beside it.` : 'Atlas found no failure. Label the run if the answer was still wrong.'}</p></div>
      <div className="lm-label-form"><Choice label="What went wrong" value={failure as string} options={{ ...(failure ? {} : { '': 'Choose' }), ...FAILURE } as Record<string, string>} onChange={(v) => setFailure(v as Failure)} /><Area label="Note" rows={1} value={note} onChange={setNote} /></div>
      <div className="row"><Button why={!failure ? 'Choose what went wrong' : same ? 'This is saved' : save.isPending && 'Saving'} onClick={() => save.mutate(undefined)}>{t.label ? 'Change the label' : 'Save the label'}</Button>{t.label ? <Button variant="plain" why={drop.isPending && 'Removing'} onClick={() => drop.mutate(undefined)}>Remove it</Button> : null}</div></section>
  );
}
