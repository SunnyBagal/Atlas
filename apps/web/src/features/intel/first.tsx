import { useLocation } from 'react-router';
import { intel } from '@/api/intel';
import { SharedWithRadar } from '@/app/shared-work';
import { Answers, Examples, Guide, useKept } from '@/ui/guide';
import { date } from '@/ui/format';
import { readNumber, today, useAct } from './shared';

const EMPTY = { question: '', workaround: '', hypothesis: '', hours: '', by: '' };
type Draft = typeof EMPTY;
const EXAMPLES: Pick<Draft, 'question' | 'workaround' | 'hypothesis'>[] = [
  { question: 'Should I build my own budget sheet?', workaround: 'I read my bank statement once a month and guess the rest', hypothesis: 'A sheet of my own saves me an hour each month' },
  { question: 'Is a paid note app worth it for me?', workaround: 'Notes in three places, found by scrolling', hypothesis: 'I find a note in ten seconds and stop writing things twice' },
  { question: 'Would people use a small habit app that I build?', workaround: 'They use paper, or a large app that they stop opening', hypothesis: 'Three of five friends still use it after two weeks' },
];
const days = (n: number) => { const d = new Date(); d.setDate(d.getDate() + n); return new Intl.DateTimeFormat('sv-SE').format(d); };
/** Why another tab asks the same questions. */
const WAITS: Record<string, string> = { alternatives: 'The comparison appears here when you have a decision. Start with its question.', feedback: 'Feedback is collected for a decision. Start with its question.', changes: 'Changes appear here when you follow pages for a decision. Start with its question.', trials: 'A trial tests one decision. Start with its question.' };
/** The first decision. What the owner expects is asked before any evidence exists, because that is the only honest moment for it. */
export function First({ done }: { done: (id: string) => void }) {
  const [d, change, forget] = useKept<Draft>('atlas.radar.start', EMPTY);
  const view = useLocation().pathname.split('/')[2] ?? '';
  const hours = readNumber(d.hours);
  const save = useAct(() => intel.open({ question: d.question.trim(), ...(d.workaround.trim() ? { workaround: d.workaround.trim() } : {}), ...(d.hypothesis.trim() ? { hypothesis: d.hypothesis.trim() } : {}), ...(hours ? { hours_ceiling: hours } : {}), ...(d.by ? { decide_by: d.by } : {}) }), { quiet: true, done: 'The decision is open', after: (made) => { forget(); done(made.id); } });
  const near = EXAMPLES.filter((x) => x.question === d.question);
  const from = (key: 'workaround' | 'hypothesis') => (near.length ? near : EXAMPLES).map((x) => x[key]);
  const label = near.length ? 'Example for this question' : 'Examples';
  const big = (key: keyof Draft, name: string) => <textarea className="input big" rows={2} maxLength={1000} aria-label={name} value={d[key]} onChange={(e) => change({ [key]: e.target.value.replaceAll('\n', ' ') })} onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); e.currentTarget.form?.requestSubmit(); } }} />;
  return (
    <><div className="shared-first"><SharedWithRadar hint="You can use it as evidence as soon as your decision is open." /></div>
    <Guide finish="Open the decision" pending={save.isPending} error={save.error} save={() => save.mutate(undefined)} intro={WAITS[view] ?? 'Radar helps you decide if something is worth building, buying or leaving, from evidence and not from a feeling.'}
      renderPicture={(step) => <Desk draft={d} step={step} />}
      steps={[
        { id: 'question', name: 'Question', title: 'What do you want to decide?', note: 'One question that ends with yes, no or wait.', missing: !d.question.trim() && 'Write the question, or start from an example',
          body: <>{big('question', 'The question')}<Examples items={EXAMPLES.map((x) => x.question)} pick={(question) => change({ question })} /></> },
        { id: 'today', name: 'Today', title: 'What do you do today?', note: 'Everything new is compared with this, and with doing nothing.', skips: !d.workaround.trim(), body: <>{big('workaround', 'What you do today')}<Examples label={label} items={from('workaround')} pick={(workaround) => change({ workaround })} /></> },
        { id: 'expect', name: 'Expectation', title: 'What do you expect?', note: 'Say it now, before you look. It is locked with the first evidence, so you can see later if you were right.', skips: !d.hypothesis.trim(), body: <>{big('hypothesis', 'What you expect')}<Examples label={label} items={from('hypothesis')} pick={(hypothesis) => change({ hypothesis })} /></> },
        { id: 'limits', name: 'Limits', title: 'How much is it worth?', note: 'A limit now protects you from a long search later. Both can stay open.', missing: hours === undefined && 'The hours cannot be read',
          body: <><div className="rd-limit"><span id="rd-by">Decide by</span><div className="chips" role="group" aria-labelledby="rd-by">{([['In one week', 7], ['In two weeks', 14], ['In a month', 30]] as const).map(([name, n]) => <button key={n} type="button" className="chip" aria-pressed={d.by === days(n)} onClick={() => change({ by: d.by === days(n) ? '' : days(n) })}>{name}</button>)}<input className="input" type="date" aria-label="Another date" min={today()} max="2100-12-31" value={d.by} onChange={(e) => change({ by: e.target.value })} /></div></div>
            <div className="rd-limit"><span id="rd-hours">Most hours to spend on it, if you build it</span><div className="chips" role="group" aria-labelledby="rd-hours">{['8', '20', '40'].map((h) => <button key={h} type="button" className="chip" aria-pressed={d.hours === h} onClick={() => change({ hours: d.hours === h ? '' : h })}>{h} h</button>)}<input className="input" inputMode="decimal" aria-label="Another number of hours" aria-invalid={hours === undefined} placeholder="hours" value={d.hours} onChange={(e) => change({ hours: e.target.value })} /></div></div>
            <Answers items={[['Question', 'question', d.question.trim()], ['Today', 'today', d.workaround.trim()], ['You expect', 'expect', d.hypothesis.trim()]]} /></> },
      ]} /></>
  );
}
function Desk({ draft: d, step }: { draft: Draft; step: string }) {
  const slot = (id: string, text: string, none: string) => <p className="gd-slot" data-open={!text.trim()} data-now={step === id}>{text.trim() || none}</p>;
  return (
    <section className="gd-sheet panel" aria-label="Your decision so far">
      <div className="gd-part"><span>You decide</span><p className="gd-slot rd-first-question" data-open={!d.question.trim()} data-now={step === 'question'}>{d.question.trim() || 'One question'}</p></div>
      <div className="gd-part"><span>You expect</span>{slot('expect', d.hypothesis, 'Written before you look')}</div>
      <div className="rd-first-sides" aria-hidden><div><strong>For it</strong><i /><i /></div><div><strong>Against it</strong><i /><i /></div></div>
      <p className="muted">Evidence comes here, the strongest first.</p>
      <div className="rd-first-two"><div className="gd-part"><span>What you do today</span>{slot('today', d.workaround, 'The way you manage now')}</div><div className="gd-part"><span>Always compared too</span><p className="gd-slot">Do nothing</p></div></div>
      {d.by || d.hours ? <div className="gd-part"><span>Limits</span><p>{[d.by && `Decide by ${date(d.by)}`, d.hours && `${d.by ? 'at' : 'At'} most ${d.hours} hours`].filter(Boolean).join(', ')}</p></div> : null}
    </section>
  );
}
