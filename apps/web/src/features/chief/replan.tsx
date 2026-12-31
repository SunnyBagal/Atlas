import { Lock } from 'lucide-react';
import { ApiError } from '@/api/client';
import { helm, type Plan, type PlanBlock, type Slot } from '@/api/chief';
import { plural } from '@/ui/format';
import { Button, InlineError, Loading, Overlay } from '@/ui/kit';
import { clock, clockOf, dayLong, length, useAct, useZone, zoned } from './shared';

type Mark = 'added' | 'removed' | 'moved' | 'kept' | 'same';
const WORDS: Record<Mark, string> = { added: 'New', removed: 'Removed', moved: 'Moved', kept: 'Kept, locked', same: '' };
// 15 minutes, the shortest usual block, must still hold a line of text. chief.css draws the hour lines at the same distance.
const HOUR = 72;

/** Compares a proposal with the plan in force. Nothing changes until it is accepted. */
export function Replan({ open, onClose, current, proposed, date }: { open: boolean; onClose: () => void; current: Plan | null; proposed: Plan | null; date: string }) {
  const propose = useAct(() => helm.propose(date), { quiet: true });
  const accept = useAct((id: string) => helm.acceptPlan(id), { quiet: true, done: 'Plan accepted', after: onClose });
  const discard = useAct((id: string) => helm.discardPlan(id), { quiet: true, done: current ? 'The current plan stays as it is' : 'Proposal discarded', after: onClose });
  const stale = accept.error instanceof ApiError && accept.error.code === 'plan_stale';
  const again = () => { accept.reset(); propose.mutate(undefined); };
  const busy = accept.isPending || discard.isPending || propose.isPending;
  return (
    <Overlay kind="center wide" title={current ? `Replan ${dayLong(date)}` : `Plan ${dayLong(date)}`} open={open} onClose={onClose}>
      <div className="stack loose">
        {propose.isPending ? <Loading lines={5} label="Working out a plan" /> : proposed ? <Comparison before={proposed.diff && current?.id === proposed.diff.base_plan_id ? current : null} after={proposed} />
          : <p>Atlas reads your open tasks, commitments and available time, and proposes a plan. {current ? 'Your current plan stays in force until you accept the new one.' : 'It counts only after you accept it.'}</p>}
        <InlineError error={propose.error ?? (stale ? null : accept.error) ?? discard.error} />
        {stale ? <div className="note warn-edge stack tight" role="alert"><p>Tasks or commitments changed after this was proposed, so it was not accepted. {current ? 'Your current plan is still in force.' : ''}</p><div><Button small onClick={again}>Propose again</Button></div></div> : null}
        <div className="row wrap hm-foot">
          {proposed ? <><Button variant="primary" onClick={() => accept.mutate(proposed.id)} why={stale ? 'This proposal is out of date. Propose again.' : busy && 'Working'}>Accept this plan</Button><Button onClick={() => discard.mutate(proposed.id)} why={busy && 'Working'}>{current ? 'Keep the current plan' : 'Discard'}</Button></>
            : <Button variant="primary" onClick={() => propose.mutate(undefined)} why={busy && 'Working'}>Propose a plan</Button>}
          {proposed ? <span className="muted">Proposed, not in force yet. No calendar outside Atlas is changed.</span> : null}
        </div>
      </div>
    </Overlay>
  );
}

const twin = (list: PlanBlock[], b: PlanBlock) => list.find((o) => o.kind === b.kind && (b.task_id ? o.task_id === b.task_id : o.title === b.title && o.kind !== 'buffer' && o.kind !== 'break'));
const has = (list: { block_id: string }[] | undefined, b: PlanBlock) => Boolean(list?.some((x) => x.block_id === b.id));
function Comparison({ before, after }: { before: Plan | null; after: Plan }) {
  const tz = useZone();
  const diff = before ? after.diff : null;
  const markAfter = (b: PlanBlock): Mark => (has(diff?.added, b) ? 'added' : has(diff?.moved, b) ? 'moved' : has(diff?.kept_locked, b) ? 'kept' : 'same');
  const markBefore = (b: PlanBlock): Mark => (has(diff?.removed, b) ? 'removed' : 'same');
  const slot = (s: Slot) => `${s.start_at ? `${clockOf(s.start_at, tz)}, ` : ''}${length(s.minutes)}`;
  const change = ({ from, to }: { from: Slot; to: Slot }) => (from.minutes === to.minutes && from.start_at && to.start_at ? `${clockOf(from.start_at, tz)} → ${clockOf(to.start_at, tz)}` : `${slot(from)} → ${slot(to)}`);
  const same = diff && !diff.added.length && !diff.removed.length && !diff.moved.length;
  const find = (id: string) => after.blocks.find((b) => b.id === id);
  return (
    <>
      {diff ? <p className="hm-verdict">{same ? 'Nothing would change.' : [diff.added.length ? `${diff.added.length} new` : '', diff.moved.length ? `${diff.moved.length} moved` : '', diff.removed.length ? `${diff.removed.length} removed` : ''].filter(Boolean).join(', ')}{diff.kept_locked.length ? <span className="muted">{same ? ' ' : ', '}{plural(diff.kept_locked.length, 'locked block')} kept exactly</span> : null}</p> : null}
      {after.rough || before?.rough ? <div className={before ? 'hm-both' : ''}>{before ? <RoughColumn title="Now" plan={before} mark={markBefore} /> : null}<RoughColumn title={before ? 'Proposed' : 'Rough order, no times'} plan={after} mark={markAfter} /></div>
        : <Axis before={before} after={after} markBefore={markBefore} markAfter={markAfter} tz={tz} />}
      <div className="hm-notes">
        {diff && !same ? <section><h3>What changes</h3><ul className="hm-changes">
          {diff.added.map((d) => { const b = find(d.block_id); return <li key={d.block_id}><b className="good">New</b><span>{d.title}{b ? <span className="muted"> {slot(b)}</span> : null}</span></li>; })}
          {diff.moved.map((d) => <li key={d.block_id}><b>Moved</b><span>{d.title} <span className="muted">{change(d)}</span></span></li>)}
          {diff.removed.map((d) => <li key={d.block_id}><b className="bad">Removed</b><span>{d.title}</span></li>)}
          {diff.kept_locked.map((d) => <li key={d.block_id}><b className="muted">Kept</b><span>{d.title}</span></li>)}
        </ul></section> : null}
        <Reasons plan={after} />
      </div>
    </>
  );
}
export function Reasons({ plan }: { plan: Plan }) {
  return (
    <>
      {plan.overbooked_minutes ? <p className="note bad-edge">Overbooked by {length(plan.overbooked_minutes)}. Locked blocks and commitments alone need more time than the day has.</p> : null}
      {plan.conflicts.length ? <section><h3>Conflicts</h3><ul className="hm-plain">{plan.conflicts.map((c) => <li key={c.text}>{c.text}</li>)}</ul></section> : null}
      {plan.deferred.length ? <section><h3>Left for later</h3><ul className="hm-plain">{plan.deferred.map((d) => <li key={d.task_id}>{d.title}<span className="muted">{d.reason}</span></li>)}</ul></section> : null}
      {plan.assumptions.length ? <section><h3>Assumed</h3><ul className="hm-plain">{plan.assumptions.map((a) => <li key={a}>{a}</li>)}</ul></section> : null}
    </>
  );
}
/** Both plans on one time axis, with a line from each block to where it goes. */
function Axis({ before, after, markBefore, markAfter, tz }: { before: Plan | null; after: Plan; markBefore: (b: PlanBlock) => Mark; markAfter: (b: PlanBlock) => Mark; tz: string }) {
  const place = (p: Plan) => p.blocks.filter((b) => b.start_at).map((b) => ({ b, start: zoned(b.start_at!, tz).minutes }));
  const old = before ? place(before) : [];
  const next = place(after);
  const all = [...old, ...next];
  if (!all.length) return <p className="muted">There is nothing to schedule on this day.</p>;
  const first = Math.floor(Math.min(...all.map((x) => x.start)) / 60) * 60;
  const last = Math.ceil(Math.max(...all.map((x) => x.start + x.b.minutes)) / 60) * 60;
  const y = (m: number) => ((m - first) / 60) * HOUR;
  const height = y(last);
  const column = (items: typeof next, mark: (b: PlanBlock) => Mark) => (
    <ol className="hm-axis-col" style={{ height }}>{items.map(({ b, start }) => { const m = mark(b); return (
      <li key={b.id} className={`hm-mini ${b.kind} ${m}`} style={{ top: y(start) + 1, height: Math.max(16, (b.minutes / 60) * HOUR - 2) }}>
        <span className="clip">{b.locked && b.kind === 'task' ? <Lock size={12} aria-label="Locked" /> : null}{b.title}</span><span className="hm-mini-side">{WORDS[m] ? <b>{WORDS[m]}</b> : null}<span>{clock(start)}<span className="sr">, {length(b.minutes)}</span></span></span>
      </li>); })}</ol>
  );
  return (
    <div className="hm-axis" data-both={before !== null}>
      <span />{before ? <><h3>Now</h3><span /></> : null}<h3>{before ? 'Proposed' : 'Proposed day'}</h3>
      <div className="hm-axis-hours" style={{ height }} aria-hidden>{Array.from({ length: (last - first) / 60 + 1 }, (_, i) => first + i * 60).map((m) => <span key={m} style={{ top: y(m) }}>{clock(m)}</span>)}</div>
      {before ? <>{column(old, markBefore)}<svg className="hm-links" viewBox={`0 0 100 ${height}`} preserveAspectRatio="none" style={{ height }} aria-hidden>
        {next.map(({ b, start }) => { const from = old.find((o) => twin([o.b], b)); if (!from) return null; const a = y(from.start) + (from.b.minutes / 120) * HOUR, z = y(start) + (b.minutes / 120) * HOUR; return <path key={b.id} className={markAfter(b)} d={`M0 ${a} C 50 ${a}, 50 ${z}, 100 ${z}`} vectorEffect="non-scaling-stroke" />; })}</svg></> : null}
      {column(next, markAfter)}
    </div>
  );
}
function RoughColumn({ title, plan, mark }: { title: string; plan: Plan; mark: (b: PlanBlock) => Mark }) {
  return <section className="stack tight"><h3>{title}</h3><ol className="hm-plain">{plan.blocks.map((b) => { const m = mark(b); return <li key={b.id}>{b.title}<span className="muted">{length(b.minutes)}{WORDS[m] ? `, ${WORDS[m].toLowerCase()}` : ''}</span></li>; })}</ol></section>;
}
