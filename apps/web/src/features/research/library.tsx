import { keepPreviousData, useQuery, useQueryClient } from '@tanstack/react-query';
import { Pencil, Plus } from 'lucide-react';
import { useDeferredValue, useState } from 'react';
import { Link, useNavigate } from 'react-router';
import { ApiError } from '@/api/client';
import { q as shared } from '@/api/endpoints';
import { type Collection, type Paper, type PaperInput, type PaperKind, research, researchQ } from '@/api/research';
import { useEdit } from '@/features/chief/shared';
import { plural } from '@/ui/format';
import { Button, Empty, Field, IconButton, InlineError, Loaded, Overlay, Partial, SaveError, toast } from '@/ui/kit';
import { saveFile } from '@/app/overlays';
import { First } from './first';
import { ACCESS, byline, Confirm, identity, KIND, Lines, Options, READ, readNumber, score, useAct, useGo } from './shared';

export default function Library() {
  const [params, go] = useGo();
  const [typed, setTyped] = useState('');
  const q = useDeferredValue(typed.trim());
  const filter = { q: q || undefined, read: params.get('read') ?? undefined, collection_id: params.get('in') ?? undefined, topic: params.get('topic') ?? undefined };
  const papers = useQuery({ ...researchQ.papers(filter), placeholderData: keepPreviousData });
  const everything = useQuery(researchQ.allPapers());
  const collections = useQuery(researchQ.collections());
  const [chosen, choose] = useState<string[]>([]);
  const form = params.get('form');
  const close = () => go({ form: null }, true);
  const navigate = useNavigate();
  const filtered = Boolean(q || filter.read || filter.collection_id || filter.topic);
  const topics = [...new Set(everything.data?.items.flatMap((p) => p.topics))].toSorted();
  const current = collections.data?.items.find((c) => c.id === filter.collection_id);
  const choice = (key: string, value: string | null, label: string, n?: number) => <button key={`${key}${value}`} type="button" className="rs-choice" aria-pressed={(params.get(key) ?? null) === value} onClick={() => { choose([]); go({ [key]: value }); }}><span className="grow">{label}</span>{n === undefined ? null : <span className="muted">{n}</span>}</button>;
  if (everything.data && !everything.data.items.length && !form) return <First />;
  const order = { reading: 0, unread: 1, read: 2 } as const;
  return (
    <div className="split rs-library">
      <nav aria-label="Filters" className="rs-filters">
        <section><h2>Reading</h2>{choice('read', null, 'All papers', everything.data?.items.length)}{(['unread', 'reading', 'read'] as const).map((r) => choice('read', r, READ[r], everything.data?.items.filter((p) => p.read === r).length))}</section>
        <section><div className="row spread"><h2>Collections</h2><IconButton small label="New collection" onClick={() => go({ form: 'collection' })}><Plus /></IconButton></div>{collections.error ? <InlineError error={collections.error} /> : <>{choice('in', null, 'Any')}{collections.data?.items.map((c) => choice('in', c.id, c.name, c.paper_ids.length))}</>}</section>
        {topics.length ? <section><h2>Topics</h2>{choice('topic', null, 'Any')}{topics.map((t) => choice('topic', t, t))}</section> : null}
      </nav>
      <div className="page rs-page">
        <div className="page-head"><h1>{current?.name ?? 'Library'}</h1><div className="row wrap">{current ? <IconButton label="Edit collection" onClick={() => go({ form: 'rename' })}><Pencil /></IconButton> : null}<input className="input rs-search" type="search" aria-label="Search the library" placeholder="Title, author or abstract" value={typed} onChange={(e) => setTyped(e.target.value)} /><Button variant="primary" onClick={() => go({ form: 'new' })}><Plus />Paper</Button></div></div>
        <Loaded query={papers} lines={8}>{({ items, next_cursor }) => items.length ? <>
          <div className="row spread wrap rs-bar"><label className="check"><input type="checkbox" checked={items.every((p) => chosen.includes(p.id))} onChange={(e) => choose(e.target.checked ? items.map((p) => p.id) : [])} />{chosen.length ? `${chosen.length} chosen` : next_cursor ? `First ${plural(items.length, 'paper')}` : plural(items.length, 'paper')}</label>
            <div className="row wrap"><Button small why={!chosen.length && 'Choose papers first'} onClick={() => go({ form: 'collect' })}>Collections</Button><Button small why={!chosen.length && 'Choose papers first'} onClick={() => go({ form: 'export' })}>Export citations</Button></div></div>
          <ul className="panel rs-shelf">{items.toSorted((x, y) => order[x.read] - order[y.read]).map((p) => <Row key={p.id} paper={p} chosen={chosen.includes(p.id)} choose={(on) => choose(on ? [...chosen, p.id] : chosen.filter((x) => x !== p.id))} />)}</ul><Partial more={next_cursor} />
        </> : filtered ? <Empty title="No paper matches" action={<Button onClick={() => { setTyped(''); go({ read: null, in: null, topic: null }); }}>Show all papers</Button>}>Change the words or the filters.</Empty> : <Empty title="No papers yet" action={<div className="row wrap"><Button variant="primary" onClick={() => go({ form: 'new' })}>Add a paper</Button><Link className="btn" to="/prism/discover">Search for papers</Link></div>}>Add one you want to read. You can attach its PDF afterwards.</Empty>}</Loaded>
      </div>
      <Overlay open={form === 'new'} onClose={close} title="Add a paper" kind="sheet"><PaperForm done={(p) => void navigate(`/prism/library/${p.id}`)} /></Overlay>
      <Overlay open={form === 'collection' || (form === 'rename' && Boolean(current))} onClose={close} title={form === 'rename' ? 'Edit collection' : 'New collection'}><CollectionForm collection={form === 'rename' ? current! : null} done={(id) => go({ form: null, in: id }, true)} /></Overlay>
      <Overlay open={form === 'collect' && chosen.length > 0} onClose={close} title={`Collections of ${plural(chosen.length, 'paper')}`}><Collect papers={chosen} all={collections.data?.items ?? []} /></Overlay>
      <Overlay open={form === 'export' && chosen.length > 0} onClose={close} title="Export citations"><Export papers={chosen} close={close} /></Overlay>
    </div>
  );
}
function Row({ paper: p, chosen, choose }: { paper: Paper; chosen: boolean; choose: (on: boolean) => void }) {
  return (
    <li className="rs-paper" data-unread={p.read === 'unread' || undefined}>
      <input type="checkbox" aria-label={`Choose ${p.title}`} checked={chosen} onChange={(e) => choose(e.target.checked)} />
      <Link to={`/prism/library/${p.id}`} className="grow"><h2>{p.title}</h2><span className="muted">{byline(p)}{p.venue ? `, ${p.venue}` : ''}</span>
        {p.triage?.relevance.reason ? <span>{p.triage.relevance.reason}</span> : null}{p.publication_status === 'withdrawn' ? <span className="bad">Withdrawn</span> : p.publication_status === 'superseded' ? <span className="warn">A newer version exists</span> : null}</Link>
      <p className="rs-facts" data-read={p.read}><strong><i aria-hidden />{READ[p.read]}</strong><span className="muted">{p.triage ? score(p.triage) : 'Not rated'}{p.is_demo ? ', synthetic' : ''}</span></p>
      <p className="rs-facts"><span>{KIND[p.kind]}, {ACCESS[p.access].toLowerCase()}</span><span className="muted">{identity(p)}</span></p>
    </li>
  );
}
const blank = { title: '', authors: [] as string[], year: null as number | null, kind: 'preprint' as PaperKind, doi: null as string | null, arxiv_id: null as string | null, url: null as string | null, venue: null as string | null, abstract: null as string | null, published_on: null as string | null, topics: [] as string[], version: 0 };
/** Adds a paper, or changes what is known about one. */
export function PaperForm({ paper, done }: { paper?: Paper; done: (p: Paper) => void }) {
  const edit = useEdit<typeof blank>(paper ?? blank);
  const f = edit.form;
  const [written, setYear] = useState<string | null>(null);
  const year = written ?? (f.year ? String(f.year) : '');
  const typedYear = readNumber(year);
  const badYear = typedYear === undefined || (typedYear !== null && (!Number.isInteger(typedYear) || typedYear < 1000 || typedYear > 2100));
  const act = useAct((allow: boolean) => { const body: PaperInput = { ...(edit.changes as PaperInput), year: typedYear ?? null }; const more = allow ? { allow_similar: true } : {}; return paper ? research.savePaper(paper.id, { ...body, version: edit.base.version, ...more }) : research.addPaper({ ...body, kind: f.kind, title: f.title.trim(), ...more }); }, { quiet: true, done: paper ? 'Paper saved' : 'Paper added', after: done });
  const known = act.error instanceof ApiError && (act.error.code === 'duplicate' || act.error.code === 'similar') ? { similar: act.error.code === 'similar', id: (act.error.details as { id?: string } | undefined)?.id } : null;
  const text = (key: 'doi' | 'arxiv_id' | 'url' | 'venue' | 'published_on') => ({ className: 'input', value: f[key] ?? '', onChange: (e: React.ChangeEvent<HTMLInputElement>) => edit.change({ [key]: e.target.value.trim() ? e.target.value : null }) });
  return (
    <form key={edit.base.version} className="stack" onSubmit={(e) => { e.preventDefault(); if (f.title.trim() && !badYear && !act.isPending) act.mutate(false); }}>
      <Field label="Title"><input className="input" value={f.title} onChange={(e) => edit.change({ title: e.target.value })} /></Field>
      <Field label="Authors" hint="One per line"><Lines value={f.authors} onChange={(authors) => edit.change({ authors })} /></Field>
      <div className="rs-pair"><Field label="Year" hint={badYear ? 'Enter four digits' : 'Empty if unknown'}><input className="input" inputMode="numeric" aria-invalid={badYear} value={year} onChange={(e) => setYear(e.target.value)} /></Field><Field label="Type"><select className="input" value={f.kind} onChange={(e) => edit.change({ kind: e.target.value as PaperKind })}><Options of={KIND} /></select></Field></div>
      <div className="rs-pair"><Field label="DOI"><input {...text('doi')} placeholder="10." /></Field><Field label="arXiv ID"><input {...text('arxiv_id')} placeholder="2401.01234" /></Field></div>
      <p className="muted">An identifier you type is marked as not verified. Only a source can verify it.</p>
      <Field label="Link"><input {...text('url')} type="url" /></Field>
      <div className="rs-pair"><Field label="Published in"><input {...text('venue')} /></Field><Field label="Published on"><input {...text('published_on')} type="date" /></Field></div>
      <Field label="Abstract"><textarea className="input" rows={4} value={f.abstract ?? ''} onChange={(e) => edit.change({ abstract: e.target.value || null })} /></Field>
      <Field label="Topics" hint="One per line"><Lines value={f.topics} onChange={(topics) => edit.change({ topics })} /></Field>
      {known ? <div className="note warn-edge stack" role="alert"><p>{known.similar ? 'Your library has a paper with a similar title and the same first author. Check that it is not the same one.' : 'This paper is already in your library. It has the same DOI or arXiv ID.'}</p><div className="row wrap">{known.id ? <Link className="btn sm" to={`/prism/library/${known.id}`}>Open that paper</Link> : null}{known.similar ? <Button small onClick={() => act.mutate(true)}>{paper ? 'Save it anyway' : 'Add it anyway'}</Button> : null}</div></div> : <SaveError error={act.error} reload={() => { edit.reset(); act.reset(); setYear(null); }} />}
      <div><Button type="submit" variant="primary" why={!f.title.trim() ? 'Enter a title' : badYear ? 'Correct the year' : act.isPending && 'Saving'}>{paper ? 'Save paper' : 'Add paper'}</Button></div>
    </form>
  );
}
function CollectionForm({ collection: c, done }: { collection: Collection | null; done: (id: string | null) => void }) {
  const [name, setName] = useState(c?.name ?? '');
  const [sure, setSure] = useState(false);
  const act = useAct(() => (c ? research.saveCollection(c.id, { version: c.version, name: name.trim() }) : research.addCollection(name.trim())), { quiet: true, after: (x) => done(x.id) });
  const remove = useAct(() => research.deleteCollection(c!.id), { quiet: true, done: 'Collection deleted. Its papers are still in the library.', after: () => done(null) });
  return (
    <form className="stack" onSubmit={(e) => { e.preventDefault(); if (name.trim() && !act.isPending) act.mutate(undefined); }}>
      <Field label="Name"><input className="input" value={name} onChange={(e) => setName(e.target.value)} /></Field><InlineError error={act.error ?? remove.error} />
      <div className="row"><Button type="submit" variant="primary" why={!name.trim() && 'Enter a name'}>Save collection</Button>{c ? <Button variant="danger" onClick={() => setSure(true)}>Delete</Button> : null}</div>
      {c ? <Confirm open={sure} close={() => setSure(false)} title="Delete this collection?" label="Delete collection" pending={remove.isPending} error={remove.error} yes={() => remove.mutate(undefined)}>The papers in it stay in the library.</Confirm> : null}
    </form>
  );
}
function Collect({ papers, all }: { papers: string[]; all: Collection[] }) {
  const act = useAct(({ c, on }: { c: Collection; on: boolean }) => research.fillCollection(c.id, on ? [...new Set([...c.paper_ids, ...papers])] : c.paper_ids.filter((id) => !papers.includes(id))), { quiet: true });
  const add = useAct(async (name: string) => research.fillCollection((await research.addCollection(name)).id, papers), { quiet: true });
  const [name, setName] = useState('');
  return (
    <div className="stack">{all.map((c) => { const n = papers.filter((id) => c.paper_ids.includes(id)).length; return <label key={c.id} className="check"><input type="checkbox" checked={n === papers.length} disabled={act.isPending} onChange={(e) => act.mutate({ c, on: e.target.checked })} />{c.name}{n && n < papers.length ? <span className="muted">{n} of {papers.length} in it</span> : null}</label>; })}
      <form className="row" onSubmit={(e) => { e.preventDefault(); if (name.trim() && !add.isPending) add.mutate(name.trim(), { onSuccess: () => setName('') }); }}><input className="input" aria-label="Name of a new collection" placeholder="New collection" value={name} onChange={(e) => setName(e.target.value)} /><Button type="submit" why={!name.trim() && 'Enter a name'}>Add</Button></form><InlineError error={act.error ?? add.error} /></div>
  );
}
const FORMAT = { bibtex: 'BibTeX', csv: 'CSV table', md: 'Markdown list' } as const;
const ENDING = { bibtex: 'bib', csv: 'csv', md: 'md' } as const;
function Export({ papers, close }: { papers: string[]; close: () => void }) {
  const [format, setFormat] = useState<keyof typeof FORMAT>('bibtex');
  const client = useQueryClient();
  const act = useAct(async () => { const a = await research.export(papers, format); saveFile(`citations.${ENDING[format]}`, await client.fetchQuery(shared.artifactContent(a.id)), a.mime); }, { quiet: true, after: () => { toast('Citations exported'); close(); } });
  return <form className="stack" onSubmit={(e) => { e.preventDefault(); if (!act.isPending) act.mutate(undefined); }}><Field label="Format"><select className="input" value={format} onChange={(e) => setFormat(e.target.value as 'csv')}><Options of={FORMAT} /></select></Field><p className="muted">{plural(papers.length, 'paper')}. Withdrawn papers and identifiers that are not verified are marked in the file. Highlights and notes are left out.</p><InlineError error={act.error} /><div><Button type="submit" variant="primary">Export</Button></div></form>;
}
