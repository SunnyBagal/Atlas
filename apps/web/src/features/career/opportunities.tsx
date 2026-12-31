import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Pencil, Plus, Scale } from 'lucide-react';
import { useDeferredValue, useEffect, useRef, useState } from 'react';
import { useNavigate, useParams } from 'react-router';
import { type Availability, career, cq, type Job, type Match } from '@/api/career';
import { useHotkeys, useParam, useSubject } from '@/app/hooks';
import { words } from '@/ui/format';
import { Button, Empty, Field, InlineError, Loaded, Overlay, Partial, toast, toastError } from '@/ui/kit';
import { AddJobs, EditJob } from './job-form';
import { availabilityText, day, HardChecks, MatchLine, Outside, place, Recommended, ReqState } from './shared';
import { CompareJobs, WhyMatch } from './why';

export default function Opportunities() {
  const { id } = useParams();
  const navigate = useNavigate();
  const [adding, setAdding] = useParam('add');
  const [text, setText] = useState('');
  const [recommendation, setRecommendation] = useState('');
  const [status, setStatus] = useState('');
  const filter = { q: useDeferredValue(text.trim()) || undefined, recommendation: recommendation || undefined, status: status || undefined };
  const filtered = Boolean(filter.q || filter.recommendation || filter.status);
  const jobs = useQuery({ ...cq.jobs(filter), placeholderData: (old) => old });
  const items = jobs.data?.items ?? [];
  const current = id ?? items[0]?.id;
  const list = useRef<HTMLUListElement>(null);
  const step = (by: number) => {
    const next = items[Math.min(items.length - 1, Math.max(0, items.findIndex((j) => j.id === current) + by))];
    if (next) void navigate(`/vector/opportunities/${next.id}`, { replace: true });
  };
  useHotkeys({ j: () => step(1), k: () => step(-1), n: () => setAdding('1') });
  // oxlint-disable-next-line react/exhaustive-effect-dependencies -- runs when the selection moves
  useEffect(() => { list.current?.querySelector('[aria-current="true"]')?.scrollIntoView({ block: 'nearest' }); }, [current]);
  const add = <Button variant="primary" onClick={() => setAdding('1')}><Plus />Add jobs</Button>;
  return (
    <Loaded query={jobs} lines={8}>{() => (
      <>
        <h1 className="sr">Opportunities</h1>
        {!items.length && !filtered && !id ? (
          <Empty title="No jobs yet" action={<div className="row wrap" style={{ justifyContent: 'center' }}>{add}<Button onClick={() => void navigate('/vector/documents?add=1')}>Add a résumé</Button></div>}>Paste the text of a job listing. Vector reads it here and compares it with what you can show.</Empty>
        ) : (
          <div className="split vc-split">
            <section aria-label="Jobs">
              <div className="vc-filter">
                <div className="row"><input className="input" type="search" aria-label="Search jobs" placeholder="Search jobs" value={text} onChange={(e) => setText(e.target.value)} /><Button onClick={() => setAdding('1')}><Plus />Add</Button></div>
                <div className="row"><select className="input" aria-label="Recommendation" value={recommendation} onChange={(e) => setRecommendation(e.target.value)}><option value="">Any recommendation</option>{['apply', 'investigate', 'stretch', 'skip'].map((r) => <option key={r} value={r}>{words(r)}</option>)}</select>
                  <select className="input" aria-label="Availability" value={status} onChange={(e) => setStatus(e.target.value)}><option value="">Open or not</option><option value="open">Open</option><option value="unknown">Not checked</option><option value="closed">Closed</option></select></div>
              </div>
              {items.length ? <ul ref={list}>{items.map((j) => <li key={j.id}><button type="button" className="pick" aria-current={j.id === current} onClick={() => void navigate(`/vector/opportunities/${j.id}`)}><strong>{j.title}</strong><span className="muted">{j.employer}, {place(j)}</span><MatchLine match={j.match} /></button></li>)}</ul>
                : <p className="muted vc-none">No job matches these filters. <button type="button" className="link" onClick={() => { setText(''); setRecommendation(''); setStatus(''); }}>Clear them</button></p>}
              <Partial more={jobs.data?.next_cursor} />
            </section>
            <section aria-label="Job" data-scroll>{current ? <Detail key={current} id={current} others={items} /> : null}</section>
          </div>
        )}
        <AddJobs open={adding !== null} onClose={() => setAdding(null)} />
      </>
    )}</Loaded>
  );
}

function Detail({ id, others }: { id: string; others: Job[] }) {
  const job = useQuery(cq.job(id));
  return <Loaded query={job} lines={9}>{(j) => <JobPage job={j} others={others} />}</Loaded>;
}
function JobPage({ job, others }: { job: Job; others: Job[] }) {
  const client = useQueryClient();
  const navigate = useNavigate();
  const refresh = () => client.invalidateQueries({ queryKey: ['career'] });
  const [why, setWhy] = useParam('why');
  const [editing, setEditing] = useParam('edit');
  const [checking, setChecking] = useParam('check');
  const [other, setOther] = useParam('compare');
  const match = useQuery({ ...cq.match(job.match?.id ?? ''), enabled: Boolean(job.match) });
  const run = useMutation({ mutationFn: () => career.match(job.id), onSuccess: () => { toast('Match updated'); return refresh(); }, onError: toastError });
  const save = useMutation({ mutationFn: () => career.apply(job.id), onSuccess: async (a) => { await refresh(); toast('Saved to your pipeline'); void navigate(`/vector/pipeline/${a.id}`); }, onError: toastError });
  useSubject('job', job.id, `the job "${job.title}"`);
  useHotkeys({ w: () => { if (match.data) setWhy('1'); } });
  const comparable = others.filter((j) => j.id !== job.id && j.match);
  const update = <Button variant={job.match?.stale || !job.match ? 'primary' : 'default'} why={run.isPending && 'Working it out'} onClick={() => run.mutate()}>{job.match ? 'Update the match' : 'Check the match'}</Button>;
  return (
    <article className="page vc-job">
      <header className="page-head"><div><h2 className="vc-title">{job.title}</h2><p>{job.employer}, {place(job)}{job.is_demo ? <> <span className="tag">synthetic</span></> : null}</p></div>
        <div className="row wrap"><Button onClick={() => setEditing('1')}><Pencil />Edit</Button>{job.application_id ? <Button variant="primary" onClick={() => void navigate(`/vector/pipeline/${job.application_id}`)}>Open application</Button> : <Button variant={job.match && !job.match.stale ? 'primary' : 'default'} why={save.isPending && 'Saving'} onClick={() => save.mutate()}>Save to pipeline</Button>}</div></header>
      <section className="vc-verdict" aria-label="Recommendation">
        {!job.match ? <><h2>Not compared with your profile yet</h2><p className="muted">The match uses your skills, evidence and criteria. No model is involved.</p><div>{update}</div></> : (
          <Loaded query={match} lines={3}>{(m) => (
            <>
              <p className="vc-decision"><Recommended value={m.recommendation} /></p>
              <Numbers match={m} />
              {m.stale ? <p className="note warn-edge">Your profile, criteria or this job changed after this match was made.</p> : null}
              <ul className="vc-reasons">{m.reasons.map((r) => <li key={r}>{r}</li>)}</ul>
              {m.closing_step ? <p><strong>To close the gap:</strong> {m.closing_step}</p> : null}
              <div className="row wrap"><Button onClick={() => setWhy('1')}><Scale />Why this match?</Button>{m.stale ? update : null}
                {comparable.length ? <select className="input vc-compare-pick" aria-label="Compare with another job" value="" onChange={(e) => setOther(e.target.value)}><option value="">Compare with…</option>{comparable.map((j) => <option key={j.id} value={j.match!.id}>{j.title}, {j.employer}</option>)}</select> : null}</div>
            </>)}</Loaded>)}
      </section>
      {match.data ? <section className="stack"><h2>Checks that can rule it out</h2><HardChecks match={match.data} /></section> : null}
      <section className="stack"><h2>Requirements</h2>
        {job.requirements.length ? <div className="table-wrap"><table className="table vc-req"><thead><tr><th>What they ask for</th><th>Need</th><th>What you have</th></tr></thead><tbody>{job.requirements.map((r) => { const state = match.data?.requirements.find((x) => x.requirement_id === r.id); return (
          <tr key={r.id}><td>{r.text}{r.years === null ? '' : <span className="muted"> ({r.years} years)</span>}</td><td>{words(r.kind)}</td><td>{state ? <ReqState value={state.state} /> : <span className="muted">Not compared</span>}{r.skill_id === null ? <span className="muted vc-sub">Not linked to a skill. <button type="button" className="link" onClick={() => setEditing('1')}>Link it</button></span> : null}</td></tr>); })}</tbody></table></div>
          : <p className="muted">None recorded. <button type="button" className="link" onClick={() => setEditing('1')}>Add them</button> so the match has something to compare.</p>}</section>
      <section className="stack"><h2>Listing</h2>
        <dl className="kv"><dt>Availability</dt><dd>{availabilityText(job)} <button type="button" className="link" onClick={() => setChecking('1')}>Record a check</button></dd><dt>Source</dt><dd>{job.source_url ? <Outside url={job.source_url} /> : job.source_name}</dd><dt>Posted</dt><dd>{day(job.posted_on)}</dd><dt>Closes</dt><dd>{day(job.closes_on, 'not stated')}</dd><dt>Level</dt><dd>{job.seniority ? words(job.seniority) : 'unknown'}</dd><dt>Eligibility</dt><dd>{job.eligibility_note ?? 'unknown'}</dd><dt>Pay</dt><dd>{job.compensation ?? 'unknown'}</dd></dl>
        {job.description ? <details><summary>Full text</summary><div className="vc-text">{job.description}</div></details> : null}</section>
      {match.data ? <WhyMatch match={match.data} job={job} open={why !== null} onClose={() => setWhy(null)} /> : null}
      {match.data && other ? <CompareJobs a={match.data} b={other} jobs={[job, ...others]} onClose={() => setOther(null)} /> : null}
      <EditJob job={job} open={editing !== null} onClose={() => setEditing(null)} />
      <CheckJob job={job} open={checking !== null} onClose={() => setChecking(null)} />
    </article>
  );
}
export function Numbers({ match: m }: { match: Pick<Match, 'fit' | 'confidence'> }) {
  return <p className="vc-numbers"><span><strong>{m.fit ?? 'Unknown'}</strong>{m.fit === null ? ' fit' : ' of 100 fit'}</span><span className="muted">{m.confidence === 100 ? 'based on all of your criteria' : `based on ${m.confidence}% of your criteria. The rest is unknown for this job.`}</span></p>;
}
function CheckJob({ job, open, onClose }: { job: Job; open: boolean; onClose: () => void }) {
  const client = useQueryClient();
  const [found, setFound] = useState<Availability>('open');
  const [note, setNote] = useState('');
  const save = useMutation({ mutationFn: () => career.checkJob(job.id, { availability: found, note }), onSuccess: async () => { await client.invalidateQueries({ queryKey: ['career'] }); toast('Check recorded'); onClose(); } });
  return (
    <Overlay title="Is this job still open?" open={open} onClose={onClose}><form className="stack" onSubmit={(e) => { e.preventDefault(); save.mutate(); }}>
      <p>Atlas does not visit the listing. Open it yourself, then record what you saw.</p>{job.source_url ? <p><Outside url={job.source_url} /></p> : null}
      <fieldset className="stack tight"><legend className="sr">What you saw</legend>{([['open', 'It is open'], ['closed', 'It is closed'], ['unknown', 'I could not tell']] as const).map(([v, label]) => <label key={v} className="check"><input type="radio" name="found" checked={found === v} onChange={() => setFound(v)} />{label}</label>)}</fieldset>
      <Field label="Note"><input className="input" value={note} onChange={(e) => setNote(e.target.value)} /></Field>
      <InlineError error={save.error} /><div><Button type="submit" variant="primary" why={save.isPending && 'Saving'}>Record check</Button></div>
    </form></Overlay>
  );
}
