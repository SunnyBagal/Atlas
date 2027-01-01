import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Sparkles } from 'lucide-react';
import { type ReactNode, useEffect, useRef, useState } from 'react';
import { Link, useSearchParams } from 'react-router';
import { ApiError } from '@/api/client';
import { type Claim, type Access, type ClaimKind, type Evidence, type Paper, type PaperKind, type Publication, type ReadState, type ReviewField, research, researchQ, type ShareTarget, type Stance, type SuggestPart, type Triage } from '@/api/research';
import { approvalPage } from '@/app/names';
import { Button, Field, InlineError, Loading, Overlay, toast, toastError } from '@/ui/kit';
import './research.css';

export const ACCESS: Record<Access, string> = { full_text: 'Full text', abstract_only: 'Abstract only', metadata_only: 'No text' };
export const KIND: Record<PaperKind, string> = { preprint: 'Preprint', article: 'Article', report: 'Report', other: 'Other' };
export const PUBLICATION: Record<Publication, string> = { current: 'Current version', superseded: 'Superseded by a newer version', withdrawn: 'Withdrawn', unknown: 'Not checked' };
export const READ: Record<ReadState, string> = { unread: 'Unread', reading: 'Reading', read: 'Read' };
export const BASIS = { full_text: 'the full text', abstract: 'the abstract only', metadata: 'the title and authors only' } as const;
export const CLAIM: Record<ClaimKind, string> = { claim: 'Claim', result: 'Result', limitation: 'Limitation', hypothesis: 'Hypothesis' };
/** The owner's judgement in words. A passage against a supported claim must not be hidden behind the green word. */
export const judged = (c: Claim): [text: string, tone: string] => { const against = c.evidence.filter((e) => e.relation === 'contradicts').length; return c.stance === 'supported' && against ? [`Supported, but ${against === 1 ? 'one passage speaks' : `${against} passages speak`} against it`, 'warn'] : STANCE[c.stance]; };
export const STANCE: Record<Stance, [string, string]> = { supported: ['Supported', 'good'], contradicted: ['Contradicted', 'bad'], unclear: ['Unclear', 'muted'] };
export const FIELD: Record<ReviewField, string> = { question: 'Research question', background: 'Background', method: 'Method', data: 'Data', baselines: 'Baselines', metrics: 'Metrics', assumptions: 'Assumptions', limitations: 'Limitations', critique: 'My critique', replication: 'How to repeat it' };
export const FIELDS = Object.keys(FIELD) as ReviewField[];

export const byline = (p: Pick<Paper, 'authors' | 'year'>) => [p.authors.length > 3 ? `${p.authors.slice(0, 2).join(', ')} and ${p.authors.length - 2} more` : p.authors.join(', ') || 'Authors unknown', p.year ?? 'year unknown'].join(', ');
export const identity = (p: Pick<Paper, 'doi' | 'arxiv_id' | 'identifiers'>) => (!p.doi && !p.arxiv_id ? 'No identifier' : p.identifiers === 'verified' ? 'Identifier verified' : 'Identifier not verified');
export const score = (t: Triage | null) => (!t ? 'Not rated' : t.total === null ? 'Rating incomplete' : `${t.total} of 12`);
export const place = (e: Pick<Evidence, 'page' | 'section'>) => [e.page === null ? 'page unknown' : `page ${e.page}`, e.section].filter(Boolean).join(', ');
export const lines = (text: string) => text.split('\n').map((l) => l.trim()).filter(Boolean);
/** Empty is unknown (null). Anything that is not a number is undefined. */
export const readNumber = (text: string): number | null | undefined => { const t = text.trim().replace(',', '.'); if (!t) return null; const n = Number(t); return Number.isFinite(n) ? n : undefined; };
/** The quote an address points to: passage, first and last code point, version. */
export type Spot = { passage: string; start: number; end: number; version: string };
export const writeSpot = (e: Pick<Evidence, 'passage_id' | 'start' | 'end' | 'version_id'>) => [e.passage_id, e.start, e.end, e.version_id].join('~');
export function readSpot(text: string | null): Spot | null {
  const [passage, start, end, version] = text?.split('~') ?? [];
  return passage && version && Number(end) > Number(start) ? { passage, start: Number(start), end: Number(end), version } : null;
}

/** A write that refreshes everything Prism shows. Pass `quiet` when the form shows the error itself. */
export function useAct<I, O>(mutationFn: (input: I) => Promise<O>, options: { done?: string; after?: (out: O) => void; quiet?: boolean; gone?: string } = {}) {
  const client = useQueryClient();
  return useMutation({
    mutationFn,
    onSuccess: async (out) => {
      await Promise.all(['research', 'handoffs', 'approvals', 'notifications', 'home'].map((key) => client.invalidateQueries({ queryKey: [key], predicate: (query) => options.gone === undefined || !query.queryKey.includes(options.gone) })));
      if (options.done) toast(options.done);
      options.after?.(out);
    },
    onError: (error) => {
      // Somebody else was faster, so what this page shows is old. Forms keep what was typed.
      if (error instanceof ApiError && error.status === 409) void client.invalidateQueries({ queryKey: ['research'] });
      if (!options.quiet) toastError(error);
    },
  });
}
/** For a step without a form of its own: the page is fresh again after a conflict, so the step can be repeated. */
export const again = (error: unknown) => (error instanceof ApiError && error.code === 'version_conflict' ? new Error('This changed somewhere else, so nothing was saved. The page is up to date now. Check it, then try again.') : error);
/** When work in the background ends, everything that was read before it is old: lists, texts, the time of the last answer. */
export function useSettled(busy: boolean) {
  const client = useQueryClient();
  const before = useRef(busy);
  useEffect(() => { if (before.current && !busy) void client.invalidateQueries({ queryKey: ['research'] }); before.current = busy; }, [busy, client]);
}
/** Several parameters in one step, so that Back undoes them together. */
export function useGo() {
  const [params, setParams] = useSearchParams();
  const go = (patch: Record<string, string | null>, replace = false) => setParams((old) => { const next = new URLSearchParams(old); for (const [k, v] of Object.entries(patch)) if (v === null) next.delete(k); else next.set(k, v); return next; }, { replace });
  return [params, go] as const;
}
export function Lines({ value, onChange, rows = 2 }: { value: string[]; onChange: (next: string[]) => void; rows?: number }) {
  const [text, setText] = useState(value.join('\n'));
  return <textarea className="input" rows={Math.max(rows, value.length + 1)} value={text} onChange={(e) => { setText(e.target.value); onChange(lines(e.target.value)); }} />;
}
export function Options<K extends string>({ of }: { of: Record<K, string> }) { return <>{(Object.keys(of) as K[]).map((k) => <option key={k} value={k}>{of[k]}</option>)}</>; }
/** Asks before something is removed for good. */
export function Confirm({ open, title, children, label, pending, error, yes, close }: { open: boolean; title: string; children: ReactNode; label: string; pending: boolean; error?: unknown; yes: () => void; close: () => void }) {
  return <Overlay open={open} onClose={close} title={title}><div className="stack"><p>{children}</p><InlineError error={error} /><div className="row"><Button variant="danger" why={pending && 'Working'} onClick={yes}>{label}</Button><Button onClick={close}>Keep it</Button></div></div></Overlay>;
}

const TO: Record<ShareTarget, string> = { radar: 'Radar, for a product decision', forge: 'Forge, to learn from it', lens: 'Lens, to evaluate it', signal: 'Signal, to write about it' };
export function Share({ kind, id, title, close }: { kind: 'reviews' | 'experiments'; id: string; title: string; close: () => void }) {
  const [to, setTo] = useState<ShareTarget>('radar');
  const [note, setNote] = useState('');
  const act = useAct(() => research.share(kind, id, { to, note: note.trim() }), { quiet: true });
  return (
    <Overlay open onClose={close} title={`Share "${title}"`}>
      {act.isSuccess ? <div className="stack"><p>Nothing is shared yet. It waits for your approval.</p><div><Link className="btn primary" to={approvalPage(act.data?.approval_id)}>Review the request</Link></div></div> : (
        <form className="stack" onSubmit={(e) => { e.preventDefault(); if (!act.isPending) act.mutate(undefined); }}>
          <Field label="Share with"><select className="input" value={to} onChange={(e) => setTo(e.target.value as ShareTarget)}><Options of={TO} /></select></Field>
          <Field label="Note (optional)" hint="It is sent with the text"><textarea className="input" rows={2} value={note} onChange={(e) => setNote(e.target.value)} /></Field>
          <p className="muted">{kind === 'reviews' ? 'The text has the paper, your review and its claims with their quotes.' : 'The text has the locked plan and its deviations. Runs, code and the finding stay here.'} You can read all of it before you approve. Your highlights and notes stay here.</p>
          <InlineError error={act.error} /><div><Button type="submit" variant="primary">Ask for approval</Button></div>
        </form>)}
    </Overlay>
  );
}

/** Asks a model for one part of a draft. Nothing changes until an item is accepted. */
export function Suggest({ paper, review, part, label, why, renderItem }: { paper: string; review: string; part: SuggestPart; label: string; why?: string | false; renderItem: (after: Record<string, unknown>) => ReactNode }) {
  const all = useQuery(researchQ.suggestions(paper));
  const ask = useAct(() => research.suggest(paper, review, part));
  const decide = useAct((i: { id: string; item: string; decision: 'accept' | 'reject' }) => research.decide(i.id, i.item, i.decision));
  const last = all.data?.items.find((s) => s.part === part && s.review_id === review);
  const open = last?.status === 'ready' ? last.items.filter((i) => !i.decision) : [];
  const writing = last?.status === 'generating' || ask.isPending;
  return (
    <div className="stack">
      {open.length ? null : <div><Button small why={why || (writing && 'Prism is still writing')} onClick={() => ask.mutate(undefined)}><Sparkles />{label}</Button></div>}
      {writing ? <Loading lines={2} label="Writing suggestions" /> : null}
      <InlineError error={all.error} />
      {last?.status === 'failed' ? <p className="note bad-edge" role="alert">No suggestion was written. {last.reason ? `${last.reason} ` : ''}Nothing changed.</p> : null}
      {last?.status === 'ready' && last.dropped > 0 ? <p className="muted">{last.dropped === 1 ? '1 suggestion was left out, because its quote is not in the paper or it broke a rule.' : `${last.dropped} suggestions were left out, because their quotes are not in the paper or they broke a rule.`}</p> : null}
      {last?.status === 'ready' && !last.items.length && !last.dropped ? <p className="muted">There is nothing to suggest.</p> : null}
      {open.length ? <section aria-label="Suggestions" className="stack">
        <p className="muted">{last!.is_mock ? 'Written by the mock model, so this is sample text.' : `Written by ${last!.model ?? 'an unknown model'}.`} Nothing changes until you accept.</p>
        <ul className="rs-rows">{open.map((i) => <li key={i.id} className="stack">{renderItem(i.after)}<p className="muted">{i.reason}</p><div className="row">{(['accept', 'reject'] as const).map((decision) => <Button key={decision} small variant={decision === 'accept' ? 'default' : 'plain'} why={decide.isPending && 'Saving'} onClick={() => decide.mutate({ id: last!.id, item: i.id, decision })}>{decision === 'accept' ? 'Accept' : 'Reject'}</Button>)}</div></li>)}</ul>
      </section> : null}
    </div>
  );
}
