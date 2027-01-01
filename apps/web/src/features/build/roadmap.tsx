import { useQuery } from '@tanstack/react-query';
import { Plus } from 'lucide-react';
import { useState } from 'react';
import { Link } from 'react-router';
import { type Applied, build, buildQ, type Milestone, type MilestoneKind, type MilestoneStatus, type Product, type WorkItem } from '@/api/build';
import { useParam, useStored } from '@/app/hooks';
import { useEdit } from '@/features/chief/shared';
import { date, plural } from '@/ui/format';
import { FirstVisit } from '@/ui/first-visit';
import { Button, Field, InlineError, Loaded, Loading, Overlay, SaveError } from '@/ui/kit';
import { Status } from '@/ui/status';
import { Frame, hours, HoursInput, isOpen, PRIORITY, readHours, useAct, waitsFor, WORK } from './shared';
import { Fit, inOrder, SliceBar } from './slice';
import { Suggest } from './suggest';

const KIND: Record<MilestoneKind, string> = { slice: 'Slice', prototype: 'Prototype', mvp: 'First version', later: 'Later' };
const STATE: Record<MilestoneStatus, string> = { planned: 'Planned', active: 'Active', done: 'Done', dropped: 'Dropped' };
export default function Roadmap() {
  return <Frame>{(p) => <Board product={p} />}</Frame>;
}
function Board({ product }: { product: Product }) {
  const milestones = useQuery(buildQ.milestones(product.id));
  const work = useQuery(buildQ.work(product.id));
  const [view, setView] = useStored<'board' | 'table'>('atlas.foundry.roadmap', 'board');
  const [form, setForm] = useParam('milestone');
  const [cutting, setCutting] = useParam('reduce');
  const [applied, setApplied] = useState<Applied | null>(null);
  const undo = useAct(async (a: Applied) => { for (const i of a.items) { await build.saveWork(i.id, { version: i.version, status: i.previous_status }); setApplied((old) => old && { items: old.items.filter((x) => x.id !== i.id) }); } }, { done: 'The tasks are back', after: () => setApplied(null) });
  return <Loaded query={milestones} lines={8}>{({ items: list }) => <Loaded query={work} lines={8}>{({ items }) => {
    const reduced = list.find((m) => m.id === (cutting === 'choose' ? product.active_milestone_id : cutting));
    return (
      <div className="page fd-roadmap">
        {list.length ? <div className="page-head"><div><h1>Roadmap</h1><p>What you work on now, then what comes after it.</p></div>
          <div className="row wrap"><fieldset className="row"><legend className="sr">View</legend>{(['board', 'table'] as const).map((v) => <Button key={v} small variant="plain" aria-pressed={view === v} onClick={() => setView(v)}>{v === 'board' ? 'Board' : 'Table'}</Button>)}</fieldset><Button small onClick={() => setForm('new')}><Plus />Milestone</Button></div></div> : null}
        {applied ? <p className="note row wrap spread" role="status"><span className="grow">{plural(applied.items.length, 'task')} cut.</span><Button small why={undo.isPending && 'Putting them back'} onClick={() => undo.mutate(applied)}>Undo the cut</Button></p> : null}
        {cutting && !reduced ? <p className="note" role="status">No milestone is active, so there is nothing to reduce.</p> : null}
        {!list.length ? <FirstVisit title="Plan the first slice" action={<Button variant="primary" className="lg" onClick={() => setForm('new')}>Plan the first slice</Button>} example={<ExampleSlice />}
          steps={[{ title: 'Cut it into tasks', text: 'Each is small enough to finish and test in one go.' }, { title: 'See if it fits', text: 'Your estimates stand against the hours you have.' }, { title: 'Reduce what does not fit', text: 'Foundry proposes what to leave out. You decide.' }]}>A slice is the smallest thing that works from start to end. It shows you early whether the idea holds.</FirstVisit>
          : view === 'board' ? <Columns milestones={list} work={items} edit={setForm} reduce={setCutting} /> : <Table milestones={list} work={items} />}
        <Suggest product={product.id} part="slices" label="Suggest a slice" renderItem={(a) => <><strong>{String(a.title)}</strong><p>{String(a.outcome)}</p><p className="muted">{String(a.stop_condition)}</p></>} />
        <Overlay open={Boolean(form)} onClose={() => setForm(null)} title={form === 'new' ? 'New milestone' : 'Edit milestone'}>{form ? <MilestoneForm key={form} product={product.id} milestone={list.find((m) => m.id === form) ?? null} close={() => setForm(null)} /> : null}</Overlay>
        <Overlay open={Boolean(reduced)} onClose={() => setCutting(null)} title={`Reduce "${reduced?.title}"`} kind="center wide">{reduced ? <Reduce key={reduced.id} milestone={reduced} work={items} done={(a) => { setApplied(a); setCutting(null); }} close={() => setCutting(null)} /> : null}</Overlay>
      </div>
    );
  }}</Loaded>}</Loaded>;
}
const facts = (m: Milestone) => `${KIND[m.kind]}, ${STATE[m.status].toLowerCase()}${m.due_on ? `, due ${date(m.due_on)}` : ''}`;
function Columns({ milestones, work, edit, reduce }: { milestones: Milestone[]; work: WorkItem[]; edit: (id: string) => void; reduce: (id: string) => void }) {
  const [near, setNear] = useState<WorkItem | null>(null);
  const loose = work.filter((w) => !milestones.some((m) => m.id === w.milestone_id));
  const card = (w: WorkItem) => {
    const waits = waitsFor(w, work);
    const link = near && near.id !== w.id ? (near.depends_on.includes(w.id) ? 'needed' : w.depends_on.includes(near.id) ? 'unlocks' : undefined) : undefined;
    return (
      <li key={w.id}><Link to={`/foundry/work/${w.id}`} className={`fd-card ${w.status}`} data-link={link} onMouseEnter={() => setNear(w)} onMouseLeave={() => setNear(null)} onFocus={() => setNear(w)} onBlur={() => setNear(null)}>
        <span className="fd-card-title">{w.title}</span><span className="muted">{[WORK[w.status], isOpen(w) ? hours(w.estimate) : null, isOpen(w) ? PRIORITY[w.priority].toLowerCase() : null].filter(Boolean).join(', ')}</span>
        {isOpen(w) && waits.length ? <span className="fd-waits">Waits for {waits.map((o) => o.title).join(', ')}</span> : null}</Link></li>
    );
  };
  const head = (m: Milestone, own: WorkItem[]) => <div className="row fd-do"><Button small variant="plain" aria-label={`Edit ${m.title}`} onClick={() => edit(m.id)}>Edit</Button>{own.some(isOpen) ? <Button small variant={m.fits === 'no' ? 'default' : 'plain'} aria-label={`Reduce scope of ${m.title}`} onClick={() => reduce(m.id)}>Reduce scope</Button> : null}<Link className="btn plain sm" aria-label={`Add a task to ${m.title}`} to={`/foundry/work?form=task&in=${m.id}`}><Plus />Task</Link></div>;
  const active = milestones.find((m) => m.status === 'active');
  const others = milestones.filter((m) => m !== active);
  const now = active ? work.filter((w) => w.milestone_id === active.id) : [];
  const gone = now.filter((w) => !isOpen(w));
  const next = inOrder(now).find((w) => w.status === 'doing') ?? inOrder(now).find((w) => isOpen(w) && !waitsFor(w, work).length);
  return (
    <div className="fd-map">
      {active ? (
        <section className="panel fd-active" aria-label={active.title}>
          <div className="fd-active-head"><div className="stack tight"><p className="muted">{facts(active)}</p><h2>{active.title}</h2>{active.outcome ? <p className="fd-lead">{active.outcome}</p> : null}{active.stop_condition ? <p className="muted">{active.stop_condition}</p> : null}</div>{head(active, now)}</div>
          {now.some(isOpen) ? <SliceBar milestone={active} work={now} now={next?.id} /> : null}<Fit milestone={active} work={now} />
          <ul className="fd-cards wide">{inOrder(now).filter(isOpen).map(card)}</ul>
          {gone.length ? <p className="muted wrap-any">{(['done', 'cut'] as const).map((s) => { const list = gone.filter((w) => w.status === s); return list.length ? <span key={s} className="fd-gone">{WORK[s]}: {list.map((w, i) => <span key={w.id}>{i ? ', ' : ''}<Link className="link" to={`/foundry/work/${w.id}`}>{w.title}</Link></span>)}. </span> : null; })}</p> : null}
        </section>) : null}
      {others.length || loose.length ? (
        // oxlint-disable-next-line jsx-a11y/no-noninteractive-tabindex
        <div className="fd-columns" tabIndex={0} role="region" aria-label={active ? 'Other milestones' : 'Milestones'}>
          {others.map((m) => { const own = work.filter((w) => w.milestone_id === m.id); return (
            <section key={m.id} className="fd-column" aria-label={m.title}>
              <header className="stack tight"><p className="muted">{facts(m)}</p><h2>{m.title}</h2>{m.outcome ? <p>{m.outcome}</p> : null}<Fit milestone={m} work={own} />{head(m, own)}</header>
              <ul className="fd-cards">{inOrder(own).map(card)}</ul>
            </section>); })}
          {loose.length ? <section className="fd-column" aria-label="Without a milestone"><header className="stack tight"><p className="muted">Not planned</p><h2>Without a milestone</h2></header><ul className="fd-cards">{inOrder(loose).map(card)}</ul></section> : null}
        </div>) : null}
    </div>
  );
}
const exampleBlock = (name: string, h: number, now?: boolean) => <li data-now={now} style={{ width: `${(h / 10) * 100}%` }}><span className="sb-block"><span className="sb-name">{name}</span><span className="sb-hours">{h} h</span></span></li>;
function ExampleSlice() {
  return <div className="stack"><div><p className="muted">Slice, active</p><strong className="fd-big">Save a recipe and find it again</strong></div><div className="sb"><div className="sb-scale"><span style={{ left: '100%' }} data-end>10 h you have</span></div><div className="sb-track"><div className="sb-known"><ol>{exampleBlock('Store one recipe', 3, true)}{exampleBlock('Search by ingredient', 4)}{exampleBlock('Try it in the kitchen', 1.5)}</ol></div></div></div><p className="muted">Open tasks need up to 8.5 h, you have 10 h.</p></div>;
}
function Table({ milestones, work }: { milestones: Milestone[]; work: WorkItem[] }) {
  const title = (id: string | null) => milestones.find((m) => m.id === id)?.title ?? 'None';
  const sorted = [...milestones.map((m) => m.id), null].flatMap((id) => inOrder(work.filter((w) => (milestones.some((m) => m.id === w.milestone_id) ? w.milestone_id : null) === id)));
  return (
    // oxlint-disable-next-line jsx-a11y/no-noninteractive-tabindex
    <div className="panel table-wrap" tabIndex={0} role="region" aria-label="Tasks of the roadmap"><table className="table"><thead><tr><th>Task</th><th>Milestone</th><th>State</th><th>Priority</th><th>Estimate</th><th>Waits for</th></tr></thead>
      <tbody>{sorted.map((w) => <tr key={w.id}><td><Link className="link" to={`/foundry/work/${w.id}`}>{w.title}</Link></td><td>{title(w.milestone_id)}</td><td>{WORK[w.status]}</td><td>{PRIORITY[w.priority]}</td><td>{hours(w.estimate)}</td><td>{isOpen(w) ? waitsFor(w, work).map((o) => o.title).join(', ') || 'Nothing' : ''}</td></tr>)}</tbody></table></div>
  );
}
function Reduce({ milestone: m, work, done, close }: { milestone: Milestone; work: WorkItem[]; done: (a: Applied) => void; close: () => void }) {
  const [text, setText] = useState(m.hours_available === null ? '' : String(m.hours_available));
  const [asked, setAsked] = useState(m.hours_available);
  const [flip, setFlip] = useState<string[]>([]);
  // A proposal only reads, so it behaves like a query and can be asked for again.
  const proposal = useQuery({ queryKey: ['build', 'reduce', m.id, asked], queryFn: () => build.reduce(m.id, asked), gcTime: 0 });
  const act = useAct((items: { id: string; version: number }[]) => build.applyReduction(m.id, items), { quiet: true, after: done });
  const typed = readHours(text);
  const find = (id: string) => work.find((w) => w.id === id);
  return (
    <div className="stack loose">
      <form className="row wrap fd-target" onSubmit={(e) => { e.preventDefault(); if (typed !== undefined) { setAsked(typed); setFlip([]); } }}><Field label="Hours you have"><input className="input" inputMode="decimal" placeholder="unknown" aria-invalid={typed === undefined} value={text} onChange={(e) => setText(e.target.value)} /></Field><Button type="submit" why={typed === undefined && 'Enter a number of hours'}>Propose again</Button></form>
      {proposal.error ? <InlineError error={proposal.error} /> : !proposal.data ? <Loading /> : (({ cuts, keeps, hours_before }) => {
        // A must-have starts unticked: it is never cut without a clear choice.
        const chosen = cuts.filter((c) => (c.must ? flip.includes(c.item_id) : !flip.includes(c.item_id)));
        const saves = chosen.every((c) => c.saves_hours !== null) ? chosen.reduce((n, c) => n + c.saves_hours!, 0) : null;
        const after = hours_before === null || saves === null ? null : hours_before - saves;
        const stranded = work.filter((w) => w.milestone_id === m.id && isOpen(w) && !chosen.some((c) => c.item_id === w.id) && w.depends_on.some((id) => chosen.some((c) => c.item_id === id)));
        return (
          <>
            <p className="fd-lead" role="status">{after === null ? 'The total is unknown, because a task has no estimate.' : <>{hours_before} h now, <strong>{after} h</strong> after these cuts{asked !== null ? (after <= asked ? `. That fits ${asked} h.` : `. That is still ${after - asked} h too much.`) : '.'}</>}</p>
            <div className="fd-both">
              <section><h2>Proposed cuts</h2>{cuts.length ? <ul className="fd-cuts">{cuts.map((c) => (
                <li key={c.item_id}><label className="check"><input type="checkbox" checked={chosen.includes(c)} onChange={() => setFlip((old) => (old.includes(c.item_id) ? old.filter((x) => x !== c.item_id) : [...old, c.item_id]))} /><span>{find(c.item_id)?.title ?? 'A task that is gone'}{c.must ? <>{' '}<span className="bad">(must have)</span></> : null}</span></label><span className="muted">{c.saves_hours === null ? 'saves an unknown time' : `saves ${c.saves_hours} h`}</span><p className="muted">{c.reason}</p></li>))}</ul> : <p className="muted">Nothing has to go.</p>}</section>
              <section><h2>Stays</h2><ul className="fd-plain">{keeps.map((k) => <li key={k.item_id}>{find(k.item_id)?.title ?? 'A task that is gone'}<span className="muted">{k.reason}</span></li>)}</ul></section>
            </div>
            {stranded.length ? <p className="note warn-edge" role="status">{stranded.map((w) => `"${w.title}"`).join(', ')} would stay, but {stranded.length === 1 ? 'waits' : 'wait'} for a task you cut.</p> : null}
            <InlineError error={act.error} />{act.error ? <div><Button small onClick={() => { act.reset(); void proposal.refetch(); }}>Propose again</Button></div> : null}
            <div className="fd-foot row wrap"><Button variant="primary" why={act.isPending ? 'Saving' : !chosen.length && 'Choose at least one task'} onClick={() => act.mutate(chosen.map((c) => ({ id: c.item_id, version: find(c.item_id)?.version ?? 0 })))}>Cut {plural(chosen.length, 'task')}</Button><Button onClick={close}>Change nothing</Button><span className="muted">A cut task is kept and can come back.</span></div>
          </>
        );
      })(proposal.data)}
    </div>
  );
}
const blank: Omit<Milestone, 'id' | 'fits' | 'gap_hours' | 'items'> = { version: 0, title: '', kind: 'slice', outcome: '', stop_condition: '', estimate: null, due_on: null, status: 'planned', hours_available: null };
function MilestoneForm({ product, milestone, close }: { product: string; milestone: Milestone | null; close: () => void }) {
  const edit = useEdit<typeof blank>(milestone ?? blank);
  const f = edit.form;
  const [time, setTime] = useState(f.hours_available === null ? '' : String(f.hours_available));
  const [range, setRange] = useState<{ low_hours: number; high_hours: number } | null | undefined>(f.estimate);
  const [notes, setNotes] = useState(f.estimate?.assumptions ?? '');
  const act = useAct(() => {
    const body = { ...edit.changes, estimate: range ? { low_hours: range.low_hours, high_hours: range.high_hours, assumptions: notes.trim() } : null };
    return milestone ? build.saveMilestone(milestone.id, { version: edit.base.version, ...body }) : build.createMilestone(product, body);
  }, { quiet: true, done: 'Milestone saved', after: close });
  const bad = !f.title.trim() ? 'Enter a title' : range === undefined || readHours(time) === undefined ? 'Check the hours' : null;
  return (
    <form className="stack" onSubmit={(e) => { e.preventDefault(); if (!bad && !act.isPending) act.mutate(undefined); }}>
      <Field label="Title"><input className="input" value={f.title} onChange={(e) => edit.change({ title: e.target.value })} /></Field>
      <div className="fd-pair"><Field label="Kind"><select className="input" value={f.kind} onChange={(e) => edit.change({ kind: e.target.value as MilestoneKind })}>{Object.entries(KIND).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select></Field>
        {milestone ? <Field label="Status" hint={f.status === 'active' && edit.base.status !== 'active' ? 'The milestone that is active now goes back to planned' : undefined}><select className="input" value={f.status} onChange={(e) => edit.change({ status: e.target.value as MilestoneStatus })}>{Object.entries(STATE).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select></Field> : null}</div>
      <Field label="What works at the end"><textarea className="input" rows={2} value={f.outcome} onChange={(e) => edit.change({ outcome: e.target.value })} /></Field>
      <Field label="When you would stop"><textarea className="input" rows={2} value={f.stop_condition} onChange={(e) => edit.change({ stop_condition: e.target.value })} /></Field>
      <div className="fd-pair"><Field label="Hours you have"><input className="input" inputMode="decimal" placeholder="unknown" aria-invalid={readHours(time) === undefined} value={time} onChange={(e) => { setTime(e.target.value); const n = readHours(e.target.value); if (n !== undefined) edit.change({ hours_available: n }); }} /></Field><Field label="Due"><input className="input" type="date" value={f.due_on ?? ''} onChange={(e) => edit.change({ due_on: e.target.value || null })} /></Field></div>
      <HoursInput value={f.estimate} onChange={setRange} />{range ? <Field label="What the estimate assumes"><input className="input" value={notes} onChange={(e) => setNotes(e.target.value)} /></Field> : null}
      <SaveError error={act.error} reload={close} /><div><Button type="submit" variant="primary" why={bad}>Save milestone</Button></div>
    </form>
  );
}
export const CriterionState = ({ state }: { state: 'open' | 'passed' | 'failed' }) => <Status value={state === 'open' ? 'not_run' : state} label={{ open: 'No result yet', passed: 'Passed', failed: 'Failed' }[state]} />;
