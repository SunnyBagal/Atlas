import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { type Availability, DAYS, type Weekday, helm, helmQ } from '@/api/chief';
import { Button, Field, InlineError, Loaded, toast } from '@/ui/kit';
import { dayLong, LENGTH_HINT, LengthInput } from './shared';

export const DAY_NAMES: Record<Weekday, string> = { mon: 'Monday', tue: 'Tuesday', wed: 'Wednesday', thu: 'Thursday', fri: 'Friday', sat: 'Saturday', sun: 'Sunday' };
export type WeekDraft = Record<Weekday, number | null | undefined>;
export function WeekFields({ value, onChange }: { value: WeekDraft; onChange: (next: WeekDraft) => void }) {
  return <fieldset><legend>Time for planned work</legend><div className="hm-weekdays">{DAYS.map((d) => <Field key={d} label={DAY_NAMES[d]}><LengthInput value={value[d] ?? null} onChange={(m) => onChange({ ...value, [d]: m })} /></Field>)}</div><p className="muted">{LENGTH_HINT}. Leave a day empty if you do not know; Atlas does not guess.</p></fieldset>;
}
/** The first visit has one job: enough facts for a first plan. */
export function FirstRun({ today }: { today: string }) {
  return <Loaded query={useQuery(helmQ.availability())} lines={8}>{(availability) => <Setup availability={availability} today={today} />}</Loaded>;
}
function Setup({ availability, today }: { availability: Availability; today: string }) {
  const client = useQueryClient();
  const [week, setWeek] = useState<WeekDraft>(availability.weekly_minutes);
  const [start, setStart] = useState(availability.day_start ?? '');
  const [goal, setGoal] = useState('');
  const [measure, setMeasure] = useState('');
  const save = useMutation({
    mutationFn: async () => {
      // Read again, so a second try after a half-finished one has the right version.
      const latest = await client.fetchQuery({ ...helmQ.availability(), staleTime: 0 });
      await helm.saveAvailability({ ...latest, weekly_minutes: week as Availability['weekly_minutes'], day_start: start || null });
      await helm.createGoal({ title: goal.trim(), measure: measure.trim(), why: '', impact: 3, status: 'active' });
    },
    onSuccess: async () => { toast('Saved. Now add a task, then plan the day.'); await client.invalidateQueries({ queryKey: ['chief'] }); },
  });
  const why = Object.values(week).includes(undefined) ? 'One of the times cannot be read' : Object.values(week).every((m) => m === null) ? 'Fill in at least one day' : !goal.trim() ? 'Write one goal' : save.isPending && 'Saving';
  return (
    <form className="page hm-first" onSubmit={(e) => { e.preventDefault(); if (!why) save.mutate(); }}>
      <div><p className="muted">{dayLong(today)}</p><h1>What do you want done, and when can you work on it?</h1></div>
      <Field label="One goal" hint="You can add more later in Projects"><input className="input" value={goal} onChange={(e) => setGoal(e.target.value)} /></Field>
      <Field label="How will you see that you reached it?"><input className="input" value={measure} onChange={(e) => setMeasure(e.target.value)} /></Field>
      <WeekFields value={week} onChange={setWeek} />
      <Field label="Your day starts at" hint="Without it, plans assume a start time and say so"><input className="input hm-time" type="time" value={start} onChange={(e) => setStart(e.target.value)} /></Field>
      <InlineError error={save.error} />
      <div><Button type="submit" variant="primary" why={why}>Set up my week</Button></div>
    </form>
  );
}
