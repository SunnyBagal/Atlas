import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { ChevronLeft, ChevronRight, ExternalLink } from 'lucide-react';
import { type DragEvent, useEffect, useRef, useState } from 'react';
import { useNavigate } from 'react-router';
import { content, type Publication, type Slot, sq } from '@/api/content';
import { useHotkeys, useParam } from '@/app/hooks';
import { NextStrip } from '@/ui/first-visit';
import { Button, Field, IconButton, InlineError, Loaded, Overlay, toastError } from '@/ui/kit';
import { addDays, day, PLATFORMS, safeUrl, SaveError, shortDay, today } from './shared';

const weekday = (iso: string) => (new Date(`${iso}T00:00:00Z`).getUTCDay() + 6) % 7;
const monday = (iso: string) => addDays(iso, -weekday(iso));
const dayName = new Intl.DateTimeFormat(undefined, { weekday: 'short', timeZone: 'UTC' });
const WEEKS = 5;
const STATES: Record<Slot['state'], string> = { note: 'Note', idea: 'Idea, no draft yet', editing: 'Draft, not ready', ready: 'Ready to copy', published: 'Posted' };
export default function CalendarPage() {
  const client = useQueryClient();
  const [from, setFrom] = useState(() => addDays(monday(today()), -7));
  const [open, setOpen] = useParam('plan');
  const to = addDays(from, WEEKS * 7 - 1);
  const calendar = useQuery({ ...sq.calendar(from, to), placeholderData: (old) => old });
  const [dragged, setDragged] = useState<Slot | null>(null);
  const [over, setOver] = useState<string | null>(null);
  const grid = useRef<HTMLDivElement>(null);
  const focusOn = useRef<string | null>(null);
  const data = calendar.data;
  const move = useMutation({
    mutationFn: ({ slot, date }: { slot: Slot; date: string }) => content.saveSlot(slot.id, { version: slot.version, date }),
    onSuccess: (s) => { focusOn.current = s.id; client.setQueryData(sq.calendar(from, to).queryKey, (old) => old && { ...old, slots: old.slots.map((x) => (x.id === s.id ? { ...x, ...s } : x)) }); if (s.date > to) setFrom(addDays(from, 7)); if (s.date < from) setFrom(addDays(from, -7)); void client.invalidateQueries({ queryKey: ['content', 'calendar'] }); },
    onError: (e) => { toastError(e); void client.invalidateQueries({ queryKey: ['content', 'calendar'] }); },
  });
  const go = (slot: Slot, date: string) => { if (!move.isPending && date !== slot.date) move.mutate({ slot, date }); };
  useHotkeys({ n: () => setOpen(today()), p: () => setFrom(addDays(from, -7)) });
  // A moved plan is a new element in another day, so it has to take the focus back.
  // oxlint-disable-next-line react/exhaustive-effect-dependencies -- runs when the days were redrawn
  useEffect(() => { const id = focusOn.current; const el = id ? grid.current?.querySelector<HTMLElement>(`[data-slot="${CSS.escape(id)}"]`) : null; if (el) { focusOn.current = null; el.focus(); } }, [data]);
  const slot = data?.slots.find((s) => s.id === open);
  return (
    <div className="page sg-calendar">
      <header className="page-head"><div><h1>Calendar</h1><p>{data?.note ?? 'A plan only. Nothing will be posted.'}{data?.posts_per_week ? ` You want ${data.posts_per_week} a week.` : ''}</p></div>
        <div className="row"><IconButton label="One week back" onClick={() => setFrom(addDays(from, -7))}><ChevronLeft /></IconButton><Button onClick={() => setFrom(addDays(monday(today()), -7))}>Today</Button><IconButton label="One week on" onClick={() => setFrom(addDays(from, 7))}><ChevronRight /></IconButton><Button onClick={() => setOpen(today())}>Plan a post</Button></div></header>
      {data ? <Ahead slots={data.slots} until={to} onOpen={setOpen} /> : null}
      <Loaded query={calendar} lines={8}>{(c) => (
        <div className="sg-weeks" ref={grid}>
          <div className="sg-days" aria-hidden>{Array.from({ length: 7 }, (_, i) => <span key={i}>{dayName.format(new Date(`${addDays(from, i)}T00:00:00Z`))}</span>)}</div>
          {Array.from({ length: WEEKS }, (_, w) => { const start = addDays(from, w * 7); const warning = c.warnings.find((x) => x.week_of === start); return (
            <section key={start} aria-label={`Week of ${day(start)}`}>
              {warning ? <p className="warn sg-week-note">{warning.text}</p> : null}
              <ol className="sg-week">{Array.from({ length: 7 }, (_, i) => { const date = addDays(start, i); const plans = c.slots.filter((s) => s.date === date); const posts = c.publications.filter((p) => p.published_on === date); return (
                // oxlint-disable-next-line jsx-a11y/no-noninteractive-element-interactions -- only a place to drop; the keys are on the plan
                <li key={date} className="sg-day" data-today={date === today() || undefined} data-past={date < today() || undefined} data-empty={!plans.length && !posts.length || undefined} data-over={over === date || undefined}
                  onDragOver={(e: DragEvent) => { if (dragged) { e.preventDefault(); setOver(date); } }} onDragLeave={() => setOver((o) => (o === date ? null : o))} onDrop={(e: DragEvent) => { e.preventDefault(); setOver(null); if (dragged) go(dragged, date); setDragged(null); }}>
                  <button type="button" className="sg-date" onClick={() => setOpen(date)}><span className="sg-weekday">{dayName.format(new Date(`${date}T00:00:00Z`))} </span>{date.endsWith('-01') || (w === 0 && i === 0) ? shortDay(date) : Number(date.slice(8))}{date === today() ? <span className="sg-weekday">, today</span> : null}<span className="sr">, plan a post on {day(date)}</span></button>
                  {posts.map((p) => <Posted key={p.id} post={p} />)}
                  {plans.filter((s) => s.state !== 'published').map((s) => <button key={s.id} type="button" className="sg-plan" data-slot={s.id} data-state={s.state} draggable onClick={() => setOpen(s.id)} onDragStart={(e) => { e.dataTransfer.setData('text/plain', s.id); setDragged(s); }} onDragEnd={() => { setDragged(null); setOver(null); }}
                    onKeyDown={(e) => { const by = { ArrowLeft: -1, ArrowRight: 1, ArrowUp: -7, ArrowDown: 7 }[e.key]; if (by && e.shiftKey) { e.preventDefault(); go(s, addDays(s.date, by)); } }}><span className="sg-clamp">{s.title ?? s.note}</span><span className="muted">{STATES[s.state]}</span></button>)}
                </li>); })}</ol></section>); })}
          <p className="muted sg-keys">A dashed box is a plan. A filled box is something you posted. Drag a plan, or focus it and press Shift with an arrow key.</p>
        </div>)}</Loaded>
      <Overlay title={slot ? 'Planned post' : 'Plan a post'} open={open !== null} onClose={() => setOpen(null)}>{open === null ? null : slot ? <EditSlot key={slot.id} slot={slot} onClose={() => setOpen(null)} /> : /^\d{4}-/.test(open) ? <AddSlot date={open} onClose={() => setOpen(null)} /> : <p className="muted">{calendar.isFetching ? 'Loading' : 'This plan is not in the weeks you see.'}</p>}</Overlay>
    </div>
  );
}
/** The next planned post, or the way to the first one. Only the weeks on the screen are known. */
function Ahead({ slots, until, onOpen }: { slots: Slot[]; until: string; onOpen: (id: string) => void }) {
  const navigate = useNavigate();
  if (until < today()) return null;
  const next = slots.filter((s) => s.date >= today() && s.state !== 'published').toSorted((a, b) => a.date.localeCompare(b.date))[0];
  if (!next) return <NextStrip title="Nothing is planned in these weeks" action={<Button variant="primary" onClick={() => onOpen(today())}>Choose a day</Button>}>A plan is a reminder for you. Pick a day, then a draft, an idea or a short note.</NextStrip>;
  const when = next.date === today() ? 'Today' : next.date === addDays(today(), 1) ? 'Tomorrow' : day(next.date);
  const to = next.draft_id ? `/signal/studio/${next.draft_id}` : next.idea_id ? `/signal/ideas/${next.idea_id}` : null;
  return <NextStrip title={next.title ?? next.note} action={<Button variant="primary" onClick={() => (to ? void navigate(to) : onOpen(next.id))}>{next.state === 'ready' ? 'Open and copy' : next.draft_id ? 'Continue the draft' : next.idea_id ? 'Open the idea' : 'Open the plan'}</Button>}>{when}. {STATES[next.state]}.</NextStrip>;
}
function Posted({ post: p }: { post: Publication }) {
  const href = safeUrl(p.url);
  const inside = <><span className="sg-clamp">{p.title}</span><span className="muted icon-line">{PLATFORMS[p.platform]}{href ? <ExternalLink aria-hidden /> : null}</span></>;
  return href ? <a className="sg-posted" href={href} target="_blank" rel="noopener noreferrer">{inside}</a> : <div className="sg-posted">{inside}</div>;
}
function AddSlot({ date, onClose }: { date: string; onClose: () => void }) {
  const client = useQueryClient();
  const drafts = useQuery(sq.drafts());
  const ideas = useQuery(sq.ideas());
  const [on, setOn] = useState(date);
  const [about, setAbout] = useState('');
  const [note, setNote] = useState('');
  const save = useMutation({ mutationFn: () => content.addSlot({ date: on, draft_id: about.startsWith('d:') ? about.slice(2) : null, idea_id: about.startsWith('i:') ? about.slice(2) : null, note: note.trim() }), onSuccess: () => { void client.invalidateQueries({ queryKey: ['content', 'calendar'] }); onClose(); } });
  const why = !on ? 'Choose the date' : !about && !note.trim() ? 'Choose a draft or an idea, or write a note' : save.isPending && 'Saving';
  return (
    <form className="stack" onSubmit={(e) => { e.preventDefault(); if (!why) save.mutate(); }}><p>This is a reminder for you. Nothing will be posted on that day.</p>
      <Field label="Date"><input className="input" type="date" required value={on} onChange={(e) => setOn(e.target.value)} /></Field>
      <Field label="What"><select className="input" value={about} onChange={(e) => setAbout(e.target.value)}><option value="">Only a note</option>
        {drafts.data?.items.some((d) => d.status !== 'published') ? <optgroup label="Drafts">{drafts.data.items.filter((d) => d.status !== 'published').map((d) => <option key={d.id} value={`d:${d.id}`}>{d.title}</option>)}</optgroup> : null}{ideas.data?.items.length ? <optgroup label="Ideas">{ideas.data.items.filter((i) => i.status === 'inbox' || i.status === 'drafting').map((i) => <option key={i.id} value={`i:${i.id}`}>{i.title}</option>)}</optgroup> : null}</select></Field>
      <Field label="Note"><input className="input" value={note} onChange={(e) => setNote(e.target.value)} /></Field>
      <InlineError error={save.error ?? drafts.error ?? ideas.error} /><div className="row"><Button type="submit" variant="primary" why={why}>Add to the plan</Button><Button variant="plain" onClick={onClose}>Cancel</Button></div></form>
  );
}
function EditSlot({ slot: s, onClose }: { slot: Slot; onClose: () => void }) {
  const client = useQueryClient();
  const navigate = useNavigate();
  const [on, setOn] = useState(s.date);
  const [note, setNote] = useState(s.note);
  const done = () => { void client.invalidateQueries({ queryKey: ['content', 'calendar'] }); onClose(); };
  const save = useMutation({ mutationFn: () => content.saveSlot(s.id, { version: s.version, date: on, note }), onSuccess: done });
  const remove = useMutation({ mutationFn: () => content.deleteSlot(s.id), onSuccess: done });
  const to = s.draft_id ? `/signal/studio/${s.draft_id}` : s.idea_id ? `/signal/ideas/${s.idea_id}` : null;
  return (
    <form className="stack" onSubmit={(e) => { e.preventDefault(); if (on && !save.isPending) save.mutate(); }}>{s.title ? <div><h3>{s.title}</h3><p className="muted">{STATES[s.state]}</p></div> : null}
      <Field label="Date"><input className="input" type="date" required value={on} onChange={(e) => setOn(e.target.value)} /></Field><Field label="Note"><input className="input" value={note} onChange={(e) => setNote(e.target.value)} /></Field>
      <SaveError error={save.error ?? remove.error} reload={done} />
      <div className="row wrap"><Button type="submit" variant="primary" why={on === s.date && note === s.note ? 'Nothing changed' : save.isPending && 'Saving'}>Save</Button>{to ? <Button onClick={() => void navigate(to)}>{s.draft_id ? 'Open the draft' : 'Open the idea'}</Button> : null}<Button variant="plain" why={remove.isPending && 'Removing'} onClick={() => remove.mutate()}>Remove from the plan</Button></div></form>
  );
}
