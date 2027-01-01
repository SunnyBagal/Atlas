import type { FlowEdge, FlowNode } from '@/api/architect';

export const NODE = { w: 212, h: 66 };
const GAP = { x: 40, y: 76 }; const SIDE = 56; const TOP = 20; const LANE = 14;
export type Spot = { x: number; y: number };
export type Spots = Record<string, Spot>;
type Ends = Pick<FlowEdge, 'id' | 'from' | 'to'>;

/** Rows from top to bottom. A connection that leads back is left out of the order, so that a circle can be drawn too. */
export function layout(nodes: FlowNode[], edges: Ends[], order: string[] | null): { spots: Spots; sequence: string[] } {
  const ids = [...new Set(nodes.map((n) => n.id))]; const known = new Set(ids);
  const links = edges.filter((e) => known.has(e.from.node) && known.has(e.to.node));
  const next = Map.groupBy(links, (e) => e.from.node);
  const state = new Map<string, 'open' | 'done'>(); const back = new Set<string>();
  const visit = (id: string) => { state.set(id, 'open'); for (const e of next.get(id) ?? []) { const s = state.get(e.to.node); if (s === 'open') back.add(e.id); else if (!s) visit(e.to.node); } state.set(id, 'done'); };
  for (const id of [...nodes.filter((n) => n.type === 'start').map((n) => n.id), ...ids]) if (!state.has(id)) visit(id);
  // The same order as the check of the server: what is free, smallest id first.
  const waiting = new Map(ids.map((id) => [id, links.filter((e) => e.to.node === id && !back.has(e.id)).length])); const own: string[] = [];
  while (waiting.size) { const id = [...waiting].filter(([, n]) => !n).map(([x]) => x).toSorted()[0]!; waiting.delete(id); own.push(id); for (const e of next.get(id) ?? []) if (!back.has(e.id)) waiting.set(e.to.node, waiting.get(e.to.node)! - 1); }
  const sorted = order && order.length === ids.length && order.every((id) => known.has(id)) ? order : own;
  const row = new Map(ids.map((id) => [id, 0]));
  for (const id of sorted) for (const e of next.get(id) ?? []) if (!back.has(e.id)) row.set(e.to.node, Math.max(row.get(e.to.node)!, row.get(id)! + 1));
  const rows = [...Map.groupBy(sorted, (id) => row.get(id)!)].toSorted(([a], [b]) => a - b).map(([, list]) => list);
  const width = Math.max(0, ...rows.map((r) => r.length * (NODE.w + GAP.x) - GAP.x));
  const spots: Spots = {};
  const parents = (id: string) => { const xs = links.filter((e) => e.to.node === id && spots[e.from.node]).map((e) => spots[e.from.node]!.x); return xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : 0; };
  rows.forEach((list, y) => {
    const placed = list.map((id, i) => ({ id, i, at: parents(id) })).toSorted((a, b) => a.at - b.at || a.i - b.i);
    const left = SIDE + (width - (list.length * (NODE.w + GAP.x) - GAP.x)) / 2;
    placed.forEach(({ id }, i) => { spots[id] = { x: left + i * (NODE.w + GAP.x), y: TOP + y * (NODE.h + GAP.y) }; });
  });
  return { spots, sequence: sorted };
}
export const extent = (spots: Spots) => ({ width: Math.max(0, ...Object.values(spots).map((s) => s.x)) + NODE.w + SIDE + 24, height: Math.max(0, ...Object.values(spots).map((s) => s.y)) + NODE.h + TOP + 8 });

export type Route = { id: string; path: string; label: Spot };
/** Straight lines with right angles. A line that would cross a step, or that leads up, goes around the side. */
export function routes(edges: Ends[], spots: Spots): Route[] {
  const all = edges.filter((e) => spots[e.from.node] && spots[e.to.node]);
  const x = (id: string) => spots[id]!.x + NODE.w / 2;
  const shift = (list: Ends[], e: Ends) => (list.indexOf(e) - (list.length - 1) / 2) * Math.min(28, (NODE.w - 40) / Math.max(1, list.length - 1));
  const outs = Map.groupBy(all, (e) => e.from.node); const ins = Map.groupBy(all, (e) => e.to.node);
  for (const list of outs.values()) list.sort((a, b) => x(a.to.node) - x(b.to.node)); for (const list of ins.values()) list.sort((a, b) => x(a.from.node) - x(b.from.node));
  const boxes = Object.values(spots); const right = Math.max(0, ...boxes.map((b) => b.x)) + NODE.w; const left = Math.min(...boxes.map((b) => b.x), SIDE);
  let [down, up] = [0, 0];
  return all.map((e) => {
    const a = spots[e.from.node]!; const b = spots[e.to.node]!; const from = outs.get(e.from.node)!; const to = ins.get(e.to.node)!;
    const sx = x(e.from.node) + shift(from, e); const tx = x(e.to.node) + shift(to, e); const sy = a.y + NODE.h; const ty = b.y - 2; const mid = Math.round(ty - GAP.y / 2);
    const crossed = boxes.some((n) => n !== a && n !== b && sx > n.x - 6 && sx < n.x + NODE.w + 6 && n.y < mid && n.y + NODE.h > sy);
    if (ty - sy >= 24 && !crossed) {
      const turn = ty - sy < GAP.y ? Math.round((sy + ty) / 2) : mid;
      return { id: e.id, path: sx === tx ? `M${sx} ${sy}V${ty}` : `M${sx} ${sy}V${turn}H${tx}V${ty}`, label: sx === tx ? { x: sx, y: (sy + ty) / 2 } : from.length > 1 ? { x: tx, y: (turn + ty) / 2 } : { x: sx, y: (sy + turn) / 2 } };
    }
    const lane = ty > sy ? right + 18 + LANE * down++ : Math.max(4, left - 18 - LANE * up++);
    return { id: e.id, path: `M${sx} ${sy}V${sy + 16}H${lane}V${ty - 18}H${tx}V${ty}`, label: { x: lane, y: (sy + ty) / 2 } };
  });
}
