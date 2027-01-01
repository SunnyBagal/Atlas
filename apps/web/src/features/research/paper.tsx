import { useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import { useNavigate } from 'react-router';
import { ApiError } from '@/api/client';
import { type Paper, type Passage, research, researchQ, type Triage, type TriagePart } from '@/api/research';
import { date, dateTime, plural } from '@/ui/format';
import { Button, Field, InlineError, Overlay, toast, toastError } from '@/ui/kit';
import { PaperForm } from './library';
import { ACCESS, BASIS, Confirm, identity, PUBLICATION, score, useAct } from './shared';

const PART: Record<TriagePart, [string, string]> = {
  relevance: ['Relevance', 'Does it answer a question you have?'], rigor: ['Rigor', 'Are the design and the numbers sound?'],
  novelty: ['Novelty', 'Is it new compared with the papers you checked?'], reproducible: ['Reproducible', 'Could you repeat it with what they give?'],
};
const PARTS = Object.keys(PART) as TriagePart[];
const SOURCE = { manual: 'Typed by hand', arxiv: 'arXiv', openalex: 'OpenAlex', crossref: 'Crossref', pdf: 'A PDF' } as const;
/** What is known about the paper itself, and the actions on the record. */
export function About({ paper: p }: { paper: Paper }) {
  const [open, setOpen] = useState<null | 'edit' | 'rate' | 'merge' | 'delete'>(null);
  const navigate = useNavigate();
  const close = () => setOpen(null);
  const remove = useAct(() => research.deletePaper(p.id), { quiet: true, done: 'Paper deleted', gone: p.id, after: () => void navigate('/prism/library', { replace: true }) });
  const split = useAct((version: string) => research.unmerge(p.id, version), { done: 'The papers are separate again' });
  const file = async () => { try { const url = URL.createObjectURL(await research.file(p.id)); const a = document.createElement('a'); a.href = url; a.download = `${p.title}.pdf`; a.click(); setTimeout(() => URL.revokeObjectURL(url), 1000); } catch (e) { toastError(e); } };
  return (
    <div className="stack loose">
      <section className="stack"><div className="row spread"><h2>About</h2><Button small onClick={() => setOpen('edit')}>Edit</Button></div>
        <dl className="kv"><dt>Identifier</dt><dd>{[p.doi ? `DOI ${p.doi}` : null, p.arxiv_id ? `arXiv ${p.arxiv_id}` : null].filter(Boolean).join(', ') || 'none'}{p.doi || p.arxiv_id ? <span className={p.identifiers === 'verified' ? 'good rs-below' : 'muted rs-below'}>{identity(p)}</span> : null}</dd>
          <dt>Status</dt><dd className={p.publication_status === 'withdrawn' ? 'bad' : undefined}>{PUBLICATION[p.publication_status]}</dd><dt>Published</dt><dd>{date(p.published_on)}</dd><dt>Added from</dt><dd>{SOURCE[p.source]}{p.retrieved_at ? `, ${date(p.retrieved_at)}` : ''}</dd>
          {p.url ? <><dt>Link</dt><dd>{/^https?:\/\//i.test(p.url) ? <a className="link" href={p.url} target="_blank" rel="noreferrer noopener">{p.url}</a> : p.url}</dd></> : null}{p.topics.length ? <><dt>Topics</dt><dd>{p.topics.join(', ')}</dd></> : null}</dl></section>
      <section className="stack"><div className="row spread"><h2>My rating</h2><Button small onClick={() => setOpen('rate')}>{p.triage ? 'Change' : 'Rate'}</Button></div>
        {p.triage ? <><p>{score(p.triage)}<span className="muted">, based on {BASIS[p.triage.based_on]}</span></p><ul className="rs-rows">{PARTS.map((k) => { const s = p.triage![k]; return <li key={k}><div className="row spread"><strong>{PART[k][0]}</strong><span className={s.score === null ? 'muted' : undefined}>{s.score === null ? 'not rated' : `${s.score} of 3`}</span></div>{s.reason ? <p className="muted">{s.reason}</p> : null}</li>; })}</ul></> : <p className="muted">Not rated. A rating is your own judgement, with a reason for each part.</p>}</section>
      <section className="stack"><h2>Versions</h2><ul className="rs-rows">{p.versions.map((v) => <li key={v.id} className="stack tight"><strong>{v.label}</strong><span className="muted">{[ACCESS[v.access].toLowerCase(), v.pages ? `${v.pages} pages` : null, v.empty_pages.length ? `no text on page ${v.empty_pages.join(', ')}` : null, `added ${dateTime(v.retrieved_at)}`].filter(Boolean).join(', ')}</span>
        {v.extraction?.status === 'failed' ? <span className="bad">{v.extraction.reason}</span> : v.extraction?.status === 'running' ? <span role="status">Reading the PDF</span> : null}
        {v.merged_from ? <div className="row spread"><span className="muted">Joined from {v.merged_from.title}</span><Button small variant="plain" why={split.isPending && 'Separating'} onClick={() => split.mutate(v.id)}>Separate again</Button></div> : null}</li>)}</ul></section>
      <div className="row wrap"><Button small why={!p.versions.some((v) => v.file) && 'No PDF is stored'} onClick={() => void file()}>Download PDF</Button><Button small onClick={() => setOpen('merge')}>Join with another paper</Button><Button small variant="danger" onClick={() => { remove.reset(); setOpen('delete'); }}>Delete</Button></div>
      <Overlay open={open === 'edit'} onClose={close} title="Edit paper" kind="sheet"><PaperForm paper={p} done={close} /></Overlay>
      <Overlay open={open === 'rate'} onClose={close} title="Rate this paper" kind="sheet"><Rate paper={p} close={close} /></Overlay>
      <Overlay open={open === 'merge'} onClose={close} title="Join with another paper"><Merge paper={p} close={close} /></Overlay>
      <Confirm open={open === 'delete'} close={close} title="Delete this paper?" label="Delete paper" pending={remove.isPending} error={inUse(remove.error)} yes={() => remove.mutate(undefined)}>Its text, highlights and draft reviews are deleted too. This cannot be undone. A paper that a final review, an experiment or another review uses is kept.</Confirm>
    </div>
  );
}
/** Says what keeps the paper, in the order in which the owner can undo it. */
function inUse(error: unknown) {
  if (!(error instanceof ApiError) || error.code !== 'in_use') return error;
  const n = (error.details ?? {}) as Record<string, number | undefined>;
  const list = ([['reviews', 'final review'], ['citations', 'saved quote'], ['experiments', 'experiment'], ['merged', 'joined paper'], ['shares', 'shared review']] as const).flatMap(([key, name]) => (n[key] ? [plural(n[key], name)] : []));
  return new Error(`This paper is kept, because it is still in use${list.length ? `: ${list.join(', ')}` : ''}.`);
}
const none = { score: null, reason: '' };
function Rate({ paper: p, close }: { paper: Paper; close: () => void }) {
  const [form, setForm] = useState<Pick<Triage, TriagePart>>(() => ({ relevance: p.triage?.relevance ?? none, rigor: p.triage?.rigor ?? none, novelty: p.triage?.novelty ?? none, reproducible: p.triage?.reproducible ?? none }));
  const [checked, setChecked] = useState(p.triage?.checked ?? []);
  const papers = useQuery(researchQ.allPapers());
  const act = useAct(() => research.triage(p.id, { ...form, checked }), { quiet: true, done: 'Rating saved', after: close });
  const why = PARTS.some((k) => form[k].score !== null && !form[k].reason.trim()) ? 'Give a reason for each score' : form.novelty.score !== null && !checked.length ? 'Choose the papers you compared it with' : act.isPending && 'Saving';
  const others = papers.data?.items.filter((x) => x.id !== p.id) ?? [];
  return (
    <form className="stack loose" onSubmit={(e) => { e.preventDefault(); if (!why) act.mutate(undefined); }}>
      <p className="muted">Atlas has {BASIS[p.access === 'full_text' ? 'full_text' : p.access === 'abstract_only' ? 'abstract' : 'metadata']} of this paper, and the rating is marked with that. There is a total only when all four parts are rated.</p>
      {PARTS.map((k) => <fieldset key={k} className="field"><legend>{PART[k][0]}</legend><small>{PART[k][1]}</small>
        <div className="rs-rate"><select className="input" aria-label={`${PART[k][0]} score`} value={form[k].score ?? ''} onChange={(e) => setForm({ ...form, [k]: { ...form[k], score: e.target.value === '' ? null : Number(e.target.value) } })}><option value="">not rated</option>{[0, 1, 2, 3].map((n) => <option key={n} value={n}>{n} of 3</option>)}</select><input className="input" aria-label={`${PART[k][0]} reason`} placeholder="Reason" value={form[k].reason} onChange={(e) => setForm({ ...form, [k]: { ...form[k], reason: e.target.value } })} /></div>
        {k === 'novelty' ? <details><summary className="link">Compared with {checked.length === 1 ? '1 paper' : `${checked.length} papers`}</summary><div className="stack tight">{others.length ? others.map((o) => <label key={o.id} className="check"><input type="checkbox" checked={checked.includes(o.id)} onChange={(e) => setChecked(e.target.checked ? [...checked, o.id] : checked.filter((x) => x !== o.id))} /><span className="rs-title">{o.title}</span></label>) : <p className="muted">There is no other paper in your library.</p>}</div></details> : null}</fieldset>)}
      <InlineError error={act.error} /><div><Button type="submit" variant="primary" why={why}>Save rating</Button></div>
    </form>
  );
}
function Merge({ paper: p, close }: { paper: Paper; close: () => void }) {
  const papers = useQuery(researchQ.allPapers());
  const [other, setOther] = useState('');
  const act = useAct(() => research.merge(p.id, other), { quiet: true, done: 'Joined', gone: other, after: close });
  return <form className="stack" onSubmit={(e) => { e.preventDefault(); if (other && !act.isPending) act.mutate(undefined); }}><p>Use this when the same work is in your library twice, for example as preprint and article. Both texts stay as versions of this paper, and you can separate them again.</p><Field label="The other paper"><select className="input" value={other} onChange={(e) => setOther(e.target.value)}><option value="">Choose</option>{papers.data?.items.filter((x) => x.id !== p.id).map((x) => <option key={x.id} value={x.id}>{x.title}</option>)}</select></Field><InlineError error={act.error} /><div><Button type="submit" variant="primary" why={!other && 'Choose a paper'}>Join</Button></div></form>;
}

/** The server counts 30 MB as 30,000,000 bytes. */
export const MAX = 30_000_000;
export function Upload({ open, paper, close }: { open: boolean; paper: Paper; close: (version?: string) => void }) {
  return <Overlay open={open} onClose={() => close()} title="Add PDF"><UploadForm paper={paper} close={close} /></Overlay>;
}
function UploadForm({ paper, close }: { paper: Paper; close: (version?: string) => void }) {
  const [file, setFile] = useState<File | null>(null);
  // The same file is stored once. If it was read before, there is nothing to wait for.
  const act = useAct(() => research.uploadPdf(paper.id, file!), { quiet: true, after: (out) => { if (out.run.status === 'succeeded') toast('This PDF is already stored and read'); close(out.paper.versions.find((v) => v.extraction?.run_id === out.run.id)?.id); } });
  const why = !file ? 'Choose a PDF' : file.size > MAX ? 'The PDF has more than 30 MB' : act.isPending && 'Saving';
  return <form className="stack" onSubmit={(e) => { e.preventDefault(); if (!why) act.mutate(undefined); }}><Field label="PDF" hint="At most 30 MB. It stays on this computer."><input className="input" type="file" accept="application/pdf,.pdf" onChange={(e) => setFile(e.target.files?.[0] ?? null)} /></Field><p className="muted">Atlas reads the text page by page. Scanned pages have no text, and tables and formulas can lose their form, so check a quote against the PDF.</p><InlineError error={act.error} /><div><Button type="submit" variant="primary" why={why}>Add PDF</Button></div></form>;
}
export function AddPassage({ open, paper, close }: { open: boolean; paper: Paper; close: (made?: Passage) => void }) {
  return <Overlay open={open} onClose={() => close()} title="Add a passage"><PassageForm paper={paper} close={close} /></Overlay>;
}
function PassageForm({ paper, close }: { paper: Paper; close: (made?: Passage) => void }) {
  const [form, setForm] = useState({ text: '', page: '', section: '' });
  const page = form.page.trim() ? Number(form.page) : null;
  const bad = page !== null && (!Number.isInteger(page) || page < 1);
  const act = useAct(() => research.addPassage(paper.id, { text: form.text, page, section: form.section.trim() || null }), { quiet: true, done: 'Passage added', after: close });
  const why = !form.text.trim() ? 'Enter the text' : bad ? 'Correct the page' : act.isPending && 'Saving';
  return <form className="stack" onSubmit={(e) => { e.preventDefault(); if (!why) act.mutate(undefined); }}><Field label="Text" hint="Copy it exactly. It cannot be changed later, because quotes point to it."><textarea className="input" rows={6} value={form.text} onChange={(e) => setForm({ ...form, text: e.target.value })} /></Field><div className="rs-pair"><Field label="Page" hint={bad ? 'Enter a whole number from 1' : 'Empty if unknown'}><input className="input" inputMode="numeric" aria-invalid={bad} value={form.page} onChange={(e) => setForm({ ...form, page: e.target.value })} /></Field><Field label="Section"><input className="input" value={form.section} onChange={(e) => setForm({ ...form, section: e.target.value })} /></Field></div><InlineError error={act.error} /><div><Button type="submit" variant="primary" why={why}>Add passage</Button></div></form>;
}
