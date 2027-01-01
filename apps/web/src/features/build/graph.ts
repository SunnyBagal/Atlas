import { useQueryClient } from '@tanstack/react-query';
import { useEffect, useRef, useState } from 'react';
import { type Architecture, type ArchEdge, type ArchNode, build, buildQ, type Trust } from '@/api/build';
import { plural } from '@/ui/format';
import { toast } from '@/ui/kit';

// The page is divided by who controls a part, so a trust boundary is a line you can see. Moving a part over it changes its side.
export const NODE = { w: 172, h: 68 };
export const WIDTH = 860;
export const ZONES: { trust: Trust; name: string; from: number; to: number }[] = [{ trust: 'owner', name: 'Your device', from: 0, to: 206 }, { trust: 'app', name: 'Your app', from: 206, to: 620 }, { trust: 'outside', name: 'Outside your control', from: 620, to: WIDTH }];
const PAD = 16; const TOP = 48; const STEP = 8;
export const zone = (trust: Trust) => ZONES.find((z) => z.trust === trust)!;
export const clampX = (x: number, trust: Trust) => { const z = zone(trust); return Math.min(Math.max(x, z.from + PAD), z.to - NODE.w - PAD); };
/** Where a part is drawn: always on its own side, whatever the stored numbers say. */
export const place = (n: ArchNode): ArchNode => ({ ...n, x: clampX(n.x, n.trust), y: Math.max(TOP, n.y) });
/** A part let go at this spot belongs to the side its middle is on. */
export function drop(n: ArchNode, x: number, y: number): ArchNode {
  const middle = x + NODE.w / 2;
  const trust = (ZONES.find((z) => middle < z.to) ?? ZONES[2]!).trust;
  return { ...n, trust, x: Math.round(clampX(x, trust) / STEP) * STEP, y: Math.max(TOP, Math.round(y / STEP) * STEP) };
}
/** One press of an arrow key. At the edge of a side the next press goes over the boundary. */
export function step(n: ArchNode, dx: number, dy: number): ArchNode {
  const at = place(n);
  const x = clampX(at.x + dx, n.trust);
  const next = dx && x === at.x ? ZONES[ZONES.findIndex((z) => z.trust === n.trust) + Math.sign(dx)] : undefined;
  return next ? { ...at, trust: next.trust, x: dx > 0 ? next.from + PAD : next.to - NODE.w - PAD } : { ...at, x, y: Math.max(TOP, at.y + dy) };
}
export const freeSpot = (nodes: ArchNode[], trust: Trust) => ({ x: zone(trust).from + PAD, y: Math.max(TOP - 40, ...nodes.filter((n) => n.trust === trust).map((n) => place(n).y)) + NODE.h + 28 });
/** A straight line from border to border. A second edge between the same parts moves aside. */
export function line(a: ArchNode, b: ArchNode, shift = 0) {
  const ca = { x: a.x + NODE.w / 2, y: a.y + NODE.h / 2 }; const cb = { x: b.x + NODE.w / 2, y: b.y + NODE.h / 2 };
  const dx = cb.x - ca.x; const dy = cb.y - ca.y; const size = Math.hypot(dx, dy) || 1;
  const t = Math.min(0.5, Math.min(dx ? (NODE.w / 2 + 5) / Math.abs(dx) : Infinity, dy ? (NODE.h / 2 + 5) / Math.abs(dy) : Infinity));
  const ox = (-dy / size) * shift; const oy = (dx / size) * shift;
  return { x1: ca.x + dx * t + ox, y1: ca.y + dy * t + oy, x2: cb.x - dx * t + ox, y2: cb.y - dy * t + oy };
}

export type Graph = { nodes: ArchNode[]; edges: ArchEdge[] };
/** Edits show at once and are saved one after the other. A burst of key presses is one save and one undo. */
export function useGraph(product: string, saved: Architecture) {
  const client = useQueryClient();
  const [draft, setDraft] = useState<Graph | null>(null);
  const [past, setPast] = useState<Graph[]>([]);
  const [error, setError] = useState<unknown>(null);
  const box = useRef<{ version: number; next: Graph | null; busy: boolean; timer: ReturnType<typeof setTimeout> | null; burst: string | null; failed: boolean }>({ version: 0, next: null, busy: false, timer: null, burst: null, failed: false });
  // The page gets the saved diagram a moment after the save. Until then, work on from what was saved.
  const [own, setOwn] = useState<Architecture | null>(null);
  const graph: Graph = draft ?? (own && own.version > saved.version ? own : saved);
  const flush = async () => {
    const b = box.current;
    if (b.timer) clearTimeout(b.timer);
    Object.assign(b, { timer: null, burst: null });
    if (b.busy || !b.next || b.failed) return;
    b.busy = true;
    try {
      while (b.next) {
        const body: Graph = b.next;
        b.next = null;
        const out = await build.saveArchitecture(product, { version: b.version, nodes: body.nodes, edges: body.edges });
        b.version = out.version;
        setOwn(out);
        client.setQueryData(buildQ.architecture(product).queryKey, out);
        if (out.unlinked_tasks?.length) toast(`${plural(out.unlinked_tasks.length, 'task')} lost the link to this part`);
      }
      setDraft(null);
      void client.invalidateQueries({ queryKey: ['build', 'work'] });
      void client.invalidateQueries({ queryKey: ['build', 'item'] });
    } catch (e) { b.failed = true; setError(e); } finally { b.busy = false; }
  };
  const change = (next: Graph, burst: string | null = null) => {
    const b = box.current;
    if (!b.busy && !b.next && !b.failed) b.version = Math.max(b.version, saved.version);
    if (!burst || b.burst !== burst) setPast((old) => [...old.slice(-29), { nodes: graph.nodes, edges: graph.edges }]);
    setDraft(next);
    b.next = next; b.burst = burst;
    if (b.timer) clearTimeout(b.timer);
    b.timer = setTimeout(() => void flush(), burst ? 600 : 0);
  };
  const latest = useRef(flush);
  useEffect(() => { latest.current = flush; });
  useEffect(() => () => void latest.current(), []);
  return {
    graph, change, error, saving: draft !== null && !error, canUndo: past.length > 0,
    undo: () => { const last = past.at(-1); if (!last) return; change(last); setPast(past.slice(0, -1)); },
    retry: () => { const b = box.current; b.failed = false; b.next = draft; setError(null); void flush(); },
    reload: async () => { const b = box.current; Object.assign(b, { next: null, failed: false, burst: null }); await client.invalidateQueries({ queryKey: buildQ.architecture(product).queryKey }); setDraft(null); setPast([]); setError(null); },
  };
}
