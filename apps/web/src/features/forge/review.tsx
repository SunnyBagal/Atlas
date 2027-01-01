import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { Link } from 'react-router';
import { useHotkeys } from '@/app/hooks';
import { api, q } from '@/api/endpoints';
import type { Review as Item } from '@/api/types';
import { date, fromNow, plural } from '@/ui/format';
import { FirstVisit } from '@/ui/first-visit';
import { Button, InlineError, Loaded } from '@/ui/kit';
import { Markdown } from '@/ui/markdown';
import { FirstStep } from './shared';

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
      if (current) return <Card key={current.id} review={current} left={open.length} queue={items} finished={finished} onNext={() => setFinished([...finished, current.id])} />;
      // One exercise can bring several questions of one skill. They come back together, so they are one line.
      const upcoming = [...Map.groupBy((all.data?.items ?? []).toSorted((a, b) => a.due_at.localeCompare(b.due_at)), (r) => `${r.skill_id} ${date(r.due_at)}`).values()].map((rs) => ({ ...rs[0]!, count: rs.length })).slice(0, 6);
      if (!upcoming.length && !finished.length) {
        return <FirstVisit title="Keep what you learned" action={<FirstStep label="Practise in Code Lab" />}
          steps={[{ title: 'Pass an exercise', text: 'Its question comes back here a day or more later.' }, { title: 'Answer from memory', text: 'You write first. Only then does the reference appear.' }, { title: 'Say how it went', text: 'That sets the next date: sooner if you missed it, later if it was easy.' }]}
          example={<div className="stack"><p className="ex-question">Why do gradients grow when you call backward() twice?</p><div className="ex-pair"><div><span className="muted">You wrote</span><p>They are added up.</p></div><div><span className="muted">Reference</span><p>Each call adds into .grad until you clear it.</p></div></div><p><span className="muted">You said</span> Got it <span className="muted">and it comes back in</span> 6 days</p></div>}>
          A pass today can be gone next week. Forge asks again after a while, and only a good answer then counts as retained.
        </FirstVisit>;
      }
      return <div className="page review-done"><div className="page-head"><div><h1>{finished.length ? `Done. ${plural(finished.length, 'question')} answered.` : 'No review is due'}</h1><p>{upcoming.length ? 'The next questions come back on these dates.' : 'The next questions appear here when they are due.'}</p></div><Link className="btn" to="/forge/lab">Practise in Code Lab</Link></div>
        {upcoming.length ? <ul className="list panel">{upcoming.map((r) => <li key={r.id} className="due-row"><strong><SkillName id={r.skill_id} />{r.count > 1 ? <span className="muted">, {plural(r.count, 'question')}</span> : null}</strong><span className="muted">{fromNow(r.due_at)}</span><span className="muted">{date(r.due_at)}</span></li>)}</ul> : null}</div>;
    }}</Loaded>
  );
}
function SkillName({ id }: { id: string }) {
  const skills = useQuery(q.skills());
  return <span>{skills.data?.skills.find((s) => s.id === id)?.title ?? 'Loading the skill'}</span>;
}

export function Card({ review: r, left, onNext, queue = [], finished = [] }: { review: Item; left: number; onNext: () => void; queue?: Item[]; finished?: string[] }) {
  const client = useQueryClient();
  const [answer, setAnswer] = useState('');
  const reveal = useMutation({ mutationFn: () => api.revealReview(r.id, answer) });
  const grade = useMutation({ mutationFn: (rating: number) => api.gradeReview(r.id, rating), onSuccess: () => { for (const key of [['learn', 'skills'], ['learn', 'reviews', false], ['learn', 'evidence'], ['notifications'], ['home']]) void client.invalidateQueries({ queryKey: key }); } });
  const rate = (rating: number) => { if (reveal.data && !grade.data && !grade.isPending) grade.mutate(rating); };
  useHotkeys({ 1: () => rate(1), 2: () => rate(2), 3: () => rate(3), 4: () => rate(4) }, { enabled: Boolean(reveal.data) });
  return (
    <div className="review">
      <h1 className="sr">Review</h1>
      <div className="review-main">
      <p className="review-who"><strong><SkillName id={r.skill_id} /></strong><span className="muted">{r.history[0] ? `Last time: ${ratings[r.history[0].rating - 1]?.toLowerCase()}, ${fromNow(r.history[0].at)}` : 'First time you see this one'}</span></p>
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
      <aside className="review-side">
        <section><h2>{plural(left, 'question')} left</h2>{queue.length ? <ol>{queue.map((x) => <li key={x.id} data-state={finished.includes(x.id) ? 'done' : x.id === r.id ? 'now' : 'open'} aria-current={x.id === r.id ? 'step' : undefined}><i aria-hidden /><SkillName id={x.skill_id} />{finished.includes(x.id) ? <span className="sr">, answered</span> : null}</li>)}</ol> : null}</section>
        {r.history.length ? <section><h2>This question before</h2><ul>{r.history.map((h) => <li key={h.at}><span>{ratings[h.rating - 1]}</span><span className="muted">{date(h.at)}</span></li>)}</ul></section> : null}
        <p className="muted">How well you remember sets the next date. A question you missed comes back sooner.</p>
      </aside>
    </div>
  );
}
