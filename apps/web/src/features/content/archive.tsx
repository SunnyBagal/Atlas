import { useQuery } from '@tanstack/react-query';
import { Trash2 } from 'lucide-react';
import { useState } from 'react';
import { useNavigate } from 'react-router';
import { type Platform, type Publication, sq } from '@/api/content';
import { useParam } from '@/app/hooks';
import { FirstVisit } from '@/ui/first-visit';
import { Button, IconButton, Loaded, Partial } from '@/ui/kit';
import { ForgetPost, RecordPost } from './record';
import { day, FORMATS, Outside, PLATFORMS } from './shared';

export default function Archive() {
  const navigate = useNavigate();
  const [recording, setRecording] = useParam('record');
  const [forgetting, setForgetting] = useState<Publication | null>(null);
  const posts = useQuery(sq.publications());
  const [text, setText] = useState('');
  const [platform, setPlatform] = useState<Platform | ''>('');
  const record = recording !== null ? <RecordPost draft={null} onClose={() => setRecording(null)} /> : null;
  if (posts.data && !posts.data.items.length) {
    return <><FirstVisit title="Keep what you posted" action={<div className="row wrap"><Button variant="primary" className="lg" onClick={() => setRecording('1')}>Record a post</Button><Button className="lg" onClick={() => void navigate('/signal/studio')}>Go to the Studio</Button></div>}
      example={<div className="stack"><strong className="ex-big">A test that cannot fail is not a test</strong><dl className="kv"><dt>Posted</dt><dd>12 May, on X</dd><dt>Text</dt><dd>As checked in the Studio</dd><dt>Numbers</dt><dd>Added later, under Analytics</dd></dl></div>}>
      After you post a text yourself, record its address here. That is how its numbers find it later. Atlas does not open the address.
    </FirstVisit>{record}</>;
  }
  return (
    <div className="page">
      <header className="page-head"><div><h1>Archive</h1><p>What you posted, as you recorded it. Atlas does not check the addresses.</p></div><Button variant="primary" onClick={() => setRecording('1')}>Record a post</Button></header>
      <Loaded query={posts} lines={6}>{({ items, next_cursor }) => {
        const shown = items.filter((p) => p.title.toLowerCase().includes(text.trim().toLowerCase()) && (!platform || p.platform === platform)).toSorted((a, b) => b.published_on.localeCompare(a.published_on));
        return items.length ? (
          <><div className="row wrap sg-tools"><input className="input" type="search" aria-label="Search posts" placeholder="Search posts" value={text} onChange={(e) => setText(e.target.value)} /><select className="input" aria-label="Platform" value={platform} onChange={(e) => setPlatform(e.target.value as Platform)}><option value="">Everywhere</option>{Object.entries(PLATFORMS).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select></div>
            {shown.length ? <div className="table-wrap panel"><table className="table"><thead><tr><th>Post</th><th>Format</th><th>Posted</th><th>Address</th><th><span className="sr">Delete</span></th></tr></thead><tbody>{shown.map((p) => (
              <tr key={p.id}><td>{p.draft_id ? <button type="button" className="link" onClick={() => void navigate(`/signal/studio/${p.draft_id}`)}>{p.title}</button> : p.title}{p.is_demo ? <span className="muted">, synthetic</span> : null}{p.text_changed ? <span className="warn sg-sub">Changed by you when posting</span> : p.approved_sha256 ? <span className="muted sg-sub">As checked, <code title={p.approved_sha256}>{p.approved_sha256.slice(0, 8)}</code></span> : null}</td><td>{p.format ? FORMATS[p.format] : 'unknown'}</td><td>{day(p.published_on)}</td><td><Outside url={p.url}>{PLATFORMS[p.platform]}{p.post_id ? ` …${p.post_id.slice(-6)}` : ''}</Outside></td><td><IconButton label={`Delete the record of ${p.title}, ${PLATFORMS[p.platform]} …${(p.post_id ?? p.url).slice(-6)}`} onClick={() => setForgetting(p)}><Trash2 /></IconButton></td></tr>))}</tbody></table></div> : <p className="muted">No post matches.</p>}<Partial more={next_cursor} /></>
        ) : null;
      }}</Loaded>
      {forgetting ? <ForgetPost post={forgetting} onClose={() => setForgetting(null)} /> : null}
      {record}
    </div>
  );
}
