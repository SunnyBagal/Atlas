import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Plus, X } from 'lucide-react';
import { useState } from 'react';
import { useNavigate, useParams } from 'react-router';
import { useSubject } from '@/app/hooks';
import { type Decision, helm, helmQ } from '@/api/chief';
import { date as dateText } from '@/ui/format';
import { Button, Empty, Field, IconButton, InlineError, Loaded, Overlay } from '@/ui/kit';
import { EvidenceEditor, EvidenceList } from './projects';
import { dayShort, FormError, useAct, useEdit, useNow } from './shared';
import { Fact, Starter } from './starter';

const stateOf = (d: Decision, today: string) => (d.outcome ? 'Outcome recorded' : !d.revisit_on ? 'No date to look back' : d.revisit_on <= today ? 'Time to look back' : `Look back ${dayShort(d.revisit_on)}`);
export default function Decisions() {
  const { id } = useParams();
  const navigate = useNavigate();
  const { date } = useNow();
  return <Loaded query={useQuery(helmQ.decisions())} lines={7}>{({ items }) => {
    const sorted = items.toSorted((a, b) => b.decided_on.localeCompare(a.decided_on));
    const current = id === 'new' ? undefined : id ? sorted.find((d) => d.id === id) : sorted[0];
    return (
      <div className="split">
        {current || id ? null : <h1 className="sr">Decisions</h1>}
        <div><div className="pick-head"><h2>Decisions</h2><Button small onClick={() => void navigate('/helm/decisions/new')}><Plus />New</Button></div>
          {sorted.map((d) => <button type="button" key={d.id} className="pick" aria-current={d.id === current?.id} onClick={() => void navigate(`/helm/decisions/${d.id}`)}><span>{d.title}</span><span className={stateOf(d, date) === 'Time to look back' ? 'warn' : 'muted'}>{stateOf(d, date)}</span></button>)}</div>
        {id === 'new' ? <Edit key="new" decision={null} close={() => void navigate('/helm/decisions')} /> : current ? <Detail key={current.id} decision={current} />
          : id ? <Empty title="This decision does not exist" action={<Button onClick={() => void navigate('/helm/decisions')}>All decisions</Button>} /> : <Starter title="No decisions written down yet" example={<><strong>Work on one product this quarter</strong><Fact name="Instead of">Two at half speed</Fact><Fact name="Because">The first one has people waiting for it</Fact><Fact name="Look back">In three months</Fact><Fact name="Outcome"><span className="muted">You add it then</span></Fact></>} action={<Button variant="primary" onClick={() => void navigate('/helm/decisions/new')}>Write the first one</Button>}>Record what you chose and why, before you know how it turns out. Later you add the outcome, and the original stays as it was.</Starter>}
      </div>
    );
  }}</Loaded>;
}
function Detail({ decision: d }: { decision: Decision }) {
  const [editing, setEditing] = useState(false);
  const [recording, setRecording] = useState(false);
  const { date } = useNow();
  useSubject('decision', d.id, `the decision "${d.title}"`);
  if (editing) return <Edit decision={d} close={() => setEditing(false)} />;
  return (
    <div className="page hm-narrow">
      <div className="page-head"><div><h1>{d.title}</h1><p>Decided {dayShort(d.decided_on)}. {d.reversibility === 'easy' ? 'Easy to reverse.' : 'Hard to reverse.'}{d.is_demo ? ' Synthetic data.' : ''}</p></div>{d.outcome ? null : <div className="row"><Button onClick={() => setEditing(true)}>Edit</Button><Button variant="primary" onClick={() => setRecording(true)}>Record the outcome</Button></div>}</div>
      {d.outcome ? <section className="stack"><h2>What happened</h2><p className="hm-lead">{d.outcome}</p><p className="muted">Recorded {dateText(d.outcome_at)}. The decision below is as you wrote it then.</p></section>
        : d.revisit_on && d.revisit_on <= date ? <p className="note warn-edge">You wanted to look back at this on {dayShort(d.revisit_on)}. How did it turn out?</p> : null}
      <section className="hm-choice panel"><h2>Choice</h2><p>{d.choice || 'Not written'}</p></section>
      <section className="stack"><h2>Situation</h2><p>{d.context || 'Not written'}</p></section>
      {d.options.length ? <section className="stack"><h2>Options</h2>{/* Scrolls sideways on a phone, so the keyboard must reach it. */}{/* oxlint-disable-next-line jsx-a11y/no-noninteractive-tabindex */}
        <div className="table-wrap panel" role="region" aria-label="Options" tabIndex={0}><table className="table"><thead><tr><th>Option</th><th>For</th><th>Against</th></tr></thead><tbody>{d.options.map((o, i) => <tr key={i}><th scope="row">{o.title}{o.title === d.choice ? <span className="good"> (chosen)</span> : null}</th><td>{o.pros || 'nothing written'}</td><td>{o.cons || 'nothing written'}</td></tr>)}</tbody></table></div></section> : null}
      <div className="hm-two">{d.criteria.length ? <section className="stack"><h2>What had to be true</h2><ul className="hm-plain">{d.criteria.map((c) => <li key={c}>{c}</li>)}</ul></section> : null}
      {d.evidence.length ? <section className="stack"><h2>Evidence</h2><EvidenceList items={d.evidence} /></section> : null}</div>
      {d.outcome ? null : <p className="muted">{d.revisit_on ? `Look back on ${dayShort(d.revisit_on)}` : 'No date to look back'}</p>}
      <Overlay title="Record the outcome" open={recording} onClose={() => setRecording(false)}><OutcomeForm decision={d} done={() => setRecording(false)} /></Overlay>
    </div>
  );
}
function OutcomeForm({ decision, done }: { decision: Decision; done: () => void }) {
  const [text, setText] = useState('');
  const save = useAct(() => helm.recordOutcome(decision.id, text.trim()), { quiet: true, done: 'Outcome recorded', after: done });
  const why = !text.trim() ? 'Write what happened' : save.isPending && 'Saving';
  return <form className="stack" onSubmit={(e) => { e.preventDefault(); if (!why) save.mutate(undefined); }}><Field label="What happened, and would you choose the same again?" hint="After this the decision can no longer be edited, so hindsight does not rewrite it."><textarea className="input" rows={4} value={text} onChange={(e) => setText(e.target.value)} /></Field><InlineError error={save.error} /><div><Button type="submit" variant="primary" why={why}>Record outcome</Button></div></form>;
}
function Edit({ decision, close }: { decision: Decision | null; close: () => void }) {
  const client = useQueryClient();
  const navigate = useNavigate();
  const { date } = useNow();
  const { base, form, changes, change } = useEdit(decision ?? ({ title: '', context: '', options: [{ title: '', pros: '', cons: '' }, { title: '', pros: '', cons: '' }], choice: '', criteria: [], evidence: [], reversibility: 'easy', decided_on: date, revisit_on: null } as unknown as Decision));
  const [criteria, setCriteria] = useState(base.criteria.join('\n'));
  const options = form.options.filter((o) => o.title.trim());
  const save = useAct(() => {
    const body = { ...(decision ? changes : { title: form.title, context: form.context, choice: form.choice, evidence: form.evidence, reversibility: form.reversibility, decided_on: form.decided_on, revisit_on: form.revisit_on }), options, criteria: criteria.split('\n').map((c) => c.trim()).filter(Boolean) };
    return decision ? helm.saveDecision(decision.id, { ...body, version: base.version }) : helm.createDecision(body);
  }, { quiet: true, done: 'Decision saved', after: (d) => { close(); void navigate(`/helm/decisions/${d.id}`); } });
  const option = (i: number, patch: Partial<Decision['options'][number]>) => change({ options: form.options.map((o, n) => (n === i ? { ...o, ...patch } : o)) });
  const why = !form.title.trim() ? 'Give it a title' : !form.choice.trim() ? 'Say what you chose' : !form.decided_on ? 'Enter the day you decided' : form.evidence.some((e) => !e.title.trim()) ? 'Name each piece of evidence' : save.isPending && 'Saving';
  return (
    <form className="page hm-narrow" onSubmit={(e) => { e.preventDefault(); if (!why) save.mutate(undefined); }}>
      <div className="page-head"><h1>{decision ? 'Edit decision' : 'New decision'}</h1><div className="row"><Button variant="plain" onClick={close}>Cancel</Button><Button type="submit" variant="primary" why={why}>Save decision</Button></div></div>
      <FormError error={save.error} reload={() => { void client.invalidateQueries({ queryKey: ['chief'] }); close(); }} />
      <Field label="What are you deciding?"><input className="input" value={form.title} onChange={(e) => change({ title: e.target.value })} /></Field>
      <Field label="Situation" hint="What you know today"><textarea className="input" rows={3} value={form.context} onChange={(e) => change({ context: e.target.value })} /></Field>
      <fieldset className="stack"><legend>Options</legend>{form.options.map((o, i) => <div key={i} className="hm-option"><input className="input" aria-label={`Option ${i + 1}`} placeholder={`Option ${i + 1}`} value={o.title} onChange={(e) => option(i, { title: e.target.value })} /><input className="input" aria-label={`For option ${i + 1}`} placeholder="For" value={o.pros} onChange={(e) => option(i, { pros: e.target.value })} /><input className="input" aria-label={`Against option ${i + 1}`} placeholder="Against" value={o.cons} onChange={(e) => option(i, { cons: e.target.value })} /><IconButton small label={`Remove option ${i + 1}`} onClick={() => change({ options: form.options.filter((_, n) => n !== i) })}><X /></IconButton></div>)}<div><Button small onClick={() => change({ options: [...form.options, { title: '', pros: '', cons: '' }] })}><Plus />Add option</Button></div></fieldset>
      <Field label="Choice"><input className="input" list="hm-options" value={form.choice} onChange={(e) => change({ choice: e.target.value })} /></Field><datalist id="hm-options">{options.map((o, i) => <option key={i} value={o.title}>{o.title}</option>)}</datalist>
      <Field label="What had to be true" hint="One criterion per line"><textarea className="input" rows={3} value={criteria} onChange={(e) => setCriteria(e.target.value)} /></Field>
      <EvidenceEditor items={form.evidence} set={(evidence) => change({ evidence })} edit={(i, patch) => change({ evidence: form.evidence.map((e, n) => (n === i ? { ...e, ...patch } : e)) })} />
      <div className="form-3"><Field label="Reversible?"><select className="input" value={form.reversibility} onChange={(e) => change({ reversibility: e.target.value as 'easy' })}><option value="easy">Easy to reverse</option><option value="hard">Hard to reverse</option></select></Field><Field label="Decided on"><input className="input" type="date" value={form.decided_on} onChange={(e) => change({ decided_on: e.target.value })} /></Field><Field label="Look back on"><input className="input" type="date" value={form.revisit_on ?? ''} onChange={(e) => change({ revisit_on: e.target.value || null })} /></Field></div>
    </form>
  );
}
