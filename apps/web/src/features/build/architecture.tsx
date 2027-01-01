import { useQuery } from '@tanstack/react-query';
import { AppWindow, Clock3, Database, Globe, Plus, Server, Trash2, Undo2 } from 'lucide-react';
import { type PointerEvent, useEffect, useRef, useState } from 'react';
import { Link } from 'react-router';
import { type Architecture, type ArchEdge, type ArchNode, buildQ, type NodeKind, type Product, type Trust } from '@/api/build';
import { ApiError } from '@/api/client';
import { useHotkeys, useMedia, useParam } from '@/app/hooks';
import { FirstVisit } from '@/ui/first-visit';
import { Button, Changed, errorText, Field, IconButton, Loaded } from '@/ui/kit';
import { drop, freeSpot, type Graph, line, NODE, place, step, useGraph, WIDTH, ZONES, zone } from './graph';
import { Frame, WORK } from './shared';
import { Suggest } from './suggest';

const KIND: Record<NodeKind, string> = { client: 'Screen or client', service: 'Service', store: 'Store', external: 'External service', job: 'Background job' };
const ICON: Record<NodeKind, typeof Server> = { client: AppWindow, service: Server, store: Database, external: Globe, job: Clock3 };
const KEYS: Record<string, [number, number]> = { ArrowLeft: [-16, 0], ArrowRight: [16, 0], ArrowUp: [0, -16], ArrowDown: [0, 16] };

export default function ArchitecturePage() {
  return <Frame>{(p) => <Load product={p} />}</Frame>;
}
function Load({ product }: { product: Product }) {
  return <Loaded query={useQuery(buildQ.architecture(product.id))} lines={9}>{(a) => <Workbench product={product} saved={a} />}</Loaded>;
}
function Workbench({ product, saved }: { product: Product; saved: Architecture }) {
  const edit = useGraph(product.id, saved);
  const { graph, change } = edit;
  const [part, setPart] = useParam('part');
  const [said, say] = useState('');
  const node = graph.nodes.find((n) => n.id === part);
  const edge = graph.edges.find((e) => e.id === part);
  useHotkeys({ Escape: () => setPart(null) }, { enabled: Boolean(part) });
  const side = useRef<HTMLElement>(null);
  const below = useMedia('(max-width: 1100px)');
  // On a small screen the details stand below the diagram.
  useEffect(() => { if (part && below) side.current?.scrollIntoView?.({ block: 'start' }); }, [part, below]);
  const put = (next: ArchNode, burst: string | null = null) => {
    const old = graph.nodes.find((n) => n.id === next.id);
    if (old && old.trust !== next.trust) say(`${next.name} is now on the side "${zone(next.trust).name}"`);
    change({ nodes: graph.nodes.map((n) => (n.id === next.id ? next : n)), edges: graph.edges }, burst);
  };
  const add = () => { const id = crypto.randomUUID(); change({ ...graph, nodes: [...graph.nodes, { id, name: 'New part', kind: 'service', purpose: '', data_contract: '', trust: 'app', ...freeSpot(graph.nodes, 'app') }] }); setPart(id); };
  const conflict = edit.error instanceof ApiError && edit.error.code === 'version_conflict';
  if (!graph.nodes.length) return <div className="fd-none-yet"><FirstVisit title="Draw the parts and what flows between them" action={<><Button variant="primary" className="lg" onClick={add}>Add the first part</Button><Suggest product={product.id} part="architecture" label="Suggest a part" renderItem={(a) => <Proposed after={a} graph={graph} />} /></>} example={<ExampleDrawing />}
    steps={[{ title: 'Connect it', text: 'Say what each connection carries. That is the contract between two parts.' }, { title: 'See the boundary', text: 'The drawing is divided by who controls a part, and it warns when data crosses without a description.' }, { title: 'Link tasks', text: 'A part shows every task that touches it.' }]}>Start with what the person sees, then where its data is kept. Three parts are often enough.</FirstVisit></div>;
  return (
    <div className="fd-arch">
      <div className="fd-arch-main">
        <div className="page-head"><div><h1>Architecture</h1><p>Choose a part to see its data, its connections and its tasks. Drag it or use the arrow keys to move it.</p></div>
          <div className="row"><span className="muted" role="status">{edit.saving ? 'Saving' : ''}</span><IconButton label="Undo" why={!edit.canUndo && 'Nothing to undo'} onClick={edit.undo}><Undo2 /></IconButton><Button onClick={add}><Plus />Part</Button></div></div>
        {conflict ? <Changed reload={() => void edit.reload()} /> : edit.error ? <div className="note bad-edge row wrap spread" role="alert"><span className="grow">Not saved: {errorText(edit.error)}</span><Button small onClick={edit.retry}>Try again</Button><Button small variant="plain" onClick={() => void edit.reload()}>Drop my changes</Button></div> : null}
        {saved.warnings.length ? <ul className="note warn-edge fd-plain">{saved.warnings.map((w) => <li key={w}>{w}</li>)}</ul> : null}
        <Canvas graph={graph} part={part} select={setPart} put={put} />
        <p className="sr" role="status">{said}</p>
        <Suggest product={product.id} part="architecture" label="Suggest a part" renderItem={(a) => <Proposed after={a} graph={graph} />} />
      </div>
      {/* Without a chosen part this is only text, so the keyboard needs a way to scroll it. */}
      {/* oxlint-disable-next-line jsx-a11y/no-noninteractive-tabindex */}
      <aside ref={side} className="fd-side" tabIndex={node || edge ? undefined : 0} aria-label={node?.name ?? edge?.label ?? 'In words'}>
        {node ? <NodePanel key={node.id} node={node} graph={graph} product={product.id} change={change} put={put} select={setPart} /> : edge ? <EdgePanel key={edge.id} edge={edge} graph={graph} change={change} select={setPart} /> : <><h2>In words</h2>{saved.text ? <div className="fd-words">{saved.text.split(/\n{2,}/).map((t) => { const [first, ...rest] = t.split('\n'); return <p key={t}><strong>{first}</strong>{rest.length ? `\n${rest.join('\n')}` : ''}</p>; })}</div> : <p className="muted">The written version appears here.</p>}</>}
      </aside>
    </div>
  );
}
const examplePart = (name: string, kind: NodeKind, x: number, y: number) => { const Icon = ICON[kind]; return <span className={`fd-node ${kind}`} style={{ left: `${x}%`, top: y, width: '34%', height: 62 }}><strong className="clip"><Icon aria-hidden />{name}</strong><span className="muted clip">{KIND[kind]}</span></span>; };
function ExampleDrawing() {
  return <div className="fd-example-drawing"><div className="fd-zone" style={{ left: 0, width: '50%' }}><span>Your device</span></div><div className="fd-zone outside" style={{ left: '50%', right: 0 }}><span>Outside your control</span></div>
    <i className="fd-wire down" /><i className="fd-wire across" />{examplePart('Recipe page', 'client', 6, 48)}{examplePart('Recipe store', 'store', 6, 186)}{examplePart('Photo service', 'external', 62, 48)}<span className="fd-edge" style={{ left: '23%', top: 148 }}>saves and finds</span><span className="fd-edge" style={{ left: '51%', top: 79 }}>photo</span></div>;
}
function Proposed({ after, graph }: { after: Record<string, unknown>; graph: Graph }) {
  const n = after.node as Partial<ArchNode> | undefined;
  const e = after.edge as Partial<ArchEdge> | undefined;
  const name = (id?: string) => graph.nodes.find((x) => x.id === id)?.name ?? 'a part that is not accepted yet';
  return n ? <><strong>{n.name}</strong><p>{n.purpose}</p><p className="muted">{n.data_contract}</p></> : <><strong>{name(e?.from)} to {name(e?.to)}</strong><p>{[e?.label, e?.data].filter(Boolean).join(': ')}</p></>;
}
function Canvas({ graph, part, select, put }: { graph: Graph; part: string | null; select: (id: string | null) => void; put: (n: ArchNode, burst?: string | null) => void }) {
  const [drag, setDrag] = useState<{ id: string; x: number; y: number } | null>(null);
  const start = useRef<{ px: number; py: number; x: number; y: number; moved: boolean } | null>(null);
  // On a wide screen the drawing grows with its room. Stored positions stay the same.
  const frame = useRef<HTMLDivElement>(null);
  const [scale, setScale] = useState(1);
  useEffect(() => { const el = frame.current; if (!el || typeof ResizeObserver === 'undefined') return; const watch = new ResizeObserver(() => setScale(Math.min(1.3, Math.max(1, el.clientWidth / WIDTH)))); watch.observe(el); return () => watch.disconnect(); }, []);
  const nodes = graph.nodes.map((n) => (drag?.id === n.id ? { ...n, x: drag.x, y: drag.y } : place(n)));
  const height = Math.max(440, ...nodes.map((n) => n.y + NODE.h + 40));
  const at = (id: string) => nodes.find((n) => n.id === id);
  const near = new Set(graph.edges.flatMap((e) => (e.from === part || e.to === part || e.id === part ? [e.id, e.from, e.to] : [])));
  const move = (e: PointerEvent, n: ArchNode) => {
    const s = start.current;
    if (!s) return;
    const dx = (e.clientX - s.px) / scale; const dy = (e.clientY - s.py) / scale;
    if (!s.moved && Math.hypot(dx, dy) < 4) return;
    s.moved = true;
    setDrag({ id: n.id, x: Math.min(Math.max(s.x + dx, 0), WIDTH - NODE.w), y: Math.max(40, s.y + dy) });
  };
  const end = (n: ArchNode) => { if (start.current?.moved && drag) put(drop(n, drag.x, drag.y)); setDrag(null); };
  return (
    // oxlint-disable-next-line jsx-a11y/no-noninteractive-tabindex
    <div ref={frame} className="fd-canvas" tabIndex={0} role="region" aria-label="Diagram" style={{ height: height * scale + 2 }}>
      <div className="fd-sheet" style={{ minWidth: WIDTH, width: `${100 / scale}%`, height, transform: scale === 1 ? undefined : `scale(${scale})` }}>
        {ZONES.map((z) => <div key={z.trust} className={`fd-zone ${z.trust}`} style={z.to === WIDTH ? { left: z.from, right: 0 } : { left: z.from, width: z.to - z.from }}><span>{z.name}</span></div>)}
        <svg width={WIDTH} height={height} aria-hidden><defs><marker id="fd-arrow" viewBox="0 0 8 8" refX="7" refY="4" markerWidth="8" markerHeight="8" orient="auto-start-reverse"><path d="M0 0 8 4 0 8z" /></marker></defs>
          {graph.edges.map((e) => { const l = route(e, graph, at); return l ? <line key={e.id} {...l} data-near={near.has(e.id) || undefined} markerEnd="url(#fd-arrow)" markerStart={e.direction === 'both' ? 'url(#fd-arrow)' : undefined} /> : null; })}</svg>
        {graph.edges.map((e) => { const l = route(e, graph, at); const open = !e.data && at(e.from)?.trust !== at(e.to)?.trust; return l ? <button key={e.id} type="button" className="fd-edge" data-near={near.has(e.id) || undefined} aria-pressed={part === e.id} aria-label={`Connection from ${at(e.from)!.name} to ${at(e.to)!.name}: ${e.label || 'no label'}${open ? ', data not written down' : ''}`} style={{ left: (l.x1 + l.x2) / 2, top: (l.y1 + l.y2) / 2 }} onClick={() => select(part === e.id ? null : e.id)}>{open ? '? ' : ''}{e.label || 'connects'}</button> : null; })}
        {nodes.map((n) => { const stored = graph.nodes.find((x) => x.id === n.id)!; const Icon = ICON[n.kind]; return (
          <button key={n.id} type="button" className={`fd-node ${n.kind}`} style={{ left: n.x, top: n.y, width: NODE.w, height: NODE.h }} aria-pressed={part === n.id} aria-describedby="fd-keys" data-near={near.has(n.id) || undefined} data-drag={drag?.id === n.id || undefined}
            onPointerDown={(e) => { if (e.button) return; start.current = { px: e.clientX, py: e.clientY, x: n.x, y: n.y, moved: false }; if (e.pointerType === 'mouse') e.currentTarget.setPointerCapture?.(e.pointerId); }}
            onPointerMove={(e) => { if (e.pointerType !== 'touch') move(e, stored); }} onPointerUp={() => end(stored)} onPointerCancel={() => { start.current = null; setDrag(null); }}
            onClick={() => { const moved = start.current?.moved; start.current = null; if (!moved) select(part === n.id ? null : n.id); }}
            onKeyDown={(e) => { const d = KEYS[e.key]; if (d && !e.metaKey && !e.ctrlKey && !e.altKey) { e.preventDefault(); put(step(stored, ...d), `move ${n.id}`); } }}>
            <strong className="clip"><Icon aria-hidden />{n.name}</strong><span className="muted clip">{KIND[n.kind]}</span></button>); })}
      </div>
      <p id="fd-keys" className="sr">Arrow keys move this part. Enter shows its details.</p>
    </div>
  );
}
function route(e: ArchEdge, graph: Graph, at: (id: string) => ArchNode | undefined) {
  const a = at(e.from); const b = at(e.to);
  if (!a || !b) return null;
  const twins = graph.edges.filter((o) => (o.from === e.from && o.to === e.to) || (o.from === e.to && o.to === e.from));
  const shift = (twins.indexOf(e) - (twins.length - 1) / 2) * 30;
  return line(a, b, e.from < e.to ? shift : -shift);
}
/** Saves when you leave the field, so that one edit is one undo. */
function Words({ label, value, save, rows, placeholder, focus }: { label: string; value: string; save: (text: string) => void; rows?: number; placeholder?: string; focus?: boolean }) {
  const ref = useRef<HTMLInputElement & HTMLTextAreaElement>(null);
  useEffect(() => { if (focus) ref.current?.select(); }, [focus]);
  const done = () => { const text = ref.current!.value.trim(); if (text !== value) save(text); };
  return <Field label={label}>{rows ? <textarea key={value} ref={ref} className="input" rows={rows} placeholder={placeholder} defaultValue={value} onBlur={done} /> : <input key={value} ref={ref} className="input" placeholder={placeholder} defaultValue={value} onBlur={done} onKeyDown={(e) => { if (e.key === 'Enter') done(); }} />}</Field>;
}
type PanelProps = { graph: Graph; change: (next: Graph) => void; select: (id: string | null) => void };
function NodePanel({ node: n, graph, product, change, put, select }: PanelProps & { node: ArchNode; product: string; put: (n: ArchNode) => void }) {
  const work = useQuery(buildQ.work(product));
  const [to, setTo] = useState('');
  const name = (id: string) => graph.nodes.find((x) => x.id === id)?.name ?? 'Unknown';
  const mine = graph.edges.filter((e) => e.from === n.id || e.to === n.id);
  const tasks = work.data?.items.filter((w) => w.component_ids.includes(n.id));
  const connect = () => { const id = crypto.randomUUID(); change({ ...graph, edges: [...graph.edges, { id, from: n.id, to, label: '', data: '', direction: 'one' }] }); select(id); };
  return (
    <>
      <div className="row spread"><h2>{n.name}</h2><Button small variant="plain" onClick={() => select(null)}>Show in words</Button></div>
      <Words label="Data contract" rows={3} placeholder="What goes in and comes out" value={n.data_contract} save={(data_contract) => put({ ...n, data_contract })} />
      <section><h3>Connections</h3>{mine.length ? <ul className="fd-plain">{mine.map((e) => <li key={e.id}><button type="button" className="link" onClick={() => select(e.id)}>{e.direction === 'both' ? 'To and from' : e.from === n.id ? 'To' : 'From'} {name(e.from === n.id ? e.to : e.from)}</button><span className={e.data ? 'muted' : 'warn'}>{e.data || 'What it carries is not written down'}</span></li>)}</ul> : <p className="muted">Not connected yet</p>}
        {graph.nodes.length > 1 ? <div className="row fd-connect"><select className="input" aria-label="Connect to" value={to} onChange={(e) => setTo(e.target.value)}><option value="">Connect to</option>{graph.nodes.filter((x) => x.id !== n.id).map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}</select><Button small why={!to && 'Choose a part first'} onClick={connect}>Connect</Button></div> : null}</section>
      <section><h3>Tasks</h3>{work.error ? <p className="bad">The tasks did not load.</p> : !tasks ? <p className="muted">Loading</p> : tasks.length ? <ul className="fd-plain">{tasks.map((w) => <li key={w.id}><Link className="link" to={`/foundry/work/${w.id}`}>{w.title}</Link><span className="muted">{WORK[w.status]}</span></li>)}</ul> : <p className="muted">No task touches this part</p>}<Link className="btn plain sm" to={`/foundry/work?form=task&part=${n.id}`}><Plus />Task</Link></section>
      <section className="stack"><h3>About this part</h3><Words label="Name" focus={n.name === 'New part'} value={n.name} save={(text) => { if (text) put({ ...n, name: text }); }} /><Words label="Purpose" rows={2} value={n.purpose} save={(purpose) => put({ ...n, purpose })} />
        <div className="fd-pair"><Field label="Kind"><select className="input" value={n.kind} onChange={(e) => put({ ...n, kind: e.target.value as NodeKind })}>{Object.entries(KIND).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select></Field><Field label="Side"><select className="input" value={n.trust} onChange={(e) => { const trust = e.target.value as Trust; put({ ...n, trust, ...freeSpot(graph.nodes, trust) }); }}>{ZONES.map((z) => <option key={z.trust} value={z.trust}>{z.name}</option>)}</select></Field></div></section>
      <div><Button small variant="danger" onClick={() => { change({ nodes: graph.nodes.filter((x) => x.id !== n.id), edges: graph.edges.filter((e) => e.from !== n.id && e.to !== n.id) }); select(null); }}><Trash2 />Remove part</Button></div>
    </>
  );
}
function EdgePanel({ edge: e, graph, change, select }: PanelProps & { edge: ArchEdge }) {
  const put = (patch: Partial<ArchEdge>) => change({ ...graph, edges: graph.edges.map((x) => (x.id === e.id ? { ...e, ...patch } : x)) });
  const a = graph.nodes.find((n) => n.id === e.from); const b = graph.nodes.find((n) => n.id === e.to);
  return (
    <>
      <div className="row spread"><h2>{a?.name} to {b?.name}</h2><Button small variant="plain" onClick={() => select(null)}>Show in words</Button></div>
      {a && b && a.trust !== b.trust ? <p className={e.data ? 'muted' : 'note warn-edge'}>Goes from "{zone(a.trust).name}" to "{zone(b.trust).name}".{e.data ? '' : ' Write down what it carries.'}</p> : null}
      <Words label="What it carries" rows={2} placeholder="For example: title only, no names" value={e.data} save={(data) => put({ data })} /><Words label="Label" focus={!e.label} value={e.label} save={(label) => put({ label })} />
      <Field label="Direction"><select className="input" value={e.direction} onChange={(x) => put({ direction: x.target.value as ArchEdge['direction'] })}><option value="one">One way</option><option value="both">Both ways</option></select></Field>
      <div><Button small variant="danger" onClick={() => { change({ ...graph, edges: graph.edges.filter((x) => x.id !== e.id) }); select(null); }}><Trash2 />Remove connection</Button></div>
    </>
  );
}
