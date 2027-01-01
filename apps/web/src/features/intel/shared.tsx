import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { ExternalLink, Plus, Sparkles } from 'lucide-react';
import { type ReactNode, useEffect, useState } from 'react';
import { useSearchParams } from 'react-router';
import { ApiError } from '@/api/client';
import { type Counts, type Decision, type FeedbackKind, intel, intelQ, type Part, type Range, type Recommendation, type Scope, type Strength } from '@/api/intel';
import { useSubject } from '@/app/hooks';
import { plural } from '@/ui/format';
import { Button, Field, InlineError, Loaded, Loading, Overlay, toast, toastError } from '@/ui/kit';
import { DecisionForm } from './decision-form';
import './intel.css';

export const ADVICE: Record<Recommendation, string> = { build: 'Build it', reuse: 'Use what exists', investigate: 'Find out more', defer: 'Wait', stop: 'Stop' };
export const STRENGTH: Record<Strength, string> = { observed: 'Seen by you', independent: 'Independent source', vendor: 'Said by the vendor', guess: 'A guess' };
export const FEEDBACK: Record<FeedbackKind, string> = { usage: 'Use', purchase: 'Purchase', complaint: 'Complaint', request: 'Request', opinion: 'Opinion' };
export const today = () => new Intl.DateTimeFormat('sv-SE').format(new Date());
/** Records and origins are always named together. Three copies of one post are one origin. */
export const counted = (c: Counts) => `${plural(c.records, 'record')} from ${plural(c.origins, 'origin')}${c.denominator ? `. ${c.denominator.n} of ${c.denominator.of} in the group "${c.denominator.group}"` : ''}`;
export const scope = (s: Scope) => { const text = [s.plan && `${s.plan} plan`, s.region, s.user_type?.toLowerCase()].filter(Boolean).join(', '); return text ? text.charAt(0).toUpperCase() + text.slice(1) : 'Plan not known'; };
export const textOr = (text: string | null | undefined, none = 'Not written yet') => text?.trim() ? <>{text}</> : <span className="muted">{none}</span>;

/** A write that refreshes everything Radar shows. Pass `quiet` when the form shows the error itself. */
export function useAct<I, O>(mutationFn: (input: I) => Promise<O>, options: { done?: string; after?: (out: O) => void; quiet?: boolean } = {}) {
  const client = useQueryClient();
  return useMutation({
    mutationFn,
    onSuccess: async (out) => {
      await Promise.all(['intel', 'handoffs', 'approvals', 'notifications', 'home', 'artifacts'].map((key) => client.invalidateQueries({ queryKey: [key] })));
      if (options.done) toast(options.done);
      options.after?.(out);
    },
    onError: (error) => {
      if (error instanceof ApiError && error.status === 409) void client.invalidateQueries({ queryKey: ['intel'] });
      if (!options.quiet) toastError(error);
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
export function Suggest({ decision, part, label, render, accepted, why }: { decision: string; part: Part; label: string; render: (after: Record<string, unknown>) => ReactNode; accepted?: (after: Record<string, unknown>) => void; why?: string | false }) {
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
          <div className="row"><Button small aria-label={`Accept suggestion ${n + 1}`} why={decide.isPending && 'Saving'} onClick={() => decide.mutate({ id: last!.id, item: i.id, decision: 'accept' }, { onSuccess: () => accepted?.(i.after) })}>Accept</Button><Button small variant="plain" aria-label={`Reject suggestion ${n + 1}`} why={decide.isPending && 'Saving'} onClick={() => decide.mutate({ id: last!.id, item: i.id, decision: 'reject' })}>Reject</Button></div></li>)}</ul></section> : null}
    </div>
  );
}
export const AddButton = ({ children, onClick, why, primary }: { children: ReactNode; onClick: () => void; why?: string | false; primary?: boolean }) => <Button small={!primary} variant={primary ? 'primary' : 'default'} why={why} onClick={onClick}><Plus />{children}</Button>;
export const Area = ({ label, hint, value, onChange, rows = 2 }: { label: string; hint?: string; value: string; onChange: (text: string) => void; rows?: number }) => <Field label={label} hint={hint}><textarea className="input" rows={rows} value={value} onChange={(e) => onChange(e.target.value)} /></Field>;
export const Line = ({ label, hint, value, onChange, type }: { label: string; hint?: string; value: string; onChange: (text: string) => void; type?: string }) => <Field label={label} hint={hint}><input className="input" type={type} max={type === 'date' ? '2100-12-31' : undefined} value={value} onChange={(e) => onChange(e.target.value)} /></Field>;
