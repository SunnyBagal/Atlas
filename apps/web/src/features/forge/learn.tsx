import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Check } from 'lucide-react';
import { useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router';
import { useSubject } from '@/app/hooks';
import { api, q } from '@/api/endpoints';
import type { Lesson, LessonSection } from '@/api/types';
import { plural } from '@/ui/format';
import { Button, Empty, InlineError, Loaded, toastError } from '@/ui/kit';
import { Code, Markdown } from '@/ui/markdown';
import './shared';

export default function Learn() {
  const { id } = useParams();
  const navigate = useNavigate();
  const lessons = useQuery(q.lessons());
  const roadmap = useQuery(q.roadmap());
  return (
    <Loaded query={lessons} lines={7}>{({ items }) => {
      const upcoming = (roadmap.data?.items ?? []).filter((i) => i.status === 'next' || i.status === 'in_progress').toSorted((a, b) => a.position - b.position);
      const current = id ?? upcoming.flatMap((i) => items.filter((l) => l.skill_id === i.skill_id))[0]?.id ?? items[0]?.id;
      if (!current) return <Empty title="No lessons yet">Run <code>scripts/dev.sh</code> to import the curriculum.</Empty>;
      return (
        <div className="learn-room"><div className="learn">
          <nav className="lesson-list" aria-label="Lessons"><h2>Lessons</h2>
            {items.map((l) => <Link key={l.id} to={`/forge/learn/${l.id}`} aria-current={l.id === current ? 'page' : undefined}><span>{l.title}</span><span className="muted">{l.progress.completed_sections.length ? `${plural(l.progress.completed_sections.length, 'section')} done` : `${l.est_minutes} min`}</span></Link>)}
          </nav>
          <select className="input lesson-select" aria-label="Lesson" value={current} onChange={(e) => void navigate(`/forge/learn/${e.target.value}`)}>{items.map((l) => <option key={l.id} value={l.id}>{l.title}</option>)}</select>
          <Reader key={current} id={current} />
        </div></div>
      );
    }}</Loaded>
  );
}

/** One part per section, so that it says how long a lesson is as well. */
const Progress = ({ lesson: l }: { lesson: Lesson }) => <span className="lesson-progress" aria-hidden>{l.sections.map((s) => <i key={s.id} data-done={l.progress.completed_sections.includes(s.id)} />)}</span>;

function Reader({ id }: { id: string }) {
  const lesson = useQuery(q.lesson(id));
  useSubject('lesson', lesson.data?.id, lesson.data ? `the lesson "${lesson.data.title}"` : undefined);
  return <Loaded query={lesson} lines={8}>{(l) => (
    <>
      <article className="reader">
        <header><h1>{l.title}</h1><p className="muted">{plural(l.sections.length, 'section')}, about {l.est_minutes} minutes</p></header>
        {l.sections.map((s) => <Section key={s.id} lesson={l} section={s} done={l.progress.completed_sections.includes(s.id)} now={s.id === l.sections.find((x) => !l.progress.completed_sections.includes(x.id))?.id} />)}
      </article>
      <aside className="lesson-side">
        <section><h2>Objective</h2><p>{l.objective}</p></section>
        <section><h2>Progress</h2><Progress lesson={l} /><p className="muted">{l.progress.completed_sections.length} of {l.sections.length} sections</p>
          <ol className="toc">{l.sections.map((s) => <li key={s.id} className={l.progress.completed_sections.includes(s.id) ? 'done' : ''}><a href={`#${s.id}`} onClick={(e) => { e.preventDefault(); document.getElementById(s.id)?.scrollIntoView({ block: 'start' }); document.getElementById(s.id)?.focus(); }}>{s.title}{l.progress.completed_sections.includes(s.id) ? <span className="sr">, done</span> : null}</a></li>)}</ol></section>
        <section><h2>Practice</h2>{l.exercise_ids.length ? l.exercise_ids.map((x) => <PracticeLink key={x} id={x} />) : <p className="muted">This lesson has no exercise.</p>}</section>
      </aside>
    </>)}</Loaded>;
}
function PracticeLink({ id }: { id: string }) {
  const exercise = useQuery(q.exercise(id));
  return <Link className="line-link" to={`/forge/lab/${id}`}><span>{exercise.data?.title ?? 'Loading the exercise'}</span><span className="muted">{exercise.data?.kind === 'written' ? 'written' : 'code'}</span></Link>;
}

function Section({ lesson, section: s, done, now }: { lesson: Lesson; section: LessonSection; done: boolean; now: boolean }) {
  const client = useQueryClient();
  const complete = useMutation({
    mutationFn: () => api.completeSection(lesson.id, s.id),
    onSuccess: () => { void client.invalidateQueries({ queryKey: ['learn', 'lesson', lesson.id] }); void client.invalidateQueries({ queryKey: ['learn', 'lessons'] }); }, onError: toastError,
  });
  const exercise = lesson.exercise_ids[0];
  return (
    <section id={s.id} tabIndex={-1} className={`lesson-section ${done ? 'done' : now ? 'now' : ''}`} aria-labelledby={`${s.id}-title`}>
      <span className="gutter" aria-hidden>{done ? <Check /> : null}</span>
      <h2 id={`${s.id}-title`}>{s.title}</h2>
      <Markdown>{s.body_md}</Markdown>
      {s.code ? <Code code={s.code} label={`Example code: ${s.title}`} /> : null}
      {s.options ? <Prediction lesson={lesson} section={s} onAnswered={() => { if (!done) complete.mutate(); }} /> : null}
      {s.kind === 'practice' && exercise ? <div><Link className="btn primary" to={`/forge/lab/${exercise}`}>Open in Code Lab</Link></div> : null}
      {s.options || done ? null : <div><Button small onClick={() => complete.mutate()} why={complete.isPending && 'Saving'}>Mark as read</Button></div>}
    </section>
  );
}
function Prediction({ lesson, section, onAnswered }: { lesson: Lesson; section: LessonSection; onAnswered: () => void }) {
  const [answer, setAnswer] = useState<string | null>(null);
  const check = useMutation({ mutationFn: (value: string) => api.predict(lesson.id, section.id, value), onSuccess: onAnswered });
  const result = check.data;
  return (
    <form className="stack" onSubmit={(e) => { e.preventDefault(); if (answer) check.mutate(answer); }}>
      <fieldset><legend className="sr">Your prediction</legend><div className="options">{section.options!.map((o) => <label key={o.id}><input type="radio" name={section.id} checked={answer === o.id} onChange={() => { setAnswer(o.id); check.reset(); }} /><span>{o.text}</span></label>)}</div></fieldset>
      <InlineError error={check.error} />
      {result ? <div className={`note ${result.correct ? 'good-edge' : result.correct === null ? '' : 'warn-edge'}`} role="status"><h3>{result.correct ? 'Correct' : result.correct === null ? 'Not graded' : 'Not this one'}</h3><Markdown>{result.explanation_md}</Markdown></div>
        : <div><Button type="submit" why={answer ? check.isPending && 'Checking' : 'Choose an answer first'}>Check prediction</Button></div>}
    </form>
  );
}
