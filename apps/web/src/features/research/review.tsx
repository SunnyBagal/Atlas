import { useQuery } from '@tanstack/react-query';
import { ArrowLeft, Pencil } from 'lucide-react';
import { useState } from 'react';
import { Link } from 'react-router';
import { type Claim, type Evidence, type Paper, type Relation, research, researchQ, type Result, type Review, type ReviewField, type Stance } from '@/api/research';
import { useEdit } from '@/features/chief/shared';
import { Button, Empty, Field, IconButton, InlineError, Loaded, Overlay, SaveError } from '@/ui/kit';
import { ClaimChoices, claimIn, ResultFields, resultIn } from './passage';
import { again, BASIS, CLAIM, Confirm, FIELD, FIELDS, judged, place, Share, STANCE, Suggest, useAct, useGo, writeSpot } from './shared';

type Show = (e: Evidence) => void;
export const amount = (r: Pick<Result, 'value' | 'unit'>) => (r.value === null ? 'value unknown' : `${r.value}${r.unit === '%' ? '%' : r.unit ? ` ${r.unit}` : ''}`);
export function ReviewPanel({ paper, version, show, jump }: { paper: Paper; /** The version on the screen. A new review is about it. */ version?: string; show: Show; /** Is the text next to this panel? */ jump: boolean }) {
  const query = useQuery(researchQ.reviews({ paper_id: paper.id }));
  const [params, go] = useGo();
  const start = useAct(() => research.addReview(paper.id, version), { after: (r) => go({ review: r.id }) });
  return <Loaded query={query} lines={6}>{({ items }) => {
    const r = items.find((x) => x.id === params.get('review')) ?? items.find((x) => x.status === 'draft') ?? items[0];
    if (!r) return <Empty title="No review yet" action={<Button variant="primary" why={start.isPending && 'Starting'} onClick={() => start.mutate(undefined)}>Start a review</Button>}>Write what the paper asks, what it claims and where it says so.</Empty>;
    const claim = r.claims.find((c) => c.id === params.get('claim'));
    return <>{items.length > 1 && !claim ? <select className="input" aria-label="Review" value={r.id} onChange={(e) => go({ review: e.target.value, claim: null })}>{items.map((x, i) => <option key={x.id} value={x.id}>Review {items.length - i}, {x.status}</option>)}</select> : null}
      {claim ? <EvidencePanel key={claim.id} paper={paper} claim={claim} show={show} back={() => go({ claim: null, spot: null })} /> : <Sheet key={r.id} paper={paper} review={r} another={() => start.mutate(undefined)} inspect={(c) => { const here = c.evidence.filter((e) => e.paper_id === paper.id); const first = here.find((e) => e.relation === 'supports') ?? here[0]; go({ claim: c.id, spot: first && jump ? writeSpot(first) : null }); }} show={show} />}</>;
  }}</Loaded>;
}
/** The signature of this page: a claim next to the words it rests on. */
function EvidencePanel({ paper, claim: c, show, back }: { paper: Paper; claim: Claim; show: Show; back: () => void }) {
  const [params] = useGo();
  const group = (relation: Relation, title: string, none: string) => { const list = c.evidence.filter((e) => e.relation === relation); return (
    <section className="stack"><h3>{title}</h3>{list.length ? <ul className="rs-rows">{list.map((e) => { const here = params.get('spot') === writeSpot(e); return <li key={`${e.passage_id}${e.start}`} className="stack tight"><blockquote className="rs-blockquote" data-here={here || undefined}>{e.quote}</blockquote>
      <div className="row spread"><span className="muted">{e.paper_id === paper.id ? 'This paper' : e.paper_title}, {place(e)}</span>{e.paper_id === paper.id ? <Button small variant="plain" aria-pressed={here} onClick={() => show(e)}>Show in text</Button> : <Link className="btn plain sm" to={`/prism/library/${e.paper_id}?spot=${encodeURIComponent(writeSpot(e))}`}>Open that paper</Link>}</div></li>; })}</ul> : <p className="muted">{none}</p>}</section>); };
  return (
    <div className="stack loose"><div><Button small variant="plain" className="rs-back" onClick={back}><ArrowLeft />All claims</Button></div>
      <div><p className="muted">{c.by === 'authors' ? 'The authors say' : 'My view'}</p><h2 className="rs-claim">{c.text}</h2><p className={STANCE[c.stance][1]}>My judgement: {STANCE[c.stance][0].toLowerCase()}</p></div>
      {c.missing_numbers.length ? <p className="note warn-edge">In no quote: {c.missing_numbers.join(', ')}</p> : null}
      {group('supports', 'Supports it', 'No quote supports it yet.')}{group('contradicts', 'Contradicts it', 'No quote against it is saved. That does not mean there is none.')}
    </div>
  );
}
/** The server counts claims and results ("Claim 2 needs ..."). The page has no numbers, so the words are shown instead. */
export function openPoint(blocker: string, r: Pick<Review, 'claims' | 'results'>) {
  const m = /^(Claim|Result) (\d+) (.+?)\.?$/.exec(blocker);
  const claim = m?.[1] === 'Claim' ? r.claims[Number(m[2]) - 1] : undefined;
  const name = claim?.text ?? (m?.[1] === 'Result' ? r.results[Number(m[2]) - 1]?.metric : undefined);
  if (!m || !name) return blocker;
  return `"${name}" ${m[3]}${claim?.missing_numbers.length && m[3]!.includes('numbers') ? `: ${claim.missing_numbers.join(', ')}` : ''}.`;
}
const count = (c: Claim, relation: Relation) => c.evidence.filter((e) => e.relation === relation).length;
function Sheet({ paper, review: r, another, inspect, show }: { paper: Paper; review: Review; another: () => void; inspect: (c: Claim) => void; show: Show }) {
  const [open, setOpen] = useState<null | 'share' | 'claim' | { claim: Claim } | { result: Result } | { remove: Claim }>(null);
  const final = r.status === 'final';
  const finish = useAct(() => research.finalReview(r), { quiet: true, done: 'The review is final' });
  const reopen = useAct(() => research.reopenReview(r), { quiet: true });
  const remove = useAct((id: string) => research.deleteClaim(r, id), { quiet: true, done: 'Claim deleted', after: () => setOpen(null) });
  const drop = useAct((id: string) => research.saveReview(r.id, { version: r.version, results: r.results.filter((x) => x.id !== id).map(resultIn) }), { done: 'Result deleted' });
  return (
    <div className="stack loose">
      <div className="stack"><div className="row spread wrap"><div><h2>{final ? 'Final review' : 'Draft review'}</h2><p className="muted">Based on {BASIS[r.basis]}</p></div>
        <div className="row">{final ? <><Button small why={reopen.isPending && 'Opening'} onClick={() => reopen.mutate(undefined)}>Edit again</Button><Button small variant="primary" onClick={() => setOpen('share')}>Share</Button></> : <Button small variant="primary" why={r.blockers.length ? `${r.blockers.length} open ${r.blockers.length === 1 ? 'point' : 'points'}, listed below` : finish.isPending && 'Saving'} onClick={() => finish.mutate(undefined)}>Make final</Button>}</div></div>
        <InlineError error={again(finish.error ?? reopen.error)} />
        {r.blockers.length ? <div className="note"><p>Before it can be final:</p><ul className="rs-dots">{r.blockers.map((b) => <li key={b}>{openPoint(b, r)}</li>)}</ul></div> : null}</div>
      <section className="stack"><div className="row spread"><h3>Claims</h3>{final ? null : <Button small onClick={() => setOpen('claim')}>Add claim</Button>}</div>
        {r.claims.length ? <ul className="rs-rows">{r.claims.map((c) => <li key={c.id} className="stack tight"><p className="muted">{c.by === 'authors' ? 'The authors say' : 'My view'}, {CLAIM[c.kind].toLowerCase()}</p><p className="rs-claimtext">{c.text}</p>
          <p><span className={judged(c)[1]}>{judged(c)[0]}</span><span className="muted">{judged(c)[1] === 'warn' ? '. ' : ', '}{c.evidence.length ? [count(c, 'supports') ? `${count(c, 'supports')} for` : '', count(c, 'contradicts') ? `${count(c, 'contradicts')} against` : ''].filter(Boolean).join(', ') : 'no quote'}</span></p>
          <div className="row"><Button small why={!c.evidence.length && 'This claim has no quote yet'} onClick={() => inspect(c)}>Inspect evidence</Button>{final ? null : <span className="row rs-quiet"><Button small variant="plain" aria-label={`Edit claim: ${c.text}`} onClick={() => setOpen({ claim: c })}>Edit</Button><Button small variant="plain" aria-label={`Delete claim: ${c.text}`} onClick={() => { remove.reset(); setOpen({ remove: c }); }}>Delete</Button></span>}</div></li>)}</ul> : <p className="muted">None yet. Use Quote next to a passage to start one.</p>}
        {final ? null : <Suggest paper={paper.id} review={r.id} part="claims" label="Suggest claims" why={paper.access === 'metadata_only' && 'There is no text to read yet'} renderItem={(a) => <><p className="rs-claimtext">{String(a.text)}</p>{((a.evidence as Evidence[] | undefined) ?? []).map((e) => <blockquote key={`${e.passage_id}${e.start}`} className="rs-blockquote">{e.quote}</blockquote>)}</>} />}</section>
      <section className="stack"><h3>Results</h3>
        {r.results.length ? <ul className="rs-rows">{r.results.map((x) => <li key={x.id} className="stack tight"><p><strong>{x.metric}: {amount(x)}</strong></p><p className="muted">{[x.dataset ? `data: ${x.dataset}` : 'data set unknown', x.split ? `${x.split} split` : 'split unknown', x.n === null ? 'number of cases unknown' : `n = ${x.n.toLocaleString()}`, x.baseline ? `baseline ${x.baseline}` : null].filter(Boolean).join(', ')}</p>
          <div className="row"><Button small why={!x.evidence && 'This result has no quote yet'} onClick={() => show(x.evidence!)}>Show in text</Button>{final ? null : <><Button small variant="plain" aria-label={`Edit result: ${x.metric}`} onClick={() => setOpen({ result: x })}>Edit</Button><Button small variant="plain" aria-label={`Delete result: ${x.metric}`} why={drop.isPending && 'Deleting'} onClick={() => drop.mutate(x.id)}>Delete</Button></>}</div></li>)}</ul> : <p className="muted">None yet. Quote the sentence with the number to add one.</p>}</section>
      <section className="stack">{FIELDS.map((f) => <FieldRow key={f} review={r} field={f} />)}
        {final ? null : <Suggest paper={paper.id} review={r.id} part="review" label="Suggest text" why={paper.access === 'metadata_only' && 'There is no text to read yet'} renderItem={(a) => <><h3>{FIELD[a.field as ReviewField] ?? String(a.field)}</h3><p className="rs-words">{String(a.value)}</p></>} />}</section>
      {final ? <div><Button small variant="plain" onClick={another}>Start another review</Button></div> : null}
      {open === 'share' ? <Share kind="reviews" id={r.id} title={`Review of ${paper.title}`} close={() => setOpen(null)} /> : null}
      <Overlay open={open === 'claim' || (typeof open === 'object' && open !== null && 'claim' in open)} onClose={() => setOpen(null)} title={open === 'claim' ? 'Add claim' : 'Edit claim'} kind="sheet">{open === 'claim' ? <ClaimForm review={r} claim={null} close={() => setOpen(null)} /> : typeof open === 'object' && open && 'claim' in open ? <ClaimForm review={r} claim={open.claim} close={() => setOpen(null)} /> : null}</Overlay>
      <Overlay open={typeof open === 'object' && open !== null && 'result' in open} onClose={() => setOpen(null)} title="Edit result" kind="sheet">{typeof open === 'object' && open && 'result' in open ? <ResultForm review={r} result={open.result} close={() => setOpen(null)} /> : null}</Overlay>
      <Confirm open={typeof open === 'object' && open !== null && 'remove' in open} close={() => setOpen(null)} title="Delete this claim?" label="Delete claim" pending={remove.isPending} error={again(remove.error)} yes={() => { if (typeof open === 'object' && open && 'remove' in open) remove.mutate(open.remove.id); }}>Its links to the quotes are deleted too. The paper and its highlights stay.</Confirm>
    </div>
  );
}
/** Other parts of the review may have moved on. It is only a conflict when this part changed. */
const versionFor = (now: Review, base: { version: number }, same: boolean) => (same ? now.version : base.version);
function FieldRow({ review: r, field }: { review: Review; field: ReviewField }) {
  const [on, setOn] = useState(false);
  const edit = useEdit(r);
  const act = useAct(() => research.saveReview(r.id, { version: versionFor(r, edit.base, edit.base[field] === r[field]), [field]: edit.form[field].trim() }), { quiet: true, after: () => { edit.reset(); setOn(false); } });
  if (on) return (
    <form className="stack" onSubmit={(e) => { e.preventDefault(); if (!act.isPending) act.mutate(undefined); }}>
      {/* oxlint-disable-next-line jsx-a11y/no-autofocus -- the owner just asked to write here */}
      <Field label={FIELD[field]}><textarea className="input" rows={4} autoFocus value={edit.form[field]} onChange={(e) => edit.change({ [field]: e.target.value })} /></Field>
      <SaveError error={act.error} reload={() => { edit.reset(); act.reset(); }} />
      <div className="row"><Button small type="submit" variant="primary" why={act.isPending && 'Saving'}>Save</Button><Button small onClick={() => { edit.reset(); act.reset(); setOn(false); }}>Cancel</Button></div>
    </form>
  );
  return <div className="rs-field"><div className="row spread"><h3>{FIELD[field]}</h3>{r.status === 'final' ? null : <IconButton small label={`Edit ${FIELD[field].toLowerCase()}`} onClick={() => setOn(true)}><Pencil /></IconButton>}</div>{r[field] ? <p className="rs-words">{r[field]}</p> : <p className="muted">Not written</p>}</div>;
}
const fresh: Claim = { id: '', review_id: '', text: '', by: 'authors', kind: 'claim', stance: 'unclear', evidence: [], missing_numbers: [] };
function ClaimForm({ review: r, claim, close }: { review: Review; claim: Claim | null; close: () => void }) {
  const edit = useEdit(claim ?? fresh);
  const [first] = useState(r.version);
  const c = edit.form;
  const now = r.claims.find((x) => x.id === claim?.id);
  const act = useAct(() => { const body = { ...claimIn(c), text: c.text.trim() }; return claim ? research.saveClaim({ ...r, version: versionFor(r, { version: first }, JSON.stringify(now) === JSON.stringify(claim)) }, claim.id, body) : research.addClaim(r, body); }, { quiet: true, done: 'Claim saved', after: close });
  const evidence = (i: number, patch: Partial<Evidence> | null) => edit.change({ evidence: c.evidence.flatMap((e, n) => (n !== i ? [e] : patch ? [{ ...e, ...patch }] : [])) });
  return (
    <form className="stack" onSubmit={(e) => { e.preventDefault(); if (c.text.trim() && !act.isPending) act.mutate(undefined); }}>
      <Field label="Claim" hint="One statement, in your words"><textarea className="input" rows={3} value={c.text} onChange={(e) => edit.change({ text: e.target.value })} /></Field>
      <ClaimChoices value={c} change={edit.change} />
      <Field label="My judgement"><select className="input" value={c.stance} onChange={(e) => edit.change({ stance: e.target.value as Stance })}>{(Object.keys(STANCE) as Stance[]).map((s) => <option key={s} value={s}>{STANCE[s][0]}</option>)}</select></Field>
      <h3>Quotes</h3>
      {c.evidence.length ? <ul className="rs-rows">{c.evidence.map((e, i) => <li key={`${e.passage_id}${e.start}${e.end}`} className="stack tight"><blockquote className="rs-blockquote">{e.quote}</blockquote><span className="muted">{e.paper_title}, {place(e)}</span><div className="row"><select className="input" aria-label={`Quote ${i + 1}`} value={e.relation} onChange={(x) => evidence(i, { relation: x.target.value as Relation })}><option value="supports">supports the claim</option><option value="contradicts">contradicts the claim</option></select><Button small variant="plain" onClick={() => evidence(i, null)}>Remove</Button></div></li>)}</ul> : null}
      <p className="muted">{c.evidence.length ? 'To add another quote, use Quote next to a passage, here or in another paper.' : c.by === 'authors' ? 'A claim of the authors needs a quote before the review can be final. Save it, then use Quote next to a passage.' : 'Your own view does not need a quote, unless it has a number.'}</p>
      <SaveError error={act.error} reload={close} /><div><Button type="submit" variant="primary" why={!c.text.trim() ? 'Write the claim' : act.isPending && 'Saving'}>Save claim</Button></div>
    </form>
  );
}
function ResultForm({ review: r, result, close }: { review: Review; result: Result; close: () => void }) {
  const [form, setForm] = useState(() => resultIn(result));
  const [first] = useState(r.version);
  const [fine, setFine] = useState(true);
  const now = r.results.find((x) => x.id === result.id);
  const act = useAct(() => research.saveReview(r.id, { version: versionFor(r, { version: first }, JSON.stringify(now) === JSON.stringify(result)), results: r.results.map((x) => (x.id === result.id ? form : resultIn(x))) }), { quiet: true, done: 'Result saved', after: close });
  const why = !form.metric.trim() ? 'Name the metric' : !fine ? 'Correct the numbers' : act.isPending && 'Saving';
  return <form className="stack" onSubmit={(e) => { e.preventDefault(); if (!why) act.mutate(undefined); }}>{result.evidence ? <blockquote className="rs-blockquote">{result.evidence.quote}</blockquote> : null}<ResultFields value={form} change={(p) => setForm({ ...form, ...p })} valid={setFine} /><SaveError error={act.error} reload={close} /><div><Button type="submit" variant="primary" why={why}>Save result</Button></div></form>;
}
