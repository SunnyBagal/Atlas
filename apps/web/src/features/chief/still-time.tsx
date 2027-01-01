import { useNavigate } from 'react-router';
import { helm, type Plan, type PlanBlock } from '@/api/chief';
import { Button, InlineError } from '@/ui/kit';
import { length, useAct, zoned } from './shared';

type Given = { /** When it starts, in minutes of the day. */ begin: number; minutes: number };
/** The time a plan was given "from now on", or null for a usual plan. Only the planner's own sentence says so. */
export function givenTime(plan: Plan | null): Given | null {
  const found = plan?.assumptions.map((text) => /^Planned from (\d\d):(\d\d) with (\d+) minutes for work$/.exec(text)).find(Boolean);
  return found ? { begin: Number(found[1]) * 60 + Number(found[2]), minutes: Number(found[3]) } : null;
}
/** Blocks from that moment on. What the day already held is not part of the question. */
export const fromThen = (blocks: PlanBlock[], given: Given, tz: string) => blocks.filter((b) => b.start_at && zoned(b.start_at, tz).minutes + b.minutes > given.begin);
/** The owner gave time, and no open task is short enough for it. */
export function nothingFits(plan: Plan | null, tz: string): boolean {
  const given = givenTime(plan);
  return given !== null && !fromThen(plan!.blocks, given, tz).some((b) => b.kind === 'task');
}
/** Working time is over, but the owner can still give today some. */
export function StillTime({ date, now }: { date: string; /** Minutes of the day. */ now: number }) {
  const navigate = useNavigate();
  const propose = useAct((minutes: number) => helm.proposeFromNow(date, minutes), { quiet: true, after: () => void navigate('/helm/today?plan=1') });
  // The planner starts at the next full five minutes.
  const left = 1440 - Math.ceil(now / 5) * 5;
  return (
    <div className="hm-still">
      <div className="row wrap" role="group" aria-labelledby="hm-still"><span id="hm-still">I still have time today</span>
        {[30, 60, 120].map((m) => <Button key={m} small onClick={() => propose.mutate(m)} why={m > left ? `Only ${length(Math.max(0, left))} of today is left` : propose.isPending && 'Working out a plan'}>{length(m)}</Button>)}
      </div>
      <InlineError error={propose.error} />
    </div>
  );
}
