import { useMutation, useQueries, useQuery, useQueryClient } from '@tanstack/react-query';
import { Play, RotateCcw, Send, Square, WrapText } from 'lucide-react';
import { type ReactNode, useCallback, useEffect, useState } from 'react';
import { Group, Panel, Separator } from 'react-resizable-panels';
import { useNavigate, useParams } from 'react-router';
import { useMedia, useStored, useSubject } from '@/app/hooks';
import { api, q } from '@/api/endpoints';
import type { Attempt, AttemptStatus, Exercise } from '@/api/types';
import { date, dateTime, duration, isFuture, words } from '@/ui/format';
import { Button, Empty, Field, IconButton, InlineError, Loaded, Overlay, toast, toastError } from '@/ui/kit';
import { Editor } from '@/ui/editor';
import { Code, Markdown } from '@/ui/markdown';
import { Status } from '@/ui/status';
import './shared';

const finished = (status: AttemptStatus) => status !== 'queued' && status !== 'running';

export default function Lab() {
  const { id } = useParams();
  const lessons = useQuery(q.lessons());
  const roadmap = useQuery(q.roadmap());
  return <Loaded query={lessons} lines={8}>{({ items }) => {
    const upcoming = (roadmap.data?.items ?? []).filter((i) => i.status === 'next' || i.status === 'in_progress').toSorted((a, b) => a.position - b.position);
    const ids = items.flatMap((l) => l.exercise_ids);
    const current = id ?? upcoming.flatMap((i) => items.filter((l) => l.skill_id === i.skill_id).flatMap((l) => l.exercise_ids))[0] ?? ids[0];
    return current ? <Bench key={current} id={current} all={ids} /> : <Empty title="No exercises yet">Run <code>scripts/dev.sh</code> to import the curriculum.</Empty>;
  }}</Loaded>;
}
function Bench({ id, all }: { id: string; all: string[] }) {
  const exercise = useQuery(q.exercise(id));
  useSubject('exercise', exercise.data?.id, exercise.data ? `the exercise "${exercise.data.title}"` : undefined);
  return <Loaded query={exercise} lines={8}>{(e) => <Workbench exercise={e} all={all} />}</Loaded>;
}

type View = 'brief' | 'code' | 'tests' | 'console' | 'explain';
function Workbench({ exercise, all }: { exercise: Exercise; all: string[] }) {
  const client = useQueryClient();
  const navigate = useNavigate();
  const wide = useMedia('(min-width: 1180px)');
  const phone = useMedia('(max-width: 760px)');
  const others = useQueries({ queries: all.map((x) => q.exercise(x)) });
  const draftKey = `atlas.draft.${exercise.id}.${exercise.version}`;
  const [code, setCode] = useState(() => localStorage.getItem(draftKey) ?? exercise.starter_code ?? '');
  const [noAi, setNoAi] = useState(true);
  const [view, setView] = useState<View>(phone ? 'brief' : wide ? 'tests' : 'brief');
  const [attemptId, setAttemptId] = useState<string | null>(null);
  const [restoring, setRestoring] = useState(false);
  const [wrap, setWrap] = useStored<'on' | 'off'>('atlas.wrap', 'on');
  const written = exercise.kind === 'written';
  const edit = useCallback((next: string) => { setCode(next); localStorage.setItem(draftKey, next); }, [draftKey]);
  const history = useQuery(q.attempts(exercise.id));
  const latest = attemptId ?? history.data?.items.toSorted((a, b) => b.created_at.localeCompare(a.created_at))[0]?.id ?? null;
  const attempt = useQuery({ ...q.attempt(latest ?? ''), enabled: Boolean(latest), refetchInterval: ({ state }) => (state.data && (!finished(state.data.status) || state.data.explanation?.status === 'pending') ? 500 : false) });
  const current = attempt.data;
  const running = Boolean(current && !finished(current.status));
  const start = useMutation({
    mutationFn: (mode: 'run' | 'submit') => api.createAttempt({ exercise_id: exercise.id, mode, no_ai: noAi, ...(written ? { answer: code } : { code }) }),
    onSuccess: (a) => { client.setQueryData(q.attempt(a.id).queryKey, a); setAttemptId(a.id); },
    onError: toastError,
  });
  const stop = useMutation({ mutationFn: api.cancelAttempt, onSuccess: (a) => client.setQueryData(q.attempt(a.id).queryKey, a), onError: toastError });
  const status = current?.status;
  useEffect(() => { if (status && finished(status)) for (const key of ['skills', 'evidence', 'attempts', 'roadmap']) void client.invalidateQueries({ queryKey: ['learn', key] }); }, [status, client]);
  const launch = (mode: 'run' | 'submit') => { if (running || start.isPending || !code.trim()) return; setView(written && !phone ? 'explain' : 'tests'); start.mutate(mode); };
  const blocked = running || start.isPending ? 'An attempt is running' : code.trim() ? null : 'Write something first';

  const panes: Record<View, ReactNode> = {
    brief: <Brief exercise={exercise} />,
    code: written ? <textarea className="answer" aria-label="Your answer" placeholder="Write your answer here" value={code} onChange={(e) => edit(e.target.value)} />
      : <Editor label={`Code for ${exercise.title}`} value={code} wrap={wrap === 'on'} onChange={edit} onRun={() => launch('run')} onSubmit={() => launch('submit')} />,
    tests: <Tests exercise={exercise} attempt={current} />,
    console: <Console attempt={current} />,
    explain: <Explain exercise={exercise} attempt={current} />,
  };
  const names: Record<View, string> = { brief: 'Brief', code: written ? 'Answer' : 'Code', tests: written ? 'Result' : 'Tests', console: 'Console', explain: 'Explain back' };
  const tabs: View[] = [...(phone ? ['brief', 'code'] : wide ? [] : ['brief']) as View[], 'tests', ...(written ? [] : ['console']) as View[], 'explain'];
  const shown = tabs.includes(view) ? view : 'tests';
  const side = (
    <div className="lab-pane">
      <div className="lab-tabs" role="group" aria-label="Panels">{tabs.map((t) => <Button key={t} small variant="plain" aria-pressed={shown === t} onClick={() => setView(t)}>{names[t]}</Button>)}</div>
      <div className={`lab-scroll ${shown === 'code' ? 'flush' : ''}`} {...(shown === 'code' ? {} : { tabIndex: 0, role: 'region', 'aria-label': words(shown) })}>{panes[shown]}</div>
    </div>
  );
  return (
    <div className="lab">
      <h1 className="sr">Code Lab: {exercise.title}</h1>
      <div className="lab-bar">
        <select className="input" aria-label="Exercise" value={exercise.id} onChange={(e) => void navigate(`/forge/lab/${e.target.value}`)}>{all.map((x, i) => <option key={x} value={x}>{others[i]?.data?.title ?? 'Loading'}</option>)}</select>
        <span className="lab-status">{current && !finished(current.status) ? <Status value={current.status} /> : <span className="muted">{exercise.cycle?.assisted ? 'This cycle counts as assisted' : 'No help used so far'}</span>}</span>
        <label className="check"><input type="checkbox" checked={noAi} onChange={(e) => setNoAi(e.target.checked)} />Working without AI</label>
        {written ? null : <IconButton label="Wrap long lines" aria-pressed={wrap === 'on'} onClick={() => setWrap(wrap === 'on' ? 'off' : 'on')}><WrapText /></IconButton>}
        {written ? null : <IconButton label="Restore the starter code" onClick={() => setRestoring(true)}><RotateCcw /></IconButton>}
        {running && current ? <Button onClick={() => stop.mutate(current.id)}><Square />Stop</Button> : null}
        {written || running ? null : <Button onClick={() => launch('run')} why={blocked}><Play />Run</Button>}
        {running ? null : <Button variant="primary" onClick={() => launch('submit')} why={blocked}><Send />Submit</Button>}
      </div>
      {phone ? side : (
        <Group orientation="horizontal" className="lab-group" key={wide ? 'wide' : 'medium'}>
          {wide ? <><Panel id="brief" defaultSize="23%" minSize="220px"><div className="lab-pane"><div className="lab-scroll">{panes.brief}</div></div></Panel><Separator className="handle" aria-label="Resize brief" /></> : null}
          <Panel id="code" defaultSize={wide ? '46%' : '58%'} minSize="300px"><div className="lab-pane code-pane">{panes.code}</div></Panel>
          <Separator className="handle" aria-label="Resize results" />
          <Panel id="side" defaultSize={wide ? '31%' : '42%'} minSize="280px">{side}</Panel>
        </Group>
      )}
      <Overlay title="Restore the starter code?" open={restoring} onClose={() => setRestoring(false)}><div className="stack"><p>Your current code is replaced. Submitted attempts are kept.</p><div className="row"><Button variant="primary" onClick={() => { edit(exercise.starter_code ?? ''); setRestoring(false); }}>Restore</Button><Button variant="plain" onClick={() => setRestoring(false)}>Keep my code</Button></div></div></Overlay>
    </div>
  );
}

function Brief({ exercise: e }: { exercise: Exercise }) {
  const client = useQueryClient();
  const [asking, setAsking] = useState(false);
  const refresh = () => client.invalidateQueries({ queryKey: ['learn', 'exercise', e.id] });
  const hint = useMutation({ mutationFn: (level: number) => api.revealHint(e.id, level), onSuccess: refresh, onError: toastError });
  const solution = useMutation({ mutationFn: () => api.revealSolution(e.id), onSuccess: () => { setAsking(false); void refresh(); } });
  const reset = useMutation({ mutationFn: () => api.resetExercise(e.id), onSuccess: () => { solution.reset(); toast('New cycle started'); void refresh(); }, onError: toastError });
  const next = e.hints_revealed.length + 1;
  const wait = isFuture(e.cycle?.independent_eligible_at) ? e.cycle!.independent_eligible_at : null;
  return (
    <div className="stack loose">
      <section className="stack"><h2 className="skill-title">{e.title}</h2><Markdown>{e.prompt_md}</Markdown></section>
      <section className="stack"><h3>Hints</h3>
        {e.hints_revealed.toSorted((a, b) => a.level - b.level).map((h) => <details key={h.level} open><summary>Hint {h.level} of {e.hint_count}</summary><Markdown>{h.body_md}</Markdown></details>)}
        {next <= e.hint_count ? <div className="stack tight"><div><Button small onClick={() => hint.mutate(next)} why={hint.isPending && 'Loading the hint'}>Show hint {next} of {e.hint_count}</Button></div>{e.cycle?.assisted ? null : <p className="muted">After a hint, a pass in this cycle counts as assisted.</p>}</div> : <p className="muted">{e.hint_count ? 'That was the last hint.' : 'This exercise has no hints.'}</p>}
      </section>
      <section className="stack"><h3>Solution</h3>
        {solution.data ? <>{solution.data.code ? <Code code={solution.data.code} label="Solution" /> : null}<Markdown>{solution.data.explanation_md}</Markdown><p className="muted">Close this, wait, then write it from memory. That is the attempt that counts.</p></>
          : e.solution_revealed ? <div><Button small onClick={() => solution.mutate()}>Show the solution again</Button></div> : <div><Button small onClick={() => setAsking(true)}>Reveal the solution</Button></div>}
        <InlineError error={asking ? null : solution.error} />
      </section>
      {/* Until then the API marks every new cycle as assisted, so starting one would change nothing. */}
      {e.cycle?.assisted ? <section className="note stack">{wait
        ? <p>You saw the solution, so attempts count as assisted until {dateTime(wait)}. After that, start a new cycle here to try for an unaided pass.</p>
        : <><p>You used help in this cycle. Start a new one to try for an unaided pass.</p><div><Button small onClick={() => reset.mutate()} why={reset.isPending && 'Starting'}>Start a new cycle</Button></div></>}</section> : null}
      <Overlay title="Reveal the solution?" open={asking} onClose={() => setAsking(false)}><div className="stack"><p>Attempts in this cycle will count as assisted. An unaided pass can count again 24 hours from now, in a new cycle.</p><InlineError error={solution.error} /><div className="row"><Button variant="primary" onClick={() => solution.mutate()}>Reveal it</Button><Button variant="plain" onClick={() => setAsking(false)}>Keep trying</Button></div></div></Overlay>
    </div>
  );
}

const outcomes: Partial<Record<AttemptStatus, string>> = {
  passed: 'All tests passed', failed: 'Some tests did not pass', error: 'The code did not finish', timeout: 'Stopped: it ran past the time limit', cancelled: 'You stopped this attempt', unverified: 'Not verified: no test was run', queued: 'Waiting for the worker', running: 'Running',
};
/** An import error reaches every test with the same text. Say it once. */
export function sharedMessage(attempt: Attempt | undefined): string | null {
  const messages = attempt?.tests.flatMap((t) => (t.message ? [t.message] : [])) ?? [];
  return messages.length > 1 && messages.every((m) => m === messages[0]) ? messages[0]! : null;
}
function Tests({ exercise, attempt }: { exercise: Exercise; attempt: Attempt | undefined }) {
  const hidden = exercise.tests.filter((t) => t.hidden).length;
  const shared = sharedMessage(attempt);
  if (exercise.kind === 'written' && !attempt) return <p className="muted">Written answers are kept as evidence, but no test can grade them. After you submit, use Explain back to check yourself against the rubric.</p>;
  return (
    <div className="stack">
      {attempt ? <div className="stack tight"><h2><Status value={attempt.status} label={outcomes[attempt.status]} /></h2><p className="muted">{attempt.mode === 'run' ? 'Run with visible tests only' : 'Submitted'} {dateTime(attempt.created_at)}{attempt.assisted ? ', assisted' : ''}</p></div> : null}
      {shared ? <section className="note bad-edge" aria-label="Same problem in every failing test"><p>One problem stopped {attempt!.tests.filter((t) => t.message === shared).length} tests:</p><pre className="shared-message">{shared}</pre></section> : null}
      {exercise.tests.length ? <ul className="tests">{exercise.tests.map((t) => {
        const result = attempt?.tests.find((r) => r.name === t.name);
        return <li key={t.name}><div className="row spread"><Status value={result?.status ?? 'not_run'} label={t.description} /><span className="muted">{result?.duration_ms === null || !result ? '' : duration(result.duration_ms)}</span></div>{t.hidden ? <p className="muted">{result ? 'Hidden test' : 'Hidden test, runs when you submit'}</p> : null}{result?.message && result.message !== shared ? <pre>{result.message}</pre> : null}</li>;
      })}</ul> : null}
      {attempt?.mode === 'run' && attempt.status === 'passed' && hidden ? <p className="note">The visible tests pass. Submit to run the {hidden} hidden {hidden === 1 ? 'test' : 'tests'} and record evidence.</p> : null}
      {attempt?.status === 'unverified' && exercise.kind === 'code' ? <Manual attempt={attempt} /> : null}
    </div>
  );
}
function Manual({ attempt }: { attempt: Attempt }) {
  const client = useQueryClient();
  const [output, setOutput] = useState('');
  const save = useMutation({ mutationFn: () => api.manualResult(attempt.id, output), onSuccess: () => { toast('Output saved with the attempt'); void client.invalidateQueries({ queryKey: ['learn', 'attempt', attempt.id] }); } });
  return <form className="stack" onSubmit={(e) => { e.preventDefault(); if (output.trim()) save.mutate(); }}><p className="note warn-edge">There is no sandbox here, so Atlas did not run your code. The Console panel shows how to run the tests yourself.</p><Field label="Test output" hint="Kept with the attempt. It stays unverified."><textarea className="input mono" rows={5} value={output} onChange={(e) => setOutput(e.target.value)} /></Field><InlineError error={save.error} /><div><Button type="submit" why={output.trim() ? save.isPending && 'Saving' : 'Paste the output first'}>Save output</Button></div></form>;
}
function Console({ attempt }: { attempt: Attempt | undefined }) {
  if (!attempt) return <p className="muted">Printed output and errors appear here after a run.</p>;
  if (!finished(attempt.status)) return <p className="muted" role="status">{outcomes[attempt.status]}</p>;
  const env = attempt.environment;
  return (
    <div className="stack">
      <p className="muted">{duration(attempt.duration_ms)}{env ? `, Python ${env.python}, PyTorch ${env.torch ?? 'not used'}, ${env.device}` : ', environment not recorded'}</p>
      {attempt.stdout ? <section className="stack tight"><h3>Output</h3><Code plain code={attempt.stdout} label="Output" /></section> : null}
      {attempt.stderr ? <section className="stack tight"><h3>Errors</h3><Code plain code={attempt.stderr} label="Errors" /></section> : null}
      {attempt.stdout || attempt.stderr ? null : <p className="muted">The code printed nothing.</p>}
    </div>
  );
}
function Explain({ exercise, attempt }: { exercise: Exercise; attempt: Attempt | undefined }) {
  const client = useQueryClient();
  const [text, setText] = useState('');
  const submit = useMutation({ mutationFn: () => api.explain(attempt!.id, text), onSuccess: () => client.invalidateQueries({ queryKey: ['learn', 'attempt', attempt!.id] }) });
  const ready = attempt?.mode === 'submit' && finished(attempt.status);
  const explanation = attempt?.explanation;
  return (
    <div className="stack">
      <p className="muted">Explain your {exercise.kind === 'code' ? 'code' : 'answer'} as if to a colleague. This is graded apart from the tests.</p>
      {explanation ? (
        <div className="stack"><p className="note" style={{ whiteSpace: 'pre-wrap' }}>{explanation.text}</p>
          {explanation.status === 'pending' ? <Status value="running" label="Checking against the rubric" /> : <>
            <Status value={explanation.status === 'graded' ? 'done' : 'unverified'} label={explanation.status === 'graded' ? `Graded by ${explanation.graded_by === 'self' ? 'you' : 'a model'}` : 'Not graded'} />
            <ul className="tests">{explanation.rubric.map((r) => <li key={r.criterion}><Status value={r.met === null ? 'not_run' : r.met ? 'passed' : 'failed'} label={r.criterion} />{r.note ? <p className="muted">{r.note}</p> : null}</li>)}</ul></>}
        </div>
      ) : (
        <form className="stack" onSubmit={(e) => { e.preventDefault(); if (ready && text.trim()) submit.mutate(); }}>
          <textarea className="input" rows={9} aria-label="Your explanation" value={text} onChange={(e) => setText(e.target.value)} /><InlineError error={submit.error} />
          <div><Button type="submit" variant="primary" why={ready ? (text.trim() ? submit.isPending && 'Sending' : 'Write an explanation first') : 'Submit an attempt first. The explanation is attached to it.'}>Check my explanation</Button></div>
          {ready ? <p className="muted">It is attached to your attempt from {date(attempt.created_at)}.</p> : null}
        </form>
      )}
    </div>
  );
}
