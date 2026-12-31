import { useQueryClient } from '@tanstack/react-query';
import { ArrowDown, ArrowUp, Check, GripVertical, Lock, LockOpen } from 'lucide-react';
import { type KeyboardEvent, type PointerEvent, useCallback, useEffect, useRef, useState } from 'react';
import { type BlockPatch, helm, type Plan, type PlanBlock } from '@/api/chief';
import { IconButton } from '@/ui/kit';
import { clock, clockOf, later, length, useNow, useZone, zoned } from './shared';

const STEP = 15;
const HOUR = 76;
const SAVE_AFTER = 500;

const apply = (blocks: PlanBlock[], patches: Map<string, BlockPatch>) => blocks
  .map((b, i) => { const { position = i, ...change } = patches.get(b.id) ?? { id: b.id }; return { block: { ...b, ...change }, position }; })
  .toSorted((a, b) => (a.block.start_at && b.block.start_at ? a.block.start_at.localeCompare(b.block.start_at) : a.position - b.position)).map((x) => x.block);

/**
 * Edits to a plan's blocks. They show at once and are saved together a moment later, one request at a time,
 * so holding an arrow key does not run into its own version conflicts.
 */
export function usePlanEdits(plan: Plan) {
  const client = useQueryClient();
  const [draft, setDraft] = useState<Map<string, BlockPatch>>(() => new Map());
  const [undo, setUndo] = useState<BlockPatch[] | null>(null);
  const [error, setError] = useState<unknown>(null);
  const [saving, setSaving] = useState(false);
  const live = useRef({ version: plan.version, seen: plan.version, queued: new Map<string, BlockPatch>(), busy: false, timer: 0 });
  useEffect(() => { live.current.seen = plan.version; }, [plan.version]);

  const flush = useCallback(async () => {
    const s = live.current;
    window.clearTimeout(s.timer);
    if (s.busy || !s.queued.size) return;
    s.busy = true;
    s.version = Math.max(s.version, s.seen);
    setSaving(true);
    const refresh = () => client.invalidateQueries({ queryKey: ['chief'] });
    /* oxlint-disable no-await-in-loop -- each request needs the version that the one before it returned */
    while (s.queued.size) {
      const blocks = [...s.queued.values()];
      s.queued = new Map();
      try {
        s.version = (await helm.savePlan(plan.id, { version: s.version, blocks })).version;
        // Edits made while this waits go round again. The draft covers the old copy until the new one is here.
        if (!s.queued.size) await refresh();
      } catch (e) {
        // What was built on the refused version goes. What is edited after the error shows is kept.
        s.queued = new Map();
        setDraft(new Map());
        setUndo(null);
        setError(e);
        const [latest] = await Promise.allSettled([helm.plan(plan.id), refresh()]);
        if (latest.status === 'fulfilled') s.version = latest.value.version;
      }
    }
    /* oxlint-enable no-await-in-loop */
    s.busy = false;
    setSaving(false);
    setDraft(new Map());
  }, [client, plan.id]);
  // Leaving the page saves what is still waiting.
  useEffect(() => () => { void flush(); }, [flush]);

  const send = (patches: BlockPatch[]) => {
    const merge = (old: Map<string, BlockPatch>) => { const next = new Map(old); for (const p of patches) next.set(p.id, { ...next.get(p.id), ...p }); return next; };
    const s = live.current;
    s.queued = merge(s.queued);
    setDraft(merge);
    setError(null);
    window.clearTimeout(s.timer);
    s.timer = window.setTimeout(() => void flush(), SAVE_AFTER);
  };
  const blocks = apply(plan.blocks, draft);
  const edit = (patches: BlockPatch[]) => {
    // A burst of key presses on one block is one step back.
    setUndo((old) => (old && draft.size && old.length === patches.length && old.every((o, i) => o.id === patches[i]!.id) ? old : patches.map((p) => { const b = blocks.find((x) => x.id === p.id)!; return { id: b.id, start_at: b.start_at, minutes: b.minutes, locked: b.locked, position: blocks.indexOf(b) }; })));
    send(patches);
  };
  return { blocks, edit, error, saving, undo: undo ? () => { send(undo); setUndo(null); } : null };
}

type Placed = { block: PlanBlock; start: number; lane: number; lanes: number };
/** Blocks that overlap share the width, so none hides another. */
export function layLanes(blocks: { block: PlanBlock; start: number }[]): Placed[] {
  const out: Placed[] = [];
  let group: Placed[] = [];
  let end = -1;
  const close = () => { const lanes = Math.max(0, ...group.map((p) => p.lane)) + 1; for (const p of group) p.lanes = lanes; out.push(...group); group = []; };
  for (const { block, start } of blocks.toSorted((a, b) => a.start - b.start)) {
    if (start >= end) { close(); end = -1; }
    const taken = new Set(group.filter((p) => p.start + p.block.minutes > start).map((p) => p.lane));
    let lane = 0;
    while (taken.has(lane)) lane += 1;
    group.push({ block, start, lane, lanes: 1 });
    end = Math.max(end, start + block.minutes);
  }
  close();
  return out;
}

type Props = { plan: Plan; blocks: PlanBlock[]; edit: (patches: BlockPatch[]) => void; done: Set<string>; selected: string | null; onSelect: (block: PlanBlock) => void };
export function Timeline({ plan, blocks, edit, done, selected, onSelect }: Props) {
  const tz = useZone();
  const now = useNow();
  const [said, setSaid] = useState('');
  const [drag, setDrag] = useState<{ id: string; from: number; by: number; size: boolean; moved: boolean } | null>(null);
  const dragged = useRef(false);
  const timed = blocks.filter((b) => b.start_at).map((block) => ({ block, start: zoned(block.start_at!, tz).minutes }));
  if (!timed.length) return <RoughList blocks={blocks} edit={edit} done={done} selected={selected} onSelect={onSelect} />;
  const first = Math.floor(Math.min(...timed.map((t) => t.start)) / 60) * 60;
  const last = Math.min(1440, Math.ceil(Math.max(...timed.map((t) => t.start + t.block.minutes)) / 60) * 60 + 60);
  const y = (minutes: number) => ((minutes - first) / 60) * HOUR;

  const change = (block: PlanBlock, start: number, by: number, size: boolean) => {
    if (size) {
      const minutes = Math.max(STEP, Math.min(1440 - start, block.minutes + by));
      if (minutes === block.minutes) return;
      edit([{ id: block.id, minutes }]);
      setSaid(`${block.title}: ${length(minutes)}`);
    } else {
      const next = Math.max(0, Math.min(1440 - block.minutes, start + by));
      if (next === start) return;
      edit([{ id: block.id, start_at: later(block.start_at!, next - start) }]);
      setSaid(`${block.title}: starts at ${clock(next)}`);
    }
  };
  const toggle = (block: PlanBlock) => { edit([{ id: block.id, locked: !block.locked }]); setSaid(`${block.title}: ${block.locked ? 'unlocked' : 'locked'}`); };
  const onKey = (block: PlanBlock, start: number) => (e: KeyboardEvent) => {
    const by = e.key === 'ArrowUp' ? -STEP : e.key === 'ArrowDown' ? STEP : 0;
    if (block.kind === 'commitment' || e.metaKey || e.ctrlKey || e.altKey) return;
    if (by) { e.preventDefault(); if (block.locked) setSaid(`${block.title} is locked. Press L to unlock it.`); else change(block, start, by, e.shiftKey); }
    else if (e.key.toLowerCase() === 'l' && block.kind === 'task') { e.preventDefault(); toggle(block); }
  };
  const begin = (block: PlanBlock, size: boolean) => (e: PointerEvent<HTMLElement>) => {
    // On touch only the handles drag, so a finger on a block still scrolls the page.
    if (e.button !== 0 || (e.pointerType === 'touch' && !(e.target as Element).closest('.hm-grip, .hm-size'))) return;
    e.stopPropagation();
    e.currentTarget.setPointerCapture(e.pointerId);
    dragged.current = false;
    setDrag({ id: block.id, from: e.clientY, by: 0, size, moved: false });
  };
  const move = (e: PointerEvent) => { if (drag) { const dy = e.clientY - drag.from; setDrag({ ...drag, by: Math.round((dy / HOUR) * 60 / STEP) * STEP, moved: drag.moved || Math.abs(dy) > 4 }); } };
  const drop = (block: PlanBlock, start: number) => () => { dragged.current = Boolean(drag?.moved); if (drag?.moved && drag.by) change(block, start, drag.by, drag.size); setDrag(null); };

  return (
    <div className="hm-timeline" style={{ height: y(last) + 8 }}>
      <p id="hm-keys" className="sr">Arrow up and down move a block by 15 minutes. With Shift they change its length. L locks it.</p>
      <span className="sr" role="status">{said}</span>
      {Array.from({ length: (last - first) / 60 + 1 }, (_, i) => first + i * 60).map((m) => <div key={m} className="hm-hour" style={{ top: y(m) }} aria-hidden><span>{clock(m)}</span></div>)}
      {now.date === plan.date && now.minutes >= first && now.minutes <= last ? <div className="hm-now" style={{ top: y(now.minutes) }} aria-hidden /> : null}
      <ol className="hm-blocks">{layLanes(timed).map(({ block, start, lane, lanes }) => {
        const mine = drag?.id === block.id && drag.moved ? drag : null;
        const at = start + (mine && !mine.size ? mine.by : 0);
        const minutes = Math.max(STEP, block.minutes + (mine?.size ? mine.by : 0));
        const isDone = block.task_id !== null && done.has(block.task_id);
        const movable = !block.locked && block.kind !== 'commitment';
        const time = `${clock(at)} to ${clock(at + minutes)}`;
        return (
          <li key={block.id} className={`hm-block ${block.kind} ${isDone ? 'is-done' : ''} ${mine ? 'dragging' : ''} ${minutes < 40 ? 'slim' : ''}`} data-selected={selected !== null && selected === block.task_id}
            style={{ top: y(at) + 1, height: Math.max(20, (minutes / 60) * HOUR - 2), left: `${(lane / lanes) * 100}%`, width: `calc(${100 / lanes}% - ${lane < lanes - 1 ? 3 : 0}px)` }}>
            <button type="button" className="hm-block-main" aria-describedby="hm-keys" onKeyDown={onKey(block, start)} onClick={() => { const wasDrag = dragged.current; dragged.current = false; if (!wasDrag && (block.kind === 'task' || block.kind === 'commitment')) onSelect(block); }}
              onPointerDown={movable ? begin(block, false) : undefined} onPointerMove={move} onPointerUp={drop(block, start)} onPointerCancel={() => setDrag(null)}>
              <span className={`hm-grip ${movable ? '' : 'off'}`} aria-hidden><GripVertical /></span>
              <span className="hm-block-title">{isDone ? <Check size={14} aria-label="Done" /> : null}{block.title}</span>
              <span className="hm-block-time">{time}{block.kind === 'commitment' ? ', commitment' : ''}{block.locked && block.kind === 'task' ? <span className="sr">, locked</span> : null}</span>
            </button>
            {block.kind === 'task' ? <IconButton small label={block.locked ? `Unlock ${block.title}` : `Lock ${block.title}`} aria-pressed={block.locked} onClick={() => toggle(block)}>{block.locked ? <Lock /> : <LockOpen />}</IconButton> : null}
            {movable ? <span className="hm-size" aria-hidden onPointerDown={begin(block, true)} onPointerMove={move} onPointerUp={drop(block, start)} onPointerCancel={() => setDrag(null)} /> : null}
          </li>
        );
      })}</ol>
    </div>
  );
}
/** A rough plan has an order and no times. */
function RoughList({ blocks, edit, done, selected, onSelect }: Omit<Props, 'plan'>) {
  const swap = (i: number, by: number) => { const other = blocks[i + by]; if (other) edit([{ id: blocks[i]!.id, position: i + by }, { id: other.id, position: i }]); };
  return (
    <ol className="hm-rough">{blocks.map((b, i) => (
      <li key={b.id} data-selected={selected !== null && selected === b.task_id}>
        <button type="button" className="hm-line-main" onClick={() => { if (b.task_id) onSelect(b); }}><span className="hm-block-title">{b.task_id && done.has(b.task_id) ? <Check size={14} aria-label="Done" /> : null}{b.title}</span><span className="muted">{length(b.minutes)}, no start time</span></button>
        <IconButton small label={`Move ${b.title} up`} why={i === 0 && 'Already first'} onClick={() => swap(i, -1)}><ArrowUp /></IconButton>
        <IconButton small label={`Move ${b.title} down`} why={i === blocks.length - 1 && 'Already last'} onClick={() => swap(i, 1)}><ArrowDown /></IconButton>
      </li>))}</ol>
  );
}
export const blockTime = (b: PlanBlock, tz: string) => (b.start_at ? clockOf(b.start_at, tz) : 'no start time');
