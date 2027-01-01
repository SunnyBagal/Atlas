import { useQuery } from '@tanstack/react-query';
import { Pencil } from 'lucide-react';
import { useState } from 'react';
import { type Annotation, type Colour, research, researchQ } from '@/api/research';
import { Link } from 'react-router';
import { useEdit } from '@/features/chief/shared';
import { Button, Empty, Field, IconButton, InlineError, Loaded, Partial, SaveError } from '@/ui/kit';
import { COLOUR } from './passage';
import { Options, place, useAct, writeSpot } from './shared';

/** The highlights of one paper, or of all papers. */
export function Marks({ paper, show, words }: { paper?: string; show?: (a: Annotation) => void; words?: string }) {
  const query = useQuery(researchQ.annotations({ paper_id: paper, q: words || undefined }));
  const [editing, edit] = useState<string | null>(null);
  return <Loaded query={query} lines={4}>{({ items, next_cursor }) => items.length ? <><ul className="rs-rows">{items.map((a) => <li key={a.id} className="stack tight">
    {editing === a.id ? <MarkEdit mark={a} close={() => edit(null)} /> : <>
      <blockquote className="rs-blockquote" data-colour={a.colour}>{a.quote}</blockquote>{a.note ? <p>{a.note}</p> : null}
      <div className="row spread wrap"><span className="muted">{paper ? '' : `${a.paper_title}, `}{place({ page: a.page, section: null })}</span><span className="row">{show ? <Button small variant="plain" onClick={() => show(a)}>Show in text</Button> : <Link className="btn plain sm" to={`/prism/library/${a.paper_id}?spot=${encodeURIComponent(writeSpot(a))}`}>Show in text</Link>}<IconButton small label="Edit highlight" onClick={() => edit(a.id)}><Pencil /></IconButton></span></div></>}
  </li>)}</ul><Partial more={next_cursor} /></> : <Empty title={words ? 'No highlight matches' : 'No highlights yet'}>{words ? 'Try other words.' : 'Select words in a paper, or use Quote next to a passage.'}</Empty>}</Loaded>;
}
function MarkEdit({ mark, close }: { mark: Annotation; close: () => void }) {
  const edit = useEdit(mark);
  const act = useAct(() => research.saveAnnotation(mark.id, { version: edit.base.version, note: edit.form.note.trim(), colour: edit.form.colour }), { quiet: true, after: close });
  const remove = useAct(() => research.deleteAnnotation(mark.id), { quiet: true, done: 'Highlight deleted' });
  return (
    <form className="stack" onSubmit={(e) => { e.preventDefault(); if (!act.isPending) act.mutate(undefined); }}>
      <blockquote className="rs-blockquote" data-colour={edit.form.colour}>{mark.quote}</blockquote>
      <Field label="Colour"><select className="input" value={edit.form.colour} onChange={(e) => edit.change({ colour: e.target.value as Colour })}><Options of={COLOUR} /></select></Field>
      <Field label="Note"><textarea className="input" rows={2} value={edit.form.note} onChange={(e) => edit.change({ note: e.target.value })} /></Field>
      <SaveError error={act.error} reload={() => { edit.reset(); act.reset(); }} /><InlineError error={remove.error} />
      <div className="row"><Button small type="submit" variant="primary">Save</Button><Button small onClick={close}>Cancel</Button><Button small variant="danger" onClick={() => remove.mutate(undefined)}>Delete</Button></div>
    </form>
  );
}
