import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { type ReactNode, useEffect, useState } from 'react';
import { ApiError } from '@/api/client';
import { Link } from 'react-router';
import { DAYS, helmQ, type Task, type TaskSummary, type Weekday } from '@/api/chief';
import { q } from '@/api/endpoints';
import { Button, InlineError, toast, toastError } from '@/ui/kit';
import './chief.css';
import './setup.css';

// Dates are plain `YYYY-MM-DD` in the owner's time zone; times are UTC and shown in that zone, not the browser's.
const formats = new Map<string, Intl.DateTimeFormat>();
function formatter(tz: string) {
  const known = formats.get(tz);
  if (known) return known;
  const made = new Intl.DateTimeFormat('en-CA', { timeZone: tz, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' });
  formats.set(tz, made);
  return made;
}
export function zoned(iso: string | number, tz: string): { date: string; minutes: number } {
  const part = Object.fromEntries(formatter(tz).formatToParts(new Date(iso)).map((p) => [p.type, p.value]));
  return { date: `${part.year}-${part.month}-${part.day}`, minutes: Number(part.hour) * 60 + Number(part.minute) };
}
/** The instant of a wall-clock time in a zone. Checked twice, so it also holds next to a clock change. */
export function toUtc(date: string, minutes: number, tz: string): string {
  const wall = Date.parse(`${date}T00:00:00Z`) + minutes * 60_000;
  let at = wall;
  for (let i = 0; i < 2; i++) { const seen = zoned(at, tz); at += wall - (Date.parse(`${seen.date}T00:00:00Z`) + seen.minutes * 60_000); }
  return new Date(at).toISOString();
}
export const later = (iso: string, minutes: number) => new Date(Date.parse(iso) + minutes * 60_000).toISOString();
export const addDays = (date: string, days: number) => new Date(Date.parse(date) + days * 86_400_000).toISOString().slice(0, 10);
export const weekdayIndex = (date: string) => (new Date(date).getUTCDay() + 6) % 7;
export const mondayOf = (date: string) => addDays(date, -weekdayIndex(date));
export const daysBetween = (from: string, to: string) => Math.round((Date.parse(to) - Date.parse(from)) / 86_400_000);
export const clock = (m: number) => `${String(Math.floor(m / 60) % 24).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`;
export const clockOf = (iso: string, tz: string) => clock(zoned(iso, tz).minutes);
const long = new Intl.DateTimeFormat(undefined, { timeZone: 'UTC', weekday: 'long', day: 'numeric', month: 'long' });
const short = new Intl.DateTimeFormat(undefined, { timeZone: 'UTC', weekday: 'short', day: 'numeric', month: 'short' });
export const dayLong = (date: string) => long.format(new Date(date));
export const dayShort = (date: string) => short.format(new Date(date));
export function useZone(): string {
  return useQuery(q.preferences()).data?.time_zone ?? new Intl.DateTimeFormat().resolvedOptions().timeZone;
}
/** The owner's day and minute. Moves on while the page stays open, also past midnight. */
const weekdayName = new Intl.DateTimeFormat('en-GB', { weekday: 'long', timeZone: 'UTC' });
/** The next day that is not set to no work, and what to call it. Without one it is tomorrow, where the time can be changed. */
export type NextDay = { date: string; name: string };
export function nextWorkday(week: Partial<Record<Weekday, number | null | undefined>>, from: string): NextDay {
  for (let n = 1; n <= 7; n += 1) {
    const date = addDays(from, n);
    if (week[DAYS[weekdayIndex(date)]!] !== 0) return { date, name: n === 1 ? 'tomorrow' : weekdayName.format(new Date(date)) };
  }
  return { date: addDays(from, 1), name: 'tomorrow' };
}
/** The planner's length for a task without one. */
export const ASSUMED_MINUTES = 60;
/** The longest task that a plan can hold on the best of these days, after the buffer is kept free. */
export const mostFor = (days: (number | null | undefined)[], buffer: number) => Math.max(0, ...days.map((m) => (m ?? 0) - Math.floor(((m ?? 0) * buffer) / 100)));
export function useNow(): { date: string; minutes: number } {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => { const timer = setInterval(() => setNow(Date.now()), 30_000); return () => clearInterval(timer); }, []);
  return zoned(now, useZone());
}

export function length(m: number | null | undefined, none = 'unknown'): string {
  if (m === null || m === undefined) return none;
  if (m < 60) return `${m} min`;
  return m % 60 ? `${Math.floor(m / 60)} h ${m % 60} min` : `${m / 60} h`;
}
/** Reads "90", "1:30", "1.5h" or "1 h 30 min". Empty is null (unknown); anything unreadable is undefined. */
export function parseLength(text: string): number | null | undefined {
  const t = text.trim().toLowerCase();
  if (!t) return null;
  if (/^\d+$/.test(t)) return Number(t);
  const colon = /^(\d+):([0-5]\d)$/.exec(t);
  if (colon) return Number(colon[1]) * 60 + Number(colon[2]);
  const words = /^(?:(\d+(?:[.,]\d+)?)\s*h(?:ours?|rs?)?)?\s*(?:(\d+)\s*m(?:in(?:utes?)?)?)?$/.exec(t);
  return words && (words[1] || words[2]) ? Math.round(Number((words[1] ?? '0').replace(',', '.')) * 60 + Number(words[2] ?? 0)) : undefined;
}
export function LengthInput({ value, onChange, label, min = 0, max = 1440, ...rest }: { value: number | null; onChange: (minutes: number | null | undefined) => void; label?: string; min?: number; max?: number; placeholder?: string }) {
  const [text, setText] = useState(value === null ? '' : length(value));
  const read = (t: string) => { const m = parseLength(t); return m !== null && m !== undefined && (m > max || m < min) ? undefined : m; };
  return <input className="input" aria-label={label} aria-invalid={read(text) === undefined} placeholder="unknown" {...rest} value={text}
    onChange={(e) => { setText(e.target.value); onChange(read(e.target.value)); }} />;
}
/** A length that something else can change too, for example a bar. What is typed stays as typed until the field is left. */
export function SyncedLength({ label, value, onChange, className = '', min = 0 }: { label: string; value: number | null | undefined; onChange: (minutes: number | null | undefined) => void; className?: string; min?: number }) {
  const [typed, setTyped] = useState<string | null>(null);
  const read = (text: string) => { const m = parseLength(text); return m !== null && m !== undefined && (m > 1440 || m < min) ? undefined : m; };
  const shown = typed !== null && read(typed) === value ? typed : value === null || value === undefined ? '' : length(value);
  return <input className={`input ${className}`} aria-label={label} aria-invalid={value === undefined} placeholder="not set" value={shown}
    onChange={(e) => { setTyped(e.target.value); onChange(read(e.target.value)); }} onBlur={() => { if (value !== undefined) setTyped(null); }} />;
}
export const LENGTH_HINT = 'For example 45 min or 1 h 30 min';

/** A write that refreshes everything Helm shows. Pass `quiet` when the form shows the error itself. */
export function useAct<I, O>(mutationFn: (input: I) => Promise<O>, options: { done?: string | ((out: O) => string); after?: (out: O) => void; quiet?: boolean; /** The record this deletes. It is not asked for again. */ gone?: string } = {}) {
  const client = useQueryClient();
  return useMutation({
    mutationFn,
    onSuccess: async (out) => {
      await Promise.all(['chief', 'handoffs', 'notifications', 'home'].map((key) => client.invalidateQueries({ queryKey: [key], predicate: (query) => options.gone === undefined || !query.queryKey.includes(options.gone) })));
      if (options.done) toast(typeof options.done === 'string' ? options.done : options.done(out));
      options.after?.(out);
    },
    onError: options.quiet ? undefined : toastError,
  });
}
export const isConflict = (error: unknown) => error instanceof ApiError && error.status === 409 && error.code === 'version_conflict';
/** The error of a form. A version conflict also offers the way out. */
export function FormError({ error, reload }: { error: unknown; reload?: () => void }) {
  if (!isConflict(error) || !reload) return <InlineError error={error} />;
  return <div className="note bad-edge stack tight" role="alert"><p>This was changed somewhere else, so nothing was saved. Loading the latest version drops what you typed here.</p><div><Button small onClick={reload}>Load the latest version</Button></div></div>;
}
/** A page of this app opens here; a secure outside link in a new tab. Anything else stays text. */
export function RefLink({ to: ref, children }: { to: string | null; children: ReactNode }) {
  const to = ref?.startsWith('task:') ? `/helm/inbox?task=${encodeURIComponent(ref.slice(5))}` : ref;
  if (to && /^\/(?![/\\])/.test(to)) return <Link className="link" to={to}>{children}</Link>;
  return to?.startsWith('https://') ? <a className="link" href={to} target="_blank" rel="noreferrer">{children}</a> : <>{children}</>;
}
export function useProjects() { return useQuery(helmQ.projects()).data?.items ?? []; }
export function ProjectSelect({ value, onChange, label }: { value: string | null; onChange: (id: string | null) => void; label?: string }) {
  const projects = useProjects();
  return <select className="input" aria-label={label} value={value ?? ''} onChange={(e) => onChange(e.target.value || null)}><option value="">No project</option>{projects.map((p) => <option key={p.id} value={p.id}>{p.title}{p.status === 'paused' ? ' (paused)' : ''}</option>)}</select>;
}
export function Due({ on, today, done }: { on: string | null; today: string; done?: boolean }) {
  if (!on) return null;
  const days = daysBetween(today, on);
  return <span className={days < 0 && !done ? 'bad' : 'muted'}>{done ? `Due ${dayShort(on)}` : days < 0 ? `Overdue since ${dayShort(on)}` : days === 0 ? 'Due today' : days === 1 ? 'Due tomorrow' : `Due ${dayShort(on)}`}</span>;
}
/** One task as a line. The whole title opens it. */
export function TaskLine({ task, today, open, children }: { task: TaskSummary | Task; today: string; open: (id: string) => void; children?: ReactNode }) {
  return (
    <li className="hm-line"><button type="button" className="hm-line-main" onClick={() => open(task.id)}><span>{task.title}</span>
      <span className="muted">{[task.finish_condition ?? 'No finish condition yet', task.estimate_minutes === null ? null : length(task.estimate_minutes), task.is_demo ? 'synthetic data' : null].filter(Boolean).join(', ')}</span></button>
      <span className="hm-line-side"><Due on={task.due_on} today={today} done={task.status === 'done'} />{children}</span></li>
  );
}
/**
 * A form over a versioned record. It keeps the version you started from, so a refresh behind the form
 * neither drops what you typed nor hides that somebody else changed the record.
 */
export function useEdit<R extends object>(record: R) {
  const [edit, setEdit] = useState<{ base: R; changes: Partial<R> } | null>(null);
  const base = edit?.base ?? record;
  return {
    base, form: { ...base, ...edit?.changes } as R, changes: edit?.changes ?? {}, dirty: edit !== null,
    change: (patch: Partial<R>) => setEdit((old) => ({ base: old?.base ?? record, changes: { ...old?.changes, ...patch } })), reset: () => setEdit(null),
  };
}
