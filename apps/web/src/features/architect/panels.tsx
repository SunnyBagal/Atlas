import { Plus, Trash2, X } from 'lucide-react';
import { useState } from 'react';
import type { FlowEdge, FlowNode, Issue, Manifest, NodeType, Port, Workflow } from '@/api/architect';
import { agentName } from '@/app/agents';
import { integer, plural } from '@/ui/format';
import { Button, Field, IconButton } from '@/ui/kit';
import { Line, whole } from './shared';

export const TYPE: Record<NodeType, string> = { start: 'Start', step: 'Step in code', check: 'Check in code', model: 'Model', tool: 'Tool', handoff: 'Sends to an agent', stop: 'Stop' };
const asks = (n: FlowNode) => n.type === 'model' || n.type === 'tool';
type Change = (patch: Partial<Workflow>) => void;
type Props = { plan: Workflow; own: boolean; issues: Issue[]; change: Change; choose: (id: string | null) => void };
const Problems = ({ items }: { items: Issue[] }) => (items.length ? <ul className="note bad-edge lm-problems">{items.map((i, n) => <li key={`${i.code} ${n}`}>{i.text}</li>)}</ul> : null);
const nameIn = (plan: Workflow) => (id: string) => plan.nodes.find((n) => n.id === id)?.name ?? `a step that does not exist (${id})`;
const Ports = ({ items, none }: { items: Port[]; none: string }) => (items.length ? <ul>{items.map((p) => <li key={p.name}><code>{p.name}: {p.type}</code></li>)}</ul> : <span className="muted">{none}</span>);

/** Everything about one step, for reading. */
export function NodeFacts({ node: n, plan, issues }: { node: FlowNode; plan: Workflow; issues: Issue[] }) {
  const name = nameIn(plan);
  return <><Problems items={issues.filter((i) => i.node_ids.includes(n.id))} /><dl className="kv"><dt>Takes</dt><dd><Ports items={n.inputs} none="Nothing" /></dd><dt>Gives</dt><dd><Ports items={n.outputs} none="Nothing" /></dd>
    {n.type === 'tool' ? <><dt>Tool</dt><dd>{n.tool ? <code>{n.tool}</code> : 'Not chosen'}</dd></> : null}{n.type === 'handoff' ? <><dt>Sends to</dt><dd>{n.destination ? agentName(n.destination) : 'Not chosen'}</dd></> : null}
    {asks(n) ? <><dt>Calls</dt><dd>{n.max_calls ? `At most ${n.max_calls}` : 'No limit'}</dd></> : null}{asks(n) || n.timeout_s !== null ? <><dt>Time limit</dt><dd>{n.timeout_s === null ? 'None' : `${integer(n.timeout_s)} s`}</dd></> : null}{asks(n) || n.retries ? <><dt>Tries again</dt><dd>{n.retries ? `At most ${plural(n.retries, 'time')}` : 'No'}</dd></> : null}
    <dt>Before</dt><dd>{[...new Set(plan.edges.filter((e) => e.to.node === n.id).map((e) => name(e.from.node)))].join(', ') || 'Nothing'}</dd><dt>After</dt><dd>{[...new Set(plan.edges.filter((e) => e.from.node === n.id).map((e) => name(e.to.node)))].join(', ') || 'Nothing'}</dd></dl></>;
}
export function PlanPanel({ plan, own, issues, checked, most, change, choose }: Props & { checked: 'yes' | 'running' | 'failed'; most: number | null }) {
  const [limit, setLimit] = useState(String(plan.max_calls)); const n = whole(limit);
  const over = most !== null && most > plan.max_calls;
  return (
    <>
      <section className="stack"><h2>{issues.length ? plural(issues.length, 'problem') : checked === 'yes' ? 'No problems found' : checked === 'running' ? 'Checking the plan' : 'The plan could not be checked'}</h2>
        {issues.length ? <ul className="lm-issues">{issues.map((i, k) => { const at = i.edge_ids[0] ?? i.node_ids[0]; return <li key={`${i.code} ${k}`}><span>{i.text}</span>{at ? <button type="button" className="link" aria-label={`Show where: ${i.text}`} onClick={() => choose(at)}>Show where</button> : null}</li>; })}</ul> : checked === 'yes' ? <p className="muted">Every step is connected, has the limits it needs and leads to a stop.</p> : null}</section>
      <section className="stack tight"><h2>Calls</h2><p className={over ? 'bad' : ''}>{most === null ? 'The most calls are still unknown' : `At most ${plural(most, 'call')}, and the limit is ${plan.max_calls}`}</p><p className="muted">Every branch and every retry counts, because a plan does not say which one runs.</p></section>
      {own ? <section className="stack"><h2>About this plan</h2><Line label="Title" value={plan.title} onChange={(title) => change({ title })} /><Field label="Purpose"><textarea className="input" rows={2} value={plan.purpose} onChange={(e) => change({ purpose: e.target.value })} /></Field><Line label="Limit of calls" bad={n === undefined || n > 1000} hint={n === undefined || n > 1000 ? 'A whole number up to 1,000' : undefined} value={limit} onChange={(v) => { setLimit(v); const x = whole(v); if (x !== undefined && x <= 1000) change({ max_calls: x }); }} /></section> : null}
      <p className="muted">Choose a step or a connection to see its details.</p>
    </>
  );
}
export function EdgePanel({ edge: e, plan, own, issues, change, choose }: Props & { edge: FlowEdge }) {
  const name = nameIn(plan);
  const from = plan.nodes.find((n) => n.id === e.from.node)?.outputs.find((p) => p.name === e.from.port); const to = plan.nodes.find((n) => n.id === e.to.node)?.inputs.find((p) => p.name === e.to.port);
  return (
    <>
      <div className="row spread lm-side-head"><h2>{name(e.from.node)} to {name(e.to.node)}</h2><IconButton small label="Close the details" onClick={() => choose(null)}><X /></IconButton></div>
      <Problems items={issues.filter((i) => i.edge_ids.includes(e.id))} />
      <dl className="kv"><dt>Gives</dt><dd><code>{e.from.port}: {from?.type ?? 'unknown'}</code></dd><dt>Takes</dt><dd><code>{e.to.port}: {to?.type ?? 'unknown'}</code></dd></dl>
      <p className="muted">These are the exact types. No example is shown, because Atlas keeps no content of a run here.</p>
      <div className="row wrap"><Button small onClick={() => choose(e.from.node)}>Open {name(e.from.node)}</Button><Button small onClick={() => choose(e.to.node)}>Open {name(e.to.node)}</Button></div>
      {own ? <div><Button small variant="danger" onClick={() => { change({ edges: plan.edges.filter((x) => x.id !== e.id) }); choose(null); }}><Trash2 />Remove the connection</Button></div> : null}
    </>
  );
}
export function NodePanel({ node: n, plan, m, own, issues, change, choose }: Props & { node: FlowNode; m: Manifest }) {
  const put = (patch: Partial<FlowNode>) => change({ nodes: plan.nodes.map((x) => (x.id === n.id ? { ...n, ...patch } : x)) });
  const head = <div className="row spread lm-side-head"><h2>{n.name || 'No name'}</h2><IconButton small label="Close the details" onClick={() => choose(null)}><X /></IconButton></div>;
  if (!own) return <>{head}<p className="muted">{TYPE[n.type]}</p><NodeFacts node={n} plan={plan} issues={issues} /></>;
  const rename = (side: 'inputs' | 'outputs', i: number, next: Port) => { const old = n[side][i]!.name; const end = side === 'inputs' ? 'to' : 'from'; change({ nodes: plan.nodes.map((x) => (x.id === n.id ? { ...n, [side]: n[side].map((p, k) => (k === i ? next : p)) } : x)), edges: plan.edges.map((e) => (e[end].node === n.id && e[end].port === old ? { ...e, [end]: { node: n.id, port: next.name } } : e)) }); };
  const type = (t: NodeType) => put({ type: t, tool: t === 'tool' ? n.tool : null, destination: t === 'handoff' ? n.destination : null, ...(t === 'model' || t === 'tool' ? { max_calls: n.max_calls || 1, timeout_s: n.timeout_s ?? 60 } : { max_calls: 0, timeout_s: null, retries: 0 }), ...(t === 'start' ? { inputs: [] } : {}), ...(t === 'stop' ? { outputs: [] } : {}) });
  const tool = m.tools.some((t) => t.name === n.tool); const sends = m.sends_to.some((a) => a === n.destination);
  return (
    <>
      {head}<Problems items={issues.filter((i) => i.node_ids.includes(n.id))} />
      <div className="lm-pair lm-named"><Line label="Name" value={n.name} onChange={(name) => put({ name })} /><Field label="Type"><select className="input" value={n.type} onChange={(e) => type(e.target.value as NodeType)}>{Object.entries(TYPE).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select></Field></div>
      {n.type === 'tool' ? <Field label="Tool" hint="Only tools that the code of this agent has"><select className="input" value={n.tool ?? ''} onChange={(e) => put({ tool: e.target.value || null })}><option value="">Choose a tool</option>{n.tool && !tool ? <option value={n.tool}>{n.tool}, does not exist</option> : null}{m.tools.map((t) => <option key={t.name} value={t.name}>{t.name}</option>)}</select></Field> : null}
      {n.type === 'handoff' ? <Field label="Sends to" hint={m.sends_to.length ? 'Where the code of this agent offers to send' : 'The code of this agent offers no destination'}><select className="input" value={n.destination ?? ''} onChange={(e) => put({ destination: (e.target.value || null) as FlowNode['destination'] })}><option value="">Choose an agent</option>{n.destination && !sends ? <option value={n.destination}>{agentName(n.destination)}, not offered</option> : null}{m.sends_to.map((a) => <option key={a} value={a}>{agentName(a)}</option>)}</select></Field> : null}
      {asks(n) ? <div className="lm-three"><Count label="Calls" max={100} value={n.max_calls} save={(max_calls) => put({ max_calls: max_calls ?? 0 })} /><Count label="Seconds" max={3600} min={1} empty value={n.timeout_s} save={(timeout_s) => put({ timeout_s })} /><Count label="Retries" max={5} value={n.retries} save={(retries) => put({ retries: retries ?? 0 })} /></div> : null}
      {n.type === 'start' ? null : <PortList label="Takes" items={n.inputs} rename={(i, p) => rename('inputs', i, p)} add={(p) => put({ inputs: [...n.inputs, p] })} remove={(i) => change({ nodes: plan.nodes.map((x) => (x.id === n.id ? { ...n, inputs: n.inputs.filter((_, k) => k !== i) } : x)), edges: plan.edges.filter((e) => !(e.to.node === n.id && e.to.port === n.inputs[i]!.name)) })} />}
      {n.type === 'stop' ? null : <PortList label="Gives" items={n.outputs} rename={(i, p) => rename('outputs', i, p)} add={(p) => put({ outputs: [...n.outputs, p] })} remove={(i) => change({ nodes: plan.nodes.map((x) => (x.id === n.id ? { ...n, outputs: n.outputs.filter((_, k) => k !== i) } : x)), edges: plan.edges.filter((e) => !(e.from.node === n.id && e.from.port === n.outputs[i]!.name)) })} />}
      <Connections n={n} plan={plan} change={change} choose={choose} />
      <div><Button small variant="danger" onClick={() => { change({ nodes: plan.nodes.filter((x) => x.id !== n.id), edges: plan.edges.filter((e) => e.from.node !== n.id && e.to.node !== n.id) }); choose(null); }}><Trash2 />Remove the step</Button></div>
    </>
  );
}
function Count({ label, value, max, min = 0, empty, save }: { label: string; value: number | null; max: number; min?: number; empty?: boolean; save: (n: number | null) => void }) {
  const [text, setText] = useState(value === null ? '' : String(value));
  const ok = (t: string) => { const n = whole(t); return n !== undefined && n >= min && n <= max; }; const bad = !(ok(text) || (empty && !text.trim()));
  return <Line label={label} bad={bad} hint={bad ? `${min} to ${integer(max)}` : undefined} value={text} onChange={(t) => { setText(t); if (ok(t)) save(whole(t)!); else if (empty && !t.trim()) save(null); }} />;
}
function PortList({ label, items, rename, add, remove }: { label: string; items: Port[]; rename: (i: number, p: Port) => void; add: (p: Port) => void; remove: (i: number) => void }) {
  let n = items.length + 1; while (items.some((p) => p.name === `value${n}`)) n += 1;
  return <fieldset className="stack tight"><legend className="lm-legend">{label}</legend>{items.map((p, i) => <div key={i} className="lm-port"><input className="input" aria-label={`${label}, name ${i + 1}`} value={p.name} onChange={(e) => { const name = e.target.value; if (!items.some((x, k) => k !== i && x.name === name)) rename(i, { ...p, name }); }} /><input className="input" aria-label={`${label}, type ${i + 1}`} value={p.type} onChange={(e) => rename(i, { ...p, type: e.target.value })} /><IconButton small label={`Remove ${p.name}`} onClick={() => remove(i)}><X /></IconButton></div>)}<div><Button small variant="plain" onClick={() => add({ name: `value${n}`, type: 'Text' })}><Plus />Value</Button></div></fieldset>;
}
function Connections({ n, plan, change, choose }: { n: FlowNode; plan: Workflow; change: Change; choose: (id: string) => void }) {
  const [to, setTo] = useState('');
  const name = nameIn(plan);
  const mine = plan.edges.filter((e) => e.from.node === n.id || e.to.node === n.id);
  // Only ends of the same type, so that a wrong connection is not offered.
  const ends = n.outputs.flatMap((o) => plan.nodes.filter((x) => x.id !== n.id).flatMap((x) => x.inputs.filter((i) => i.type === o.type && !plan.edges.some((e) => e.from.node === n.id && e.from.port === o.name && e.to.node === x.id && e.to.port === i.name)).map((i) => ({ key: JSON.stringify([o.name, x.id, i.name]), label: `${o.name} to ${x.name}, ${i.name}`, from: { node: n.id, port: o.name }, to: { node: x.id, port: i.name } }))));
  const pick = ends.find((e) => e.key === to);
  const connect = () => { let k = plan.edges.length + 1; while (plan.edges.some((e) => e.id === `link-${k}`)) k += 1; change({ edges: [...plan.edges, { id: `link-${k}`, from: pick!.from, to: pick!.to }] }); setTo(''); };
  return <section className="stack tight"><h3>Connections</h3>{mine.length ? <ul>{mine.map((e) => <li key={e.id}><button type="button" className="link" onClick={() => choose(e.id)}>{e.from.node === n.id ? 'To' : 'From'} {name(e.from.node === n.id ? e.to.node : e.from.node)}</button></li>)}</ul> : <p className="muted">Not connected yet</p>}
    {n.type === 'stop' ? null : <div className="row"><select className="input" aria-label="Connect" value={to} onChange={(e) => setTo(e.target.value)}><option value="">{ends.length ? 'Choose a connection' : 'No step takes this type'}</option>{ends.map((e) => <option key={e.key} value={e.key}>{e.label}</option>)}</select><Button small why={!pick && (ends.length ? 'Choose a connection first' : 'No other step takes a value of this type')} onClick={connect}>Connect</Button></div>}</section>;
}
