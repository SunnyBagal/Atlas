import { Check, Lock } from 'lucide-react';
import type { CSSProperties } from 'react';
import { Link } from 'react-router';
import type { Plan, PlanBlock } from '@/api/chief';
import { clock, length, zoned } from '@/features/chief/shared';
import { layLanes } from '@/features/chief/timeline';

type Props = { plan: Plan; now: { date: string; minutes: number }; tz: string; done: Set<string>; hidden: Set<string> };
/** One accepted day, hour by hour. On a phone the same blocks stand below each other. */
export function DayLine({ plan, now, tz, done, hidden }: Props) {
  const timed = plan.blocks.filter((b) => b.start_at).map((block) => ({ block, start: zoned(block.start_at!, tz).minutes }));
  if (!timed.length) return <ol className="dl-rough">{plan.blocks.map((b) => <li key={b.id}><Name block={b} done={done} hidden={hidden} /><span className="muted">{length(b.minutes)}, no start time</span></li>)}</ol>;
  const here = now.date === plan.date ? now.minutes : null;
  let first = Math.min(...timed.map((t) => t.start));
  let last = Math.max(...timed.map((t) => t.start + t.block.minutes));
  // The present belongs in the picture, so it is clear what has passed.
  if (here !== null) { first = Math.min(first, here); last = Math.max(last, Math.min(1440, here + 10)); }
  first = Math.floor(first / 60) * 60;
  last = Math.min(1440, Math.ceil(last / 60) * 60);
  const x = (m: number) => `${((m - first) / (last - first)) * 100}%`;
  const hours = Array.from({ length: (last - first) / 60 + 1 }, (_, i) => first + i * 60);
  const every = hours.length > 15 ? 3 : hours.length > 10 ? 2 : 1;
  const loose = plan.blocks.filter((b) => !b.start_at);
  const shown = here !== null && here >= first && here <= last;
  return (
    <div className="dl">
      <div className="dl-hours" aria-hidden>{hours.map((m, i) => (i % every || (here !== null && Math.abs(m - here) / (last - first) < 0.045) ? null : <span key={m} style={{ left: x(m) }}>{clock(m)}</span>))}</div>
      <div className="dl-track">
        {hours.slice(1, -1).map((m) => <i key={m} className="dl-tick" style={{ left: x(m) }} aria-hidden />)}
        <ol>{layLanes(timed).map(({ block: b, start, lane, lanes }) => {
          const finished = b.task_id !== null && done.has(b.task_id);
          const time = `${clock(start)} to ${clock(start + b.minutes)}`;
          const style = { '--x': x(start), '--w': `${(b.minutes / (last - first)) * 100}%`, '--y': `${(lane / lanes) * 100}%`, '--h': `${100 / lanes}%` } as CSSProperties;
          const body = <><Name block={b} done={done} hidden={hidden} /><span className="dl-time">{time}</span></>;
          return <li key={b.id} title={`${b.task_id && hidden.has(b.task_id) ? 'Private task' : b.title}, ${time}`} className={`dl-block ${b.kind} ${finished ? 'is-done' : ''} ${here !== null && !finished && b.kind === 'task' && start + b.minutes <= here ? 'is-missed' : ''} ${here !== null && !finished && start <= here && here < start + b.minutes ? 'is-now' : ''}`} style={style}>{b.task_id ? <Link to={`/helm/today?task=${b.task_id}`}>{body}</Link> : <div>{body}</div>}</li>;
        })}</ol>
        {shown ? <span className="dl-now" style={{ left: x(here) }} aria-hidden><b>{clock(here)}</b></span> : null}
      </div>
      {loose.length ? <ol className="dl-rough">{loose.map((b) => <li key={b.id}><Name block={b} done={done} hidden={hidden} /><span className="muted">{length(b.minutes)}, no start time</span></li>)}</ol> : null}
    </div>
  );
}
function Name({ block: b, done, hidden }: { block: PlanBlock; done: Set<string>; hidden: Set<string> }) {
  const secret = b.task_id !== null && hidden.has(b.task_id);
  return <span className="dl-name">{b.task_id && done.has(b.task_id) ? <Check aria-label="Done" /> : secret ? <Lock aria-hidden /> : null}{secret ? 'Private task' : b.title}</span>;
}
