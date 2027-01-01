import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { FileText, X } from 'lucide-react';
import { useRef, useState } from 'react';
import { Link, useNavigate } from 'react-router';
import { type Paper, research, researchQ } from '@/api/research';
import { FirstVisit } from '@/ui/first-visit';
import { Button, Field, IconButton, InlineError, Loaded } from '@/ui/kit';
import { Ask } from './ask';
import { again } from './shared';
import { MAX } from './paper';

/** Before the first paper. The first step is done here, and it needs only a title or a file. */
export function First() {
  const sources = useQuery(researchQ.sources());
  const navigate = useNavigate();
  return <div className="rs-first">
    <FirstVisit title="Read a paper, and keep what it really says" action={<Add />} example={<Tied />} label="Example. Choose a claim to see its sentence"
      steps={[{ title: 'Read and quote', text: 'The paper opens as text. You mark the words that matter.' }, { title: 'Write what it claims', text: 'Each claim keeps the sentence it rests on, for it or against it.' }, { title: 'Use it', text: 'Compare reviews, test a claim in the lab, or share a final review with another agent.' }]}>Prism ties every claim to the sentence behind it, so that you can check it again in a month.</FirstVisit>
    <section className="rs-find" aria-label="Find papers"><div><h2>No paper at hand?</h2><p className="muted">Search arXiv, a free archive of preprints.</p></div><Loaded query={sources} lines={3}>{({ items }) => items[0] ? <Ask source={items[0]} byHand={false} found={(id) => void navigate(`/prism/discover?search=${id}`)} /> : <p className="muted">No source is set up.</p>}</Loaded></section>
  </div>;
}
function Add() {
  const client = useQueryClient();
  const navigate = useNavigate();
  const [title, setTitle] = useState('');
  const [file, setFile] = useState<File | null>(null);
  const picker = useRef<HTMLInputElement>(null);
  // When the PDF is refused, the paper is there already. A second try must not add it again.
  const [made, setMade] = useState<Paper | null>(null);
  const act = useMutation({
    mutationFn: async () => {
      const paper = made ?? (await research.addPaper({ title: title.trim(), kind: 'other' }));
      setMade(paper);
      if (file) await research.uploadPdf(paper.id, file);
      return paper;
    },
    onSuccess: async (paper) => { void navigate(`/prism/library/${paper.id}`); await Promise.all(['research', 'home'].map((key) => client.invalidateQueries({ queryKey: [key] }))); },
  });
  const why = !title.trim() ? 'Write the title or choose a PDF' : file && file.size > MAX ? 'The PDF has more than 30 MB' : act.isPending && 'Saving';
  const take = (next: File | null) => { setFile(next); if (next && !title.trim()) setTitle(next.name.replace(/\.pdf$/i, '').replace(/[_-]+/g, ' ').trim()); };
  return (
    <form className="rs-add" onSubmit={(e) => { e.preventDefault(); if (!why) act.mutate(); }}>
      <Field label="Title of a paper that you want to read"><input className="input big" value={title} disabled={Boolean(made)} onChange={(e) => setTitle(e.target.value)} /></Field>
      <input ref={picker} type="file" accept="application/pdf,.pdf" hidden aria-label="PDF" onChange={(e) => { take(e.target.files?.[0] ?? null); e.target.value = ''; }} />
      {file ? <p className="rs-file"><FileText aria-hidden /><span className="grow wrap-any">{file.name}</span><IconButton small label="Leave the PDF out" onClick={() => setFile(null)}><X /></IconButton></p> : null}
      {act.error ? <><InlineError error={again(act.error)} />{made ? <p>The paper itself is saved. <Link className="link" to={`/prism/library/${made.id}`}>Open it without the PDF</Link></p> : null}</> : null}
      <div className="row wrap"><Button type="submit" variant="primary" className="lg" why={why}>{file ? 'Add and read it' : 'Add the paper'}</Button>{file ? null : <Button className="lg" onClick={() => picker.current?.click()}><FileText />Choose a PDF</Button>}</div>
      <p className="muted">A PDF stays on this computer. It can also come later.</p>
    </form>
  );
}
const TEXT = ['Forty people took part, all from one office.', 'After a walk of ten minutes they found 12% more mistakes in a text than after sitting.', 'We did not measure whether the effect was still there on the next day.'];
const CLAIMS: [claim: string, by: string, sentence: number][] = [['A short walk helps you find mistakes', 'The authors say', 1], ['It was tested with one small group', 'My view', 0], ['Nobody knows yet if it lasts', 'The authors say', 2]];
function Tied() {
  const [on, set] = useState(0);
  return (
    <div className="rs-tied">
      <div className="rs-tied-claims" role="group" aria-label="Claims of the example">{CLAIMS.map(([claim, by], i) => <button key={claim} type="button" aria-pressed={on === i} onClick={() => set(i)}><span className="muted">{by}</span><strong>{claim}</strong></button>)}</div>
      <p className="rs-tied-page" aria-live="polite">{TEXT.map((t, i) => <span key={t}>{i === CLAIMS[on]![2] ? <mark data-active>{t}</mark> : t} </span>)}</p>
    </div>
  );
}
