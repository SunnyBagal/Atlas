import { useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { type Commitment, helm } from '@/api/chief';
import { Button, Field } from '@/ui/kit';
import { clock, dayShort, FormError, ProjectSelect, toUtc, useAct, useZone, zoned } from './shared';

const minutes = (t: string) => Number(t.slice(0, 2)) * 60 + Number(t.slice(3, 5));
/** Time that is already promised. It lives only in Atlas; no calendar is read or written. */
export function CommitmentForm({ commitment, date, done }: { commitment: Commitment | null; date: string; done?: () => void }) {
  const tz = useZone();
  const client = useQueryClient();
  const start = commitment ? zoned(commitment.start_at, tz) : { date, minutes: 600 };
  const end = commitment ? zoned(commitment.end_at, tz) : { date, minutes: 660 };
  const [form, setForm] = useState({ title: commitment?.title ?? '', day: start.date, from: clock(start.minutes), to: clock(end.minutes), project_id: commitment?.project_id ?? null, private: commitment?.private ?? false, note: commitment?.note ?? '' });
  const [version] = useState(commitment?.version);
  const [overlaps, setOverlaps] = useState<Commitment['conflicts']>(commitment?.conflicts ?? []);
  const change = (patch: Partial<typeof form>) => setForm({ ...form, ...patch });
  const save = useAct(() => {
    // An end before the start means it runs past midnight.
    const last = minutes(form.to) + (minutes(form.to) <= minutes(form.from) ? 1440 : 0);
    const body = { title: form.title.trim(), start_at: toUtc(form.day, minutes(form.from), tz), end_at: toUtc(form.day, last, tz), project_id: form.project_id, private: form.private, note: form.note };
    return commitment ? helm.saveCommitment(commitment.id, { ...body, version }) : helm.createCommitment(body);
  }, { quiet: true, done: (out) => (out.conflicts?.length ? 'Saved. It overlaps with another commitment.' : 'Commitment saved'), after: (out) => { if (out.conflicts?.length && !done) setOverlaps(out.conflicts); else done?.(); } });
  const remove = useAct(() => helm.deleteCommitment(commitment!.id), { done: 'Commitment deleted', after: () => done?.() });
  const why = !form.title.trim() ? 'Give it a title' : !form.day || !form.from || !form.to ? 'Fill in the day and both times' : save.isPending && 'Saving';
  return (
    <form className="stack" onSubmit={(e) => { e.preventDefault(); if (!why) save.mutate(undefined); }}>
      <Field label="Commitment"><input className="input" value={form.title} onChange={(e) => change({ title: e.target.value })} /></Field>
      <Field label="Day"><input className="input" type="date" value={form.day} onChange={(e) => change({ day: e.target.value })} /></Field>
      <div className="hm-pair"><Field label="From"><input className="input" type="time" value={form.from} onChange={(e) => change({ from: e.target.value })} /></Field><Field label="To"><input className="input" type="time" value={form.to} onChange={(e) => change({ to: e.target.value })} /></Field></div>
      <Field label="Project"><ProjectSelect value={form.project_id} onChange={(project_id) => change({ project_id })} /></Field>
      <Field label="Note"><textarea className="input" rows={2} value={form.note} onChange={(e) => change({ note: e.target.value })} /></Field>
      <label className="check"><input type="checkbox" checked={form.private} onChange={(e) => change({ private: e.target.checked })} />Private, hidden from all agents</label>
      {overlaps?.length ? <p className="note warn-edge">Overlaps with {overlaps.map((c) => `"${c.title}" (${dayShort(zoned(c.start_at, tz).date)}, ${clock(zoned(c.start_at, tz).minutes)})`).join(', ')}.</p> : null}
      <FormError error={save.error} reload={() => { void client.invalidateQueries({ queryKey: ['chief'] }); done?.(); }} />
      <p className="muted">{commitment?.is_demo ? 'Synthetic data. ' : ''}Kept in Atlas only. Your calendar is not changed, and a plan you already accepted stays as it is until you replan.</p>
      <div className="row"><Button type="submit" variant="primary" why={why}>Save commitment</Button>{commitment ? <Button variant="danger" onClick={() => remove.mutate(undefined)} why={remove.isPending && 'Deleting'}>Delete</Button> : null}</div>
    </form>
  );
}
