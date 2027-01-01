import { useQuery } from '@tanstack/react-query';
import { Plus } from 'lucide-react';
import { useDeferredValue, useState } from 'react';
import { Link } from 'react-router';
import { type Note, research, researchQ } from '@/api/research';
import { useEdit } from '@/features/chief/shared';
import { fromNow } from '@/ui/format';
import { FirstVisit } from '@/ui/first-visit';
import { Button, Empty, Field, Loaded, Overlay, Partial, SaveError } from '@/ui/kit';
import { Markdown } from '@/ui/markdown';
import { Marks } from './marks';
import { Confirm, useAct, useGo } from './shared';

export default function Notes() {
  const [params, go] = useGo();
  const notes = useQuery(researchQ.notes());
  const marks = params.get('show') === 'highlights';
  const [typed, setTyped] = useState('');
  const words = useDeferredValue(typed.trim());
  const own = useQuery(researchQ.annotations({}));
  /** Nothing of either kind: then the page explains itself and has no tools. */
  const bare = notes.data?.items.length === 0 && own.data?.items.length === 0 && !marks;
  const form = params.get('form');
  const close = () => go({ form: null }, true);
  return (
    <div className="page rs-page">
      {bare ? null : <div className="page-head"><div><h1>Notes</h1><p>Only for you. Notes and highlights are never shared or exported, and the assistant does not read them.</p></div><Button variant="primary" onClick={() => go({ form: 'new' })}><Plus />Note</Button></div>}
      {bare ? null : <div className="row spread wrap"><div className="row" role="group" aria-label="Show"><Button small variant="plain" aria-pressed={!marks} onClick={() => go({ show: null })}>Notes</Button><Button small variant="plain" aria-pressed={marks} onClick={() => go({ show: 'highlights' })}>Highlights</Button></div><input className="input rs-search" type="search" aria-label={marks ? 'Search highlights' : 'Search notes'} placeholder="Search" value={typed} onChange={(e) => setTyped(e.target.value)} /></div>}
      {marks ? <Marks words={words} /> : <Loaded query={notes} lines={6}>{({ items, next_cursor }) => { const found = items.filter((n) => `${n.title} ${n.text}`.toLowerCase().includes(words.toLowerCase())); return !items.length ? <FirstVisit title="Keep the thought beside its paper" action={<Button variant="primary" className="lg" onClick={() => go({ form: 'new' })}>Write a note</Button>}
        example={<div className="stack"><strong className="rs-lead">Ask about the walks</strong><p>Would it also work in the evening? They only tested after lunch.</p><p className="muted">Belongs to Walks at work</p></div>}
        steps={[{ title: 'Write it down', text: 'An open question, an idea, or what to read next.' }, { title: 'Tie it to papers', text: 'The note then leads back to what it is about.' }, { title: 'Collect highlights too', text: 'Words that you mark while you read are listed here as well.' }]}>Notes and highlights are only for you. They are never shared or exported, and the assistant does not read them.</FirstVisit> : found.length ? <><ul className="rs-notes">{found.map((n) => <Item key={n.id} note={n} edit={() => go({ form: n.id })} />)}</ul><Partial more={next_cursor} /></> : <Empty title="No note matches">Try other words.</Empty>; }}</Loaded>}
      <Overlay open={form === 'new' || Boolean(notes.data?.items.some((n) => n.id === form))} onClose={close} title={form === 'new' ? 'New note' : 'Edit note'} kind="sheet"><NoteForm note={notes.data?.items.find((n) => n.id === form) ?? null} close={close} /></Overlay>
    </div>
  );
}
function Item({ note: n, edit }: { note: Note; edit: () => void }) {
  const papers = useQuery(researchQ.allPapers());
  return <li className="panel stack"><div className="row spread"><h2>{n.title}</h2><Button small variant="plain" aria-label={`Edit note: ${n.title}`} onClick={edit}>Edit</Button></div><Markdown>{n.text}</Markdown><p className="muted">{fromNow(n.updated_at)}{n.paper_ids.map((id) => <span key={id}>, <Link className="link" to={`/prism/library/${id}`}>{papers.data?.items.find((p) => p.id === id)?.title ?? 'a paper'}</Link></span>)}</p></li>;
}
const blank: Note = { id: '', version: 0, title: '', text: '', paper_ids: [], updated_at: '' };
function NoteForm({ note, close }: { note: Note | null; close: () => void }) {
  const edit = useEdit(note ?? blank); const f = edit.form;
  const papers = useQuery(researchQ.allPapers());
  const [sure, setSure] = useState(false);
  const act = useAct(() => { const body = { title: f.title.trim(), text: f.text, paper_ids: f.paper_ids }; return note ? research.saveNote(note.id, { ...body, version: edit.base.version }) : research.addNote(body); }, { quiet: true, done: 'Note saved', after: close });
  const remove = useAct(() => research.deleteNote(note!.id), { quiet: true, done: 'Note deleted', after: close });
  return (
    <form className="stack" onSubmit={(e) => { e.preventDefault(); if (f.title.trim() && !act.isPending) act.mutate(undefined); }}>
      <Field label="Title"><input className="input" value={f.title} onChange={(e) => edit.change({ title: e.target.value })} /></Field><Field label="Text" hint="Markdown works"><textarea className="input" rows={10} value={f.text} onChange={(e) => edit.change({ text: e.target.value })} /></Field>
      <fieldset className="field"><legend>Papers</legend>{papers.data?.items.map((p) => <label key={p.id} className="check"><input type="checkbox" checked={f.paper_ids.includes(p.id)} onChange={(e) => edit.change({ paper_ids: e.target.checked ? [...f.paper_ids, p.id] : f.paper_ids.filter((x) => x !== p.id) })} /><span className="rs-title">{p.title}</span></label>)}</fieldset>
      <SaveError error={act.error} reload={() => { edit.reset(); act.reset(); }} /><div className="row"><Button type="submit" variant="primary" why={!f.title.trim() && 'Enter a title'}>Save note</Button>{note ? <Button variant="danger" onClick={() => setSure(true)}>Delete</Button> : null}</div>
      <Confirm open={sure} close={() => setSure(false)} title="Delete this note?" label="Delete note" pending={remove.isPending} error={remove.error} yes={() => remove.mutate(undefined)}>This cannot be undone.</Confirm>
    </form>
  );
}
