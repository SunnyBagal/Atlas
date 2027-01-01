import { useState } from 'react';
import { Link } from 'react-router';
import { research, type Source } from '@/api/research';
import { Button, Field, InlineError } from '@/ui/kit';
import { useAct } from './shared';

/** A search in an outside source. It is off until the owner switches it on, and it says what it would send. */
export function Ask({ source, found, byHand = true }: { source: Source; found: (id: string) => void; byHand?: boolean }) {
  const [words, setWords] = useState('');
  const [max, setMax] = useState('10');
  const enable = useAct((on: boolean) => research.enableSource(source.id, on));
  const search = useAct(() => research.search({ source: source.id, query: words.trim(), max: Number(max) }), { quiet: true, after: (out) => found(out.search.id) });
  if (!source.enabled) return <div className="rs-off stack"><p><strong>{source.name} is switched off.</strong> Nothing is sent until you switch it on and search.</p><p className="muted">What a search sends: {source.sends}</p><div className="row wrap"><Button why={enable.isPending && 'Saving'} onClick={() => enable.mutate(true)}>Switch on {source.name}</Button>{byHand ? <Link className="btn" to="/prism/library?form=new">Add a paper by hand</Link> : null}</div></div>;
  return (
    <form className="stack" onSubmit={(e) => { e.preventDefault(); if (words.trim() && !search.isPending) search.mutate(undefined); }}>
      <div className="rs-ask"><Field label="Search words"><input className="input" value={words} onChange={(e) => setWords(e.target.value)} /></Field><Field label="Results"><select className="input" value={max} onChange={(e) => setMax(e.target.value)}>{[5, 10, 25].map((n) => <option key={n}>{n}</option>)}</select></Field><Button type="submit" variant="primary" why={!words.trim() ? 'Enter what to look for' : search.isPending && 'Searching'}>Search</Button></div>
      <p className="muted">Sent to {source.name}: {source.sends} <button type="button" className="link" onClick={() => enable.mutate(false)}>Switch off</button></p>
      <InlineError error={search.error} />
    </form>
  );
}
