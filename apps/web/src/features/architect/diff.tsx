import { type ReactNode, useState } from 'react';
import type { DiffPart } from '@/api/architect';
import { plural } from '@/ui/format';

type Row = { kind: DiffPart['kind']; text: string };
type Block = { same: string[] } | { old: string[]; new: string[] };
const NEAR = 3;
const rowsOf = (p: DiffPart) => p.text.replace(/\n$/, '').split('\n');
/** Changed parts that touch belong together, so that the split view can put them side by side. */
export function blocks(parts: DiffPart[]): Block[] {
  const out: Block[] = [];
  for (const p of parts) {
    const last = out.at(-1);
    if (p.kind === 'same') out.push({ same: rowsOf(p) });
    else if (last && 'old' in last) last[p.kind].push(...rowsOf(p));
    else out.push({ old: [], new: [], [p.kind]: rowsOf(p) } as Block);
  }
  return out;
}
const SIGN = { same: '', old: '\u2212', new: '+' };
const SAY = { same: '', old: 'Removed: ', new: 'Added: ' };
const Text = ({ row }: { row: Row | undefined }) => <div className="lm-line" data-kind={row?.kind ?? 'none'}>{row ? <><span aria-hidden>{SIGN[row.kind]}</span><code>{SAY[row.kind] ? <span className="sr">{SAY[row.kind]}</span> : null}{row.text || '\u00a0'}</code></> : null}</div>;

export function PromptDiff({ parts, split }: { parts: DiffPart[]; split: boolean }) {
  const all = blocks(parts);
  if (!all.some((b) => 'old' in b)) return <p className="muted">The prompt is the same.</p>;
  const show = (rows: string[], key: string): ReactNode[] => rows.map((text, i) => { const row: Row = { kind: 'same', text }; return split ? <div className="lm-sides" key={`${key}-${i}`}><Text row={row} /><Text row={row} /></div> : <Text key={`${key}-${i}`} row={row} />; });
  return (
    // oxlint-disable-next-line jsx-a11y/no-noninteractive-tabindex
    <div className="lm-diff" data-split={split || undefined} role="region" aria-label="Changes in the prompt" tabIndex={0}>
      {split ? <div className="lm-sides lm-diff-head"><span>Before</span><span>After</span></div> : null}
      {all.map((b, n) => {
        if ('same' in b) return <Same key={n} rows={b.same} first={n === 0} last={n === all.length - 1} show={(rows, key) => show(rows, `${n}-${key}`)} />;
        if (split) return Array.from({ length: Math.max(b.old.length, b.new.length) }, (_, i) => <div className="lm-sides" key={`${n}-${i}`}><Text row={b.old[i] === undefined ? undefined : { kind: 'old', text: b.old[i] }} /><Text row={b.new[i] === undefined ? undefined : { kind: 'new', text: b.new[i] }} /></div>);
        return [...b.old.map((text): Row => ({ kind: 'old', text })), ...b.new.map((text): Row => ({ kind: 'new', text }))].map((row, i) => <Text key={`${n}-${i}`} row={row} />);
      })}
    </div>
  );
}
function Same({ rows, first, last, show }: { rows: string[]; first: boolean; last: boolean; show: (rows: string[], key: string) => ReactNode[] }) {
  const [open, setOpen] = useState(false);
  const before = first ? 0 : NEAR; const after = last ? 0 : NEAR; const hidden = rows.length - before - after;
  if (open || hidden < 2) return <>{show(rows, 'all')}</>;
  return <>{show(rows.slice(0, before), 'top')}<button type="button" className="lm-fold" onClick={() => setOpen(true)}>Show {plural(hidden, 'unchanged line')}</button>{show(rows.slice(rows.length - after), 'end')}</>;
}
