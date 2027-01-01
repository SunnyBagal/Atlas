import { useQuery, useQueryClient } from '@tanstack/react-query';
import { ChevronLeft, ChevronRight, Plus, TriangleAlert } from 'lucide-react';
import { useState } from 'react';
import { Link } from 'react-router';
import { useParam } from '@/app/hooks';
import { type Availability, type Commitment, helm, helmQ, type WeekDay } from '@/api/chief';
import { Button, Field, IconButton, Loaded, Overlay } from '@/ui/kit';
import { CommitmentForm } from './commitment';
import { WeekFields, type WeekDraft } from './first-run';
import { addDays, clockOf, dayShort, FormError, length, mondayOf, useAct, useNow, useZone, zoned } from './shared';
import { TaskSheet } from './task';

export default function WeekPage() {
  const now = useNow();
  const [asked, setAsked] = useParam('start');
  const start = mondayOf(asked && /^\d{4}-\d{2}-\d{2}$/.test(asked) ? asked : now.date);
  const current = mondayOf(now.date);
  const week = useQuery(helmQ.week(start));
  const commitments = useQuery(helmQ.commitments(start, addDays(start, 6)));
  const [editing, setEditing] = useState<{ commitment: Commitment | null; date: string } | null>(null);
  const [usual, setUsual] = useParam('usual');
  const go = (to: string) => setAsked(to === current ? null : to);
  return (
    <div className="page">
      <div className="page-head"><div className="row wrap"><h1>{dayShort(start)} to {dayShort(addDays(start, 6))}</h1><IconButton label="Previous week" onClick={() => go(addDays(start, -7))}><ChevronLeft /></IconButton><IconButton label="Next week" onClick={() => go(addDays(start, 7))}><ChevronRight /></IconButton>{start === current ? null : <Button small variant="plain" onClick={() => setAsked(null)}>This week</Button>}</div>
        <div className="row wrap"><Button onClick={() => setUsual('1')}>Usual week</Button><Button variant="primary" onClick={() => setEditing({ commitment: null, date: start === current ? now.date : start })}><Plus />Add commitment</Button></div></div>
      <Loaded query={week} lines={8}>{({ days }) => <><WeekTotal days={days} />
        {commitments.error ? <p className="note warn-edge" role="status">Commitments did not load, so they are missing below. <button type="button" className="link" onClick={() => void commitments.refetch()}>Try again</button></p> : null}
        <ol className="hm-week">{days.map((d) => <DayColumn key={d.date} day={d} today={now.date} commitments={commitments.data?.items ?? []} edit={(commitment) => setEditing({ commitment, date: d.date })} />)}</ol></>}</Loaded>
      <Overlay title={editing?.commitment ? 'Commitment' : 'Add commitment'} open={Boolean(editing)} onClose={() => setEditing(null)}>{editing ? <CommitmentForm commitment={editing.commitment} date={editing.date} done={() => setEditing(null)} /> : null}</Overlay>
      <Overlay title="Usual week" open={usual === '1'} onClose={() => setUsual(null)}><UsualWeek done={() => setUsual(null)} /></Overlay>
      <TaskSheet />
    </div>
  );
}
function WeekTotal({ days }: { days: WeekDay[] }) {
  const known = days.filter((d) => d.capacity_minutes !== null);
  if (!known.length) return <p className="note">Available time is unknown for every day of this week. Set your usual week to see how much fits.</p>;
  const capacity = known.reduce((n, d) => n + d.capacity_minutes!, 0);
  const used = known.reduce((n, d) => n + d.scheduled_minutes + d.committed_minutes, 0);
  const over = days.reduce((n, d) => n + d.overbooked_minutes, 0);
  const missing = days.length - known.length;
  return (
    <section className="hm-capacity" aria-label="Week in total"><p><strong>{length(used)} of {length(capacity)} used</strong>{missing ? <span className="muted">. {missing === 1 ? 'One day has' : `${missing} days have`} no known time and {missing === 1 ? 'is' : 'are'} not counted.</span> : null}</p>
      <div className="hm-bar" aria-hidden><i className="work" style={{ width: `${Math.min(100, (used / Math.max(capacity, 1)) * 100)}%` }} /></div>
      {over ? <p className="icon-line bad"><TriangleAlert aria-hidden />{length(over)} overbooked</p> : null}</section>
  );
}
const overlaps = (c: Commitment, all: Commitment[]) => all.some((o) => o.id !== c.id && Date.parse(o.start_at) < Date.parse(c.end_at) && Date.parse(c.start_at) < Date.parse(o.end_at));
function DayColumn({ day: d, today, commitments, edit }: { day: WeekDay; today: string; commitments: Commitment[]; edit: (c: Commitment) => void }) {
  const tz = useZone();
  const [, open] = useParam('task');
  const own = commitments.filter((c) => zoned(c.start_at, tz).date === d.date);
  const used = d.scheduled_minutes + d.committed_minutes;
  const label = dayShort(d.date);
  return (
    <li className={d.date === today ? 'is-today' : d.date < today ? 'is-past' : ''}>
      <Link className="hm-week-day" to={d.date === today ? '/helm/today' : `/helm/today?date=${d.date}`}><strong>{label}</strong><span className="muted">{d.date === today ? 'Today' : d.plan_id ? 'Planned' : 'No plan'}</span></Link>
      {d.capacity_minutes === null ? null : <div className="hm-bar" aria-hidden><i className={d.overbooked_minutes ? 'over' : 'work'} style={{ width: `${Math.min(100, (used / Math.max(d.capacity_minutes, 1)) * 100)}%` }} /></div>}
      <p className="muted">{d.capacity_minutes === null ? `${used ? `${length(used)} used, ` : ''}time unknown` : used ? `${length(used)} of ${length(d.capacity_minutes)}` : `${length(d.capacity_minutes)} available`}</p>
      {d.overbooked_minutes ? <p className="bad">{length(d.overbooked_minutes)} overbooked</p> : null}
      {own.length ? <ul className="hm-week-list" aria-label={`Commitments on ${label}`}>{own.map((c) => <li key={c.id}><button type="button" onClick={() => edit(c)}><span className="muted">{clockOf(c.start_at, tz)}</span> {c.title}{overlaps(c, commitments) ? <span className="warn"> overlaps</span> : null}</button></li>)}</ul> : null}
      {d.due.length ? <><p className="hm-week-label">Due</p><ul className="hm-week-list due" aria-label={`Due on ${label}`}>{d.due.map((t) => <li key={t.id}><button type="button" onClick={() => open(t.id)}>{t.title}</button></li>)}</ul></> : null}
    </li>
  );
}
function UsualWeek({ done }: { done: () => void }) {
  return <Loaded query={useQuery(helmQ.availability())} lines={6}>{(a) => <UsualForm availability={a} done={done} />}</Loaded>;
}
function UsualForm({ availability, done }: { availability: Availability; done: () => void }) {
  const client = useQueryClient();
  const [base] = useState(availability);
  const [week, setWeek] = useState<WeekDraft>(base.weekly_minutes);
  const [start, setStart] = useState(base.day_start ?? '');
  const [buffer, setBuffer] = useState(String(base.buffer_percent));
  const percent = Number(buffer);
  const save = useAct(() => helm.saveAvailability({ version: base.version, weekly_minutes: week as Availability['weekly_minutes'], day_start: start || null, buffer_percent: percent }), { quiet: true, done: 'Usual week saved', after: done });
  const why = Object.values(week).includes(undefined) ? 'One of the times cannot be read' : buffer === '' || !Number.isInteger(percent) || percent < 0 || percent > 50 ? 'The buffer is a whole number from 0 to 50' : save.isPending && 'Saving';
  return (
    <form className="stack loose" onSubmit={(e) => { e.preventDefault(); if (!why) save.mutate(undefined); }}>
      <WeekFields value={week} onChange={setWeek} />
      <div className="hm-pair"><Field label="Day starts at"><input className="input" type="time" value={start} onChange={(e) => setStart(e.target.value)} /></Field><Field label="Buffer, percent" hint="Kept free for what you did not foresee"><input className="input" type="number" min={0} max={50} value={buffer} onChange={(e) => setBuffer(e.target.value)} /></Field></div>
      <FormError error={save.error} reload={() => { void client.invalidateQueries({ queryKey: ['chief'] }); done(); }} /><div><Button type="submit" variant="primary" why={why}>Save usual week</Button></div>
    </form>
  );
}
