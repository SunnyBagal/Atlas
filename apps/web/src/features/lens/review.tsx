import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router';
import { useHotkeys } from '@/app/hooks';
import { ApiError } from '@/api/client';
import { api, q } from '@/api/endpoints';
import type { BlindReview, Verdict } from '@/api/types';
import { date, plural } from '@/ui/format';
import { FirstVisit } from '@/ui/first-visit';
import { Button, Empty, Field, InlineError, Loaded } from '@/ui/kit';
import './shared';

const verdicts: { id: Verdict; label: string }[] = [{ id: 'left', label: 'Left is better' }, { id: 'right', label: 'Right is better' }, { id: 'tie', label: 'Equally good' }, { id: 'uncertain', label: 'Cannot tell' }];
export default function Review() {
  const { id } = useParams();
  const navigate = useNavigate();
  const comparisons = useQuery(q.comparisons());
  return <Loaded query={comparisons} lines={6}>{({ items }) => {
    const current = items.find((c) => c.id === id) ?? items[0];
    if (!current) {
      return <FirstVisit title="Judge answers without knowing who wrote them" action={<Link className="btn primary lg" to="/lens/runs">Go to Runs</Link>}
        steps={[{ title: 'Run a comparison', text: 'Its saved answers then wait here in pairs.' }, { title: 'Choose the better one', text: 'Left, right, equally good, or cannot tell.' }, { title: 'See who wrote it', text: 'Your verdict stays beside the original grade and never changes the gate.' }]}
        example={<div className="stack"><p><span className="muted">Request: </span>Shorten this line.</p><div className="ex-blind"><div><span className="muted">Left</span><p>Moved weekly reports to a scheduled pipeline.</p></div><div><span className="muted">Right</span><p>Was responsible for helping with reports.</p></div></div><p className="muted">You chose left. It was written by B.</p></div>}>
        A name on an answer changes how you read it. Here you see two answers side by side, and which version wrote them only after you decide.
      </FirstVisit>;
    }
    return (
      <div className="page blind">
        <div className="page-head"><div><h1>Which answer is better?</h1><p>You see which version wrote each side after you decide.</p></div>
          <select className="input" style={{ width: 300 }} aria-label="Comparison" value={current.id} onChange={(e) => void navigate(`/lens/review/${e.target.value}`)}>{items.map((c) => <option key={c.id} value={c.id}>{c.dataset.name}, {date(c.created_at)}</option>)}</select></div>
        <Queue key={current.id} comparisonId={current.id} />
      </div>
    );
  }}</Loaded>;
}
function Queue({ comparisonId }: { comparisonId: string }) {
  const next = useQuery({
    queryKey: ['eval', 'blind', comparisonId], staleTime: Infinity, gcTime: 0, refetchOnWindowFocus: false,
    // No pair left arrives as an empty body or a 404; both mean the queue is finished.
    queryFn: async () => { try { return (await api.nextBlind(comparisonId)) ?? null; } catch (error) { if (error instanceof ApiError && error.status === 404) return null; throw error; } },
  });
  return <Loaded query={next} lines={6}>{(item) => (item?.id ? <Pair key={item.id} item={item} onNext={() => void next.refetch()} /> : <Empty title="No pair left to judge" action={<Link className="btn" to={`/lens/compare/${comparisonId}`}>Back to the comparison</Link>}>Your verdicts are stored with their cases.</Empty>)}</Loaded>;
}
export function Pair({ item, onNext }: { item: BlindReview; onNext: () => void }) {
  const client = useQueryClient();
  const [note, setNote] = useState('');
  const submit = useMutation({ mutationFn: (verdict: Verdict) => api.submitBlind(item.id, verdict, note), onSuccess: () => { void client.invalidateQueries({ queryKey: ['eval', 'case'] }); } });
  const judge = (verdict: Verdict) => { if (!submit.data && !submit.isPending) submit.mutate(verdict); };
  useHotkeys({ 1: () => judge('left'), 2: () => judge('right'), 3: () => judge('tie'), 4: () => judge('uncertain') });
  const revealed = submit.data?.revealed;
  const side = (key: 'left' | 'right') => <section className="output" aria-label={`${key === 'left' ? 'Left' : 'Right'} answer`}><header><b>{key === 'left' ? 'Left' : 'Right'}</b>{revealed ? <span className="tag" data-testid={`reveal-${key}`}>written by {revealed[key].toUpperCase()}</span> : null}</header><p className="pre output-text">{item[key].output ?? 'No output was saved.'}</p></section>;
  return (
    <>
      <div className="blind-context"><section><h2>Request</h2><p className="pre">{item.input ?? 'Not recorded'}</p></section><section><h2>What a good answer must do</h2><p className="pre">{item.expected_text ?? 'No reference text recorded'}</p></section></div>
      <div className="blind-pair">{side('left')}{side('right')}</div>
      {revealed ? <div className="row"><Button variant="primary" ref={(node) => node?.focus()} onClick={onNext}>{item.remaining > 1 ? 'Next pair' : 'Finish'}</Button><span role="status">Recorded: {verdicts.find((v) => v.id === submit.variables)?.label.toLowerCase()}.</span></div> : (
        <div className="stack"><div className="blind-verdicts" role="group" aria-label="Your verdict">{verdicts.map((v, i) => <Button key={v.id} onClick={() => judge(v.id)} why={submit.isPending && 'Saving'}><kbd>{i + 1}</kbd>{v.label}</Button>)}</div>
          <Field label="Note (optional)"><textarea className="input" rows={2} value={note} onChange={(e) => setNote(e.target.value)} /></Field><InlineError error={submit.error} /><p className="muted">{plural(item.remaining, 'pair')} left, including this one.</p></div>)}
    </>
  );
}
