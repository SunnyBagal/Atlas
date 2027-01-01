import { useQuery } from '@tanstack/react-query';
import { Lock, LockOpen } from 'lucide-react';
import { useState } from 'react';
import { Link } from 'react-router';
import { type Brief, type BriefContent, type BriefField, type BriefList, type BriefText, build, buildQ, type Product } from '@/api/build';
import { fromNow } from '@/ui/format';
import { Button, IconButton, Loaded, SaveError } from '@/ui/kit';
import { Frame, hours, LinesInput, useAct } from './shared';
import { Suggest } from './suggest';

const TEXT: Record<BriefText, [string, string]> = {
  problem: ['Problem', 'What goes wrong today?'], audience: ['Who has it', 'Who uses this first?'], workaround: ['What they do today', 'How do people manage without it?'], measure: ['How you will know it works', 'What will you see or count?'],
  privacy: ['Privacy', 'What must not leave the device?'], platform: ['Platform', 'Where does it run?'], budget_note: ['Money', 'What may it cost?'], time_note: ['Time', 'How much time is there?'], decision_reason: ['Reason', 'Why?'],
};
const LISTS: Record<BriefList, string> = { must: 'Must do', later: 'Later', non_goals: 'Not doing', constraints: 'Constraints', assumptions: 'Assumptions' };
const ORDER = ['problem', 'audience', 'workaround', 'measure', 'must', 'later', 'non_goals', 'constraints', 'privacy', 'platform', 'time_note', 'budget_note', 'assumptions'] as const;
const DECISIONS = { build: 'Build it', reuse: 'Use something that exists', defer: 'Not now' };
/** A name this page does not know is shown as it is, so that one new field cannot break the brief. */
export const fieldName = (f: BriefField | 'locked'): string => (f === 'decision' ? 'Decision' : f === 'locked' ? 'Locks' : f in LISTS ? LISTS[f as BriefList] : TEXT[f as BriefText]?.[0] ?? f);
const isList = (f: BriefField): f is BriefList => f in LISTS;
const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);

/** Saves one field. Two fields can be open at once, so only a change to the same field is a conflict. */
function useField(product: string, brief: Brief, fields: BriefField[], close: () => void) {
  const [start] = useState(brief);
  const clean = fields.every((f) => same(start[f], brief[f]));
  const act = useAct((changes: Partial<BriefContent>) => {
    const { version, questions: _, conflicts: __, versions: ___, ...content } = brief;
    return build.saveBrief(product, { ...content, ...changes, version: clean ? version : start.version });
  }, { quiet: true, after: close });
  return act;
}
function useLock(product: string, brief: Brief) {
  return useAct((fields: BriefField[]) => {
    const { questions: _, conflicts: __, versions: ___, ...content } = brief;
    const on = fields.every((f) => brief.locked.includes(f));
    return build.saveBrief(product, { ...content, locked: on ? brief.locked.filter((f) => !fields.includes(f)) : [...new Set([...brief.locked, ...fields])] });
  });
}

export default function BriefPage() {
  return <Frame>{(p) => <Document product={p} />}</Frame>;
}
function Document({ product: p }: { product: Product }) {
  const [open, setOpen] = useState<BriefField[]>([]);
  const show = (f: BriefField) => { setOpen((old) => [...old.filter((x) => x !== f), f]); requestAnimationFrame(() => document.getElementById(`field-${f}`)?.scrollIntoView?.({ block: 'center' })); };
  const hide = (f: BriefField) => setOpen((old) => old.filter((x) => x !== f));
  return <Loaded query={useQuery(buildQ.brief(p.id))} lines={10}>{(b) => (
    <div className="fd-two">
      <article className="fd-doc">
        <h1>{p.outcome ?? p.name}</h1>
        {b.questions.length ? <section className="note warn-edge stack tight"><h2>{b.questions.length === 1 ? 'One question' : `${b.questions.length} questions`} before you go on</h2><ul className="fd-questions">{b.questions.map((q) => <li key={q.field}><span>{q.question}</span><Button small why={b.locked.includes(q.field) && 'This field is locked'} onClick={() => show(q.field)}>Answer</Button></li>)}</ul></section> : null}
        {b.conflicts.map((c) => <p key={c.text} className="note bad-edge row wrap spread" role="status"><span className="grow">{c.text}</span>{c.fields.filter((f) => !b.locked.includes(f)).slice(0, 1).map((f) => <Button key={f} small onClick={() => show(f)}>Edit {fieldName(f)}</Button>)}</p>)}
        {ORDER.map((f) => <Block key={f} product={p.id} brief={b} field={f} open={open.includes(f)} show={() => show(f)} hide={() => hide(f)} />)}
        <Decision product={p.id} brief={b} open={open.includes('decision')} show={() => show('decision')} hide={() => hide('decision')} />
      </article>
      <aside className="fd-side" aria-label="Next steps"><Next product={p} />
        <section className="stack"><h2>Suggestions</h2><Suggest product={p.id} part="brief" label="Suggest changes" renderItem={(a) => <><strong>{fieldName(a.field as BriefField)}</strong><Value value={b[a.field as BriefField]} old /><Value value={a.value as string | string[]} /></>} /></section>
        {b.versions.length ? <section><h2>Changes</h2><ul className="fd-plain">{b.versions.slice(0, 6).map((v) => <li key={v.number}>{v.changed.map(fieldName).join(', ')}<span className="muted">Version {v.number}, {fromNow(v.created_at)}</span></li>)}</ul></section> : null}
      </aside>
    </div>
  )}</Loaded>;
}
function Value({ value, old }: { value: string | string[] | null; old?: boolean }) {
  const text = Array.isArray(value) ? value.join(', ') : value;
  if (!text) return old ? <p className="muted">Empty now</p> : <p>Empty</p>;
  return <p className={old ? 'muted' : ''}>{old ? <><span className="sr">Now: </span><del>{text}</del></> : text}</p>;
}
type BlockProps = { product: string; brief: Brief; open: boolean; show: () => void; hide: () => void };
function Head({ product, brief, name, fields, open, show }: BlockProps & { name: string; fields: BriefField[] }) {
  const locked = fields.some((f) => brief.locked.includes(f));
  const lock = useLock(product, brief);
  return (
    <div className="fd-field-head"><h2>{name}</h2>
      {open ? null : locked ? <span className="muted">Locked</span> : <Button small variant="plain" aria-label={`Edit ${name}`} onClick={show}>Edit</Button>}
      <IconButton small label={locked ? `Unlock ${name}` : `Lock ${name}`} aria-pressed={locked} why={lock.isPending && 'Saving'} onClick={() => lock.mutate(fields)}>{locked ? <Lock /> : <LockOpen />}</IconButton></div>
  );
}
function Block({ field, ...rest }: BlockProps & { field: (typeof ORDER)[number] }) {
  const { brief, open, hide } = rest;
  const name = fieldName(field);
  const value = brief[field];
  return (
    <section id={`field-${field}`} className="fd-field"><Head {...rest} name={name} fields={[field]} />
      {open ? <FieldForm product={rest.product} brief={brief} field={field} close={hide} /> : isList(field) ? (value.length ? <ul className="fd-list">{(value as string[]).map((t) => <li key={t}>{t}</li>)}</ul> : <p className="muted">Nothing yet</p>) : value ? <p className="fd-text">{value}</p> : <p className="muted">{TEXT[field][1]}</p>}</section>
  );
}
function FieldForm({ product, brief, field, close }: { product: string; brief: Brief; field: (typeof ORDER)[number]; close: () => void }) {
  const [value, setValue] = useState<string | string[]>(brief[field]);
  const [round, setRound] = useState(0);
  const act = useField(product, brief, [field], close);
  return (
    <form className="stack tight" onSubmit={(e) => { e.preventDefault(); if (!act.isPending) act.mutate({ [field]: typeof value === 'string' ? value.trim() : value }); }}>
      {isList(field) ? <LinesInput key={round} aria-label={`${fieldName(field)}, one per line`} value={value as string[]} onChange={setValue} />
        // The owner pressed Edit for exactly this field.
        // oxlint-disable-next-line jsx-a11y/no-autofocus
        : <textarea className="input" autoFocus rows={3} aria-label={fieldName(field)} placeholder={TEXT[field][1]} value={value as string} onChange={(e) => setValue(e.target.value)} />}
      <SaveError error={act.error} reload={() => { setValue(brief[field]); setRound(round + 1); close(); }} />
      <div className="row"><Button type="submit" small variant="primary">Save</Button><Button small variant="plain" onClick={close}>Cancel</Button>{isList(field) ? <span className="muted">One per line</span> : null}</div>
    </form>
  );
}
function Decision(props: BlockProps) {
  const { brief: b, product, open, hide } = props;
  return (
    <section id="field-decision" className="fd-field fd-decision"><Head {...props} name="Decision" fields={['decision', 'decision_reason']} />
      {open ? <DecisionForm product={product} brief={b} close={hide} /> : b.decision ? <><p className="fd-lead">{DECISIONS[b.decision]}</p><p className="fd-text">{b.decision_reason || <span className="muted">No reason written yet</span>}</p></> : <p className="muted">Build it, use something that exists, or leave it for now?</p>}
      {open ? null : <Suggest product={product} part="alternatives" label="Compare with what exists" renderItem={(a) => <><strong>{DECISIONS[a.option as keyof typeof DECISIONS]}</strong><p>{String(a.text)}</p></>} />}</section>
  );
}
function DecisionForm({ product, brief: b, close }: { product: string; brief: Brief; close: () => void }) {
  const [form, setForm] = useState({ decision: b.decision, decision_reason: b.decision_reason });
  const act = useField(product, b, ['decision', 'decision_reason'], close);
  return (
    <form className="stack" onSubmit={(e) => { e.preventDefault(); if (form.decision && !act.isPending) act.mutate(form); }}>
      <fieldset className="row wrap"><legend className="sr">Decision</legend>{Object.entries(DECISIONS).map(([k, v]) => <label key={k} className="check"><input type="radio" name="decision" checked={form.decision === k} onChange={() => setForm({ ...form, decision: k as Brief['decision'] })} />{v}</label>)}</fieldset>
      <textarea className="input" rows={3} aria-label="Reason" placeholder="Why?" value={form.decision_reason} onChange={(e) => setForm({ ...form, decision_reason: e.target.value })} />
      <SaveError error={act.error} reload={close} /><div className="row"><Button type="submit" small variant="primary" why={!form.decision && 'Choose one'}>Save</Button><Button small variant="plain" onClick={close}>Cancel</Button></div>
    </form>
  );
}
function Next({ product: p }: { product: Product }) {
  const m = useQuery(buildQ.milestones(p.id)).data?.items.find((x) => x.id === p.active_milestone_id);
  return (
    <section className="stack"><h2>Next</h2>
      {m ? <p><Link className="link" to="/foundry/roadmap">{m.title}</Link><span className="muted fd-below">{m.items.done} of {m.items.total - m.items.cut} tasks done{m.fits === 'no' ? `, ${m.gap_hours} h too much` : ''}</span></p> : <p className="muted">No milestone is active. <Link className="link" to="/foundry/roadmap">Plan the first slice</Link></p>}
      {p.next_items.length ? <ol className="fd-next">{p.next_items.map((w) => <li key={w.id}><Link to={`/foundry/work/${w.id}`}>{w.title}</Link><span className="muted">{w.status === 'doing' ? 'Started, ' : ''}{hours(w.estimate)}</span></li>)}</ol> : <p className="muted">No task is ready to start.</p>}
    </section>
  );
}
