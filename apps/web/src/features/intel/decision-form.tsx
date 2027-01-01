import { useState } from 'react';
import { type Decision, type DecisionInput, intel } from '@/api/intel';
import { useEdit } from '@/features/chief/shared';
import { date } from '@/ui/format';
import { Button, Field, SaveError } from '@/ui/kit';
import { Area, Line, readNumber, useAct } from './shared';

const EMPTY = { version: 0, question: '', user: '', situation: '', workaround: '', friction: '', outcome: '', objective: { personal: 100, learning: 0, market: 0 }, hours_ceiling: null as number | null, distribution: '', decide_by: null as string | null, hypothesis: '', hypothesis_locked_at: null as string | null, revisit_when: null as string | null };
const GOALS = [['personal', 'My own use'], ['learning', 'Learning'], ['market', 'A market']] as const;
/** A new question asks for two things. The rest can wait. */
export function DecisionForm({ decision, close }: { decision: Decision | null; close: (made?: Decision) => void }) {
  const edit = useEdit<typeof EMPTY>(decision ?? EMPTY);
  const f = edit.form;
  const [cap, setCap] = useState(f.hours_ceiling === null ? '' : String(f.hours_ceiling));
  const [goals, setGoals] = useState(() => Object.fromEntries(GOALS.map(([k]) => [k, String(f.objective[k])])) as Record<'personal' | 'learning' | 'market', string>);
  const act = useAct(() => { const changes = edit.changes as DecisionInput; return decision ? intel.saveDecision(decision.id, { version: edit.base.version, ...changes }) : intel.open({ ...changes, question: f.question.trim() }); }, { quiet: true, done: decision ? 'Decision saved' : undefined, after: close });
  const sum = Object.values(goals).reduce((a, b) => a + (/^\d+$/.test(b) ? Number(b) : Number.NaN), 0);
  const only = decision?.status === 'decided';
  const why = !f.question.trim() ? 'Write the question' : sum !== 100 ? 'The three weights must add up to 100' : readNumber(cap) === undefined ? 'Hours must be a number from 0' : decision && !edit.dirty ? 'Nothing changed' : null;
  const area = (key: 'user' | 'situation' | 'workaround' | 'friction' | 'outcome' | 'distribution', label: string, hint?: string) => <Area label={label} hint={hint} value={f[key]} onChange={(text) => edit.change({ [key]: text })} />;
  const details = (
    <div className="stack">
      <div className="rd-two">{area('user', 'Who has the problem')}{area('situation', 'When it happens')}{area('workaround', 'What they do today')}{area('friction', 'What is wrong with that')}{area('outcome', 'What a good result looks like')}{area('distribution', 'How it would reach them')}</div>
      <fieldset className="field"><legend>What this is for, in percent</legend><div className="rd-three">{GOALS.map(([k, label]) => <Field key={k} label={label}><input className="input" inputMode="numeric" value={goals[k]} onChange={(e) => { const next = { ...goals, [k]: e.target.value }; setGoals(next); edit.change({ objective: { personal: Number(next.personal), learning: Number(next.learning), market: Number(next.market) } }); }} /></Field>)}</div><small className={sum === 100 ? undefined : 'bad'}>{Number.isNaN(sum) ? 'Whole numbers only' : `Together ${sum} of 100`}</small></fieldset>
      <div className="rd-two"><Field label="Most hours to spend" hint="Empty means no limit yet"><input className="input" inputMode="decimal" value={cap} onChange={(e) => { setCap(e.target.value); edit.change({ hours_ceiling: readNumber(e.target.value) ?? null }); }} /></Field><Line label="Decide by" type="date" value={f.decide_by ?? ''} onChange={(text) => edit.change({ decide_by: text || null })} /></div>
    </div>
  );
  const revisit = <Area label="Look again when" value={f.revisit_when ?? ''} onChange={(text) => edit.change({ revisit_when: text || null })} />;
  return (
    <form className="stack" onSubmit={(e) => { e.preventDefault(); if (!why && !act.isPending) act.mutate(undefined); }}>
      {only ? <><p className="muted">This is decided, so only this can change. Open the decision again to change the rest.</p>{revisit}</> : <>
        <Line label="Question" value={f.question} onChange={(question) => edit.change({ question })} />
        {f.hypothesis_locked_at ? <div className="field"><span>What you expected</span><p>{f.hypothesis}</p><small>Locked on {date(f.hypothesis_locked_at)}, with the first evidence</small></div> : <Area label="What you expect" hint="It is locked with the first evidence, so that you can compare later" value={f.hypothesis} onChange={(hypothesis) => edit.change({ hypothesis })} />}
        {decision ? <>{details}{revisit}</> : <details><summary>Add the situation, limits and weights</summary>{details}</details>}</>}
      <SaveError error={act.error} reload={() => { edit.reset(); act.reset(); }} /><div><Button type="submit" variant="primary" why={act.isPending ? 'Saving' : why}>{decision ? 'Save' : 'Open the decision'}</Button></div>
    </form>
  );
}
