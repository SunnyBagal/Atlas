import { useQuery } from '@tanstack/react-query';
import { memo, useState } from 'react';
import { type Annotation, type Claim, type ClaimInput, type ClaimKind, type Colour, type Evidence, type EvidenceInput, type Passage, type Relation, research, researchQ, type Result, type ResultInput, type Review } from '@/api/research';
import { sentences, toPoints } from '@/features/content/text';
import { Button, Field, InlineError, Loading, Overlay } from '@/ui/kit';
import { CLAIM, Options, place, type Spot, useAct } from './shared';

export const COLOUR: Record<Colour, string> = { yellow: 'Yellow', green: 'Green', blue: 'Blue', red: 'Red' };
export const evidenceIn = ({ passage_id, start, end, relation }: Evidence): EvidenceInput => ({ passage_id, start, end, relation });
export const claimIn = (c: Claim): ClaimInput => ({ text: c.text, by: c.by, kind: c.kind, stance: c.stance, evidence: c.evidence.map(evidenceIn) });
export const resultIn = (r: Result): ResultInput => ({ ...r, evidence: r.evidence ? evidenceIn(r.evidence) : null });

type Piece = { text: string; mark: Pick<Annotation, 'id' | 'colour' | 'note'> | null; active: boolean };
/** Cuts a passage at every border of a highlight or of the open quote. Positions are code points. */
export function pieces(text: string, marks: Annotation[], active: Pick<Spot, 'start' | 'end'> | null): Piece[] {
  const all = [...text];
  const cuts = [...new Set([0, all.length, ...marks.flatMap((m) => [m.start, m.end]), ...(active ? [active.start, active.end] : [])])].filter((n) => n >= 0 && n <= all.length).toSorted((a, b) => a - b);
  return cuts.slice(0, -1).map((from, i) => ({ text: all.slice(from, cuts[i + 1]).join(''), mark: marks.findLast((m) => m.start <= from && m.end > from) ?? null, active: Boolean(active && active.start <= from && active.end > from) }));
}
/** What is selected inside one passage, or null when the selection leaves it. */
export function selectedIn(box: HTMLElement, text: string): { start: number; end: number } | null {
  const s = getSelection();
  if (!s?.rangeCount || s.isCollapsed) return null;
  const range = s.getRangeAt(0);
  if (!box.contains(range.startContainer) || !box.contains(range.endContainer)) return null;
  const before = document.createRange(); before.selectNodeContents(box); before.setEnd(range.startContainer, range.startOffset);
  const raw = range.toString(); const at = before.toString().length + raw.length - raw.trimStart().length; const words = raw.trim();
  return words ? { start: toPoints(text, at), end: toPoints(text, at + words.length) } : null;
}
/** The text of a paper is always plain text. React escapes it, and nothing here reads it as HTML or Markdown. */
export const PassageText = memo(function PassageText({ passage: p, marks, active, quote, select }: { passage: Passage; marks: Annotation[]; active: Spot | null; quote: (p: Passage) => void; select: (p: Passage, range: { start: number; end: number } | null) => void }) {
  return (
    <div className="rs-passage" id={p.id} data-active={active ? true : undefined}>
      {/* oxlint-disable-next-line jsx-a11y/no-noninteractive-element-interactions -- the button next to it does the same from the keyboard */}
      <p className="rs-words" onMouseUp={(e) => { const box = e.currentTarget; select(p, selectedIn(box, p.text)); }}>{pieces(p.text, marks, active).map((x, i) => x.mark || x.active ? <mark key={i} data-colour={x.mark?.colour} data-active={x.active || undefined} title={x.mark?.note || undefined}>{x.text}</mark> : x.text)}</p>
      <Button small variant="plain" className="rs-quote" aria-label={`Quote from: ${p.text.slice(0, 60)}`} onClick={() => quote(p)}>Quote</Button>
    </div>
  );
});

export type Draft = { passage: Passage; start: number; end: number };
const whole = (text: string) => sentences(text).flatMap((s) => { const a = s.index + s.segment.length - s.segment.trimStart().length; const b = s.index + s.segment.trimEnd().length; return b > a ? [{ start: toPoints(text, a), end: toPoints(text, b), text: text.slice(a, b) }] : []; });
export const firstSentence = (p: Passage): Draft => { const s = whole(p.text)[0]; return { passage: p, start: s?.start ?? 0, end: s?.end ?? [...p.text].length }; };
/** Grows or shrinks the quote by whole sentences. It always stays one piece. */
export function toggleSentence(all: { start: number; end: number }[], now: { start: number; end: number }, i: number) {
  const inside = all.flatMap((s, n) => (s.start < now.end && s.end > now.start ? [n] : []));
  let [lo, hi] = [inside[0] ?? i, inside.at(-1) ?? i];
  if (i < lo) lo = i; else if (i > hi) hi = i; else if (lo < hi && i === lo) lo++; else if (lo < hi) hi = i === hi ? hi - 1 : i;
  return { start: all[lo]!.start, end: all[hi]!.end };
}
const emptyResult: ResultInput = { metric: '', value: null, unit: null, dataset: null, split: null, n: null, baseline: null, evidence: null };
/** Turns words of the paper into a highlight, a claim, a result or a quote for one of those. */
export function MarkForm({ paper, draft, close, made }: { paper: string; draft: Draft; close: () => void; made: (r: Review | null) => void }) {
  const { passage } = draft;
  const [range, setRange] = useState({ start: draft.start, end: draft.end });
  const [use, setUse] = useState('mark');
  const [relation, setRelation] = useState<Relation>('supports');
  const [colour, setColour] = useState<Colour>('yellow');
  const [note, setNote] = useState('');
  const [claim, setClaim] = useState({ text: '', by: 'authors' as Claim['by'], kind: 'claim' as ClaimKind });
  const [result, setResult] = useState(emptyResult);
  const [fine, setFine] = useState(true);
  const reviews = useQuery(researchQ.reviews({ status: 'draft' }));
  const papers = useQuery(researchQ.allPapers());
  const drafts = reviews.data?.items ?? [];
  const own = drafts.find((r) => r.paper_id === paper) ?? null;
  const evidence: EvidenceInput = { passage_id: passage.id, ...range, relation };
  const options = whole(passage.text);
  const act = useAct(async (): Promise<Review | null> => {
    if (use === 'mark') { await research.annotate({ passage_id: passage.id, ...range, note: note.trim(), colour }); return null; }
    if (use === 'claim' || use === 'result') {
      const r = own ?? await research.addReview(paper, passage.version_id);
      return use === 'claim' ? research.addClaim(r, { ...claim, text: claim.text.trim(), stance: 'unclear', evidence: [evidence] })
        : research.saveReview(r.id, { version: r.version, results: [...r.results.map(resultIn), { ...result, evidence: { ...evidence, relation: 'supports' } }] });
    }
    const [what, id] = use.split(':') as [string, string]; const r = drafts.find((x) => [...x.claims, ...x.results].some((y) => y.id === id))!;
    if (what === 'c') { const c = claimIn(r.claims.find((x) => x.id === id)!); return research.saveClaim(r, id, { ...c, evidence: [...c.evidence, evidence] }); }
    return research.saveReview(r.id, { version: r.version, results: r.results.map((x) => (x.id === id ? { ...resultIn(x), evidence: { ...evidence, relation: 'supports' } } : resultIn(x))) });
  }, { quiet: true, done: use === 'mark' ? 'Highlight saved' : 'Quote saved in the review', after: (r) => { made(r); close(); } });
  // An old list does not know a review that was just started, and a second one would be created.
  const why = use !== 'mark' && reviews.isFetching ? 'Loading your reviews' : use !== 'mark' && reviews.error ? 'Your reviews could not be loaded' : use === 'claim' && !claim.text.trim() ? 'Write the claim' : use === 'result' && !result.metric.trim() ? 'Name the metric' : use === 'result' && !fine ? 'Correct the numbers' : act.isPending && 'Saving';
  return (
    <Overlay open onClose={close} title={`Quote, ${place(passage)}`} kind="sheet">
      <form className="stack" onSubmit={(e) => { e.preventDefault(); if (!why) act.mutate(undefined); }}>
        <blockquote className="rs-blockquote">{[...passage.text].slice(range.start, range.end).join('')}</blockquote>
        {options.length > 1 ? <fieldset className="field"><legend>Sentences in the quote</legend><div className="rs-sentences">{options.map((s, i) => <button key={s.start} type="button" aria-pressed={s.start < range.end && s.end > range.start} onClick={() => setRange(toggleSentence(options, range, i))}>{s.text}</button>)}</div></fieldset> : null}
        {reviews.isPending ? <Loading lines={1} /> : null}<InlineError error={reviews.error} />
        <Field label="Use it as" hint={(use === 'claim' || use === 'result') && !own ? 'This starts a review of the paper' : undefined}><select className="input" value={use} onChange={(e) => setUse(e.target.value)}>
          <option value="mark">A highlight</option><option value="claim">A new claim</option><option value="result">A new result</option>
          {drafts.filter((r) => r.claims.length || r.results.length).map((r) => <optgroup key={r.id} label={r.paper_id === paper ? 'This review' : `Review of ${papers.data?.items.find((p) => p.id === r.paper_id)?.title ?? 'another paper'}`}>{r.claims.map((c) => <option key={c.id} value={`c:${c.id}`}>For the claim: {c.text}</option>)}{r.results.map((x) => <option key={x.id} value={`r:${x.id}`}>For the result: {x.metric}</option>)}</optgroup>)}
        </select></Field>
        {use === 'mark' ? <><Field label="Colour"><select className="input" value={colour} onChange={(e) => setColour(e.target.value as Colour)}><Options of={COLOUR} /></select></Field><Field label="Note (optional)" hint="Only you see it. It is never shared."><textarea className="input" rows={2} value={note} onChange={(e) => setNote(e.target.value)} /></Field></> : null}
        {use === 'claim' ? <><Field label="Claim" hint="In your words. Every number in it must be in the quote."><textarea className="input" rows={3} value={claim.text} onChange={(e) => setClaim({ ...claim, text: e.target.value })} /></Field><ClaimChoices value={claim} change={(p) => setClaim({ ...claim, ...p })} /></> : null}
        {use === 'result' ? <ResultFields value={result} change={(p) => setResult({ ...result, ...p })} valid={setFine} /> : null}
        {use === 'claim' || use.startsWith('c:') ? <Field label="The quote"><select className="input" value={relation} onChange={(e) => setRelation(e.target.value as Relation)}><option value="supports">supports the claim</option><option value="contradicts">contradicts the claim</option></select></Field> : null}
        {use.startsWith('r:') ? <p className="muted">This replaces the quote the result has now.</p> : null}
        <InlineError error={act.error} /><div><Button type="submit" variant="primary" why={why}>Save</Button></div>
      </form>
    </Overlay>
  );
}
export function ClaimChoices({ value, change }: { value: { by: Claim['by']; kind: ClaimKind }; change: (p: { by?: Claim['by']; kind?: ClaimKind }) => void }) {
  return <div className="rs-pair"><Field label="Who says it"><select className="input" value={value.by} onChange={(e) => change({ by: e.target.value as 'owner' })}><option value="authors">The authors</option><option value="owner">I do</option></select></Field><Field label="Type"><select className="input" value={value.kind} onChange={(e) => change({ kind: e.target.value as ClaimKind })}><Options of={CLAIM} /></select></Field></div>;
}
const number = (t: string) => { const s = t.trim().replace(',', '.'); return !s ? null : Number.isFinite(Number(s)) ? Number(s) : undefined; };
export function ResultFields({ value: v, change, valid }: { value: ResultInput; change: (p: Partial<ResultInput>) => void; valid: (ok: boolean) => void }) {
  const [raw, setRaw] = useState({ value: v.value === null ? '' : String(v.value), n: v.n === null ? '' : String(v.n) });
  const badN = (t: string) => { const n = number(t); return n === undefined || (n !== null && (!Number.isInteger(n) || n < 1)); };
  const type = (key: 'value' | 'n', t: string) => { const next = { ...raw, [key]: t }; setRaw(next); change({ [key]: number(t) ?? null }); valid(number(next.value) !== undefined && !badN(next.n)); };
  const text = (key: 'unit' | 'dataset' | 'split' | 'baseline') => <input className="input" placeholder="unknown" value={v[key] ?? ''} onChange={(e) => change({ [key]: e.target.value || null })} />;
  return <>
    <Field label="Metric"><input className="input" value={v.metric} onChange={(e) => change({ metric: e.target.value })} /></Field>
    <div className="rs-pair"><Field label="Value" hint={number(raw.value) === undefined ? 'Enter a number' : 'As in the quote'}><input className="input" inputMode="decimal" placeholder="unknown" aria-invalid={number(raw.value) === undefined} value={raw.value} onChange={(e) => type('value', e.target.value)} /></Field><Field label="Unit">{text('unit')}</Field></div>
    <div className="rs-pair"><Field label="Data set">{text('dataset')}</Field><Field label="Split">{text('split')}</Field></div>
    <div className="rs-pair"><Field label="Number of cases" hint={badN(raw.n) ? 'Enter a whole number' : undefined}><input className="input" inputMode="numeric" placeholder="unknown" aria-invalid={badN(raw.n)} value={raw.n} onChange={(e) => type('n', e.target.value)} /></Field><Field label="Baseline">{text('baseline')}</Field></div>
    <p className="muted">Unit, data set and split decide whether results can be compared. Leave out what the paper does not say.</p>
  </>;
}
