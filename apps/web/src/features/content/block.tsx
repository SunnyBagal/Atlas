import { Copy, GripVertical, ImageOff, ImagePlus, Trash2 } from 'lucide-react';
import { type DragEvent, type KeyboardEvent, type ReactNode, useEffect, useRef, useState } from 'react';
import type { Count, Draft, EditAction, Proposal, Unlisted } from '@/api/content';
import { Button, IconButton, InlineError, toast, toastError } from '@/ui/kit';
import { Counter } from './shared';
import { chosen, diff, fromPoints } from './text';
import type { Local } from './use-text';

export const ACTIONS: [EditAction, string, string][] = [['precise', 'Make more precise', 'Looking for a more precise wording'], ['evidence', 'Add evidence', 'Looking for evidence in the sources'], ['shorten', 'Shorten', 'Looking for a shorter wording']];
export const unlistedKey = (u: Unlisted) => `${u.block_id} ${u.start}`;
type Range = { start: number; end: number; name: string; id?: string };
/** Claims and flags inside the text. Ranges may overlap, so the text is cut at every edge. */
export function marksOf(d: Draft, block: Local, current: string | null, clean: boolean): Range[] {
  const claims = d.claims.filter((c) => c.block_id === block.id).flatMap((c): Range[] => {
    const start = block.text.indexOf(c.text);
    if (start < 0) return [];
    const range = { start, end: start + c.text.length, id: c.id };
    return [{ ...range, name: c.status === 'confirmed' || c.status === 'reworded' ? 'sure' : c.status === 'stale' || c.mismatch.length ? 'doubt' : 'open' }, ...(c.id === current ? [{ ...range, name: 'current' }] : [])];
  });
  const flags = clean ? d.flags.filter((f) => f.block_id === block.id && !f.resolved && f.start !== null && f.end !== null).map((f): Range => ({ start: fromPoints(block.text, f.start!), end: fromPoints(block.text, f.end!), name: f.blocking ? 'stop' : 'look', id: f.id })) : [];
  const unlisted = clean ? d.unlisted.filter((u) => u.block_id === block.id && unlistedKey(u) === current).map((u): Range => ({ start: fromPoints(block.text, u.start), end: fromPoints(block.text, u.end), name: 'current', id: unlistedKey(u) })) : [];
  return [...claims, ...flags, ...unlisted];
}
function painted(text: string, ranges: Range[]): ReactNode[] {
  const edges = [...new Set([0, text.length, ...ranges.flatMap((r) => [r.start, r.end])])].toSorted((a, b) => a - b);
  return edges.slice(0, -1).map((from, i) => {
    const on = ranges.filter((r) => r.start <= from && r.end >= edges[i + 1]!);
    const part = text.slice(from, edges[i + 1]);
    return on.length ? <span key={from} className={on.map((r) => `m-${r.name}`).join(' ')} data-mark={on.find((r) => r.id)?.id}>{part}</span> : part;
  });
}

type Props = {
  draft: Draft; block: Local; index: number; total: number; count: Count; locked: boolean; clean: boolean; current: string | null; copyable: boolean;
  proposal: Proposal | null; asking: EditAction | null; editError: unknown; deciding: boolean;
  onText: (text: string) => void; onAlt: (alt: string | null) => void; onSplit: (at: number) => void; onJoin: () => void; onMove: (by: number) => void; onRemove: () => void;
  onAsk: (action: EditAction, start: number, end: number) => void; onDecide: (decision: 'accept' | 'reject') => void; onDismiss: () => void; onUndo: (() => void) | null;
  drag: { onDragStart: (e: DragEvent) => void; onDragEnd: () => void };
};
export function BlockEditor(p: Props) {
  const { block, index, total, proposal } = p;
  const area = useRef<HTMLTextAreaElement>(null);
  const [caret, setCaret] = useState<[number, number]>([0, 0]);
  const [active, setActive] = useState(false);
  const target = chosen(block.text, ...caret);
  const selected = caret[0] !== caret[1];
  const waiting = p.asking !== null && !proposal;
  const noun = total > 1 || p.draft.format === 'thread' ? `Post ${index + 1}` : 'Text';
  const keys = (e: KeyboardEvent<HTMLTextAreaElement>) => {
    const { selectionStart: from, selectionEnd: to } = e.currentTarget;
    const command = e.metaKey || e.ctrlKey;
    if (p.draft.format === 'thread' && command && e.key === 'Enter') { e.preventDefault(); p.onSplit(from); }
    else if (e.key === 'Backspace' && from === 0 && to === 0 && index > 0 && !command) { e.preventDefault(); p.onJoin(); }
    else if (command && !e.shiftKey && e.key.toLowerCase() === 'z' && p.onUndo) { e.preventDefault(); p.onUndo(); }
  };
  const ask = (action: EditAction) => { if (target) p.onAsk(action, target.start, target.end); };
  const ranges = [...marksOf(p.draft, block, p.current, p.clean), ...(target && active ? [{ ...target, name: 'target' }] : []), ...(waiting && target ? [{ ...target, name: 'busy' }] : [])];
  return (
    <div className="sg-block" data-key={block.key} data-active={active || undefined}
      onFocus={() => setActive(true)} onBlur={(e) => { if (!e.currentTarget.contains(e.relatedTarget)) setActive(false); }}>
      {total > 1 ? (
        <button type="button" className="sg-handle" data-handle={block.key} draggable={!p.locked} disabled={p.locked} aria-label={`Move post ${index + 1} of ${total}. Use the up and down arrow keys, or drag.`} {...p.drag}
          onKeyDown={(e) => { const by = { ArrowUp: -1, ArrowDown: 1 }[e.key]; if (by) { e.preventDefault(); p.onMove(by); } }}><span aria-hidden>{index + 1}</span><GripVertical aria-hidden /></button>
      ) : null}
      {proposal ? <InPlace key={proposal.id} proposal={proposal} text={block.text} noun={noun} busy={p.deciding} error={p.editError} onDecide={p.onDecide} onDismiss={p.onDismiss} /> : (
        <>
          <div className="sg-write">
            {/* The same text lies under the field, so marks can sit behind the words. */}
            <div className="sg-back" aria-hidden>{painted(block.text, ranges)}{'\u200B'}</div>
            <textarea ref={area} data-text={block.key} aria-label={noun} placeholder={index ? 'The next post' : 'Start with the one thing that surprised you'} spellCheck value={block.text} readOnly={p.locked || waiting} onKeyDown={keys}
              onChange={(e) => { setCaret([e.target.selectionStart, e.target.selectionEnd]); p.onText(e.target.value); }} onSelect={(e) => setCaret([e.currentTarget.selectionStart, e.currentTarget.selectionEnd])} />
          </div>
          {block.alt_text !== null ? <label className="sg-alt"><span>Image description</span><input className="input" value={block.alt_text} readOnly={p.locked} placeholder="What the image shows, for people who cannot see it" onChange={(e) => p.onAlt(e.target.value)} />
            {p.locked ? null : <IconButton small label="This post has no image" onClick={() => p.onAlt(null)}><ImageOff /></IconButton>}</label> : null}
          <div className="sg-foot">
            {waiting ? <span className="row muted" role="status">{ACTIONS.find(([id]) => id === p.asking)![2]}<Button small variant="plain" onClick={p.onDismiss}>Stop waiting</Button></span>
              : p.locked ? null : <div className="sg-actions" role="group" aria-label={selected ? 'Change the selected words' : 'Change this sentence'}>
                {ACTIONS.map(([id, label]) => <Button key={id} small variant="plain" why={!target ? 'Write a sentence first' : p.asking && 'Another change is waiting'} tip={selected ? 'Works on the selected words' : 'Works on the sentence at the cursor'} onClick={() => ask(id)}>{label}</Button>)}
              </div>}
            <span className="row sg-right">{p.locked || waiting ? null : <>{block.alt_text === null ? <IconButton small label="This post has an image" onClick={() => p.onAlt('')}><ImagePlus /></IconButton> : null}{total > 1 ? <IconButton small label={`Delete post ${index + 1}`} onClick={p.onRemove}><Trash2 /></IconButton> : null}</>}{p.copyable && total > 1 ? <Button small onClick={() => void navigator.clipboard.writeText(block.text).then(() => toast(`Post ${index + 1} copied`), toastError)}><Copy />Copy post {index + 1}</Button> : null}<Counter count={p.count} /></span>
          </div>
          <InlineError error={p.editError} />
        </>)}
    </div>
  );
}
/** The suggestion where the old words stand. Nothing has changed yet. */
function InPlace({ proposal: p, text, noun, busy, error, onDecide, onDismiss }: { proposal: Proposal; text: string; noun: string; busy: boolean; error: unknown; onDecide: Props['onDecide']; onDismiss: () => void }) {
  const accept = useRef<HTMLButtonElement>(null);
  useEffect(() => { accept.current?.focus({ preventScroll: true }); }, []);
  const [start, end] = [fromPoints(text, p.start), fromPoints(text, p.end)];
  const nothing = p.before === p.after;
  return (
    // oxlint-disable-next-line jsx-a11y/no-noninteractive-element-interactions -- the same actions are on the buttons inside
    <div className="sg-proposal" role="group" aria-label={`Suggested change in ${noun.toLowerCase()}`} onKeyDown={(e) => { if (busy || e.metaKey || e.ctrlKey || e.altKey) return; const k = e.key.toLowerCase(); if (k === 'a' && !nothing) { e.preventDefault(); onDecide('accept'); } else if (k === 'r' || k === 'escape') { e.preventDefault(); onDecide('reject'); } }}>
      <p className="sg-diff">{text.slice(0, start)}<span className="sg-changed">{diff(p.before, p.after).map((x, i) => (x.kind === 'old' ? <del key={i}>{x.text}</del> : x.kind === 'new' ? <ins key={i}>{x.text}</ins> : <span key={i}>{x.text}</span>))}</span>{text.slice(end)}</p>
      {p.new_claims.length ? <div className="note warn-edge"><p>Accept it only if this is true:</p><ul>{p.new_claims.map((c) => <li key={c}>{c}</li>)}</ul></div> : null}
      <InlineError error={error} />
      <div className="sg-foot"><div className="row wrap">
        {error ? <Button small ref={accept} onClick={onDismiss}>Close the suggestion</Button> : <><Button small ref={accept} variant="primary" why={nothing ? 'The model found nothing to change' : busy && 'Saving'} onClick={() => onDecide('accept')}>Accept <kbd>A</kbd></Button><Button small why={busy && 'Saving'} onClick={() => onDecide('reject')}>Keep mine <kbd>R</kbd></Button></>}
      </div><span className="muted">{nothing ? 'Nothing to change. ' : ''}{p.is_mock ? 'From the mock model' : 'Suggested by a model'}</span></div>
    </div>
  );
}
