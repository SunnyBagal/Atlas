import { useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import { type Decision, intel, intelQ, type Outcome, type Trial, type TrialInput, type TrialStatus } from '@/api/intel';
import { useHotkeys } from '@/app/hooks';
import { useEdit } from '@/features/chief/shared';
import { date, plural } from '@/ui/format';
import { FirstVisit } from '@/ui/first-visit';
import { Button, Field, Loaded, Overlay, SaveError } from '@/ui/kit';
import { AddButton, Area, Frame, OUTCOME, readNumber, Suggest, textOr, useAct, useForm } from './shared';

const STATUS: Record<TrialStatus, string> = { proposed: 'Not started', running: 'Running', closed: 'Closed', abandoned: 'Abandoned' };
const ORDER: TrialStatus[] = ['running', 'proposed', 'closed', 'abandoned'];
const RULES = { claim: 'What you want to know', unit: 'What one try is', success_if: 'It holds if', stop_if: 'Stop if', if_success: 'Then you will', if_failure: 'Otherwise you will', prediction: 'What you expect' } as const;
type Rule = keyof typeof RULES;
const missing = (t: TrialInput) => (Object.keys(RULES) as Rule[]).filter((k) => !t[k]?.trim()).map((k) => RULES[k].toLowerCase()).concat(t.hours_cap === null ? ['most hours'] : []);

export default function Trials() {
  return <Frame>{(d) => <List key={d.id} decision={d} />}</Frame>;
}
function List({ decision: d }: { decision: Decision }) {
  const [form, setForm] = useForm();
  const [act, setAct] = useState<{ kind: 'edit' | 'close' | 'abandon'; id: string } | null>(null);
  const trials = useQuery(intelQ.trials(d.id));
  useHotkeys({ n: () => setForm('new') });
  const done = () => { setForm(null); setAct(null); };
  const current = trials.data?.items.find((t) => t.id === act?.id);
  return <><Loaded query={trials} lines={8}>{({ items }) => !items.length ? <FirstVisit title="Settle it with a small test" action={<><Button variant="primary" className="lg" onClick={() => setForm('new')}>Write the first trial</Button><Suggest decision={d.id} part="trial" label="Suggest a trial" render={proposed} /></>}
      example={<div className="stack"><div><strong className="rd-shows">A shared list ends double shopping</strong><p className="muted">Closed after one week. At most 2 hours</p></div><div className="rd-before"><div><p className="muted">What you expected</p><p>Nothing is bought twice in a week.</p></div><div><p className="muted">What happened</p><p><strong>{OUTCOME.stop}.</strong> Milk was bought twice, on two days.</p></div></div><dl className="kv"><dt>{RULES.success_if}</dt><dd>No double in seven days</dd><dt>{RULES.stop_if}</dt><dd>Two doubles</dd></dl></div>}
      steps={[{ title: 'Write the rules', text: 'Say what you expect, when it holds and when to stop.' }, { title: 'Start it', text: 'The rules are locked from then on, so the result cannot be argued away.' }, { title: 'Close it with a result', text: 'What happened stands beside what you expected, and the decision shows it.' }]}>Choose the cheapest test that could change your mind. A few hours of trying are worth more than another week of reading.</FirstVisit> : <div className="page rd-trials">
    <div className="page-head"><div><h1>Trials</h1><p>A small test with its rules written first. They are locked when it starts.</p></div><AddButton primary onClick={() => setForm('new')}>Trial</AddButton></div>
    <ul>{items.toSorted((a, b) => ORDER.indexOf(a.status) - ORDER.indexOf(b.status)).map((t) => <li key={t.id}><One trial={t} open={(kind) => setAct({ kind, id: t.id })} /></li>)}</ul>
    <Suggest decision={d.id} part="trial" label="Suggest a trial" render={proposed} /></div>}</Loaded>
    <Overlay open={form === 'new'} onClose={done} kind="center wide" title="New trial"><TrialForm decision={d.id} trial={null} close={done} /></Overlay>
    {current && act ? <Overlay open onClose={done} kind={act.kind === 'edit' ? 'center wide' : 'center'} title={act.kind === 'edit' ? 'Edit the trial' : act.kind === 'close' ? 'Close the trial' : 'Abandon the trial'}>{act.kind === 'edit' ? <TrialForm decision={d.id} trial={current} close={done} /> : act.kind === 'close' ? <CloseForm trial={current} close={done} /> : <AbandonForm trial={current} close={done} />}</Overlay> : null}</>;
}
const proposed = (a: Record<string, unknown>) => <><p><strong>{String(a.claim)}</strong></p><p>One try: {String(a.unit)}. At most {String(a.hours_cap)} hours. It holds if: {String(a.success_if)}. Stop if: {String(a.stop_if)}.</p></>;
function One({ trial: t, open }: { trial: Trial; open: (kind: 'edit' | 'close' | 'abandon') => void }) {
  const start = useAct(() => intel.saveTrial(t.id, { version: t.version, status: 'running' }), { done: 'Trial started' });
  const gaps = missing(t);
  const when = t.status === 'closed' ? `Closed on ${date(t.closed_on)}` : t.status === 'running' ? `Running since ${date(t.started_on)}` : STATUS[t.status];
  return <article className="panel rd-trial" aria-label={t.claim} data-status={t.status}><header className="row wrap spread"><div><h2>{t.claim}</h2><p className="muted">{when}. {t.hours_cap === null ? 'No limit on the hours yet' : `At most ${plural(t.hours_cap, 'hour')}`}</p></div>
      {t.status === 'proposed' ? <div className="row"><Button small aria-label={`Edit: ${t.claim}`} onClick={() => open('edit')}>Edit</Button><Button small aria-label={`Start: ${t.claim}`} variant={gaps.length ? 'default' : 'primary'} why={start.isPending ? 'Starting' : gaps.length ? `Still empty: ${gaps.join(', ')}` : null} onClick={() => start.mutate(undefined)}>Start</Button></div> : t.status === 'running' ? <div className="row"><Button small variant="plain" aria-label={`Abandon: ${t.claim}`} onClick={() => open('abandon')}>Abandon</Button><Button small variant="primary" aria-label={`Close with a result: ${t.claim}`} onClick={() => open('close')}>Close with a result</Button></div> : null}</header>
    <div className="rd-before"><div><p className="muted">What you expected</p><p>{textOr(t.prediction)}</p></div><div data-open={!t.result}><p className="muted">What happened</p><p>{t.result ? <>{t.outcome ? <strong>{OUTCOME[t.outcome]}. </strong> : null}{t.result}</> : <span className="muted">{t.status === 'abandoned' ? 'Ended without a result' : 'No result yet'}</span>}</p></div></div>
    {t.owner_decision ? <p><span className="muted">{t.status === 'abandoned' ? 'Why you ended it:' : 'What you decided:'}</span> {t.owner_decision}</p> : null}
    <details open={t.status === 'running' || t.status === 'proposed'}><summary>Rules{t.started_on ? `, locked on ${date(t.started_on)}` : ''}</summary><dl className="kv">{(['unit', 'success_if', 'stop_if', 'if_success', 'if_failure'] as const).map((k) => <div key={k} className="rd-kv"><dt>{RULES[k]}</dt><dd>{textOr(t[k])}</dd></div>)}</dl></details></article>;
}
const BLANK: TrialInput & { version: number } = { version: 0, claim: '', unit: '', hours_cap: null, success_if: '', stop_if: '', if_success: '', if_failure: '', prediction: '' };
function TrialForm({ decision, trial, close }: { decision: string; trial: Trial | null; close: () => void }) {
  const edit = useEdit<TrialInput & { version: number }>(trial ?? BLANK);
  const f = edit.form;
  const [cap, setCap] = useState(f.hours_cap === null ? '' : String(f.hours_cap));
  const act = useAct(() => { const { version: _version, ...blank } = BLANK; return trial ? intel.saveTrial(trial.id, { version: edit.base.version, ...edit.changes }) : intel.addTrial({ ...blank, ...edit.changes, decision_id: decision }); }, { quiet: true, done: 'Trial saved', after: close });
  const area = (k: Rule, hint?: string) => <Area label={RULES[k]} hint={hint} value={f[k]} onChange={(text) => edit.change({ [k]: text })} />;
  const why = act.isPending ? 'Saving' : !f.claim.trim() ? 'Write what you want to know' : readNumber(cap) === undefined || readNumber(cap) === 0 ? 'Hours must be a number above 0' : trial && !edit.dirty ? 'Nothing changed' : null;
  return <form className="stack" onSubmit={(e) => { e.preventDefault(); if (!why) act.mutate(undefined); }}><p className="muted">You can save it half done. To start, every line is needed.</p>{area('claim')}<div className="rd-two">{area('unit', 'For example: one passage that I would have rewritten anyway')}<Field label="Most hours"><input className="input" inputMode="decimal" value={cap} onChange={(e) => { setCap(e.target.value); edit.change({ hours_cap: readNumber(e.target.value) ?? null }); }} /></Field>{area('success_if')}{area('stop_if')}{area('if_success')}{area('if_failure')}</div>{area('prediction', 'Write it before you start. It is shown beside the result.')}
    <SaveError error={act.error} reload={() => { if (trial && trial.status !== 'proposed') return close(); edit.reset(); act.reset(); }} /><div><Button type="submit" variant="primary" why={why}>Save the trial</Button></div></form>;
}
function CloseForm({ trial: t, close }: { trial: Trial; close: () => void }) {
  const [f, setF] = useState<{ result: string; outcome: Outcome | null; owner_decision: string }>({ result: '', outcome: null, owner_decision: '' });
  const act = useAct(() => intel.saveTrial(t.id, { version: t.version, status: 'closed', result: f.result.trim(), outcome: f.outcome, owner_decision: f.owner_decision.trim() }), { quiet: true, done: 'Trial closed', after: close });
  const why = act.isPending ? 'Saving' : !f.result.trim() ? 'Write what happened' : !f.outcome ? 'Choose how it ended' : !f.owner_decision.trim() ? 'Write what you decide now' : null;
  return <form className="stack" onSubmit={(e) => { e.preventDefault(); if (!why) act.mutate(undefined); }}><dl className="kv"><dt>You expected</dt><dd>{t.prediction}</dd><dt>It holds if</dt><dd>{t.success_if}</dd><dt>Stop if</dt><dd>{t.stop_if}</dd></dl><Area label="What happened" value={f.result} onChange={(result) => setF({ ...f, result })} /><fieldset className="rd-choices"><legend>How it ended</legend>{(Object.keys(OUTCOME) as Outcome[]).map((k) => <label key={k} className="check"><input type="radio" name="outcome" checked={f.outcome === k} onChange={() => setF({ ...f, outcome: k })} />{OUTCOME[k]}</label>)}</fieldset><Area label="What you decide now" hint={f.outcome === 'success' ? `You planned: ${t.if_success}` : f.outcome === 'stop' ? `You planned: ${t.if_failure}` : undefined} value={f.owner_decision} onChange={(owner_decision) => setF({ ...f, owner_decision })} /><SaveError error={act.error} reload={() => { act.reset(); close(); }} /><div><Button type="submit" variant="primary" why={why}>Close the trial</Button></div></form>;
}
function AbandonForm({ trial: t, close }: { trial: Trial; close: () => void }) {
  const [reason, setReason] = useState('');
  const act = useAct(() => intel.saveTrial(t.id, { version: t.version, status: 'abandoned', owner_decision: reason.trim() || null }), { quiet: true, done: 'Trial ended without a result', after: close });
  return <form className="stack" onSubmit={(e) => { e.preventDefault(); if (!act.isPending) act.mutate(undefined); }}><p className="muted">It stays in the list, without a result. It cannot be started again.</p><Area label="Why (optional)" value={reason} onChange={setReason} /><SaveError error={act.error} reload={() => { act.reset(); close(); }} /><div><Button type="submit" variant="danger" why={act.isPending && 'Saving'}>Abandon the trial</Button></div></form>;
}
