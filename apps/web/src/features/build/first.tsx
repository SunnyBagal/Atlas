import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useRef } from 'react';
import { useLocation } from 'react-router';
import { build, buildQ, type Product } from '@/api/build';
import { Field, toast } from '@/ui/kit';
import { Answers, Examples, Guide, useKept } from '@/ui/guide';
import { readHours } from './shared';
import { EmptyHours } from './slice';

const EMPTY = { outcome: '', problem: '', audience: '', must: '', not: '', hours: '', measure: '', name: '' };
type Draft = typeof EMPTY;
const EXAMPLES: Pick<Draft, 'outcome' | 'problem' | 'audience' | 'must' | 'measure'>[] = [
  { outcome: 'I find any recipe I saved in ten seconds', problem: 'My recipes are in four places, and I give up looking', audience: 'Me, in the kitchen with one free hand', must: 'Save a recipe and find it by one ingredient', measure: 'I cook from it three times in a week' },
  { outcome: 'My team sees who is away this week without asking', problem: 'We plan meetings and then find out that somebody is away', audience: 'The six people in my team', must: 'Show this week with the people who are away', measure: 'One week without the question "who is here?"' },
  { outcome: 'A player understands the game without a text', problem: 'Friends stop at the rules', audience: 'A friend who plays it for the first time', must: 'One level that teaches the jump', measure: 'Three friends finish the level without help' },
];
/** Why another tab asks the same questions. */
const WAITS: Record<string, string> = { roadmap: 'The roadmap appears here when you have a product. Start with its outcome.', architecture: 'The drawing of the parts appears here when you have a product. Start with its outcome.', work: 'Tasks appear here when you have a product. Start with its outcome.', repo: 'The code folder is connected here when you have a product. Start with its outcome.', decisions: 'Technical decisions appear here when you have a product. Start with its outcome.', releases: 'Releases appear here when you have a product. Start with its outcome.' };
/** The first product. The questions are the ones Foundry needs for a brief, and each answer lands in the brief beside them. */
export function First({ done }: { done: (p: Product) => void }) {
  const client = useQueryClient();
  const view = useLocation().pathname.split('/')[2] ?? '';
  const [d, change, forget] = useKept<Draft>('atlas.foundry.start', EMPTY);
  const made = useRef<{ product?: Product; brief?: boolean; slice?: boolean }>({});
  const free = readHours(d.hours);
  const near = EXAMPLES.filter((x) => x.outcome === d.outcome);
  const from = (key: keyof (typeof EXAMPLES)[number]) => (near.length ? near : EXAMPLES).map((x) => x[key]);
  const save = useMutation({
    mutationFn: async () => {
      // A second try after a half-finished one does not make anything twice.
      const product = (made.current.product ??= await build.createProduct({ name: d.name.trim(), outcome: d.outcome.trim() }));
      if (!made.current.brief) {
        const { questions: _, conflicts: __, versions: ___, ...brief } = await client.fetchQuery({ ...buildQ.brief(product.id), staleTime: 0 });
        await build.saveBrief(product.id, { ...brief, problem: d.problem.trim(), audience: d.audience.trim(), measure: d.measure.trim(), must: d.must.trim() ? [d.must.trim()] : [], non_goals: d.not.trim() ? [d.not.trim()] : [] });
        made.current.brief = true;
      }
      if (d.must.trim() && !made.current.slice) { await build.createMilestone(product.id, { title: d.must.trim(), kind: 'slice', status: 'active', hours_available: free ?? null }); made.current.slice = true; }
      return product;
    },
    onSuccess: async (product) => {
      forget(); toast('The brief is saved');
      await Promise.all(['build', 'home'].map((key) => client.invalidateQueries({ queryKey: [key] })));
      done(product);
    },
  });
  const big = (key: keyof Draft, label: string) => <textarea className="input big" rows={2} maxLength={300} aria-label={label} value={d[key]} onChange={(e) => change({ [key]: e.target.value.replaceAll('\n', ' ') })} onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); e.currentTarget.form?.requestSubmit(); } }} />;
  return (
    <Guide finish="Save and open the brief" pending={save.isPending} error={save.error} save={() => save.mutate()} intro={WAITS[view] ?? 'Foundry takes a product from an idea to a release, in small steps that you prove one by one.'}
      renderPicture={(step) => <Sheet draft={d} hours={free ?? null} step={step} />}
      steps={[
        { id: 'outcome', name: 'Outcome', title: 'What should somebody be able to do?', note: 'One thing that is not possible today. It can be for you.', missing: !d.outcome.trim() && 'Write the outcome, or start from an example',
          body: <>{big('outcome', 'The outcome')}<Examples items={EXAMPLES.map((x) => x.outcome)} pick={(outcome) => change({ outcome })} /></> },
        { id: 'problem', name: 'Problem', title: 'What goes wrong today?', note: 'The moment when it hurts. It keeps the product honest later.', skips: !d.problem.trim(), body: <>{big('problem', 'The problem')}<Examples label={near.length ? 'Example for this outcome' : 'Examples'} items={from('problem')} pick={(problem) => change({ problem })} /></> },
        { id: 'people', name: 'People', title: 'Who uses it first?', note: 'A person you can ask, or you. Not a market.', skips: !d.audience.trim(), body: <>{big('audience', 'Who uses it first')}<Examples label={near.length ? 'Example for this outcome' : 'Examples'} items={from('audience')} pick={(audience) => change({ audience })} /></> },
        { id: 'slice', name: 'First slice', title: 'What is the one thing it must do?', note: 'The smallest version that works from start to end. It becomes your first slice.', skips: !d.must.trim(), missing: free === undefined && 'The hours cannot be read',
          body: <>{big('must', 'The one thing it must do')}<Examples label={near.length ? 'Example for this outcome' : 'Examples'} items={from('must')} pick={(must) => change({ must })} />
            <div className="fd-hours"><span id="fd-hours">How many hours do you have for it?</span><div className="chips" role="group" aria-labelledby="fd-hours">{['4', '8', '12', '20'].map((h) => <button key={h} type="button" className="chip" aria-pressed={d.hours === h} onClick={() => change({ hours: d.hours === h ? '' : h })}>{h} h</button>)}<input className="input" inputMode="decimal" aria-label="Another number of hours" aria-invalid={free === undefined} placeholder="hours" value={d.hours} onChange={(e) => change({ hours: e.target.value })} /></div><small className="muted">Foundry compares them with your estimates. Empty means not known.</small></div>
            <Field label="What will it not do? (optional)"><input className="input" value={d.not} onChange={(e) => change({ not: e.target.value })} /></Field></> },
        { id: 'proof', name: 'Proof', title: 'How will you know that it works?', note: 'Something you can see or count.', skips: !d.measure.trim(), body: <>{big('measure', 'How you will know')}<Examples label={near.length ? 'Example for this outcome' : 'Examples'} items={from('measure')} pick={(measure) => change({ measure })} /></> },
        { id: 'ready', name: 'Ready', title: 'What do you call it?', note: 'A working name is fine. Everything can be changed later, and nothing leaves this computer.', missing: !d.name.trim() && 'Give it a name',
          body: <><input className="input big" maxLength={300} aria-label="Name" value={d.name} onChange={(e) => change({ name: e.target.value })} />
            <Answers items={[['Outcome', 'outcome', d.outcome.trim()], ['Problem', 'problem', d.problem.trim()], ['First user', 'people', d.audience.trim()], ['First slice', 'slice', [d.must.trim(), d.must.trim() && free ? `${free} h` : ''].filter(Boolean).join(', ')], ['Proof', 'proof', d.measure.trim()]]} /></> },
      ]} />
  );
}
function Sheet({ draft: d, hours, step }: { draft: Draft; hours: number | null; step: string }) {
  const slot = (id: string, name: string, text: string, none: string, big?: boolean) => <div className="gd-part"><span>{name}</span><p className={`gd-slot ${big ? 'fd-big' : ''}`} data-open={!text.trim()} data-now={step === id}>{text.trim() || none}</p></div>;
  return (
    <section className="gd-sheet panel" aria-label="Your brief so far">
      <h2>{d.name.trim() || 'Your brief'}</h2>
      {slot('outcome', 'Outcome', d.outcome, 'What somebody can do', true)}
      <div className="fd-sheet-two">{slot('problem', 'Problem', d.problem, 'What goes wrong today')}{slot('people', 'First user', d.audience, 'Who uses it first')}</div>
      <div className="gd-part"><span>First slice</span><div className="gd-slot fd-sheet-slice" data-open={!d.must.trim()} data-now={step === 'slice'}><p>{d.must.trim() || 'The one thing it must do'}</p>{hours ? <><EmptyHours count={hours} /><p className="muted">{hours} h, to be filled with small tasks</p></> : null}</div></div>
      {d.not.trim() ? slot('not', 'Not doing', d.not, '') : null}
      {slot('proof', 'How you will know', d.measure, 'What you will see or count')}
    </section>
  );
}
