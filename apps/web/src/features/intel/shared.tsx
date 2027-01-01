import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { ExternalLink, Plus, Sparkles } from 'lucide-react';
import { type ReactNode, useEffect, useRef, useState } from 'react';
import { useSearchParams } from 'react-router';
import { ApiError } from '@/api/client';
import { type Counts, type Decision, type FeatureState, type FeedbackKind, intel, intelQ, type Outcome, type Part, type Range, type Recommendation, type Scope, type Strength } from '@/api/intel';
import { useSubject } from '@/app/hooks';
import { plural } from '@/ui/format';
import { Button, Field, InlineError, Loaded, Loading, Overlay, toast, toastError } from '@/ui/kit';
import { DecisionForm } from './decision-form';
import './intel.css';

export const ADVICE: Record<Recommendation, string> = { build: 'Build it', reuse: 'Use what exists', investigate: 'Find out more', defer: 'Wait', stop: 'Stop' };
export const STRENGTH: Record<Strength, string> = { observed: 'Seen by you', independent: 'Independent source', vendor: 'Said by the vendor', guess: 'A guess' };
export const FEEDBACK: Record<FeedbackKind, string> = { usage: 'Use', purchase: 'Purchase', complaint: 'Complaint', request: 'Request', opinion: 'Opinion' };
export const STATE: Record<FeatureState, string> = { observed: 'Does it', vendor_claimed: 'Says it does', contradicted: 'Sources disagree', unavailable: 'Does not', unknown: 'Unknown' };
export const OUTCOME: Record<Outcome, string> = { success: 'The claim held', stop: 'The stop rule was met', inconclusive: 'It did not settle the question' };
export const today = () => new Intl.DateTimeFormat('sv-SE').format(new Date());
/** Records and origins are always named together. Three copies of one post are one origin. */
export const counted = (c: Counts) => `${plural(c.records, 'record')} from ${plural(c.origins, 'origin')}${c.denominator ? `. ${c.denominator.n} of ${c.denominator.of} in the group "${c.denominator.group}"` : ''}`;
export const scope = (s: Scope) => { const text = [s.plan && `${s.plan} plan`, s.region, s.user_type?.toLowerCase()].filter(Boolean).join(', '); return text ? text.charAt(0).toUpperCase() + text.slice(1) : 'Plan not known'; };
export const textOr = (text: string | null | undefined, none = 'Not written yet') => text?.trim() ? <>{text}</> : <span className="muted">{none}</span>;

const NAMES: Record<string, string> = { question: 'Question', user: 'Who has the problem', situation: 'When it happens', workaround: 'What they do today', friction: 'What is wrong', outcome: 'A good result', distribution: 'How it would reach them', hypothesis: 'What you expect', revisit_when: 'Look again when', hours_ceiling: 'Most hours to spend', hours_cap: 'Most hours', decide_by: 'Decide by', reason: 'Reason', wrong_if: 'Wrong if', name: 'Name', aliases: 'Other names', url: 'Address', text: 'Text', csv: 'Rows', plan: 'Plan', region: 'Region', user_type: 'For whom', page_version: 'Version', failure: 'Why not', price: 'Price', task: 'Task', title: 'What it shows', excerpt: 'Excerpt', observed_on: 'Date', best_for: 'Strongest support', best_against: 'Strongest objection', decisive_reason: 'What decides it', learning_artifact: 'What you will have learned', demand_behaviour: 'Behaviour that would show demand', stop_rule: 'Stop if', unresolved: 'Still open', claim: 'What you want to know', unit: 'What one try is', success_if: 'It holds if', stop_if: 'Stop if', if_success: 'Then you will', if_failure: 'Otherwise you will', prediction: 'What you expect', result: 'What happened', owner_decision: 'What you decide now', trigger: 'When it happens', consequence: 'What follows from it', asked: 'The group', note: 'Note' };
const FAULT: Record<string, string> = { string_too_long: 'is too long', too_long: 'has too many entries', string_too_short: 'is empty', missing: 'is missing', less_than_equal: 'is too high', less_than: 'is too high', greater_than: 'is too low', greater_than_equal: 'is too low' };
/** For refused input the API names the fields and says only "Invalid request". The owner gets the names of the form. */
export function plainer(error: unknown): unknown {
  if (!(error instanceof ApiError) || error.code !== 'validation_error' || !Array.isArray(error.details)) return error;
  const parts = (error.details as { loc: (string | number)[]; type: string }[]).map(({ loc, type }) => { const field = loc.findLast((l) => typeof l === 'string' && l in NAMES); return field ? `${NAMES[field]} ${FAULT[type] ?? 'is not valid'}` : null; }).filter(Boolean);
  return parts.length ? new ApiError(error.status, error.code, `${[...new Set(parts)].join('. ')}.`, error.details) : error;
}

/** A write that refreshes everything Radar shows. Pass `quiet` when the form shows the error itself, and `closes` when a conflict closes that form. */
export function useAct<I, O>(mutationFn: (input: I) => Promise<O>, options: { done?: string; after?: (out: O) => void; quiet?: boolean; closes?: boolean } = {}) {
  const client = useQueryClient();
  // A form that is gone by the time of the answer must not close the one that was opened after it.
  const here = useRef(false);
  useEffect(() => { here.current = true; return () => { here.current = false; }; }, []);
  return useMutation({
    mutationFn: (input: I) => mutationFn(input).catch((error: unknown) => { throw plainer(error); }),
    onSuccess: async (out) => {
      await Promise.all(['intel', 'handoffs', 'approvals', 'notifications', 'home', 'artifacts'].map((key) => client.invalidateQueries({ queryKey: [key] })));
      if (options.done) toast(options.done);
      if (here.current) options.after?.(out);
    },
    onError: async (error) => {
      const conflict = error instanceof ApiError && error.status === 409;
      // The message offers the saved version, so that must be here before the message is.
      if (conflict) await client.invalidateQueries({ queryKey: ['intel'] });
      if (!options.quiet) toastError(error);
      else if (conflict && options.closes) toast('This was changed in another window, so nothing was saved. You see the newest version.', 'bad');
    },
  });
}
/** Which form is open. It is in the address, so that the palette and the back button work. */
export function useForm(): [string | null, (next: string | null) => void] {
  const [params, setParams] = useSearchParams();
  return [params.get('form'), (next) => setParams((old) => { const p = new URLSearchParams(old); if (next) p.set('form', next); else p.delete('form'); return p; }, { replace: !next })];
}

const LAST = 'atlas.radar.decision';
export const remember = (id: string) => localStorage.setItem(LAST, id);
/** The decision that Alternatives, Feedback, Changes and Trials are about. Only its id is remembered. */
export function Frame({ children }: { children: (decision: Decision) => ReactNode }) {
  const [params, setParams] = useSearchParams();
  const asked = params.get('decision') ?? localStorage.getItem(LAST);
  return <Loaded query={useQuery(intelQ.decisions())} lines={9}>{({ items }) => {
    const current = items.find((d) => d.id === asked) ?? items.find((d) => d.status !== 'decided') ?? items[0];
    return current ? <Inside key={current.id} decision={current} all={items} choose={(id) => { remember(id); setParams({ decision: id }); }}>{children(current)}</Inside> : <First done={(id) => { remember(id); setParams({ decision: id }); }} />;
  }}</Loaded>;
}
function Inside({ decision: d, all, choose, children }: { decision: Decision; all: Decision[]; choose: (id: string) => void; children: ReactNode }) {
  useEffect(() => remember(d.id), [d.id]);
  useSubject('product_decision', d.id, `the decision "${d.question}"`);
  return (
    <div className="rd">
      <header className="rd-head">{all.length === 1 ? <strong className="clip">{d.question}</strong> : <select className="input" aria-label="Decision" value={d.id} onChange={(e) => choose(e.target.value)}>{all.map((x) => <option key={x.id} value={x.id}>{x.question}</option>)}</select>}
        <p className="muted clip">{d.status === 'decided' ? `Decided: ${ADVICE[d.recommendation!].toLowerCase()}` : 'Not decided'}{d.is_demo ? ', synthetic data' : ''}</p></header>
      <div className="rd-body" data-scroll>{children}</div>
    </div>
  );
}
export function First({ done }: { done: (id: string) => void }) {
  return <div className="page rd-narrow"><div className="page-head"><div><h1>Which product question is open?</h1><p>Write the question and what you expect. Then compare it with what you do today and with doing nothing.</p></div></div><DecisionForm decision={null} close={(made) => { if (made) done(made.id); }} /></div>;
}

export function Confirm({ title, children, label, run, close }: { title: string; children: ReactNode; label: string; run: () => Promise<unknown>; close: () => void }) {
  const act = useAct(run, { quiet: true, after: close });
  return <Overlay open onClose={close} title={title}><div className="stack">{children}<InlineError error={act.error} /><div className="row"><Button variant="danger" why={act.isPending && 'Deleting'} onClick={() => act.mutate(undefined)}>{label}</Button><Button variant="plain" onClick={close}>Keep it</Button></div></div></Overlay>;
}
/** Only web addresses become links. Everything else is shown as text. */
export function Source({ url, label }: { url: string | null; label?: string }) {
  if (!url) return <span className="muted">No address</span>;
  return /^https?:\/\//i.test(url) ? <a className="link wrap-any" href={url} target="_blank" rel="noreferrer noopener">{label ?? url.replace(/^https?:\/\//i, '')}<ExternalLink className="rd-out" aria-hidden /><span className="sr"> (opens in a new tab)</span></a> : <span className="wrap-any">{url}</span>;
}
const number = (text: string) => { const t = text.trim().replace(',', '.'); const n = Number(t); return t && Number.isFinite(n) && n >= 0 ? n : undefined; };
/** Why an address cannot be saved. Empty is fine. */
export const badUrl = (url: string | null | undefined) => url?.trim() && !/^https?:\/\/\S+$/i.test(url.trim()) ? 'The address must start with http:// or https://' : null;
export const readNumber = (text: string): number | null | undefined => (text.trim() ? number(text) : null);
/** Two numbers from 0, the lower one first. Undefined while it is neither. */
export function RangeInput({ label, hint, value, onChange }: { label: string; hint?: string; value: Range | undefined; onChange: (next: Range | undefined) => void }) {
  const [text, setText] = useState({ low: value ? String(value.low) : '', high: value ? String(value.high) : '' });
  const set = (patch: Partial<typeof text>) => { const next = { ...text, ...patch }; setText(next); const low = number(next.low); const high = number(next.high); onChange(low !== undefined && high !== undefined && low <= high ? { low, high } : undefined); };
  const bad = Boolean(text.low && text.high) && !value;
  return <fieldset className="field"><legend>{label}</legend><div className="row"><input className="input" inputMode="decimal" aria-label={`${label}, lowest`} aria-invalid={bad} value={text.low} onChange={(e) => set({ low: e.target.value })} /><span className="muted">to</span><input className="input" inputMode="decimal" aria-label={`${label}, highest`} aria-invalid={bad} value={text.high} onChange={(e) => set({ high: e.target.value })} /></div>{bad ? <small className="bad">Two numbers from 0, the lower one first</small> : hint ? <small>{hint}</small> : null}</fieldset>;
}

/** Asks a model for proposals. Nothing changes until one is accepted. */
export function Suggest({ decision, part, label, render, accepting, why }: { decision: string; part: Part; label: string; render: (after: Record<string, unknown>) => ReactNode; /** Called at the click. What it returns runs when the answer is here. */ accepting?: (after: Record<string, unknown>) => () => void; why?: string | false }) {
  const all = useQuery(intelQ.suggestions(decision));
  const ask = useAct(() => intel.suggest(decision, part));
  const decide = useAct(({ id, item, decision: d }: { id: string; item: string; decision: 'accept' | 'reject' }) => intel.decideSuggestion(id, item, d));
  const last = all.data?.items.find((s) => s.part === part);
  const open = last?.status === 'ready' ? last.items.filter((i) => !i.decision) : [];
  const writing = last?.status === 'generating' || ask.isPending;
  return (
    <div className="stack">
      {open.length ? null : <div><Button small why={writing ? 'Radar is still writing' : why} onClick={() => ask.mutate(undefined)}><Sparkles />{label}</Button></div>}
      {writing ? <Loading lines={2} label="Writing suggestions" /> : null}
      {last?.status === 'failed' ? <p className="note bad-edge" role="alert">No suggestion was written. {last.reason ? `${last.reason} ` : ''}Nothing changed.</p> : null}
      {last?.status === 'ready' && last.dropped > 0 ? <p className="muted">{plural(last.dropped, 'suggestion')} left out because of a broken rule.</p> : null}
      {last?.status === 'ready' && !last.items.length && !last.dropped ? <p className="muted">There is nothing to suggest.</p> : null}
      {open.length ? <section aria-label="Suggestions" className="stack"><p className="muted">{last!.is_mock ? 'Written by the mock model, so this is sample text.' : `Written by ${last!.model ?? 'an unknown model'}.`} Nothing changes until you accept.</p>
        <ul className="rd-suggestions">{open.map((i, n) => <li key={i.id}><div className="stack tight grow">{render(i.after)}<p className="muted">{i.reason}</p></div>
          <div className="row"><Button small aria-label={`Accept suggestion ${n + 1}`} why={decide.isPending && 'Saving'} onClick={() => { const put = accepting?.(i.after); decide.mutate({ id: last!.id, item: i.id, decision: 'accept' }, { onSuccess: put }); }}>Accept</Button><Button small variant="plain" aria-label={`Reject suggestion ${n + 1}`} why={decide.isPending && 'Saving'} onClick={() => decide.mutate({ id: last!.id, item: i.id, decision: 'reject' })}>Reject</Button></div></li>)}</ul></section> : null}
    </div>
  );
}
/** The way through a view that has nothing yet. The step that comes next has the button. */
export function Steps({ title, main, next = 0, steps }: { title: string; main?: boolean; next?: number; steps: readonly (readonly [title: string, text: string, button?: ReactNode])[] }) {
  const Title = main ? 'h1' : 'h2', Step = main ? 'h2' : 'h3';
  return <section className="rd-start" aria-label={title}><Title>{title}</Title><ol>{steps.map(([name, text, button], i) => <li key={name} data-state={i < next ? 'done' : i === next ? 'next' : undefined}><Step>{name}{i < next ? <span className="muted"> Done</span> : null}</Step><p className="muted">{text}</p>{i === next ? button : null}</li>)}</ol></section>;
}
export const AddButton = ({ children, onClick, why, primary }: { children: ReactNode; onClick: () => void; why?: string | false; primary?: boolean }) => <Button small={!primary} variant={primary ? 'primary' : 'default'} why={why} onClick={onClick}><Plus />{children}</Button>;
export const Area = ({ label, hint, value, onChange, rows = 2 }: { label: string; hint?: string; value: string; onChange: (text: string) => void; rows?: number }) => <Field label={label} hint={hint}><textarea className="input" rows={rows} value={value} onChange={(e) => onChange(e.target.value)} /></Field>;
export const Line = ({ label, hint, value, onChange, type }: { label: string; hint?: string; value: string; onChange: (text: string) => void; type?: string }) => <Field label={label} hint={hint}><input className="input" type={type} max={type === 'date' ? '2100-12-31' : undefined} value={value} onChange={(e) => onChange(e.target.value)} /></Field>;
