import { useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import { Link } from 'react-router';
import { type Candidate, research, researchQ, type Search, type Source, type Topics } from '@/api/research';
import { useParam } from '@/app/hooks';
import { useEdit } from '@/features/chief/shared';
import { date, fromNow, plural } from '@/ui/format';
import { Button, Empty, Field, InlineError, Loaded, Loading, Overlay, SaveError, toast } from '@/ui/kit';
import { byline, Lines, useAct, useSettled } from './shared';

export default function Discover() {
  const sources = useQuery(researchQ.sources());
  return <Loaded query={sources} lines={7}>{({ items }) => items[0] ? <Desk source={items[0]} /> : <Empty title="No source is set up">You can still add papers by hand in the library.</Empty>}</Loaded>;
}
function Desk({ source }: { source: Source }) {
  const searches = useQuery(researchQ.searches());
  const topics = useQuery(researchQ.topics());
  const [picked, pick] = useParam('search');
  const [form, setForm] = useParam('form');
  const open = picked ?? searches.data?.items[0]?.id ?? null;
  return (
    <div className="split">
      <div>
        <section className="rs-side"><div className="row spread"><h2>My topics</h2><Button small variant="plain" onClick={() => setForm('topics')}>Edit</Button></div>
          {topics.error ? <InlineError error={topics.error} /> : topics.data ? <><p>{topics.data.watch.join(', ') || <span className="muted">None yet. Topics mark the results that matter to you.</span>}</p>{topics.data.exclude.length ? <p className="muted">Not interested in: {topics.data.exclude.join(', ')}</p> : null}</> : <Loading lines={2} />}</section>
        <h2 className="rs-group">Recent searches</h2>
        {searches.error ? <InlineError error={searches.error} /> : searches.data?.items.length ? searches.data.items.map((s) => <button key={s.id} type="button" className="pick" aria-current={s.id === open} onClick={() => pick(s.id)}><span>{s.query}</span><span className="muted">{s.status === 'running' ? 'Searching' : s.status === 'failed' ? 'Failed' : `${plural(s.candidates.length, 'result')}, ${fromNow(s.searched_at)}`}</span></button>) : <p className="rs-side muted">{searches.data ? 'None yet' : 'Loading'}</p>}
      </div>
      <div className="page rs-page">
        <div className="page-head"><div><h1>Find papers</h1><p>{source.last_success_at ? `${source.name} last answered ${fromNow(source.last_success_at)}.` : `${source.name} has not been asked yet.`}{source.last_error ? ` The last error: ${source.last_error}` : ''}</p></div></div>
        <Ask source={source} found={pick} />
        {open ? <Results key={open} id={open} /> : null}
      </div>
      <Overlay open={form === 'topics'} onClose={() => setForm(null)} title="My topics">{topics.data ? <TopicsForm topics={topics.data} close={() => setForm(null)} /> : <Loading />}</Overlay>
    </div>
  );
}
function Ask({ source, found }: { source: Source; found: (id: string) => void }) {
  const [words, setWords] = useState('');
  const [max, setMax] = useState('10');
  const enable = useAct((on: boolean) => research.enableSource(source.id, on));
  const search = useAct(() => research.search({ source: source.id, query: words.trim(), max: Number(max) }), { quiet: true, after: (out) => found(out.search.id) });
  if (!source.enabled) return <div className="note stack"><p><strong>{source.name} is switched off.</strong> Nothing is sent until you switch it on and search.</p><p className="muted">What a search sends: {source.sends}</p><div className="row wrap"><Button variant="primary" why={enable.isPending && 'Saving'} onClick={() => enable.mutate(true)}>Switch on {source.name}</Button><Link className="btn" to="/prism/library?form=new">Add a paper by hand</Link></div></div>;
  return (
    <form className="stack" onSubmit={(e) => { e.preventDefault(); if (words.trim() && !search.isPending) search.mutate(undefined); }}>
      <div className="rs-ask"><Field label="Search words"><input className="input" value={words} onChange={(e) => setWords(e.target.value)} /></Field><Field label="Results"><select className="input" value={max} onChange={(e) => setMax(e.target.value)}>{[5, 10, 25].map((n) => <option key={n}>{n}</option>)}</select></Field><Button type="submit" variant="primary" why={!words.trim() ? 'Enter what to look for' : search.isPending && 'Searching'}>Search</Button></div>
      <p className="muted">Sent to {source.name}: {source.sends} <button type="button" className="link" onClick={() => enable.mutate(false)}>Switch off</button></p>
      <InlineError error={search.error} />
    </form>
  );
}
function Results({ id }: { id: string }) {
  const query = useQuery(researchQ.search(id));
  const [chosen, choose] = useState<string[]>([]);
  useSettled(query.data?.status === 'running');
  const add = useAct(() => research.fromSearch(id, chosen), { after: (out) => { choose([]); toast([`${plural(out.added.length, 'paper')} added`, out.skipped.length ? `${out.skipped.length} already there` : ''].filter(Boolean).join(', ')); } });
  const row = (c: Candidate) => (
    <li key={c.id} className="rs-found">
      {c.paper_id ? <span className="rs-gap" /> : <input type="checkbox" aria-label={`Choose ${c.title}`} checked={chosen.includes(c.id)} onChange={(e) => choose(e.target.checked ? [...chosen, c.id] : chosen.filter((x) => x !== c.id))} />}
      <div className="grow stack tight"><h2>{c.title}</h2><p className="muted">{byline(c)}{c.published_on ? `, published ${date(c.published_on)}` : ''}{c.arxiv_id ? `, arXiv ${c.arxiv_id}` : ''}</p>
        {c.publication_status === 'withdrawn' ? <p className="bad">Withdrawn by its authors or the source</p> : null}
        {c.abstract ? <details><summary className="link">Abstract</summary><p className="rs-words">{c.abstract}</p></details> : <p className="muted">The source gave no abstract.</p>}
        {c.watch.length ? <p>Your topics: {c.watch.join(', ')}</p> : null}</div>
      {c.paper_id ? <Link className="btn sm" to={`/prism/library/${c.paper_id}`}>In your library</Link> : null}
    </li>
  );
  const list = (s: Search) => {
    const main = s.candidates.filter((c) => !c.excluded_by.length); const rest = s.candidates.filter((c) => c.excluded_by.length);
    return <><div className="row spread wrap rs-bar"><p>{s.candidates.length} of {s.total ?? 'an unknown number of'} results for <strong>{s.query}</strong>, {fromNow(s.searched_at)}</p><Button variant="primary" why={!chosen.length ? 'Choose at least one result' : add.isPending && 'Adding'} onClick={() => add.mutate(undefined)}>Add {chosen.length || ''} to library</Button></div>
      <ul className="rs-rows">{main.map(row)}</ul>
      {rest.length ? <details><summary className="link">{plural(rest.length, 'result')} about topics you left out: {[...new Set(rest.flatMap((c) => c.excluded_by))].join(', ')}</summary><ul className="rs-rows">{rest.map(row)}</ul></details> : null}</>;
  };
  return <section aria-label="Results" className="stack"><Loaded query={query} lines={6}>{(s) => s.status === 'running' ? <Loading lines={6} label="Searching" /> : s.status === 'failed' ? <p className="note bad-edge" role="alert">The search for <strong>{s.query}</strong> failed. {s.reason ?? 'The source gave no reason.'}</p> : s.candidates.length ? list(s) : <Empty title="Nothing found">The source has no paper for &quot;{s.query}&quot;. Try fewer or other words.</Empty>}</Loaded></section>;
}
function TopicsForm({ topics, close }: { topics: Topics; close: () => void }) {
  const edit = useEdit(topics);
  const act = useAct(() => research.saveTopics({ version: edit.base.version, watch: edit.form.watch, exclude: edit.form.exclude }), { quiet: true, done: 'Topics saved', after: close });
  return (
    <form key={edit.base.version} className="stack" onSubmit={(e) => { e.preventDefault(); if (!act.isPending) act.mutate(undefined); }}>
      <Field label="Interested in" hint="One topic per line. Results with these words are marked."><Lines value={edit.form.watch} onChange={(watch) => edit.change({ watch })} rows={4} /></Field>
      <Field label="Not interested in" hint="Results with these words are folded, not removed."><Lines value={edit.form.exclude} onChange={(exclude) => edit.change({ exclude })} /></Field>
      <SaveError error={act.error} reload={() => { edit.reset(); act.reset(); }} /><div><Button type="submit" variant="primary">Save topics</Button></div>
    </form>
  );
}
