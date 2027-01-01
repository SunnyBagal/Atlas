import { Lock } from 'lucide-react';
import { ApiError } from '@/api/client';
import { helm, type Plan, type PlanBlock, type Slot } from '@/api/chief';
import { plural } from '@/ui/format';
import { Button, InlineError, Loading, Overlay } from '@/ui/kit';
import { clock, clockOf, dayLong, length, useAct, useNow, useZone, zoned } from './shared';
import { fromThen, givenTime, nothingFits, StillTime } from './still-time';

type Mark = 'added' | 'removed' | 'moved' | 'kept' | 'same';
const WORDS: Record<Mark, string> = { added: 'New', removed: 'Removed', moved: 'Moved', kept: 'Kept, locked', same: '' };
// 15 minutes, the shortest usual block, must still hold a line of text. chief.css draws the hour lines at the same distance.
const HOUR = 72;

/** What can be done with a proposal. */
function useProposal(date: string, current: Plan | null, proposed: Plan | null, onClose: () => void) {
  // Proposing again keeps the time the owner gave from now on.
  const given = givenTime(proposed)?.minutes;
  const propose = useAct(() => (given ? helm.proposeFromNow(date, given) : helm.propose(date)), { quiet: true });
  const accept = useAct((id: string) => helm.acceptPlan(id), { quiet: true, done: 'Plan accepted', after: onClose });
  const discard = useAct((id: string) => helm.discardPlan(id), { quiet: true, done: current ? 'The current plan stays as it is' : 'Proposal discarded', after: onClose });
  const stale = accept.error instanceof ApiError && accept.error.code === 'plan_stale';
  const again = () => { accept.reset(); propose.mutate(undefined); };
  const busy = accept.isPending || discard.isPending || propose.isPending;
  return { propose, accept, discard, stale, again, busy };
}
const nothing = () => {};
const unmarked = (): Mark => 'same';
/** A proposal for a day without a plan has nothing to compare with, so it is the page itself. */
export function ProposedDay({ plan, note }: { plan: Plan; note: string | null }) {
  const now = useNow();
  const tz = useZone();
  const { accept, discard, propose, stale, again, busy } = useProposal(plan.date, null, plan, nothing);
  const n = plan.top_outcomes.length;
  return (
    <section className="hm-first-plan panel" aria-labelledby="hm-first-plan">
      <div className="hm-first-text">
        <div><p className="muted">{note ?? 'Proposed, not in force yet'}</p><h2 id="hm-first-plan">{n ? `${length(plan.scheduled_minutes)} for ${n === 1 ? 'one outcome' : plural(n, 'outcome')}` : givenTime(plan) ? `Nothing fits into ${length(givenTime(plan)!.minutes)}` : 'Nothing fits into this day'}</h2></div>
        {n ? <ol className="hm-chosen">{plan.top_outcomes.map((o) => <li key={o.task_id}><strong>{o.title}</strong>{o.finish_condition ? <span>Done when: {o.finish_condition}</span> : null}<span className="muted">{o.why.replace(/\.$/, '')}.</span></li>)}</ol> : null}
        <Reasons plan={plan} />
        {!n && givenTime(plan) ? <StillTime date={plan.date} now={now.minutes} /> : null}
        <InlineError error={propose.error ?? (stale ? null : accept.error) ?? discard.error} />
        {stale ? <div className="note warn-edge stack tight" role="alert"><p>Tasks or commitments changed after this was proposed, so it was not accepted.</p><div><Button small onClick={again}>Propose again</Button></div></div> : null}
        <div className="row wrap">{n ? <Button variant="primary" className="lg" onClick={() => accept.mutate(plan.id)} why={stale ? 'This proposal is out of date. Propose again.' : busy && 'Working'}>Accept this plan</Button> : null}<Button className="lg" onClick={() => discard.mutate(plan.id)} why={busy && 'Working'}>Discard</Button></div>
        <p className="muted">It counts only after you accept it. Every block can be moved later, and no calendar outside Atlas is changed.</p>
      </div>
      {!plan.blocks.length ? null : plan.blocks.some((b) => b.start_at) ? <div><Axis before={null} after={plan} markBefore={unmarked} markAfter={unmarked} tz={tz} />{plan.blocks.some((b) => !b.start_at) ? <RoughColumn title="Without a start time" plan={{ ...plan, blocks: plan.blocks.filter((b) => !b.start_at) }} mark={unmarked} /> : null}</div> : <RoughColumn title="The order, without start times" plan={plan} mark={unmarked} />}
    </section>
  );
}

/** Compares a proposal with the plan in force. Nothing changes until it is accepted. */
export function Replan({ open, onClose, current, proposed, date, full }: { /** Working time today is over: a plan needs time from now on. */ full: boolean; open: boolean; onClose: () => void; current: Plan | null; proposed: Plan | null; date: string }) {
  const { accept, discard, propose, stale, again, busy } = useProposal(date, current, proposed, onClose);
  const now = useNow();
  const short = nothingFits(proposed, useZone());
  return (
    <Overlay kind="center wide" title={current ? `Replan ${dayLong(date)}` : `Plan ${dayLong(date)}`} open={open} onClose={onClose}>
      <div className="stack loose">
        {propose.isPending ? <Loading lines={5} label="Working out a plan" /> : proposed ? <Comparison before={proposed.diff && current?.id === proposed.diff.base_plan_id ? current : null} after={proposed} />
          : full ? <p>No working time is left today. Say how long you still have, and Atlas plans from now on. {current ? 'Your current plan stays in force until you accept the new one.' : 'It counts only after you accept it.'}</p>
          : <p>Atlas reads your open tasks, commitments and available time, and proposes a plan. {current ? 'Your current plan stays in force until you accept the new one.' : 'It counts only after you accept it.'}</p>}
        <InlineError error={propose.error ?? (stale ? null : accept.error) ?? discard.error} />
        {stale ? <div className="note warn-edge stack tight" role="alert"><p>Tasks or commitments changed after this was proposed, so it was not accepted. {current ? 'Your current plan is still in force.' : ''}</p><div><Button small onClick={again}>Propose again</Button></div></div> : null}
        {full && !propose.isPending && (!proposed || short) ? <StillTime date={date} now={now.minutes} /> : null}
        <div className="row wrap hm-foot">
          {proposed ? <>{short ? null : <Button variant="primary" onClick={() => accept.mutate(proposed.id)} why={stale ? 'This proposal is out of date. Propose again.' : busy && 'Working'}>Accept this plan</Button>}<Button onClick={() => discard.mutate(proposed.id)} why={busy && 'Working'}>{current ? 'Keep the current plan' : 'Discard'}</Button></>
            : full ? null : <Button variant="primary" onClick={() => propose.mutate(undefined)} why={busy && 'Working'}>Propose a plan</Button>}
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
  // Time given in the evening: what the day held before is over, so only the new part is drawn.
  const given = givenTime(after);
  const find = (id: string) => after.blocks.find((b) => b.id === id);
  return (
    <div className="hm-compare" data-first={!before || given !== null}>
      {given && nothingFits(after, tz) ? <p className="hm-verdict">No open task fits into {length(given.minutes)}. "Left for later" says what each one needs.</p>
        : given ? <p className="hm-verdict">{length(given.minutes)} from {clock(given.begin)}</p>
        : diff ? <p className="hm-verdict">{same ? 'Nothing would change.' : [diff.added.length ? `${diff.added.length} new` : '', diff.moved.length ? `${diff.moved.length} moved` : '', diff.removed.length ? `${diff.removed.length} removed` : ''].filter(Boolean).join(', ')}{diff.kept_locked.length ? <span className="muted">{same ? ' ' : ', '}{plural(diff.kept_locked.length, 'locked block')} kept exactly</span> : null}</p> : null}
      {given ? <Axis before={null} after={{ ...after, blocks: fromThen(after.blocks, given, tz) }} markBefore={unmarked} markAfter={markAfter} tz={tz} />
        : after.rough || before?.rough ? <div className={before ? 'hm-both' : ''}>{before ? <RoughColumn title="Now" plan={before} mark={markBefore} /> : null}<RoughColumn title={before ? 'Proposed' : 'Rough order, no times'} plan={after} mark={markAfter} /></div>
        : <Axis before={before} after={after} markBefore={markBefore} markAfter={markAfter} tz={tz} />}
      <div className="hm-notes">
        {!before && after.top_outcomes.length ? <section><h3>Why these</h3><ul className="hm-plain">{after.top_outcomes.map((o) => <li key={o.task_id}><strong>{o.title}</strong><span className="muted">{o.why.replace(/\.$/, '')}.</span></li>)}</ul></section> : null}
        {diff && !same ? <section><h3>What changes</h3><ul className="hm-changes">
          {diff.added.map((d) => { const b = find(d.block_id); return <li key={d.block_id}><b className="good">New</b><span>{d.title}{b ? <span className="muted"> {slot(b)}</span> : null}</span></li>; })}
          {diff.moved.map((d) => <li key={d.block_id}><b>Moved</b><span>{d.title} <span className="muted">{change(d)}</span></span></li>)}
          {diff.removed.map((d) => <li key={d.block_id}><b className="bad">Removed</b><span>{d.title}</span></li>)}
          {diff.kept_locked.map((d) => <li key={d.block_id}><b className="muted">Kept</b><span>{d.title}</span></li>)}
        </ul></section> : null}
        <Reasons plan={after} />
      </div>
    </div>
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
      <li key={b.id} className={`hm-mini ${b.kind} ${m} ${b.minutes < 20 ? 'slim' : ''}`} style={{ top: y(start) + 1, height: Math.max(16, (b.minutes / 60) * HOUR - 2) }}>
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
