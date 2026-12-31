import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { Link } from 'react-router';
import { useHotkeys } from '@/app/hooks';
import { api, q } from '@/api/endpoints';
import type { Review as Item } from '@/api/types';
import { date, fromNow, plural } from '@/ui/format';
import { Button, Empty, InlineError, Loaded } from '@/ui/kit';
import { Markdown } from '@/ui/markdown';
import './shared';

const ratings = ['Missed it', 'Partly', 'Got it', 'Easy'];
export default function Review() {
  const due = useQuery(q.reviews(true));
  const all = useQuery(q.reviews(false));
  // The queue is fixed when it loads, so grading one card does not move the others.
  const [finished, setFinished] = useState<string[]>([]);
  return (
    <Loaded query={due}>{({ items }) => {
      const open = items.filter((r) => !finished.includes(r.id));
      const current = open[0];
      if (current) return <Card key={current.id} review={current} left={open.length} onNext={() => setFinished([...finished, current.id])} />;
      const upcoming = (all.data?.items ?? []).toSorted((a, b) => a.due_at.localeCompare(b.due_at)).slice(0, 6);
      return <div className="review"><Empty title={finished.length ? `Done. ${plural(finished.length, 'question')} answered.` : 'No review is due'} action={<Link className="btn" to="/forge/lab">Practise in Code Lab</Link>}>{upcoming.length ? 'The next questions come back on these dates.' : 'Questions appear here a day or more after you pass an exercise.'}</Empty>
        {upcoming.length ? <ul className="list upcoming">{upcoming.map((r) => <li key={r.id} className="line-link"><SkillName id={r.skill_id} /><span className="muted">{date(r.due_at)}</span></li>)}</ul> : null}</div>;
    }}</Loaded>
  );
}
function SkillName({ id }: { id: string }) {
  const skills = useQuery(q.skills());
  return <span>{skills.data?.skills.find((s) => s.id === id)?.title ?? 'Loading the skill'}</span>;
}

export function Card({ review: r, left, onNext }: { review: Item; left: number; onNext: () => void }) {
  const client = useQueryClient();
  const [answer, setAnswer] = useState('');
  const reveal = useMutation({ mutationFn: () => api.revealReview(r.id, answer) });
  const grade = useMutation({ mutationFn: (rating: number) => api.gradeReview(r.id, rating), onSuccess: () => { for (const key of [['learn', 'skills'], ['learn', 'reviews', false], ['learn', 'evidence'], ['notifications'], ['home']]) void client.invalidateQueries({ queryKey: key }); } });
  const rate = (rating: number) => { if (reveal.data && !grade.data && !grade.isPending) grade.mutate(rating); };
  useHotkeys({ 1: () => rate(1), 2: () => rate(2), 3: () => rate(3), 4: () => rate(4) }, { enabled: Boolean(reveal.data) });
  return (
    <div className="review">
      <p className="muted"><SkillName id={r.skill_id} />, {plural(left, 'question')} left. {r.history[0] ? `Last time: ${ratings[r.history[0].rating - 1]?.toLowerCase()}, ${fromNow(r.history[0].at)}.` : 'First time you see this one.'}</p>
      <h1 className="sr">Review</h1>
      <div className="question"><Markdown>{r.prompt_md}</Markdown></div>
      {reveal.data ? (
        <div className="stack loose" aria-live="polite">
          <div className="answers"><section className="stack tight"><h2>Your answer</h2><p style={{ whiteSpace: 'pre-wrap' }}>{answer}</p></section><section className="stack tight"><h2>Reference</h2><Markdown>{reveal.data.reference_md}</Markdown></section></div>
          {grade.data ? <div className="stack"><p className="note good-edge">Next on {date(grade.data.next_due_at)}, in {plural(grade.data.interval_days, 'day')}.</p>{/* The next step is the only thing left to do here. */}
            <div><Button variant="primary" ref={(node) => node?.focus()} onClick={onNext}>{left > 1 ? 'Next question' : 'Finish'}</Button></div></div>
            : <fieldset className="stack"><legend><h2>How did you do?</h2></legend><div className="rates">{ratings.map((label, i) => <Button key={label} onClick={() => rate(i + 1)} why={grade.isPending && 'Saving'}><kbd>{i + 1}</kbd>{label}</Button>)}</div><InlineError error={grade.error} /></fieldset>}
        </div>
      ) : (
        <form className="stack" onSubmit={(e) => { e.preventDefault(); if (answer.trim()) reveal.mutate(); }}>
          <textarea className="input" rows={6} aria-label="Your answer" placeholder="Answer from memory" value={answer} onChange={(e) => setAnswer(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter' && (e.metaKey || e.ctrlKey) && answer.trim()) reveal.mutate(); }} />
          <InlineError error={reveal.error} />
          <div><Button type="submit" variant="primary" why={answer.trim() ? reveal.isPending && 'Loading' : 'Write what you remember first, even if it is one word'}>Show the reference</Button></div>
        </form>
      )}
    </div>
  );
}
