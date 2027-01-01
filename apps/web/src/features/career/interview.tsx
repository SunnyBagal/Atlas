import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { useNavigate, useParams } from 'react-router';
import { career, cq, type Interview, type Question, waiting } from '@/api/career';
import { useSubject } from '@/app/hooks';
import { dateTime, plural } from '@/ui/format';
import { Status } from '@/ui/status';
import { Button, ErrorState, Field, InlineError, Loaded, Loading } from '@/ui/kit';
import './career.css';

const KINDS = { concept: 'Concept', design: 'Design', behavioral: 'Experience' };
export default function Interviews() {
  const { id } = useParams();
  const navigate = useNavigate();
  const list = useQuery(cq.interviews());
  return (
    <div className="split">
      <section aria-label="Sessions"><h1 className="sr">Interview practice</h1><div className="pick-head"><h2>Sessions</h2><Button small why={id ? null : 'You are on it'} onClick={() => void navigate('/vector/interview')}>New</Button></div>
        <Loaded query={list} lines={3}>{({ items }) => (items.length ? <ul>{items.map((i) => <li key={i.id}><button type="button" className="pick" aria-current={i.id === id} onClick={() => void navigate(`/vector/interview/${i.id}`)}><Topic interview={i} /><span className="muted">{dateTime(i.created_at)}, {i.questions.filter((x) => x.answer !== null).length} of {plural(i.questions.length, 'question')} answered</span></button></li>)}</ul> : <p className="muted vc-none">Your practice sessions appear here.</p>)}</Loaded></section>
      <section aria-label="Practice" data-scroll>{id ? <Session key={id} id={id} /> : <Start />}</section>
    </div>
  );
}
function Topic({ interview }: { interview: Interview }) {
  const jobs = useQuery(cq.jobs());
  const skills = useQuery(cq.skills());
  const job = jobs.data?.items.find((j) => j.id === interview.job_id);
  const skill = skills.data?.items.find((s) => s.id === interview.skill_id);
  return <span>{job ? `${job.title}, ${job.employer}` : skill ? skill.name : interview.job_id || interview.skill_id ? 'Practice' : 'General practice'}</span>;
}
function Start() {
  const client = useQueryClient();
  const navigate = useNavigate();
  const jobs = useQuery(cq.jobs());
  const skills = useQuery(cq.skills());
  const [about, setAbout] = useState('');
  const [count, setCount] = useState(3);
  const start = useMutation({
    mutationFn: () => { const [kind, id] = about.split(':'); return career.startInterview({ ...(kind === 'job' ? { job_id: id } : kind === 'skill' ? { skill_id: id } : {}), count }); },
    onSuccess: ({ interview }) => { void client.invalidateQueries({ queryKey: ['career', 'interviews'] }); void navigate(`/vector/interview/${interview.id}`); },
  });
  return (
    <div className="page"><div className="vc-hero vc-start"><form className="vc-hero-main" onSubmit={(e) => { e.preventDefault(); if (!start.isPending) start.mutate(); }}>
      <div><h2 className="vc-title">Practise an interview</h2><p className="muted">You answer first. The points a good answer covers appear only after that.</p></div>
      <Field label="About"><select className="input" value={about} onChange={(e) => setAbout(e.target.value)}><option value="">General ML and evaluation</option>
        {jobs.data?.items.length ? <optgroup label="A job">{jobs.data.items.map((j) => <option key={j.id} value={`job:${j.id}`}>{j.title}, {j.employer}</option>)}</optgroup> : null}{skills.data?.items.length ? <optgroup label="A skill">{skills.data.items.map((s) => <option key={s.id} value={`skill:${s.id}`}>{s.name}</option>)}</optgroup> : null}</select></Field>
      <Field label="Questions"><input className="input" type="number" min={1} max={10} required value={count} onChange={(e) => setCount(Math.min(10, Math.max(1, Number(e.target.value) || 1)))} /></Field>
      <InlineError error={jobs.error ?? skills.error} /><InlineError error={start.error} /><div><Button type="submit" variant="primary" className="lg" why={start.isPending && 'Starting'}>Start</Button></div>
    </form>
      <figure className="vc-hero-side"><figcaption className="muted">Example</figcaption><p className="vc-ex-question">How do you tell that one prompt is better than another?</p><ul className="vc-ex-points"><li><Status value="passed" label="Compares on the same cases" /></li><li><Status value="passed" label="Looks at what got worse" /></li><li><Status value="failed" label="Says how sure the result is" /></li></ul><p className="muted">After your answer, you see which points it covered.</p></figure></div></div>
  );
}
function Session({ id }: { id: string }) {
  const session = useQuery(cq.interview(id));
  const [chosen, setChosen] = useState<number | null>(null);
  useSubject('interview', session.data?.id, 'this practice interview');
  return (
    <Loaded query={session} lines={6}>{(s) => {
      if (s.status === 'failed' && !s.questions.length) return <ErrorState error={new Error('The questions were not written. Start another session.')} />;
      if (!s.questions.length) return <div className="page" role="status"><h2 className="vc-title">Choosing the questions</h2><Loading lines={4} /></div>;
      const first = s.questions.findIndex((x) => x.answer === null);
      const at = chosen ?? (first < 0 ? 0 : first);
      const next = s.questions.findIndex((x, i) => i !== at && x.answer === null);
      return (
        <div className="page vc-narrow">
          <nav aria-label="Questions" className="row wrap">{s.questions.map((x, i) => <Button key={x.id} small variant="plain" aria-current={i === at ? 'step' : undefined} aria-pressed={i === at} aria-label={`Question ${i + 1}, ${x.answer === null ? 'not answered' : 'answered'}`} onClick={() => setChosen(i)}>{i + 1}{x.answer === null ? '' : ' ✓'}</Button>)}</nav>
          <Ask key={s.questions[at]!.id} session={s} question={s.questions[at]!} hold={() => setChosen(at)} next={next < 0 ? null : () => setChosen(next)} />
        </div>);
    }}</Loaded>
  );
}
function Ask({ session, question: x, hold, next }: { session: Interview; question: Question; hold: () => void; next: (() => void) | null }) {
  const client = useQueryClient();
  const navigate = useNavigate();
  const [text, setText] = useState('');
  const send = useMutation({ mutationFn: () => career.answer(session.id, { question_id: x.id, text }), onSuccess: ({ interview }) => { hold(); client.setQueryData(cq.interview(session.id).queryKey, interview); void client.invalidateQueries({ queryKey: ['career', 'interview', session.id] }); void client.invalidateQueries({ queryKey: ['career', 'interviews'] }); } });
  const submit = () => { if (text.trim() && !send.isPending) send.mutate(); };
  return (
    <>
      <section className="stack vc-ask"><p className="muted">{KINDS[x.kind]}</p><h2 className="vc-question">{x.prompt}</h2></section>
      {x.answer === null ? (
        <form className="stack" onSubmit={(e) => { e.preventDefault(); submit(); }}><textarea className="input" rows={9} aria-label="Your answer" placeholder="Answer as you would say it" value={text} onChange={(e) => setText(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) { e.preventDefault(); submit(); } }} />
          <InlineError error={send.error} /><div className="row"><Button type="submit" variant="primary" why={text.trim() ? send.isPending && 'Sending' : 'Write an answer first'}>Submit answer <kbd>⌘ ↵</kbd></Button></div></form>
      ) : (
        <><section className="stack"><h3>Your answer</h3><p className="vc-text">{x.answer}</p></section>
          {x.feedback ? (
            <section className="stack" aria-label="Feedback"><h3>What a good answer covers</h3>
              {x.feedback.graded_by === 'self' ? <p className="muted">No model graded this. Check your answer against each point yourself.</p> : <p className="muted">Checked by a model against version {session.rubric_version} of the rubric. It can be wrong.</p>}
              <ul className="list">{x.feedback.criteria.map((c) => <li key={c.name} style={{ padding: '9px 0' }}><Status value={c.met === null ? 'not_run' : c.met ? 'passed' : 'failed'} label={c.name} />{c.met !== null ? <span className="sr">{c.met ? ', covered' : ', missing'}</span> : null}{c.note ? <p className="muted">{c.note}</p> : null}</li>)}</ul>
              <p>{x.feedback.explanation}</p>{x.feedback.exercise_hint ? <p><strong>Practise next:</strong> {x.feedback.exercise_hint} <button type="button" className="link" onClick={() => void navigate('/forge/learn')}>Open Forge</button></p> : null}</section>
          ) : session.status === 'failed' ? <p className="note warn-edge" role="alert">Your answer is saved, but the feedback was not written. You can retry its run in <button type="button" className="link" onClick={() => void navigate('/activity')}>Activity</button>.</p>
            : <p className="muted" role="status">{waiting(session) ? 'Checking your answer' : 'No feedback yet'}</p>}
          <div>{next ? <Button variant="primary" onClick={next}>Next question</Button> : <Button onClick={() => void navigate('/vector/interview')}>Start another session</Button>}</div></>)}
    </>
  );
}
