import { type PointerEvent, useRef, useState } from 'react';
import type { FlowNode, Issue, Workflow } from '@/api/architect';
import { plural } from '@/ui/format';
import { extent, NODE, routes, type Spot, type Spots } from './layout';
import { TYPE } from './panels';

const KEYS: Record<string, [number, number]> = { ArrowLeft: [-16, 0], ArrowRight: [16, 0], ArrowUp: [0, -16], ArrowDown: [0, 16] };
const STEP = 8;
const snap = (s: Spot): Spot => ({ x: Math.max(0, Math.round(s.x / STEP) * STEP), y: Math.max(0, Math.round(s.y / STEP) * STEP) });
export function Canvas({ plan, spots, issues, chosen, choose, move }: { plan: Workflow; spots: Spots; issues: Issue[]; chosen: string | null; choose: (id: string | null) => void; move: (id: string, to: Spot) => void }) {
  const [drag, setDrag] = useState<({ id: string } & Spot) | null>(null);
  const start = useRef<{ px: number; py: number; x: number; y: number; moved: boolean } | null>(null);
  const shown = drag ? { ...spots, [drag.id]: { x: drag.x, y: drag.y } } : spots;
  const lines = routes(plan.edges, shown);
  const size = extent(shown);
  const width = Math.max(size.width, ...lines.map((l) => l.label.x + 60));
  const bad = { nodes: new Set(issues.flatMap((i) => i.node_ids)), edges: new Set(issues.flatMap((i) => i.edge_ids)) };
  const near = new Set(plan.edges.flatMap((e) => (e.from.node === chosen || e.to.node === chosen || e.id === chosen ? [e.id, e.from.node, e.to.node] : [])));
  const name = (id: string) => plan.nodes.find((n) => n.id === id)?.name ?? id;
  const go = (e: PointerEvent, n: FlowNode) => { const s = start.current; if (!s) return; const [dx, dy] = [e.clientX - s.px, e.clientY - s.py]; if (!s.moved && Math.hypot(dx, dy) < 4) return; s.moved = true; setDrag({ id: n.id, x: Math.max(0, s.x + dx), y: Math.max(0, s.y + dy) }); };
  const mark = (edge: string) => (bad.edges.has(edge) ? 'bad' : near.has(edge) ? 'near' : undefined);
  return (
    // oxlint-disable-next-line jsx-a11y/no-noninteractive-tabindex
    <div className="lm-canvas" tabIndex={0} role="region" aria-label="Diagram">
      <div className="lm-sheet" style={{ width, height: size.height }}>
        <svg width={width} height={size.height} aria-hidden><defs><marker id="lm-arrow" viewBox="0 0 8 8" refX="7" refY="4" markerUnits="userSpaceOnUse" markerWidth="9" markerHeight="9" orient="auto"><path d="M0 0 8 4 0 8z" /></marker></defs>
          {lines.map((l) => <path key={l.id} d={l.path} data-mark={mark(l.id)} markerEnd="url(#lm-arrow)" />)}</svg>
        {lines.map((l) => { const e = plan.edges.find((x) => x.id === l.id)!; const type = plan.nodes.find((n) => n.id === e.from.node)?.outputs.find((p) => p.name === e.from.port)?.type ?? 'unknown'; return <button key={l.id} type="button" className="lm-edge" data-mark={mark(l.id)} aria-pressed={chosen === l.id} aria-label={`${type}, from ${name(e.from.node)} to ${name(e.to.node)}${bad.edges.has(l.id) ? ', has a problem' : ''}`} style={{ left: l.label.x, top: l.label.y }} onClick={() => choose(chosen === l.id ? null : l.id)}>{type}</button>; })}
        {plan.nodes.map((n, i) => { const s = shown[n.id]; return s ? (
          <button key={`${n.id} ${i}`} type="button" className="lm-node" data-type={n.type} style={{ left: s.x, top: s.y, width: NODE.w, height: NODE.h }} aria-pressed={chosen === n.id} aria-describedby="lm-keys" data-mark={bad.nodes.has(n.id) ? 'bad' : near.has(n.id) ? 'near' : undefined} data-drag={drag?.id === n.id || undefined}
            onPointerDown={(e) => { if (e.button) return; start.current = { px: e.clientX, py: e.clientY, ...s, moved: false }; if (e.pointerType === 'mouse') e.currentTarget.setPointerCapture?.(e.pointerId); }}
            onPointerMove={(e) => { if (e.pointerType !== 'touch') go(e, n); }} onPointerUp={() => { if (start.current?.moved && drag) move(n.id, snap(drag)); setDrag(null); }} onPointerCancel={() => { start.current = null; setDrag(null); }}
            onClick={() => { const moved = start.current?.moved; start.current = null; if (!moved) choose(chosen === n.id ? null : n.id); }}
            onKeyDown={(e) => { const d = KEYS[e.key]; if (d && !e.metaKey && !e.ctrlKey && !e.altKey) { e.preventDefault(); move(n.id, snap({ x: s.x + d[0], y: s.y + d[1] })); } }}>
            <strong>{n.name}</strong><span className="muted clip">{TYPE[n.type]}{n.max_calls && (n.type === 'model' || n.type === 'tool') ? `, up to ${plural(n.max_calls * (1 + n.retries), 'call')}` : ''}{bad.nodes.has(n.id) ? <span className="sr">, has a problem</span> : null}</span></button>) : null; })}
      </div>
      <p id="lm-keys" className="sr">Arrow keys move this step in this browser only. Enter shows its details.</p>
    </div>
  );
}
