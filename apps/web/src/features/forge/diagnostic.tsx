import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { type ReactNode, useState } from 'react';
import { api, q } from '@/api/endpoints';
import type { Diagnostic as Data, DiagnosticAnswer, DiagnosticResult } from '@/api/types';
import { plural } from '@/ui/format';
import { Button, InlineError, Loaded } from '@/ui/kit';
import { useKept } from '@/ui/guide';
import { Markdown } from '@/ui/markdown';
import { Status } from '@/ui/status';
import { CONFIDENCE } from './shared';
import { SkillStairs } from './skill-map';

/** The empty state of Forge: one question at a time, then the first roadmap. */
export function Diagnostic({ data, onDone }: { data: Data; onDone: () => void }) {
  const client = useQueryClient();
  // Kept in this browser tab until they are sent, so a reload or a look at another page loses nothing.
  const [{ answers, index }, change, forget] = useKept<{ answers: Record<string, Partial<DiagnosticAnswer>>; index: number }>('atlas.forge.start', { answers: {}, index: 0 });
  const setIndex = (to: number) => change({ index: to });
  const [result, setResult] = useState<DiagnosticResult | null>(null);
  const submit = useMutation({ mutationFn: () => api.submitDiagnostic(data.questions.map((x) => ({ question_id: x.id, answer: answers[x.id]?.answer ?? '', confidence: answers[x.id]?.confidence ?? 0 }))), onSuccess: (found) => { forget(); setResult(found); } });
  const question = data.questions[index];
  const skills = useQuery(q.skills());
  const shell = (main: ReactNode, side: { asked?: string; results?: Map<string, boolean | null>; text: string }) => (
    <div className="start">
      <div className="start-main">{main}</div>
      <aside className="start-side panel"><h2>Your skills</h2><p className="muted">{side.text}</p>
        <Loaded query={skills} lines={7}>{(graph) => <SkillStairs graph={graph} asked={side.asked} results={side.results} answered={new Set(data.questions.filter((x) => answers[x.id]?.answer?.trim()).map((x) => x.skill_id))} />}</Loaded></aside>
    </div>
  );
  if (result) {
    return shell(
      <>
        <h1>Your starting point</h1><p className="start-lead">These answers set the order of your roadmap. They do not raise any skill state: only submitted work does that.</p>
        <div><Button variant="primary" className="lg" ref={(node) => node?.focus()} onClick={() => { void client.invalidateQueries({ queryKey: ['learn'] }); onDone(); }}>Open the roadmap</Button></div>
        <ol className="start-results">{result.results.map((r) => { const asked = data.questions.find((x) => x.id === r.question_id); return <li key={r.question_id} className="panel"><Status value={r.correct === null ? 'unverified' : r.correct ? 'passed' : 'failed'} label={r.correct === null ? 'Not graded' : r.correct ? 'Correct' : 'Not correct'} />{asked ? <Markdown>{asked.prompt_md}</Markdown> : null}<div className="muted"><Markdown>{r.explanation_md}</Markdown></div></li>; })}</ol>
      </>, { results: new Map(result.results.map((r) => [r.skill_id, r.correct])), text: 'What you answered. Your roadmap starts from here.' });
  }
  if (!question) return <div className="diagnostic"><h1>No diagnostic questions</h1><p className="muted">The curriculum has not been imported yet. Run <code>scripts/dev.sh</code> to load it.</p></div>;
  const answer = answers[question.id] ?? {};
  const set = (patch: Partial<DiagnosticAnswer>) => change({ answers: { ...answers, [question.id]: { ...answer, ...patch } } });
  const last = index === data.questions.length - 1;
  const why = !answer.answer?.trim() ? 'Answer the question first. "I do not know" is a useful answer.' : answer.confidence === undefined ? 'Say how sure you are' : submit.isPending && 'Checking your answers';
  return shell(
    <form className="diagnostic" onSubmit={(e) => { e.preventDefault(); if (last) submit.mutate(); else setIndex(index + 1); }}>
      <div className="stack"><h1>Where should you start?</h1><p className="start-lead">Forge teaches by exercises, and keeps what you can do alone apart from what you did with help. {plural(data.questions.length, 'question')} from memory set your first order. A wrong guess costs nothing.</p></div>
      <div className="start-progress"><div aria-hidden>{data.questions.map((x, i) => <i key={x.id} data-on={i <= index} />)}</div><span className="muted">Question {index + 1} of {data.questions.length}</span></div>
      <div className="start-question"><Markdown>{question.prompt_md}</Markdown></div>
      {question.options ? (
        <fieldset key={question.id}><legend className="sr">Answer</legend><div className="options">{[...question.options, { id: 'unknown', text: 'I do not know' }].map((o) => <label key={o.id}><input type="radio" name={question.id} checked={answer.answer === o.id} onChange={() => set({ answer: o.id })} /><span>{o.text}</span></label>)}</div></fieldset>
      ) : <textarea key={question.id} className="input" rows={4} aria-label="Your answer" value={answer.answer ?? ''} onChange={(e) => set({ answer: e.target.value })} />}
      <fieldset key={`${question.id}-c`}><legend><h2>How sure are you?</h2></legend><div className="segments">{CONFIDENCE.map((label, value) => <label key={label}><input type="radio" className="sr" name={`${question.id}-confidence`} checked={answer.confidence === value} onChange={() => set({ confidence: value })} /><span>{label}</span></label>)}</div></fieldset>
      <InlineError error={submit.error} />
      <div className="row start-do"><Button variant="primary" className="lg" type="submit" why={why}>{last ? 'Finish' : 'Next question'}</Button>{index ? <Button variant="plain" className="lg" onClick={() => setIndex(index - 1)}>Back</Button> : null}{why ? <span className="muted">{answer.answer?.trim() ? 'Say how sure you are' : 'Answer first. "I do not know" counts too.'}</span> : null}</div>
    </form>, { asked: question.skill_id, text: 'Each name further right needs the ones above it. The marked one belongs to this question.' });
}
