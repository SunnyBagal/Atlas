import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { career, type ComponentName, cq, type Criteria, type Job, type Match, type Weights } from '@/api/career';
import { Button, Loaded, Overlay, toast } from '@/ui/kit';
import { balance, scoreWith, type Score, total, weightsOf } from './scoring';
import { COMPONENTS, HardChecks, Recommended, SaveError, sayDates } from './shared';

const one = (n: number) => n.toFixed(1);
/** The fit as a length out of 100, made of what each component adds. */
function FitBar({ label, score }: { label: string; score: Score }) {
  return (
    <div className="vc-fit"><span>{label}</span>
      <div className="vc-track" role="img" aria-label={`${label}: fit ${score.fit ?? 'unknown'}. ${score.parts.map((p) => `${COMPONENTS[p.name]} ${p.points === null ? 'unknown' : `adds ${one(p.points)}`}`).join(', ')}.`}>
        {score.parts.map((p, i) => (p.points ? <i key={p.name} data-part={i} style={{ width: `${p.points}%` }} /> : null))}<b style={{ left: '45%' }} /><b style={{ left: '70%' }} /></div>
      <strong>{score.fit ?? 'unknown'}</strong></div>
  );
}
export function WhyMatch({ match, job, open, onClose }: { match: Match; job: Job; open: boolean; onClose: () => void }) {
  const criteria = useQuery({ ...cq.criteria(), enabled: open });
  return <Overlay kind="center wide" title={`Why this match? ${job.title}, ${job.employer}`} open={open} onClose={onClose}><Loaded query={criteria} lines={6}>{(c) => <Weigh key={c.version} match={match} job={job} criteria={c} />}</Loaded></Overlay>;
}
function Weigh({ match, job, criteria }: { match: Match; job: Job; criteria: Criteria }) {
  const client = useQueryClient();
  const [weights, setWeights] = useState<Weights>(criteria.weights);
  const before = scoreWith(match.components, match.hard, weightsOf(match));
  const after = scoreWith(match.components, match.hard, weights);
  const sum = total(weights);
  const changed = match.components.some((c) => weights[c.name] !== c.weight);
  const unsaved = (Object.keys(weights) as ComponentName[]).some((n) => weights[n] !== criteria.weights[n]);
  const save = useMutation({
    mutationFn: async () => { if (unsaved) await career.saveCriteria({ version: criteria.version, weights }); return career.match(job.id); },
    onSuccess: async () => { await client.invalidateQueries({ queryKey: ['career'] }); toast('Criteria saved. Other matches are now out of date.'); },
  });
  const set = (name: ComponentName, value: number) => setWeights({ ...weights, [name]: Math.min(100, Math.max(0, Math.round(value) || 0)) });
  return (
    <div className="stack loose vc-why">
      <section aria-label="Fit" className="stack">
        <FitBar label={changed ? 'Before' : 'Fit'} score={before} />
        {changed ? <FitBar label="With these weights" score={after} /> : null}
        <p className="vc-scale muted" aria-hidden><span style={{ left: '45%' }}>45 stretch</span><span style={{ left: '70%' }}>70 apply</span></p>
        <p role="status" className="row wrap"><Recommended value={after.recommendation} /><span className="muted">{changed && after.recommendation !== before.recommendation ? <>changes from {before.recommendation}. </> : null}{after.confidence}% of your criteria could be scored.</span></p>
      </section>
      <div className="table-wrap"><table className="table vc-weights"><thead><tr><th>Criterion</th><th className="num">Score</th><th>Weight</th><th className="num">Adds to fit</th></tr></thead>
        <tbody>{match.components.map((c, i) => { const was = before.parts[i]!.points; const now = after.parts[i]!.points; return (
          <tr key={c.name}><th scope="row"><span className="vc-key" data-part={i} aria-hidden />{COMPONENTS[c.name]}<span className="muted vc-sub">{sayDates(c.reason)}</span></th>
            <td className="num" data-label="Score">{c.score === null ? 'unknown' : c.score.toFixed(2)}</td>
            <td><span className="row"><input type="range" min={0} max={100} aria-label={`${COMPONENTS[c.name]}, slider`} value={weights[c.name]} onChange={(e) => set(c.name, Number(e.target.value))} /><input className="input vc-weight" type="number" min={0} max={100} aria-label={`${COMPONENTS[c.name]}, weight`} value={weights[c.name]} onChange={(e) => set(c.name, Number(e.target.value))} /></span></td>
            <td className="num vc-adds" data-label="Adds">{now === null ? 'left out' : <>{changed && was !== null && one(was) !== one(now) ? <><s className="muted">{one(was)}</s> </> : null}<strong>{one(now)}</strong></>}</td></tr>); })}</tbody>
        <tfoot><tr><th scope="row" colSpan={2}>Total</th><td className={sum === 100 ? '' : 'bad'}>{sum}{sum === 100 ? '' : sum > 100 ? `, ${sum - 100} too much` : `, ${100 - sum} short`}</td><td className="num"><strong>{after.fit ?? 'unknown'}</strong></td></tr></tfoot></table></div>
      <p className="muted">Each criterion adds its score times its share of the known weights. An unknown score is left out: it lowers confidence, not fit.</p>
      <SaveError error={save.error} reload={() => { save.reset(); void client.invalidateQueries({ queryKey: ['career', 'criteria'] }); }} />
      <div className="row wrap"><Button variant="primary" why={sum !== 100 ? 'The weights must add up to 100' : !changed && !unsaved && !match.stale ? 'Change a weight first' : save.isPending && 'Saving'} onClick={() => save.mutate()}>{unsaved ? 'Save weights and update' : 'Update the match'}</Button>
        <Button why={sum === 100 ? 'They already add up to 100' : sum === 0 && 'Give at least one criterion some weight'} onClick={() => setWeights(balance(weights))}>Scale to 100</Button><Button variant="plain" why={!unsaved && 'These are the saved weights'} onClick={() => setWeights(criteria.weights)}>Reset</Button></div>
      <section className="stack"><h3>Checked apart from the weights</h3><HardChecks match={match} /></section>
    </div>
  );
}

export function CompareJobs({ a, b, jobs, onClose }: { a: Match; b: string; jobs: Job[]; onClose: () => void }) {
  const pair = useQuery(cq.compare(a.id, b));
  const name = (m: Match) => { const j = jobs.find((x) => x.id === m.job_id); return j ? <>{j.title}<span className="muted vc-sub">{j.employer}</span></> : 'This job'; };
  return (
    <Overlay kind="center wide" title="Compare two jobs" open onClose={onClose} scrolls><Loaded query={pair} lines={7}>{({ a: left, b: right }) => {
      const scores = [left, right].map((m) => scoreWith(m.components, m.hard, weightsOf(m)));
      return (
        <div className="stack">
          {left.stale || right.stale ? <p className="note warn-edge">{left.stale && right.stale ? 'Both matches are' : 'One match is'} out of date. Update {left.stale && right.stale ? 'them' : 'it'} for a fair comparison.</p> : null}
          <div className="table-wrap"><table className="table vc-pair"><thead><tr><th><span className="sr">Criterion</span></th><th>{name(left)}</th><th>{name(right)}</th></tr></thead><tbody>
            <tr><th scope="row">Recommendation</th>{[left, right].map((m) => <td key={m.id}><Recommended value={m.recommendation} /></td>)}</tr>
            <tr><th scope="row">Fit</th>{[left, right].map((m) => <td key={m.id}><strong>{m.fit ?? 'unknown'}</strong>{m.fit === null ? '' : ' of 100'}</td>)}</tr>
            <tr><th scope="row">Confidence</th>{[left, right].map((m) => <td key={m.id}>{m.confidence}%</td>)}</tr>
            {left.components.map((c, i) => <tr key={c.name}><th scope="row">{COMPONENTS[c.name]}</th>{[left, right].map((m, side) => { const p = scores[side]!.parts[i]!; return <td key={m.id}>{p.points === null ? 'unknown' : `adds ${one(p.points)}`}<span className="muted vc-sub">{m.components[i]!.reason}</span></td>; })}</tr>)}
            {left.hard.map((h, i) => <tr key={h.name}><th scope="row">{h.name[0]!.toUpperCase() + h.name.slice(1)}</th>{[left, right].map((m) => <td key={m.id}>{m.hard[i]!.status === 'ok' ? 'OK' : m.hard[i]!.status === 'fail' ? 'Fails' : 'Unknown'}<span className="muted vc-sub">{m.hard[i]!.reason}</span></td>)}</tr>)}
          </tbody></table></div></div>);
    }}</Loaded></Overlay>
  );
}
