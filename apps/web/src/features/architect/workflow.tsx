import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { Plus, RotateCcw } from 'lucide-react';
import { useEffect, useMemo, useRef, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router';
import { architect, architectQ, type Flow, type FlowNode, type Issue, type Manifest, type OptionKind, type Workflow } from '@/api/architect';
import { useHotkeys, useMedia, useStored } from '@/app/hooks';
import { Button, Empty, Field, InlineError, Loaded, Overlay, SaveError } from '@/ui/kit';
import { Canvas } from './canvas';
import { CompareOptions } from './compare';
import { layout, type Spots } from './layout';
import { EdgePanel, NodeFacts, NodePanel, PlanPanel, TYPE } from './panels';
import { Belongs, Choice, Confirm, Frame, Leave, Line, OPTION, Start, useAct, useForm } from './shared';
import { Simulate } from './simulate';

export default function WorkflowPage() { return <Frame>{(m) => <Load m={m} />}</Frame>; }
function Load({ m }: { m: Manifest }) {
  const { id } = useParams();
  const navigate = useNavigate();
  const [form, setForm] = useForm();
  const list = useQuery(architectQ.workflows(m.agent));
  // A plan of another agent is not in this list, so it is read on its own.
  const other = useQuery({ ...architectQ.workflow(id ?? ''), enabled: Boolean(id && list.data && !list.data.items.some((w) => w.id === id)) });
  return (
    <>
      <Loaded query={list} lines={9}>{({ items }) => {
        const w = id ? (items.find((x) => x.id === id) ?? other.data) : (items.find((x) => x.source === 'code') ?? items[0]);
        if (id && !w) return <Loaded query={other}>{() => null}</Loaded>;
        return w ? <>{w.agent && w.agent !== m.agent ? <Belongs to={w.agent} shown={m.agent} /> : null}<Bench key={w.id} w={w} all={items} m={m} form={form} setForm={setForm} /></>
          : <Start title="The path of this agent is not described" about="What you can do here" action={<><Button variant="primary" onClick={() => setForm('new')}>Plan a workflow</Button><Button onClick={() => setForm('compare')}>Compare ways to do a task</Button></>} steps={[
            { title: 'Compare the simplest ways first', text: 'A plain function, one prompt, an assistant or a workflow. Often the simplest one is enough.' },
            { title: 'Draw the steps', text: 'Each step has an input, an output and a limit. Atlas finds circles, loose ends and missing limits while you draw.' },
            { title: 'Let steps fail on purpose', text: 'A simulation shows if the plan still ends. It calls no model and no tool.' },
          ]}>The code has no description of it, so none is shown. Its <Link className="link" to={`/loom/traces?agent=${m.agent}`}>runs</Link> show what really happened. You can plan a path of your own, and a plan changes no agent.</Start>;
      }}</Loaded>
      {form === 'new' ? <New m={m} close={(made) => { if (made) void navigate(`/loom/workflow/${made.id}?agent=${m.agent}`); else setForm(null); }} /> : null}
      {form === 'compare' ? <CompareOptions close={() => setForm(null)} /> : null}
    </>
  );
}
function readSpots(key: string): Spots { try { const v = JSON.parse(localStorage.getItem(key) ?? '{}') as Spots; return Object.fromEntries(Object.entries(v).filter(([, s]) => Number.isFinite(s?.x) && Number.isFinite(s?.y))); } catch { return {}; } }

function Bench({ w, all, m, form, setForm }: { w: Workflow; all: Workflow[]; m: Manifest; form: string | null; setForm: (f: string | null) => void }) {
  const navigate = useNavigate();
  const [base, setBase] = useState(w);
  const [edited, setEdited] = useState<Workflow | null>(null);
  // Without changes the page follows the server.
  const plan = edited ?? w;
  const own = w.source === 'owner';
  const [chosen, choose] = useState<string | null>(null);
  const [view, setView] = useStored<'diagram' | 'list'>('atlas.loom.view', 'diagram');
  const phone = useMedia('(max-width: 720px)');
  const below = useMedia('(max-width: 1100px)');
  const side = useRef<HTMLElement>(null);
  // On a small screen the details stand below the diagram.
  useEffect(() => { if (chosen && below) side.current?.scrollIntoView({ block: 'start' }); }, [chosen, below]);
  const listed = view === 'list' || phone;
  const place = `atlas.loom.layout.${w.id}`;
  const [moved, setMoved] = useState<Spots>(() => readSpots(place));
  const keep = (next: Spots) => { setMoved(next); if (Object.keys(next).length) localStorage.setItem(place, JSON.stringify(next)); else localStorage.removeItem(place); };
  // The check is asked a moment after the last change, not for each letter.
  const [asked, setAsked] = useState<Flow>({ nodes: plan.nodes, edges: plan.edges, max_calls: plan.max_calls });
  useEffect(() => { const t = setTimeout(() => setAsked({ nodes: plan.nodes, edges: plan.edges, max_calls: plan.max_calls }), 200); return () => clearTimeout(t); }, [plan.nodes, plan.edges, plan.max_calls]);
  const check = useQuery({ ...architectQ.check({ ...asked, agent: plan.agent }), placeholderData: keepPreviousData });
  const issues = check.data?.issues ?? plan.issues;
  const { spots: computed, sequence } = useMemo(() => layout(plan.nodes, plan.edges, check.data?.order ?? null), [plan.nodes, plan.edges, check.data?.order]);
  const spots = Object.fromEntries(Object.entries(computed).map(([id, s]) => [id, moved[id] ?? s]));
  const change = (patch: Partial<Workflow>) => { if (!edited) setBase(w); setEdited({ ...plan, ...patch }); };
  const save = useAct(() => { const p = edited!; return architect.saveWorkflow(w.id, { version: base.version, title: p.title.trim(), purpose: p.purpose, kind: p.kind, nodes: p.nodes, edges: p.edges, max_calls: p.max_calls }); }, { quiet: true, done: 'Plan saved', after: () => setEdited(null) });
  const copy = useAct(() => architect.addWorkflow({ copy_of: w.id }), { done: 'Copy made', after: (made) => void navigate(`/loom/workflow/${made.id}?agent=${m.agent}`) });
  const node = plan.nodes.find((n) => n.id === chosen);
  const edge = plan.edges.find((e) => e.id === chosen);
  useHotkeys({ l: () => setView(view === 'list' ? 'diagram' : 'list'), Escape: () => choose(null) });
  const add = () => { let n = plan.nodes.length + 1; while (plan.nodes.some((x) => x.id === `step-${n}`)) n += 1; const made: FlowNode = { id: `step-${n}`, name: 'New step', type: 'step', inputs: [{ name: 'in', type: 'Text' }], outputs: [{ name: 'out', type: 'Text' }], tool: null, destination: null, max_calls: 0, timeout_s: null, retries: 0 }; change({ nodes: [...plan.nodes, made] }); choose(made.id); };
  // An answer about an earlier state of the plan says nothing about this one.
  const current = asked.nodes === plan.nodes && asked.edges === plan.edges && asked.max_calls === plan.max_calls && check.data !== undefined && !check.isPlaceholderData;
  const valid = current && check.data.valid;
  const panel = node ? <NodePanel key={node.id} node={node} plan={plan} m={m} own={own} issues={issues} change={change} choose={choose} /> : edge ? <EdgePanel key={edge.id} edge={edge} plan={plan} own={own} issues={issues} change={change} choose={choose} /> : <PlanPanel plan={plan} own={own} issues={issues} checked={current ? 'yes' : check.error ? 'failed' : 'running'} most={check.data?.calls.most ?? null} change={change} choose={choose} />;
  return (
    <div className="lm-bench">
      <Leave dirty={edited !== null} />
      <div className="lm-tools-bar">
        <select className="input" aria-label="Path or plan" value={w.id} onChange={(e) => void navigate(`/loom/workflow/${e.target.value}?agent=${m.agent}`)}>{(['code', 'owner'] as const).map((s) => { const group = (all.some((x) => x.id === w.id) ? all : [w, ...all]).filter((x) => x.source === s); return group.length ? <optgroup key={s} label={s === 'code' ? 'As it is in the code' : 'Your plans'}>{group.map((x) => <option key={x.id} value={x.id}>{x.title}</option>)}</optgroup> : null; })}</select>
        {phone ? null : <div className="row" role="group" aria-label="View"><Button small variant="plain" aria-pressed={!listed} onClick={() => setView('diagram')}>Diagram</Button><Button small variant="plain" aria-pressed={listed} onClick={() => setView('list')}>List</Button></div>}
        <span className="grow" />
        <Button small variant="plain" onClick={() => setForm('compare')}>Compare options</Button><Button small variant="plain" onClick={() => setForm('new')}><Plus />Plan</Button>
        <Button small why={edited ? 'Save your changes first' : !current ? (check.error ? 'The plan could not be checked' : 'The plan is still being checked') : !valid && 'Solve the problems first'} onClick={() => setForm('simulate')}>Simulate</Button>
      </div>
      <div className="lm-desk">
        <div className="lm-main">
          <div className="page-head"><div><h1>{plan.title}</h1><p>{plan.purpose || 'No purpose written yet'}</p></div>
            <div className="row wrap">{own ? <><Button small onClick={add}><Plus />Step</Button><Button small variant="danger" why={edited && 'Save or drop your changes first'} onClick={() => setForm('delete')}>Delete</Button></> : <Button small why={copy.isPending && 'Copying'} onClick={() => copy.mutate(undefined)}>Copy to change it</Button>}{listed ? null : <Button small variant="plain" why={!Object.keys(moved).length && 'Every step is at its place'} onClick={() => keep({})}><RotateCcw />Reset the layout</Button>}</div></div>
          <p className="muted lm-origin">{own ? 'Your plan. It changes no agent.' : 'Read from the code, so it cannot be edited here.'}{w.is_demo ? ' Synthetic data.' : ''}</p>
          <InlineError error={check.error} />
          {plan.nodes.length ? listed ? <Ordered plan={plan} sequence={sequence} issues={issues} circle={check.data?.order === null} chosen={chosen} choose={phone ? null : choose} own={own} edit={(id) => choose(id)} /> : <Canvas plan={plan} spots={spots} issues={issues} chosen={chosen} choose={choose} move={(id, s) => keep({ ...moved, [id]: s })} /> : <Empty title="No steps yet" action={own ? <Button onClick={add}>Add a step</Button> : undefined} />}
          {edited ? <div className="lm-unsaved"><div className="grow"><strong>Not saved yet</strong><SaveError error={save.error} reload={() => { setEdited(null); save.reset(); }} /></div><Button small variant="plain" onClick={() => { setEdited(null); choose(null); save.reset(); }}>Drop my changes</Button><Button small variant="primary" why={!plan.title.trim() ? 'Write a title first' : plan.nodes.some((n) => !n.name.trim()) ? 'Every step needs a name' : save.isPending && 'Saving'} onClick={() => save.mutate(undefined)}>Save the plan</Button></div> : null}
        </div>
        {/* oxlint-disable-next-line jsx-a11y/no-noninteractive-tabindex */}
        <aside ref={side} className="lm-side" tabIndex={0} aria-label={node?.name ?? (edge ? 'Connection' : 'About this path')}>{panel}</aside>
      </div>
      {form === 'simulate' && valid && !edited ? <Simulate w={w} close={() => setForm(null)} /> : null}
      {form === 'delete' && own ? <Confirm title={`Delete "${w.title}"?`} label="Delete the plan" id={w.id} run={() => architect.deleteWorkflow(w.id)} close={() => setForm(null)} leave={() => { setEdited(null); return navigate(`/loom/workflow?agent=${m.agent}`, { flushSync: true }); }}><p>The plan is gone for good. No agent changes.</p></Confirm> : null}
    </div>
  );
}
/** The same path as an ordered list. It holds everything that the diagram shows. */
function Ordered({ plan, sequence, issues, circle, chosen, choose, own, edit }: { plan: Workflow; sequence: string[]; issues: Issue[]; circle: boolean; chosen: string | null; choose: ((id: string) => void) | null; own: boolean; edit: (id: string) => void }) {
  const name = (id: string) => plan.nodes.find((n) => n.id === id)?.name ?? id;
  return (
    <>{circle ? <p className="warn">These steps lead in a circle, so there is no real order.</p> : null}
      <ol className="lm-steps">{sequence.map((id, i) => {
        const n = plan.nodes.find((x) => x.id === id);
        if (!n) return null;
        const bad = issues.some((x) => x.node_ids.includes(id));
        const next = plan.edges.filter((e) => e.from.node === id);
        return <li key={id} data-chosen={chosen === id || undefined}><details><summary><span className="lm-number">{i + 1}</span><span className="grow"><strong>{n.name}</strong><span className="muted">{TYPE[n.type]}{next.length ? `, then ${next.map((e) => name(e.to.node)).join(' and ')}` : ''}</span></span>{bad ? <span className="bad">Problem</span> : null}</summary>
          <div className="stack"><NodeFacts node={n} plan={plan} issues={issues} />{own || choose ? <div><Button small onClick={() => (choose ?? edit)(id)}>{own ? 'Edit this step' : 'Show beside the list'}</Button></div> : null}</div></details></li>;
      })}</ol></>
  );
}
function New({ m, close }: { m: Manifest; close: (made?: Workflow) => void }) {
  const [f, setF] = useState({ title: '', purpose: '', kind: 'workflow' as OptionKind });
  const text = { name: 'text', type: 'Text' };
  const plain = { tool: null, destination: null, max_calls: 0, timeout_s: null, retries: 0 };
  const save = useAct(() => architect.addWorkflow({ agent: m.agent, title: f.title.trim(), purpose: f.purpose.trim(), kind: f.kind, max_calls: 3, nodes: [{ id: 'start', name: 'Start', type: 'start', inputs: [], outputs: [text], ...plain }, { id: 'stop', name: 'Stop', type: 'stop', inputs: [text], outputs: [], ...plain }], edges: [{ id: 'start-stop', from: { node: 'start', port: 'text' }, to: { node: 'stop', port: 'text' } }] }), { quiet: true, done: 'Plan made', after: close });
  const why = !f.title.trim() ? 'Write a title first' : save.isPending && 'Saving';
  return <Overlay open onClose={() => close()} title="Plan a workflow"><form className="stack" onSubmit={(e) => { e.preventDefault(); if (!why) save.mutate(undefined); }}><p className="muted">A plan changes no agent. It starts with a start and a stop, and you put the steps between them.</p><Line label="Title" value={f.title} onChange={(title) => setF({ ...f, title })} /><Field label="Purpose"><textarea className="input" rows={2} value={f.purpose} onChange={(e) => setF({ ...f, purpose: e.target.value })} /></Field><Choice label="Kind" value={f.kind} options={OPTION} onChange={(kind) => setF({ ...f, kind })} /><p className="muted"><Link className="link" to={`/loom/workflow?agent=${m.agent}&form=compare`}>Not sure? Compare the kinds first</Link></p><InlineError error={save.error} /><div><Button variant="primary" type="submit" why={why}>Make the plan</Button></div></form></Overlay>;
}
