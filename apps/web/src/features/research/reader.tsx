import { useQuery } from '@tanstack/react-query';
import { Sun, X } from 'lucide-react';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { Link, useParams } from 'react-router';
import { type Annotation, type Paper, type PaperVersion, type Passage, type ReadState, research, researchQ } from '@/api/research';
import { useMedia, useStored, useSubject } from '@/app/hooks';
import { plural } from '@/ui/format';
import { Button, Empty, IconButton, InlineError, Loaded, Loading } from '@/ui/kit';
import { About, AddPassage, Upload } from './paper';
import { type Draft, firstSentence, MarkForm, PassageText } from './passage';
import { Marks } from './marks';
import { ReviewPanel } from './review';
import { ACCESS, byline, identity, KIND, Options, READ, readSpot, type Spot, useAct, useGo, useSettled, writeSpot } from './shared';

const VIEWS = { text: 'Text', review: 'Review', marks: 'Highlights', paper: 'Paper' } as const;
type View = keyof typeof VIEWS;
export default function Reader() {
  const { id } = useParams();
  const paper = useQuery(researchQ.paper(id ?? ''));
  return <Loaded query={paper} lines={9}>{(p) => <Desk key={p.id} paper={p} />}</Loaded>;
}
function Desk({ paper: p }: { paper: Paper }) {
  const [params, go] = useGo();
  const narrow = useMedia('(max-width: 1100px)');
  const [light, setLight] = useStored<'app' | 'light'>('atlas.prism.page', 'app');
  useSubject('paper', p.id, `the paper ${p.title}`);
  useSettled(p.versions.some((v) => v.extraction?.status === 'running'));
  const spot = readSpot(params.get('spot'));
  const asked = params.get('view');
  const view: View = asked && asked in VIEWS && (narrow || asked !== 'text') ? (asked as View) : narrow ? 'text' : 'review';
  const readable = p.versions.find((v) => v.access !== 'metadata_only' && v.pages !== null) ?? p.versions.find((v) => v.access !== 'metadata_only') ?? p.versions[0];
  const version = p.versions.find((v) => v.id === (spot?.version ?? params.get('version'))) ?? readable;
  const save = useAct((read: ReadState) => research.savePaper(p.id, { version: p.version, read }));
  const form = params.get('form');
  const show = useCallback((e: Parameters<typeof writeSpot>[0]) => go({ spot: writeSpot(e), view: narrow ? 'text' : params.get('view') }), [go, narrow, params]);
  return (
    <div className="rs-reader" data-view={view}>
      <header className="rs-head"><div className="grow"><h1>{p.title}</h1><p className="muted">{[byline(p), p.venue, KIND[p.kind], ACCESS[p.access].toLowerCase(), identity(p).toLowerCase(), p.is_demo ? 'synthetic data' : null].filter(Boolean).join(', ')}</p>
        {p.publication_status === 'withdrawn' ? <p className="bad">This paper was withdrawn. Do not build on its results.</p> : p.publication_status === 'superseded' ? <p className="warn">A newer version of this paper exists.</p> : null}</div>
        <div className="row wrap"><select className="input rs-state" aria-label="Reading state" value={p.read} disabled={save.isPending} onChange={(e) => save.mutate(e.target.value as ReadState)}><Options of={READ} /></select>
          <Button aria-pressed={light === 'light'} onClick={() => setLight(light === 'light' ? 'app' : 'light')}><Sun />Light page</Button><Button onClick={() => go({ form: 'pdf' })}>Add PDF</Button></div></header>
      <div className="rs-views" role="group" aria-label="View">{(Object.keys(VIEWS) as View[]).filter((v) => narrow || v !== 'text').map((v) => <Button key={v} small variant="plain" aria-pressed={view === v} onClick={() => go({ view: v, claim: null })}>{VIEWS[v]}</Button>)}</div>
      <div className="rs-desk">
        {version && (!narrow || view === 'text') ? <TextColumn key={version.id} paper={p} version={version} spot={spot} light={light === 'light'} /> : null}
        {narrow && view === 'text' ? null : <aside className="rs-inspector" aria-label={VIEWS[view]}>{view === 'marks' ? <Marks paper={p.id} show={show} /> : view === 'paper' ? <About paper={p} /> : <ReviewPanel paper={p} version={version?.id} show={show} jump={!narrow} />}</aside>}
      </div>
      <Upload open={form === 'pdf'} paper={p} close={(version) => go(version ? { form: null, version, spot: null } : { form: null }, true)} />
      <AddPassage open={form === 'passage'} paper={p} close={(made) => go(made ? { form: null, version: made.version_id, spot: null } : { form: null }, true)} />
    </div>
  );
}
function TextColumn({ paper: p, version: v, spot, light }: { paper: Paper; version: PaperVersion; spot: Spot | null; light: boolean }) {
  const [, go] = useGo();
  const text = useQuery(researchQ.passages(p.id, v.id));
  const marks = useQuery(researchQ.annotations({ paper_id: p.id }));
  const [words, setWords] = useState('');
  const [draft, setDraft] = useState<Draft | null>(null);
  const [picked, setPicked] = useState<Draft | null>(null);
  const highlight = useAct((d: Draft) => research.annotate({ passage_id: d.passage.id, start: d.start, end: d.end, note: '', colour: 'yellow' }), { done: 'Highlight saved', after: () => setPicked(null) });
  const own = useMemo(() => { const map = new Map<string, Annotation[]>(); for (const a of marks.data?.items ?? []) map.set(a.passage_id, [...(map.get(a.passage_id) ?? []), a]); return map; }, [marks.data]);
  const quote = useCallback((passage: Passage) => setDraft(firstSentence(passage)), []);
  const select = useCallback((passage: Passage, range: { start: number; end: number } | null) => setPicked(range ? { passage, ...range } : null), []);
  const key = spot ? `${spot.passage}~${spot.start}~${spot.end}` : null;
  const there = Boolean(text.data?.items.some((x) => x.id === spot?.passage));
  // A jump ends the search, because the search may hide the passage.
  const [jumped, setJumped] = useState(key);
  if (key !== jumped) { setJumped(key); setWords(''); }
  useEffect(() => { if (key && there) document.getElementById(key.split('~')[0]!)?.scrollIntoView({ block: 'center' }); }, [key, there]);
  const q = words.trim().toLowerCase();
  const items = text.data?.items ?? [];
  const shown = q ? items.filter((x) => x.text.toLowerCase().includes(q)) : items;
  const pages = v.pages ? Array.from({ length: v.pages }, (_, i) => i + 1) : [...new Set(items.flatMap((x) => (x.page === null ? [] : [x.page])))];
  const toPage = (n: number) => { setWords(''); requestAnimationFrame(() => document.getElementById(`page-${n}`)?.scrollIntoView({ block: 'start' })); };
  const state = v.extraction?.status;
  // A PDF without text is not the version that is shown when there is an abstract, but its state belongs here.
  const newest = p.versions.find((x) => x.file);
  const other = newest && newest.id !== v.id && newest.extraction?.status !== 'ready' ? newest.extraction : null;
  const filled = new Set(items.map((x) => x.page));
  const empty = new Set(text.data ? pages.filter((n) => !filled.has(n)) : v.empty_pages);
  return <>
    <nav className="rs-pages" aria-label="Pages">
      {p.versions.length > 1 ? <select className="input" aria-label="Version" value={v.id} onChange={(e) => go({ version: e.target.value, spot: null })}>{p.versions.map((x) => <option key={x.id} value={x.id}>{x.label}</option>)}</select> : null}
      <input className="input" type="search" aria-label="Search in this paper" placeholder="Search" value={words} onChange={(e) => setWords(e.target.value)} />
      {q ? <p className="muted" role="status">{plural(shown.length, 'passage')} found</p> : null}
      {pages.length ? <ol>{pages.map((n) => <li key={n}><button type="button" aria-label={`Page ${n}${empty.has(n) ? ', no text' : ''}`} disabled={empty.has(n)} onClick={() => toPage(n)}>{n}{empty.has(n) ? <span> no text</span> : null}</button></li>)}</ol> : null}
    </nav>
    <div className="rs-text" data-scroll><div className="rs-sheet" data-agent="prism" data-theme={light ? 'light' : undefined}>
      {state === 'running' ? <div className="stack"><p role="status">Reading the PDF. This can take a minute.</p><Loading lines={5} /></div> : null}
      {state === 'failed' ? <p className="note bad-edge" role="alert">The PDF could not be read. {v.extraction!.reason}</p> : null}
      {other?.status === 'running' ? <p className="note" role="status">Reading the new PDF. This can take a minute.</p> : other ? <p className="note bad-edge" role="alert">The newest PDF could not be read. {other.reason} You see {v.label} instead.</p> : null}
      {spot && text.data && !there ? <p className="note warn-edge" role="alert">The quoted passage is not in this version.</p> : null}
      <InlineError error={marks.error} />
      {state === 'running' ? null : <Loaded query={text} lines={10}>{() => !items.length ? <Empty title="No text stored" action={<div className="row wrap"><Button variant="primary" onClick={() => go({ form: 'pdf' })}>Add PDF</Button><Button onClick={() => go({ form: 'passage' })}>Add a passage by hand</Button></div>}>{p.abstract ? 'Only the abstract is known. To quote the paper, add its PDF or the passages you need.' : 'To quote this paper, add its PDF or the passages you need.'}</Empty> : <>
        {shown.map((x, i) => { const before = shown[i - 1]; const newPage = x.page !== before?.page; const newSection = x.section !== null && (x.section !== before?.section || newPage);
          return <div key={x.id}>{newPage && !(x.page === null && v.access === 'abstract_only') ? <p className="rs-pageno" id={x.page === null ? undefined : `page-${x.page}`}>{x.page === null ? 'Page unknown' : `Page ${x.page}`}</p> : null}{newSection ? <h2>{x.section}</h2> : null}<PassageText passage={x} marks={own.get(x.id) ?? NONE} active={spot?.passage === x.id ? spot : null} quote={quote} select={select} /></div>; })}
        {q && !shown.length ? <p className="muted">No passage has these words.</p> : null}
        {text.data?.next_cursor ? <p className="muted">This paper is very long. Only its first {items.length.toLocaleString()} passages are shown.</p> : null}
        {q ? null : <div><Button small onClick={() => go({ form: 'passage' })}>Add a passage by hand</Button></div>}</>}</Loaded>}
      {!items.length && !text.isPending && p.abstract ? <section><h2>Abstract</h2><p className="rs-words">{p.abstract}</p></section> : null}
      {items.length || !p.reviews ? null : <Link className="link" to="?view=review">This paper has a review</Link>}
      {picked ? <div className="rs-picked" role="region" aria-label="Selected words"><span className="grow clip">{[...picked.passage.text].slice(picked.start, picked.end).join('')}</span><Button small why={highlight.isPending && 'Saving'} onClick={() => highlight.mutate(picked)}>Highlight</Button><Button small variant="primary" onClick={() => { setDraft(picked); setPicked(null); }}>Use in review</Button><IconButton small label="Dismiss" onClick={() => setPicked(null)}><X /></IconButton></div> : null}
    </div></div>
    {draft ? <MarkForm paper={p.id} draft={draft} close={() => setDraft(null)} made={(r) => { if (r && r.paper_id === p.id) go({ review: r.id, view: 'review', claim: null }); }} /> : null}
  </>;
}
const NONE: Annotation[] = [];
