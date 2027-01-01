import { Link } from 'react-router';
import type { Milestone, WorkItem } from '@/api/build';
import { plural } from '@/ui/format';
import { Tip } from '@/ui/kit';
import { hours, isOpen } from './shared';

/** Tasks after the ones they wait for, so that a list reads in the order of the work. */
export function inOrder(items: WorkItem[]): WorkItem[] {
  const out: WorkItem[] = []; const seen = new Set<string>();
  const visit = (w: WorkItem) => { if (seen.has(w.id)) return; seen.add(w.id); for (const o of items) if (w.depends_on.includes(o.id)) visit(o); out.push(w); };
  for (const w of items.toSorted((a, b) => a.priority - b.priority)) visit(w);
  return out;
}
export const openHours = (items: WorkItem[]) => {
  const known = items.filter((w) => isOpen(w) && w.estimate);
  return { high: known.reduce((n, w) => n + w.estimate!.high_hours, 0), missing: items.filter((w) => isOpen(w) && !w.estimate).length };
};
/** What the open tasks need against what the owner has, in words. */
export function Fit({ milestone: m, work }: { milestone: Milestone; work: WorkItem[] }) {
  const { high, missing } = openHours(work);
  if (m.status === 'done' || m.status === 'dropped') return null;
  const have = m.hours_available === null ? 'your hours are not set' : `you have ${m.hours_available} h`;
  const need = missing ? (high ? `at least ${high} h` : 'an unknown time') : `up to ${high} h`;
  return <p className={m.fits === 'no' ? 'bad' : 'muted'}>{work.some(isOpen) ? <>Open tasks need {need}, {have}.{m.fits === 'no' ? ` That is ${m.gap_hours} h too much.` : ''}{missing ? ` ${plural(missing, 'task has', 'tasks have')} no estimate.` : ''}</> : 'No open tasks.'}</p>;
}
/** The open tasks of one slice as blocks, each as wide as its highest estimate, against the hours the owner has. Tasks without an estimate stand apart, because their width is unknown. */
export function SliceBar({ milestone: m, work, now }: { milestone: Milestone; work: WorkItem[]; /** The task that is next. */ now?: string }) {
  const open = inOrder(work.filter((w) => w.milestone_id === m.id)).filter(isOpen);
  const known = open.filter((w) => w.estimate);
  const unknown = open.filter((w) => !w.estimate);
  const { high } = openHours(open);
  const have = m.hours_available;
  const scale = Math.max(high, have ?? 0) || 1;
  const over = have !== null && high > have;
  const block = (w: WorkItem, size?: number, from = 0) => {
    const at = from + (size ?? 0);
    const out = over && size !== undefined ? (from >= have! ? 'all' : at > have! ? 'part' : undefined) : undefined;
    return <li key={w.id} data-out={out} data-name={out === 'part' ? ((have! - from) / size! >= 0.5 ? 'before' : 'after') : undefined} data-now={w.id === now || undefined} style={size === undefined ? undefined : { width: `${(size / scale) * 100}%`, '--cut': out === 'part' ? `${((have! - from) / size) * 100}%` : undefined } as React.CSSProperties}>
      <Tip text={`${w.title}, ${hours(w.estimate)}`}><Link to={`/foundry/work/${w.id}`}><span className="sb-name">{w.title}</span><span className="sb-hours">{w.estimate ? `${w.estimate.high_hours} h` : 'no estimate'}</span></Link></Tip></li>;
  };
  return (
    <div className="sb">
      {have === null ? null : <div className="sb-scale" aria-hidden><span style={{ left: `${(have / scale) * 100}%` }} data-end={have / scale > 0.8 || undefined}>{have} h you have</span></div>}
      <div className="sb-track">
        {known.length || !unknown.length ? <div className="sb-known"><ol aria-label="Open tasks, as wide as their hours">{known.map((w, i) => block(w, w.estimate!.high_hours, known.slice(0, i).reduce((sum, x) => sum + x.estimate!.high_hours, 0)))}</ol>{have === null ? null : <i className="sb-line" style={{ left: `${(have / scale) * 100}%` }} aria-hidden />}</div> : null}
        {unknown.length ? <ol className="sb-unknown" aria-label="Open tasks without an estimate">{unknown.map((w) => block(w))}</ol> : null}
      </div>
    </div>
  );
}
/** Hours without tasks: one field for each hour. */
export function EmptyHours({ count }: { count: number }) {
  return <div className="sb-cells" aria-hidden>{Array.from({ length: Math.min(60, Math.max(1, Math.round(count))) }, (_, i) => <i key={i} />)}</div>;
}
/** One field for each point that has to be proven. The words beside it say the same. */
export function Strip({ states }: { states: ('open' | 'passed' | 'failed' | 'ok' | 'not_ok')[] }) {
  return <div className="fd-strip" aria-hidden>{states.map((s, i) => <i key={i} data-state={s === 'ok' ? 'passed' : s === 'not_ok' ? 'failed' : s} />)}</div>;
}
