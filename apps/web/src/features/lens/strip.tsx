import { type CSSProperties, type ReactNode, useLayoutEffect, useRef, useState } from 'react';
import type { Comparison, Transition } from '@/api/types';
import { percent } from '@/ui/format';
import { TRANSITIONS } from './shared';

const CELL_LIMIT = 160;
const GAP = 10;
/** Room for "32 Both passed" on one line where the strip is wide enough. */
const labelWidth = (width: number, groups: number) => Math.max(64, Math.min(98, width / groups - GAP));
/** The widest cell that is the same in every group and still leaves each label room. */
export function cellWidth(width: number, counts: number[]): number {
  const label = labelWidth(width, counts.length);
  const free = width - GAP * (counts.length - 1);
  let low = 0;
  let high = 18;
  for (let i = 0; i < 20; i += 1) {
    const w = (low + high) / 2;
    if (counts.reduce((sum, n) => sum + Math.max(label, n * w), 0) <= free) low = w; else high = w;
  }
  return low;
}
type Props = { comparison: Comparison; selected: string | null; onSelect: (id: Transition | null) => void; /** Shown directly under the pass counts. */ below?: ReactNode };
/**
 * The primary metric and its cases in one figure. Each column of cells is one case: A above, B below.
 * Selecting a group filters the case table.
 */
export function PairStrip({ comparison: c, selected, onSelect, below }: Props) {
  const cells = c.eligible <= CELL_LIMIT;
  const box = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(720);
  useLayoutEffect(() => {
    const observer = new ResizeObserver(([entry]) => setWidth(entry!.contentRect.width));
    observer.observe(box.current!);
    return () => observer.disconnect();
  }, []);
  const cell = cellWidth(width, TRANSITIONS.map((t) => c.counts[t.id]));
  const label = labelWidth(width, TRANSITIONS.length);
  const side = (key: 'a' | 'b') => {
    const v = c.variants[key];
    return <div className="strip-side"><b>{key.toUpperCase()}</b><span className="strip-count"><strong>{v.passes}</strong> of {v.eligible} passed</span><span className="muted">{percent(v.pass_rate)}</span></div>;
  };
  return (
    <div className="strip" role="group" aria-label="Paired results. Choose a group to filter the cases.">
      <div className="strip-sides">{side('a')}{side('b')}</div>
      {below}
      <div className="strip-groups" ref={box} style={{ '--w': `${cell}px` } as CSSProperties}>
        {TRANSITIONS.map((t) => {
          const n = c.counts[t.id];
          return (
            <button type="button" key={t.id} className={`strip-group ${t.id}`} aria-pressed={selected === t.id} disabled={!n && selected !== t.id}
              style={{ width: Math.max(label, n * cell) }} onClick={() => onSelect(selected === t.id ? null : t.id)}>
              <span className="cells" aria-hidden>{n ? Array.from({ length: cells ? n : 1 }, (_, i) => <span key={i}><i className={t.a} /><i className={t.b} /></span>) : null}</span>
              <span className="strip-label"><b>{n}</b> {t.label}</span>
            </button>
          );
        })}
      </div>
    </div>
  );
}
