import { useQuery } from '@tanstack/react-query';
import { CircleHelp, Lock, LockOpen, Pencil, TriangleAlert } from 'lucide-react';
import { useState } from 'react';
import { Link } from 'react-router';
import { type Brief, type BriefContent, type BriefField, type BriefList, type BriefText, build, buildQ, type Product, type Release, type WorkItem } from '@/api/build';
import { fromNow } from '@/ui/format';
import { Button, IconButton, Loaded, Loading, SaveError } from '@/ui/kit';
import { Lead } from '@/ui/lead';
import { SharedWithFoundry } from '@/app/shared-work';
import { Frame, hours, isOpen, LinesInput, useAct } from './shared';
import { EmptyHours, Fit, SliceBar } from './slice';
import { Suggest } from './suggest';

const TEXT: Record<BriefText, [string, string]> = {
  problem: ['Problem', 'What goes wrong today?'], audience: ['Who has it', 'Who uses this first?'], workaround: ['What they do today', 'How do people manage without it?'], measure: ['How you will know it works', 'What will you see or count?'],
  privacy: ['Privacy', 'What must not leave the device?'], platform: ['Platform', 'Where does it run?'], budget_note: ['Money', 'What may it cost?'], time_note: ['Time', 'How much time is there?'], decision_reason: ['Reason', 'Why?'],
};
const LISTS: Record<BriefList, string> = { must: 'Must do', later: 'Later', non_goals: 'Not doing', constraints: 'Constraints', assumptions: 'Assumptions' };
const WHY = ['problem', 'audience', 'workaround', 'measure'] as const;
const SCOPE = ['must', 'later', 'non_goals'] as const;
const LIMITS = ['constraints', 'privacy', 'platform', 'time_note', 'budget_note', 'assumptions'] as const;
const ORDER = [...WHY, ...SCOPE, ...LIMITS] as const;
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
  return <Frame titled>{(p) => <Document product={p} />}</Frame>;
}
function Document({ product: p }: { product: Product }) {
  const [open, setOpen] = useState<BriefField[]>([]);
  const show = (f: BriefField) => { setOpen((old) => [...old.filter((x) => x !== f), f]); requestAnimationFrame(() => document.getElementById(`field-${f}`)?.scrollIntoView?.({ block: 'center' })); };
  const hide = (f: BriefField) => setOpen((old) => old.filter((x) => x !== f));
  return <Loaded query={useQuery(buildQ.brief(p.id))} lines={10}>{(b) => {
    const block = (f: (typeof ORDER)[number]) => <Block key={f} product={p.id} brief={b} field={f} open={open.includes(f)} show={() => show(f)} hide={() => hide(f)} />;
    return (
      <div className="page fd-home">
        <header className="fd-outcome"><h1>{p.outcome ?? p.name}</h1></header>
        <Next product={p} brief={b} answer={show} />
        <div className="fd-sheets">
          <article className="fd-brief" aria-label="Brief">
            {b.questions.length + b.conflicts.length ? <section className="panel fd-todo" aria-label="Open in this brief"><h2>{[b.questions.length ? (b.questions.length === 1 ? 'One open question' : `${b.questions.length} open questions`) : '', b.conflicts.length ? (b.conflicts.length === 1 ? 'one contradiction' : `${b.conflicts.length} contradictions`) : ''].filter(Boolean).join(' and ').replace(/^o/, 'O')}</h2>
              <ul>{b.questions.map((q) => <li key={q.field}><CircleHelp aria-hidden /><span className="grow">{q.question}</span><Button small aria-label={`Answer: ${q.question}`} why={b.locked.includes(q.field) && 'This field is locked'} onClick={() => show(q.field)}>Answer</Button></li>)}
                {b.conflicts.map((c) => <li key={c.text} className="is-conflict"><TriangleAlert aria-hidden /><span className="grow">{c.text}</span>{c.fields.filter((f) => !b.locked.includes(f)).slice(0, 1).map((f) => <Button key={f} small onClick={() => show(f)}>Edit {fieldName(f)}</Button>)}</li>)}</ul></section> : null}
            <section className="panel fd-why" aria-label="Why it exists">{WHY.map(block)}</section>
            <section className="panel fd-scope" aria-label="Scope">{SCOPE.map(block)}</section>
            <section className="fd-limits" aria-label="Limits">{LIMITS.map(block)}</section>
          </article>
          <aside className="fd-beside" aria-label="Decision and changes">
            <SharedWithFoundry hint="Take from it what belongs in the brief, or a task of its own." />
            <div className="panel pad"><Decision product={p.id} brief={b} open={open.includes('decision')} show={() => show('decision')} hide={() => hide('decision')} /></div>
            <section className="stack"><h2>Suggestions</h2><Suggest product={p.id} part="brief" label="Suggest changes" renderItem={(a) => <><strong>{fieldName(a.field as BriefField)}</strong><Value value={b[a.field as BriefField]} old /><Value value={a.value as string | string[]} /></>} /></section>
            {b.versions.length ? <section><h2>Changes</h2><ul className="fd-plain">{b.versions.slice(0, 6).map((v) => <li key={v.number}>{v.changed.map(fieldName).join(', ')}<span className="muted">Version {v.number}, {fromNow(v.created_at)}</span></li>)}</ul></section> : null}
          </aside>
        </div>
      </div>
    );
  }}</Loaded>;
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
      {open ? null : locked ? <span className="muted">Locked</span> : <IconButton small label={`Edit ${name}`} onClick={show}><Pencil /></IconButton>}
      <IconButton small label={locked ? `Unlock ${name}` : `Lock ${name}`} aria-pressed={locked} why={lock.isPending && 'Saving'} onClick={() => lock.mutate(fields)}>{locked ? <Lock /> : <LockOpen />}</IconButton></div>
  );
}
function Block({ field, ...rest }: BlockProps & { field: (typeof ORDER)[number] }) {
  const { brief, open, hide } = rest;
  const name = fieldName(field);
  const value = brief[field];
  return (
    <section id={`field-${field}`} className="fd-field" data-field={field} data-empty={!value.length || undefined}><Head {...rest} name={name} fields={[field]} />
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
const goTo = (href: string, label: string, primary = true) => <Link className={`btn lg ${primary ? 'primary' : ''}`} to={href}>{label}</Link>;
/** The one step that comes next for this product, and the slice it belongs to. */
/** The release that holds these tasks. One for the whole product holds them when a criterion of theirs is on its list. */
export const releaseOf = (milestone: string, tasks: WorkItem[], releases: Release[]): Release | undefined => {
  const own = releases.filter((r) => r.milestone_id === milestone || r.checklist.some((c) => tasks.some((w) => w.criteria.some((x) => x.id === c.id))));
  return own.find((r) => r.shipped_on) ?? own[0];
};
function Next({ product: p, brief: b, answer }: { product: Product; brief: Brief; answer: (f: BriefField) => void }) {
  const milestones = useQuery(buildQ.milestones(p.id)).data?.items;
  const work = useQuery(buildQ.work(p.id)).data?.items;
  const releases = useQuery(buildQ.releases(p.id));
  if (!milestones || !work || releases.isPending) return <div className="ld panel"><Loading lines={4} /></div>;
  const slice = milestones.find((m) => m.id === p.active_milestone_id);
  const task = p.next_items[0];
  const own = slice ? work.filter((w) => w.milestone_id === slice.id) : [];
  const question = b.questions.find((q) => !b.locked.includes(q.field));
  const side = slice ? (
    <div className="fd-slice"><header><div><p className="muted">The slice you work on</p><h3><Link to="/foundry/roadmap">{slice.title}</Link></h3></div>{slice.items.total ? <p className="fd-tally"><b>{slice.items.done}</b> of {slice.items.total - slice.items.cut} tasks done</p> : null}</header>
      {own.some(isOpen) ? <SliceBar milestone={slice} work={work} now={task?.id} /> : slice.hours_available ? <EmptyHours count={slice.hours_available} /> : null}
      <div className="row wrap spread"><Fit milestone={slice} work={own} />{slice.fits === 'no' ? <Link className="btn sm" to={`/foundry/roadmap?reduce=${slice.id}`}>Reduce scope</Link> : slice.hours_available === null ? <Link className="btn sm" to={`/foundry/roadmap?milestone=${slice.id}`}>Set your hours</Link> : null}</div></div>
  ) : undefined;
  if (b.decision === 'reuse' || b.decision === 'defer') return <Lead agent="foundry" when="Your decision" title={DECISIONS[b.decision]} why={b.decision_reason || 'No reason is written yet.'} actions={<Button className="lg" why={b.locked.includes('decision') && 'The decision is locked'} onClick={() => answer('decision')}>Change the decision</Button>} side={side} />;
  if (task) {
    const passed = task.criteria.filter((c) => c.state === 'passed').length;
    const open = task.criteria.find((c) => c.state !== 'passed');
    const after = p.next_items.slice(1);
    return (
      <Lead agent="foundry" when={task.status === 'doing' ? 'You started this' : task.status === 'review' ? 'In review' : 'Next'} title={task.title} side={side}
        why={!task.criteria.length ? 'Nothing says yet when this is done. Add one criterion, then start.' : `${passed} of ${task.criteria.length} results are there${task.estimate ? `, and it needs ${hours(task.estimate)} in all` : ''}.`}
        actions={<>{goTo(`/foundry/work/${task.id}`, 'Open the task')}{task.criteria.length ? goTo(`/foundry/work/${task.id}?open=prompt`, 'Coding prompt', false) : null}</>}>
        {open ? <dl className="fd-open"><dt>{open.state === 'failed' ? 'Failed last' : 'Show next'}</dt><dd>{open.text}</dd></dl> : null}
        {after.length ? <p className="muted fd-after">After that: {after.map((w, i) => <span key={w.id}>{i ? ', ' : ''}<Link className="link" to={`/foundry/work/${w.id}`}>{w.title}</Link></span>)}</p> : null}
      </Lead>
    );
  }
  if (slice && own.length && !own.some(isOpen)) {
    const release = releaseOf(slice.id, own, releases.data?.items ?? []);
    const waiting = milestones.some((m) => m.id !== slice.id && (m.status === 'planned' || m.status === 'active'));
    if (release?.shipped_on) return <Lead agent="foundry" when={`${release.name} is shipped`} title={waiting ? 'Choose the next slice' : 'Plan the next slice'} why={waiting ? 'Open the one that comes next and set its status to active.' : 'Use it for a while first. What you miss then is the best next slice.'} actions={<>{goTo(waiting ? '/foundry/roadmap' : '/foundry/roadmap?milestone=new', waiting ? 'Open the roadmap' : 'Plan the next slice')}{goTo(`/foundry/releases?release=${release.id}`, 'Share the release', false)}</>} side={side} />;
    if (release) return <Lead agent="foundry" when="This slice is finished" title={`Ship ${release.name}`} why={release.ready ? 'Everything on its list is OK.' : 'Its list still has open points.'} actions={goTo(`/foundry/releases?release=${release.id}`, 'Open the release')} side={side} />;
    return <Lead agent="foundry" when="This slice is finished" title={`Release "${slice.title}"`} why="All of its tasks are done. A release collects their results, and records that you shipped." actions={goTo('/foundry/releases', 'Prepare the release')} side={side} />;
  }
  if (slice && own.some(isOpen)) return <Lead agent="foundry" when="Nothing can start now" title="Every open task waits for another one, or is a risk" why="Look at the order of the tasks in the roadmap." actions={goTo('/foundry/roadmap', 'Open the roadmap')} side={side} />;
  if (slice) return <Lead agent="foundry" when="Next" title="Cut the slice into small tasks" why="A task is small enough to finish and test in one go. Start with the one that everything else needs." actions={goTo(`/foundry/work?form=task&in=${slice.id}`, 'Add the first task')} side={side} />;
  if (question) return <Lead agent="foundry" when="Next" title={question.question} why="The first slice is easier to choose when this is written down." actions={<><Button variant="primary" className="lg" onClick={() => answer(question.field)}>Answer</Button>{goTo('/foundry/roadmap?milestone=new', 'Plan the first slice', false)}</>} />;
  return <Lead agent="foundry" when="Next" title={milestones.length ? 'Choose the slice you work on' : 'Plan the first slice'} why={milestones.length ? 'No milestone is active. Open one and set its status to active.' : 'The smallest thing that works from start to end.'} actions={goTo(milestones.length ? '/foundry/roadmap' : '/foundry/roadmap?milestone=new', milestones.length ? 'Open the roadmap' : 'Plan the first slice')} />;
}
