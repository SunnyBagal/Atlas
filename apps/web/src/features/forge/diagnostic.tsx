import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { api } from '@/api/endpoints';
import type { Diagnostic as Data, DiagnosticAnswer, DiagnosticResult } from '@/api/types';
import { Button, InlineError } from '@/ui/kit';
import { Markdown } from '@/ui/markdown';
import { Status } from '@/ui/status';
import { CONFIDENCE } from './shared';

/** The empty state of Forge: one question at a time, then the first roadmap. */
export function Diagnostic({ data, onDone }: { data: Data; onDone: () => void }) {
  const client = useQueryClient();
  const [answers, setAnswers] = useState<Record<string, Partial<DiagnosticAnswer>>>({});
  const [index, setIndex] = useState(0);
  const [result, setResult] = useState<DiagnosticResult | null>(null);
  const submit = useMutation({ mutationFn: () => api.submitDiagnostic(data.questions.map((x) => ({ question_id: x.id, answer: answers[x.id]?.answer ?? '', confidence: answers[x.id]?.confidence ?? 0 }))), onSuccess: setResult });
  const question = data.questions[index];
  if (result) {
    return (
      <div className="diagnostic">
        <h1>Your starting point</h1><p className="muted">These answers set the order of your roadmap. They do not raise any skill state: only submitted work does that.</p>
        <ol className="list">{result.results.map((r) => { const asked = data.questions.find((x) => x.id === r.question_id); return <li key={r.question_id}><Status value={r.correct === null ? 'unverified' : r.correct ? 'passed' : 'failed'} label={r.correct === null ? 'Not graded' : r.correct ? 'Correct' : 'Not correct'} />{asked ? <Markdown>{asked.prompt_md}</Markdown> : null}<div className="note"><Markdown>{r.explanation_md}</Markdown></div></li>; })}</ol>
        <div><Button variant="primary" onClick={() => { void client.invalidateQueries({ queryKey: ['learn'] }); onDone(); }}>Open the roadmap</Button></div>
      </div>
    );
  }
  if (!question) return <div className="diagnostic"><h1>No diagnostic questions</h1><p className="muted">The curriculum has not been imported yet. Run <code>scripts/dev.sh</code> to load it.</p></div>;
  const answer = answers[question.id] ?? {};
  const set = (patch: Partial<DiagnosticAnswer>) => setAnswers({ ...answers, [question.id]: { ...answer, ...patch } });
  const last = index === data.questions.length - 1;
  const why = !answer.answer?.trim() ? 'Answer the question first. "I do not know" is a useful answer.' : answer.confidence === undefined ? 'Say how sure you are' : submit.isPending && 'Checking your answers';
  return (
    <form className="diagnostic" onSubmit={(e) => { e.preventDefault(); if (last) submit.mutate(); else setIndex(index + 1); }}>
      <div><h1>Where should you start?</h1><p className="muted">Question {index + 1} of {data.questions.length}. Answer from memory; a wrong guess here costs nothing.</p></div>
      <progress max={data.questions.length} value={index + 1} aria-label="Diagnostic progress" />
      <Markdown>{question.prompt_md}</Markdown>
      {question.options ? (
        <fieldset key={question.id}><legend className="sr">Answer</legend><div className="options">{[...question.options, { id: 'unknown', text: 'I do not know' }].map((o) => <label key={o.id}><input type="radio" name={question.id} checked={answer.answer === o.id} onChange={() => set({ answer: o.id })} /><span>{o.text}</span></label>)}</div></fieldset>
      ) : <textarea key={question.id} className="input" rows={5} aria-label="Your answer" value={answer.answer ?? ''} onChange={(e) => set({ answer: e.target.value })} />}
      <fieldset key={`${question.id}-c`}><legend><h2>How sure are you?</h2></legend><div className="segments">{CONFIDENCE.map((label, value) => <label key={label}><input type="radio" className="sr" name={`${question.id}-confidence`} checked={answer.confidence === value} onChange={() => set({ confidence: value })} /><span>{label}</span></label>)}</div></fieldset>
      <InlineError error={submit.error} />
      <div className="row"><Button variant="primary" type="submit" why={why}>{last ? 'Finish' : 'Next question'}</Button>{index ? <Button variant="plain" onClick={() => setIndex(index - 1)}>Back</Button> : null}</div>
    </form>
  );
}
