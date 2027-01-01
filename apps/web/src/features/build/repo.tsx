import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { RefreshCw } from 'lucide-react';
import { useDeferredValue, useState } from 'react';
import { build, buildQ, type Product, type Repo } from '@/api/build';
import { useParam, useRunStream } from '@/app/hooks';
import { bytes, dateTime, fromNow, plural } from '@/ui/format';
import { FirstVisit } from '@/ui/first-visit';
import { Button, Empty, Field, InlineError, Loaded, Overlay, Partial } from '@/ui/kit';
import { Frame, useAct } from './shared';

const PAGE = 400;
export default function RepoPage() {
  return <Frame>{(p) => <Load product={p} />}</Frame>;
}
function Load({ product }: { product: Product }) {
  return <Loaded query={useQuery(buildQ.repos(product.id))} lines={8}>{({ items }) => (items[0] ? <Folder key={items[0].id} repo={items[0]} /> : <Choose product={product.id} />)}</Loaded>;
}
function Choose({ product }: { product: string }) {
  const [path, setPath] = useState('');
  const act = useAct(() => build.addRepo({ product_id: product, path: path.trim() }), { quiet: true });
  return (
    <FirstVisit title="Connect the folder with the code" action={<form className="stack" onSubmit={(e) => { e.preventDefault(); if (path.trim() && !act.isPending) act.mutate(undefined); }}><Field label="Full path" hint="A git repository inside your home folder"><input className="input big mono" spellCheck={false} autoCapitalize="off" placeholder="/Users/you/code/project" value={path} onChange={(e) => setPath(e.target.value)} /></Field>
      <InlineError error={act.error} /><div><Button type="submit" variant="primary" className="lg" why={!path.trim().startsWith('/') && 'Enter the full path, starting with /'}>Use this folder</Button></div></form>}
      label="What Foundry reads, and what it leaves out" example={<dl className="fd-reads"><div><dt>Reads</dt><dd><ul className="fd-list"><li>Files that git tracks: path, size, language</li><li>The commit and the branch</li><li>The text of a file, at the moment you open it</li></ul></dd></div><div><dt>Leaves out</dt><dd><ul className="fd-list"><li>Files with secrets, keys and passwords</li><li>Everything git ignores</li><li>Everything outside the folder</li></ul></dd></div><div><dt>Never does</dt><dd><ul className="fd-list"><li>Change a file or run a program there</li><li>Keep a copy of your code</li></ul></dd></div></dl>}
      steps={[{ title: 'Scan it', text: 'You start each scan yourself.' }, { title: 'Name files in tasks', text: 'Foundry says when a path is missing or has changed.' }, { title: 'Get exact prompts', text: 'A coding prompt names the commit and the files it was checked against.' }]}>Then tasks can name real files, and Foundry can tell you when one has changed. It only reads.</FirstVisit>
  );
}
function Folder({ repo: r }: { repo: Repo }) {
  const [run, setRun] = useState<string | null>(null);
  const [removing, setRemoving] = useState(false);
  const [typed, setTyped] = useState('');
  const q = useDeferredValue(typed.trim());
  const [file, setFile] = useParam('file');
  const stream = useRunStream(run);
  const scan = useAct(() => build.scan(r.id), { quiet: true, after: (out) => setRun(out.run.id) });
  const remove = useAct(() => build.removeRepo(r.id), { done: 'The index is removed. Your files were not touched.', gone: r.id });
  const files = useQuery({ ...buildQ.files(r.id, q), enabled: Boolean(r.indexed_at), placeholderData: keepPreviousData });
  const busy = scan.isPending || (run !== null && !stream.error && (stream.status === null || stream.status === 'queued' || stream.status === 'running'));
  const skipped = Object.entries({ 'with secrets': r.skipped.secret, ignored: r.skipped.ignored, binary: r.skipped.binary, 'too large': r.skipped.too_large, 'outside the folder': r.skipped.outside }).filter(([, n]) => n > 0);
  return (
    <div className="fd-repo">
      <div className="fd-repo-head">
        <div className="page-head"><div className="grow"><h1 className="fd-path">{r.path}</h1><p>{r.indexed_at ? <>Last scan {fromNow(r.indexed_at)} ({dateTime(r.indexed_at)}), branch {r.branch ?? 'unknown'}, commit <code>{r.head?.slice(0, 7) ?? 'unknown'}</code>{r.dirty ? ', with changes that are not committed' : r.dirty === null ? ', not known whether all changes are committed' : ''}</> : 'Not scanned yet'}</p></div>
          <div className="row"><Button variant={r.indexed_at && !r.stale ? 'default' : 'primary'} why={busy && 'The scan is running'} onClick={() => scan.mutate(undefined)}><RefreshCw />{busy ? 'Scanning' : r.indexed_at ? 'Scan again' : 'Scan'}</Button><Button variant="plain" onClick={() => setRemoving(true)}>Remove</Button></div></div>
        <InlineError error={scan.error ?? stream.error} />{r.last_error && !busy ? <p className="note bad-edge" role="alert">The last scan failed: {r.last_error}{r.indexed_at ? ' The earlier list is still shown.' : ''}</p> : null}
        {r.stale && !busy ? <p className="note warn-edge" role="status">Files changed after the last scan, so this list may be wrong.</p> : null}
        {r.indexed_at ? <p className="muted">{plural(r.files, 'file')}{Object.keys(r.languages).length ? `: ${Object.entries(r.languages).map(([l, n]) => `${n} ${l}`).join(', ')}` : ''}. {skipped.length ? `Left out: ${skipped.map(([k, n]) => `${n} ${k}`).join(', ')}.` : 'Nothing was left out.'}</p> : null}
      </div>
      {r.indexed_at ? (
        <div className="split fd-files"><div><div className="pick-head"><input className="input" type="search" aria-label="Find a file" placeholder="Find a file" value={typed} onChange={(e) => setTyped(e.target.value)} /></div>
          <Loaded query={files}>{({ items, next_cursor }) => <>{items.map((f) => <button key={f.path} type="button" className="pick" aria-current={f.path === file} onClick={() => setFile(f.path)}><span className="mono wrap-any">{f.path}</span><span className="muted">{[f.language, bytes(f.size)].filter(Boolean).join(', ')}</span></button>)}{items.length ? null : <p className="fd-none muted">No file has this in its path.</p>}<Partial more={next_cursor} /></>}</Loaded></div>
          {file ? <FileView key={file} repo={r.id} path={file} /> : <Empty title="Choose a file">It is read from your folder when you open it. Foundry keeps no copy.</Empty>}</div>
      ) : busy ? null : <Empty title="No list of files yet">Scan the folder to see its files and to check the paths your tasks name.</Empty>}
      <Overlay open={removing} onClose={() => setRemoving(false)} title="Remove this folder?"><div className="stack"><p>Foundry forgets the list of files. Your folder is not touched.</p><div className="row"><Button variant="danger" why={remove.isPending && 'Removing'} onClick={() => remove.mutate(undefined)}>Remove the list</Button><Button onClick={() => setRemoving(false)}>Keep it</Button></div></div></Overlay>
    </div>
  );
}
function FileView({ repo, path }: { repo: string; path: string }) {
  const [from, setFrom] = useState(1);
  return <Loaded query={useQuery({ ...buildQ.file(repo, path, from, from + PAGE - 1), staleTime: 0 })} lines={9}>{(f) => (
    <section className="fd-file" aria-label={f.path}>
      <header className="stack tight"><h2 className="mono wrap-any">{f.path}</h2><p className="muted">{f.total_lines ? `Lines ${f.from} to ${f.to} of ${f.total_lines}` : 'Empty file'}, hash <code>{f.sha256.slice(0, 12)}</code></p>{f.changed_since_index ? <p className="warn">Changed after the last scan. You see the file as it is now.</p> : null}</header>
      {/* oxlint-disable-next-line jsx-a11y/no-noninteractive-tabindex */}
      <div className="fd-lines" tabIndex={0} role="region" aria-label={`Text of ${f.path}`}>{f.lines.map((l) => <div key={l.number}><span aria-hidden>{l.number}</span><code>{l.text}</code></div>)}</div>
      {f.total_lines > PAGE ? <div className="row"><Button small why={f.from === 1 && 'This is the start'} onClick={() => setFrom(Math.max(1, from - PAGE))}>Earlier lines</Button><Button small why={f.to >= f.total_lines && 'This is the end'} onClick={() => setFrom(from + PAGE)}>Later lines</Button></div> : null}
    </section>
  )}</Loaded>;
}
