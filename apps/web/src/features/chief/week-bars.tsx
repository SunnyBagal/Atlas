import { type CSSProperties, type KeyboardEvent, type PointerEvent, useState } from 'react';
import { DAYS, type Weekday } from '@/api/chief';
import { plural } from '@/ui/format';
import { length, SyncedLength } from './shared';

export const DAY_NAMES: Record<Weekday, string> = { mon: 'Monday', tue: 'Tuesday', wed: 'Wednesday', thu: 'Thursday', fri: 'Friday', sat: 'Saturday', sun: 'Sunday' };
/** Minutes of each weekday. null is not set, and undefined is text that cannot be read. */
export type WeekDraft = Record<Weekday, number | null | undefined>;
export const NO_WEEK: WeekDraft = { mon: null, tue: null, wed: null, thu: null, fri: null, sat: null, sun: null };
const STEP = 15;
const DAY = 1440;
const said = (m: number | null | undefined) => (m === undefined ? 'cannot be read' : m === null ? 'not set' : m === 0 ? 'no work' : length(m));
/** Eight hours fill a bar, unless a day has more. */
const scaleOf = (week: WeekDraft) => Math.max(480, ...DAYS.map((d) => Math.ceil((week[d] ?? 0) / 120) * 120));

export const weekTotal = (week: WeekDraft) => DAYS.reduce((n, d) => n + (week[d] ?? 0), 0);
export function weekWords(week: WeekDraft): string {
  const set = DAYS.filter((d) => typeof week[d] === 'number');
  const open = DAYS.filter((d) => typeof week[d] !== 'number');
  if (!set.length) return 'No day is set yet';
  const names = open.map((d) => DAY_NAMES[d]);
  return `${plural(set.filter((d) => week[d]! > 0).length, 'day')} with time${names.length ? `. ${names.length > 3 ? `${names.length} days are` : `${names.join(names.length === 2 ? ' and ' : ', ')} ${names.length === 1 ? 'is' : 'are'}`} not set` : ''}`;
}

/** The time under the pointer. */
const at = (e: PointerEvent<HTMLElement>, top: number) => {
  const box = e.currentTarget.getBoundingClientRect();
  // On a phone the bars lie down.
  const part = box.width > box.height ? (e.clientX - box.left) / box.width : (box.bottom - e.clientY) / box.height;
  return Math.round((Math.max(0, Math.min(1, part)) * top) / STEP) * STEP;
};

/** The week as seven bars. With `onChange` each bar can be pulled, clicked, typed into, or moved with the arrow keys. */
export function WeekBars({ week, onChange, today, small }: { week: WeekDraft; onChange?: (next: WeekDraft) => void; today?: Weekday; small?: boolean }) {
  const [dragging, setDragging] = useState<{ day: Weekday; scale: number } | null>(null);
  // The scale must not move under the pointer.
  const scale = dragging?.scale ?? scaleOf(week);
  const set = (day: Weekday, minutes: number | null | undefined) => onChange?.({ ...week, [day]: minutes });
  const onKey = (day: Weekday) => (e: KeyboardEvent) => {
    if (e.metaKey || e.ctrlKey || e.altKey) return;
    const now = week[day] ?? 0;
    const by = { ArrowUp: STEP, ArrowRight: STEP, ArrowDown: -STEP, ArrowLeft: -STEP, PageUp: 60, PageDown: -60 }[e.key];
    if (by) set(day, Math.max(0, Math.min(DAY, now + by)));
    else if (e.key === 'Home') set(day, 0);
    else if (e.key === 'End') set(day, scale);
    else if (e.key === 'Delete' || e.key === 'Backspace') set(day, null);
    else return;
    e.preventDefault();
  };
  return (
    <div className={`wb ${onChange ? 'is-live' : ''} ${small ? 'small' : ''}`} role={onChange ? 'group' : 'img'} aria-label={onChange ? 'Time for planned work' : `Your week: ${DAYS.map((d) => `${DAY_NAMES[d]} ${said(week[d])}`).join(', ')}`}>
      {small ? null : <div className="wb-scale" aria-hidden>{[1, 0.75, 0.5, 0.25].map((p) => <span key={p} style={{ '--p': p } as CSSProperties}>{length(scale * p)}</span>)}</div>}
      <ol className="wb-days">{DAYS.map((day) => {
        const m = week[day];
        const state = m === undefined ? 'bad' : m === null ? 'unset' : m === 0 ? 'zero' : 'set';
        const fill = <span className="wb-fill" aria-hidden><i /></span>;
        return (
          <li key={day} data-state={state} data-today={day === today} data-dragging={dragging?.day === day} style={{ '--p': Math.min(1, (m ?? 0) / scale) } as CSSProperties}>
            <span className="wb-name" aria-hidden>{DAY_NAMES[day].slice(0, 3)}</span>
            {onChange ? (
              <div className="wb-track" role="slider" tabIndex={0} aria-label={DAY_NAMES[day]} aria-orientation="vertical" aria-valuemin={0} aria-valuemax={Math.max(scale, m ?? 0)} aria-valuenow={m ?? 0} aria-valuetext={said(m)} aria-describedby="wb-keys"
                onKeyDown={onKey(day)}
                onPointerDown={(e) => { if (e.button !== 0 || dragging) return; e.currentTarget.setPointerCapture(e.pointerId); setDragging({ day, scale }); set(day, at(e, scale)); }}
                onPointerMove={(e) => { if (dragging?.day === day) { const next = at(e, dragging.scale); if (next !== m) set(day, next); } }}
                onPointerUp={() => setDragging(null)} onPointerCancel={() => setDragging(null)}>
                {fill}{state === 'unset' ? <span className="wb-hint" aria-hidden>not set</span> : null}
              </div>
            ) : <div className="wb-track">{fill}</div>}
            {onChange ? <SyncedLength className="wb-input" label={`Time on ${DAY_NAMES[day]}`} value={m} onChange={(next) => set(day, next)} /> : small ? null : <span className="wb-value" aria-hidden>{said(m)}</span>}
          </li>
        );
      })}</ol>
      {onChange ? <p id="wb-keys" className="sr">Arrow keys change the time by 15 minutes, Page Up and Page Down by an hour. Delete sets the day back to not set.</p> : null}
    </div>
  );
}
const WEEKDAYS = DAYS.slice(0, 5);
/** Shortcuts for the usual weeks. Each changes only the days it names. */
export function WeekChoices({ week, onChange }: { week: WeekDraft; onChange: (next: WeekDraft) => void }) {
  const same = (days: readonly Weekday[], minutes: number | null | undefined): WeekDraft => ({ ...week, ...Object.fromEntries(days.map((d) => [d, minutes])) });
  const has = (days: readonly Weekday[], minutes: number) => days.every((d) => week[d] === minutes);
  const pick = (label: string, days: readonly Weekday[], minutes: number) => <button key={label} type="button" className="chip" aria-pressed={has(days, minutes)} onClick={() => onChange(same(days, minutes))}>{label}</button>;
  const monday = week.mon;
  return (
    <div className="chips" role="group" aria-label="Quick choices">
      {pick('1 h on weekdays', WEEKDAYS, 60)}{pick('2 h on weekdays', WEEKDAYS, 120)}{pick('4 h on weekdays', WEEKDAYS, 240)}{pick('3 h on Saturday', ['sat'], 180)}{pick('No work at weekends', ['sat', 'sun'], 0)}
      {typeof monday === 'number' && !has(WEEKDAYS, monday) ? <button type="button" className="chip" onClick={() => onChange(same(WEEKDAYS, monday))}>All weekdays like Monday</button> : null}
      {DAYS.some((d) => week[d] !== null) ? <button type="button" className="chip" onClick={() => onChange(NO_WEEK)}>Clear all</button> : null}
    </div>
  );
}
