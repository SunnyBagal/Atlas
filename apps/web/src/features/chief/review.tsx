import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { useParam, useSubject } from '@/app/hooks';
import { helm, helmQ, type Review } from '@/api/chief';
import { plural } from '@/ui/format';
import { Button, Field, InlineError, Loaded, Overlay } from '@/ui/kit';
import { addDays, dayShort, FormError, length, mondayOf, RefLink, useAct, useEdit, useNow } from './shared';
import { Fact, Starter } from './starter';

export default function ReviewPage() {
  const { date } = useNow();
  const [asked, setAsked] = useParam('week');
  const current = mondayOf(date);
  const start = mondayOf(asked && /^\d{4}-\d{2}-\d{2}$/.test(asked) ? asked : current);
  const begin = useAct(() => helm.startReview(start), { quiet: true });
  return <Loaded query={useQuery(helmQ.reviews())} lines={8}>{({ items }) => {
    const review = items.find((r) => r.week_start === start);
    const weeks = [...new Set([current, addDays(current, -7), start, ...items.map((r) => r.week_start)])].toSorted().toReversed();
    const state = (week: string) => { const r = items.find((x) => x.week_start === week); return r ? (r.status === 'final' ? 'Finished' : 'Draft') : week === current ? 'This week, not reviewed' : 'Not reviewed'; };
    return (
      <div className="split">
        {review ? null : <h1 className="sr">Weekly review</h1>}
        <div><div className="pick-head"><h2>Weeks</h2></div>{weeks.map((w) => <button type="button" key={w} className="pick" aria-current={w === start} onClick={() => { begin.reset(); setAsked(w); }}><span>{dayShort(w)} to {dayShort(addDays(w, 6))}</span><span className="muted">{state(w)}</span></button>)}</div>
        {review ? <ReviewBody key={review.id} review={review} /> : <Starter example={<><strong>What a review holds</strong><Fact name="Counted">Tasks finished, carried over and on time, hours logged</Fact><Fact name="You write">One achievement, one improvement, and what to stop doing</Fact><Fact name="Kept">A finished review no longer changes</Fact></>} title={start === current ? 'Review this week' : 'This week was not reviewed'} action={<><InlineError error={begin.error} /><Button variant="primary" onClick={() => begin.mutate(undefined)} why={begin.isPending && 'Counting'}>Start the review</Button></>}>Atlas counts what was planned and finished. You write what went well and what to change.{start === current ? ' The week is not over, so the counts are as of now.' : ''}</Starter>}
      </div>
    );
  }}</Loaded>;
}
function ReviewBody({ review: r }: { review: Review }) {
  const client = useQueryClient();
  const { base, form, changes, change, dirty, reset } = useEdit(r);
  const [closing, setClosing] = useState(false);
  const final = r.status === 'final';
  useSubject('review', r.id, `the review of the week from ${dayShort(r.week_start)}`);
  const save = useAct(() => helm.saveReview(r.id, { ...changes, version: base.version }), { quiet: true, done: 'Review saved', after: reset });
  const finish = useAct(() => helm.finalizeReview(r.id), { quiet: true, done: 'Review finished', after: () => setClosing(false) });
  const area = (key: 'achievement' | 'improvement' | 'stop_doing', label: string, hint?: string) => <Field label={label} hint={hint}><textarea className="input" rows={2} value={form[key] ?? ''} onChange={(e) => change({ [key]: e.target.value || null })} /></Field>;
  return (
    <form className="page hm-narrow" onSubmit={(e) => { e.preventDefault(); if (dirty) save.mutate(undefined); }}>
      <div className="page-head"><div><h1>Week from {dayShort(r.week_start)}</h1><p>{final ? 'Finished. It no longer changes.' : 'Draft. The counts come from your tasks and plans.'}</p></div>
        {final ? null : <div className="row"><Button type="submit" variant={dirty ? 'primary' : 'default'} why={dirty ? save.isPending && 'Saving' : 'No unsaved changes'}>Save draft</Button><Button variant={dirty ? 'default' : 'primary'} onClick={() => setClosing(true)} why={dirty ? 'Save the draft first' : (!r.achievement || !r.improvement) && 'Write one achievement and one improvement first'}>Finish</Button></div>}</div>
      <FormError error={save.error} reload={() => { reset(); save.reset(); void client.invalidateQueries({ queryKey: ['chief'] }); }} />
      {final ? <section className="hm-reviewed"><div><h2>Achievement</h2><p className="hm-lead">{r.achievement ?? 'Not written'}</p></div><div><h2>Next improvement</h2><p className="hm-lead">{r.improvement ?? 'Not written'}</p></div></section> : null}
      <Facts facts={r.facts} />
      {final ? <section className="stack"><h2>Stop doing</h2><p>{r.stop_doing ?? 'Nothing written'}</p>{r.notes ? <><h2>Notes</h2><p className="hm-pre">{r.notes}</p></> : null}</section>
        : <section className="stack loose">{area('achievement', 'One achievement', 'Something that is true now and was not a week ago')}{area('improvement', 'One improvement for next week')}{area('stop_doing', 'One thing to stop')}<Field label="Notes"><textarea className="input" rows={3} value={form.notes} onChange={(e) => change({ notes: e.target.value })} /></Field></section>}
      <Overlay title="Finish this review?" open={closing} onClose={() => setClosing(false)}><div className="stack"><p>Atlas counts the week once more. The counts and your words are then fixed, so later weeks can be compared with them.</p><InlineError error={finish.error} /><div className="row"><Button variant="primary" onClick={() => finish.mutate(undefined)} why={finish.isPending && 'Finishing'}>Finish review</Button><Button variant="plain" onClick={() => setClosing(false)}>Keep editing</Button></div></div></Overlay>
    </form>
  );
}
function Facts({ facts: f }: { facts: Review['facts'] }) {
  return (
    <section className="stack"><h2>What the records show</h2>
      <div className="hm-done panel"><p className="hm-done-count"><b>{f.completed}</b><span>of {f.planned} planned {f.planned === 1 ? 'task' : 'tasks'} finished</span></p>{f.planned ? <div className="hm-bar" aria-hidden><i className="work" style={{ width: `${Math.min(100, (f.completed / f.planned) * 100)}%` }} /></div> : null}<dl className="kv hm-facts"><dt>Carried over</dt><dd>{f.carried ? plural(f.carried, 'task') : 'Nothing'}</dd>
        <dt>Due dates</dt><dd>{f.commitments_total ? `${f.commitments_met} of ${plural(f.commitments_total, 'task')} due that week finished on time` : 'No task was due'}</dd>
        <dt>Time</dt><dd>{f.actual_minutes ? `${length(f.actual_minutes)} logged on all tasks` : 'No time was logged'}{f.estimated_minutes ? `, ${length(f.estimated_minutes)} estimated for the finished ones` : ', no estimates on finished tasks'}</dd></dl></div>
      {f.by_goal.length ? <ul className="list panel">{f.by_goal.map((g) => <li key={g.goal_id} className="hm-goal-fact"><span><strong>{g.title}</strong>{g.evidence.map((e) => <span key={`${e.title}${e.ref}`} className="muted"><RefLink to={e.ref}>{e.title}</RefLink></span>)}</span><span className={g.completed ? '' : 'muted'}>{g.completed ? `${plural(g.completed, 'task')} finished` : 'No finished task'}</span></li>)}</ul> : null}
    </section>
  );
}
