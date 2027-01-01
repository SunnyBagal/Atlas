import { useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import { Link } from 'react-router';
import { type Candidate, type Paper, research, researchQ, type Search, type Source, type Topics } from '@/api/research';
import { useParam } from '@/app/hooks';
import { useEdit } from '@/features/chief/shared';
import { date, fromNow, plural } from '@/ui/format';
import { Button, Empty, Field, InlineError, Loaded, Loading, Overlay, SaveError, toast } from '@/ui/kit';
import { Lead } from '@/ui/lead';
import { Ask } from './ask';
import { First } from './first';
import { openPoint } from './review';
import { ACCESS, byline, judged, Lines, place, useAct, useSettled, writeSpot } from './shared';

export default function Discover() {
  const sources = useQuery(researchQ.sources());
  const papers = useQuery(researchQ.allPapers());
  const [search] = useParam('search');
  return <Loaded query={papers} lines={7}>{({ items: all }) => !all.length && !search ? <First /> : <Loaded query={sources} lines={7}>{({ items }) => <Desk source={items[0]} papers={all} />}</Loaded>}</Loaded>;
}
function Desk({ source, papers }: { source: Source | undefined; papers: Paper[] }) {
  const searches = useQuery(researchQ.searches());
  const topics = useQuery(researchQ.topics());
  const [picked, pick] = useParam('search');
  const [form, setForm] = useParam('form');
  const open = picked ?? searches.data?.items[0]?.id ?? null;
  return (
    <div className="page rs-discover"><h1 className="sr">Discover</h1>
      {papers.length ? <Next papers={papers} /> : null}
      <div className="rs-two">
        <section className="stack" aria-label="Find papers"><div><h2>Find papers</h2>{source ? <p className="muted">{source.last_success_at ? `${source.name} last answered ${fromNow(source.last_success_at)}.` : `${source.name} has not been asked yet.`}{source.last_error ? ` The last error: ${source.last_error}` : ''}</p> : null}</div>
          {source ? <Ask source={source} found={pick} /> : <p>No source is set up. You can still <Link className="link" to="/prism/library?form=new">add papers by hand</Link>.</p>}
          {open ? <Results key={open} id={open} /> : null}</section>
        <aside aria-label="Topics and searches">
          <section className="stack tight"><div className="row spread"><h2>My topics</h2><Button small onClick={() => setForm('topics')}>Edit</Button></div>
            {topics.error ? <InlineError error={topics.error} /> : topics.data ? <>{topics.data.watch.length ? <ul className="rs-topics">{topics.data.watch.map((t) => <li key={t}>{t}</li>)}</ul> : <p className="muted">None yet. Topics mark the results that matter to you.</p>}{topics.data.exclude.length ? <p className="muted">Not interested in: {topics.data.exclude.join(', ')}</p> : null}</> : <Loading lines={2} />}</section>
          <section className="stack tight"><h2>Recent searches</h2>
            {searches.error ? <InlineError error={searches.error} /> : searches.data?.items.length ? <div className="rs-recent">{searches.data.items.map((s) => <button key={s.id} type="button" className="pick" aria-current={s.id === open} onClick={() => pick(s.id)}><span>{s.query}</span><span className="muted">{s.status === 'running' ? 'Searching' : s.status === 'failed' ? 'Failed' : `${plural(s.candidates.length, 'result')}, ${fromNow(s.searched_at)}`}</span></button>)}</div> : <p className="muted">{searches.data ? 'None yet' : 'Loading'}</p>}</section>
        </aside>
      </div>
      <Overlay open={form === 'topics'} onClose={() => setForm(null)} title="My topics">{topics.data ? <TopicsForm topics={topics.data} close={() => setForm(null)} /> : <Loading />}</Overlay>
    </div>
  );
}
/** The paper to go on with, and what its review still needs. */
function Next({ papers }: { papers: Paper[] }) {
  const reviews = useQuery(researchQ.reviews());
  if (reviews.isError) return <InlineError error={reviews.error} />;
  if (!reviews.data) return <div className="ld panel"><Loading lines={4} /></div>;
  const drafts = reviews.data.items.filter((r) => r.status === 'draft');
  const draftOf = (p: Paper) => drafts.find((r) => r.paper_id === p.id);
  const reading = papers.filter((p) => p.read === 'reading');
  const good = papers.filter((p) => p.publication_status !== 'withdrawn');
  const unread = good.filter((p) => p.read === 'unread');
  const paper = reading.find(draftOf) ?? reading[0] ?? good.find(draftOf) ?? unread.find((p) => p.access === 'full_text') ?? unread[0];
  if (!paper) return <Lead agent="prism" when="Nothing waits" title="You have read every paper in your library" why="Search for a new one below, or compare what you have." actions={<Link className="btn lg" to="/prism/library">Open the library</Link>} />;
  const review = draftOf(paper);
  const points = review?.blockers ?? [];
  const claim = review?.claims.find((c) => c.evidence.some((e) => e.relation === 'supports')) ?? review?.claims[0];
  const quote = claim?.evidence.find((e) => e.relation === 'supports') ?? claim?.evidence[0];
  const at = `/prism/library/${paper.id}`;
  const started = paper.read === 'reading' || Boolean(review);
  return (
    <Lead agent="prism" when={started ? 'Go on reading' : 'Read next'} title={paper.title} why={[byline(paper), ACCESS[paper.access].toLowerCase(), paper.is_demo ? 'synthetic data' : ''].filter(Boolean).join(', ')}
      actions={<><Link className="btn primary lg" to={at}>{started ? 'Open the paper' : paper.access === 'metadata_only' ? 'Open it and add the text' : 'Start reading'}</Link><Link className="btn lg" to="/prism/library">Library</Link></>}
      side={claim ? <div className="rs-link"><div className="rs-link-claim"><p className="muted">{claim.by === 'authors' ? 'The authors say' : 'My view'}</p><p>{claim.text}</p>{judged(claim)[1] === 'warn' ? <p className="warn">{judged(claim)[0]}</p> : null}</div>{quote ? <Link className="rs-link-quote" to={`${at}?view=review&claim=${claim.id}&spot=${encodeURIComponent(writeSpot(quote))}`}><mark data-active>{quote.quote}</mark><span className="muted">{quote.paper_id === paper.id ? '' : `${quote.paper_title}, `}{place(quote)}</span></Link> : <p className="rs-link-quote" data-open>No sentence behind it yet</p>}</div>
        : paper.triage?.relevance.reason ? <div className="rs-abstract"><p className="muted">Why you kept it</p><p>{paper.triage.relevance.reason}</p></div> : paper.abstract ? <div className="rs-abstract"><p className="muted">Abstract</p><p>{paper.abstract}</p></div> : undefined}>
      {review ? points.length ? <p className="rs-needs"><strong>Its review still needs: </strong>{openPoint(points[0]!, review)}{points.length > 1 ? <span className="muted"> And {plural(points.length - 1, 'more point')}.</span> : null}</p> : <p className="rs-needs"><strong>Its review can be made final.</strong></p> : started ? <p className="rs-needs">It has no review yet. Start with what the paper asks.</p> : null}
    </Lead>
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
