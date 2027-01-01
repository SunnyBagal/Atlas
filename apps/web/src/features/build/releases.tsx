import { useQuery } from '@tanstack/react-query';
import { Plus, X } from 'lucide-react';
import { useState } from 'react';
import { Link } from 'react-router';
import { build, buildQ, type Check, type Product, type Release } from '@/api/build';
import { useParam } from '@/app/hooks';
import { date, plural } from '@/ui/format';
import { FirstVisit } from '@/ui/first-visit';
import { Button, Field, IconButton, InlineError, Loaded, Overlay, SaveError } from '@/ui/kit';
import { Status } from '@/ui/status';
import { Frame, useAct } from './shared';
import { Share } from './share';
import { Strip } from './slice';

const MARK: Record<Check['state'], [string, string]> = { open: ['not_run', 'Open'], ok: ['passed', 'OK'], not_ok: ['failed', 'Not OK'] };
export default function Releases() {
  return <Frame>{(p) => <List product={p} />}</Frame>;
}
function List({ product }: { product: Product }) {
  const [id, setId] = useParam('release');
  const [adding, setAdding] = useState(false);
  return <Loaded query={useQuery(buildQ.releases(product.id))} lines={8}>{({ items }) => {
    const sheet = <Overlay open={adding} onClose={() => setAdding(false)} title="New release"><NewRelease product={product} done={(r) => { setAdding(false); setId(r.id); }} /></Overlay>;
    if (!items.length) return <><FirstRelease add={() => setAdding(true)} />{sheet}</>;
    const current = items.find((r) => r.id === id) ?? items.find((r) => !r.shipped_on) ?? items[0];
    return (
      <div className="split fd-split">
        <div><div className="pick-head"><h2>Releases</h2><Button small onClick={() => setAdding(true)}><Plus />New</Button></div>{items.map((r) => <button key={r.id} type="button" className="pick" aria-current={r.id === current?.id} onClick={() => setId(r.id)}><span>{r.name}</span><span className="muted">{r.shipped_on ? `Shipped ${date(r.shipped_on)}` : r.ready ? 'Ready' : (r.checklist.length ? `${r.checklist.filter((c) => c.state === 'ok').length} of ${plural(r.checklist.length, 'point')} OK` : 'Nothing on the list yet')}</span></button>)}</div>
        {current ? <Detail key={current.id} release={current} product={product.id} /> : null}
        {sheet}
      </div>
    );
  }}</Loaded>;
}
const exampleRow = (text: string, state: Check['state']) => <li className="fd-criterion"><span className="grow">{text}</span><Status value={MARK[state][0]} label={MARK[state][1]} /></li>;
function FirstRelease({ add }: { add: () => void }) {
  return <FirstVisit title="Ship when the list is proven" action={<Button variant="primary" className="lg" onClick={add}>Prepare the first release</Button>}
    example={<div className="stack"><div><strong className="fd-big">0.1, for my own kitchen</strong><p className="muted">3 of 4 points are OK</p></div><Strip states={['ok', 'ok', 'ok', 'open']} /><ul className="panel list">{exampleRow('The recipe is still there after a reload', 'ok')}{exampleRow('Search finds it by one ingredient', 'ok')}{exampleRow('The list can be exported', 'ok')}{exampleRow('Tried on the phone', 'open')}</ul></div>}
    steps={[{ title: 'Close what is open', text: 'Points from tasks follow the results you attach there.' }, { title: 'Record that you shipped', text: 'Foundry publishes nothing. It keeps the date and the list.' }, { title: 'Share it', text: 'Signal can write about a shipped release and Vector can use it as evidence, after your approval.' }]}>A release collects the results you attached to the tasks, plus your own points. You see what is missing before you tell anybody.</FirstVisit>;
}
/** What the server found missing, one line for each task. Its sentences start with the title in quotes. */
export function grouped(blockers: string[]): [title: string | null, texts: string[]][] {
  const out = new Map<string | null, string[]>();
  for (const b of blockers) { const m = /^"(.+)" (.+?)\.?$/.exec(b); const key = m ? m[1]! : null; out.set(key, [...(out.get(key) ?? []), m ? m[2]! : b]); }
  return [...out];
}
function NewRelease({ product, done }: { product: Product; done: (r: Release) => void }) {
  const milestones = useQuery(buildQ.milestones(product.id)).data?.items ?? [];
  const [form, setForm] = useState({ name: '', milestone_id: product.active_milestone_id });
  const act = useAct(() => build.createRelease(product.id, { ...form, name: form.name.trim() }), { quiet: true, after: done });
  return <form className="stack" onSubmit={(e) => { e.preventDefault(); if (form.name.trim() && !act.isPending) act.mutate(undefined); }}><Field label="Name"><input className="input" placeholder="For example: 0.1" value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} /></Field><Field label="Milestone" hint="Its tasks must be done, and their criteria become the checklist"><select className="input" value={form.milestone_id ?? ''} onChange={(e) => setForm({ ...form, milestone_id: e.target.value || null })}><option value="">All tasks of this product</option>{milestones.map((m) => <option key={m.id} value={m.id}>{m.title}</option>)}</select></Field><InlineError error={act.error} /><div><Button type="submit" variant="primary" why={!form.name.trim() && 'Enter a name'}>Add release</Button></div></form>;
}
function Detail({ release: r, product }: { release: Release; product: string }) {
  const [text, setText] = useState('');
  const [open, setOpen] = useState<'ship' | 'share' | null>(null);
  const work = useQuery(buildQ.work(product)).data?.items;
  // A point from a result has the id of its criterion.
  const taskOf = (c: Check) => work?.find((w) => w.criteria.some((x) => x.id === c.id));
  const proven = r.checklist.filter((c) => c.source === 'evidence');
  const own = r.checklist.filter((c) => c.source === 'owner');
  const save = useAct((list: { id?: string; text: string; state: Check['state'] }[]) => build.saveRelease(r.id, { version: r.version, checklist: list.map(({ id, text: t, state }) => ({ ...(id ? { id } : {}), text: t, state })) }), { quiet: true });
  const ship = useAct(() => build.ship(r.id), { quiet: true, done: 'Recorded as shipped', after: () => setOpen(null) });
  const done = Boolean(r.shipped_on);
  return (
    <article className="page fd-item">
      <section className="panel fd-ship"><div className="page-head"><div><h1>{r.name}</h1><p>{done ? `You recorded it as shipped on ${date(r.shipped_on)}` : r.ready ? 'Everything on the list is OK' : r.checklist.length ? `${r.checklist.filter((c) => c.state === 'ok').length} of ${plural(r.checklist.length, 'point')} OK` : 'Nothing is on the list yet'}</p></div>
        <div className="row"><Button onClick={() => setOpen('share')}>Share</Button>{done ? null : <Button variant="primary" why={!r.ready && (r.blockers[0] ? `Not ready. ${r.blockers[0]}` : 'The checklist is empty')} onClick={() => setOpen('ship')}>Record as shipped</Button>}</div></div>
        {r.checklist.length ? <Strip states={r.checklist.map((c) => c.state)} /> : null}
        {!done && r.blockers.length ? <div className="stack tight"><h2>What is missing</h2><ul className="fd-missing">{grouped(r.blockers).map(([title, texts]) => { const task = title === null ? undefined : work?.find((w) => w.title === title); return title === null ? texts.map((t) => <li key={t}><strong>{t}</strong></li>) : <li key={title}><strong>{task ? <Link className="link" to={`/foundry/work/${task.id}`}>{title}</Link> : title}</strong><span className="muted">{texts.join(', ')}</span></li>; })}</ul></div> : null}</section>
      {proven.length ? <section className="stack"><h2>Criteria of the tasks</h2><ul className="panel list">{proven.map((c) => <li key={c.id} className="fd-criterion"><span className="grow">{c.text}{taskOf(c) ? <Link className="link fd-below fd-from" to={`/foundry/work/${taskOf(c)!.id}`}>{taskOf(c)!.title}</Link> : null}</span><Status value={MARK[c.state][0]} label={MARK[c.state][1]} /></li>)}</ul></section> : null}
      <section className="stack"><h2>Your own points</h2>
        {own.length ? <ul className="panel list">{own.map((c) => <li key={c.id} className="fd-criterion"><span className="grow">{c.text}</span>{done ? <Status value={MARK[c.state][0]} label={MARK[c.state][1]} /> : <><select className="input fd-mark" aria-label={`State of ${c.text}`} value={c.state} onChange={(e) => save.mutate(own.map((x) => (x.id === c.id ? { ...x, state: e.target.value as Check['state'] } : x)))}>{Object.entries(MARK).map(([k, [, v]]) => <option key={k} value={k}>{v}</option>)}</select><IconButton small label={`Remove ${c.text}`} onClick={() => save.mutate(own.filter((x) => x.id !== c.id))}><X /></IconButton></>}</li>)}</ul> : <p className="muted">None yet</p>}
        {done ? null : <form className="row" onSubmit={(e) => { e.preventDefault(); if (text.trim() && !save.isPending) save.mutate([...own, { text: text.trim(), state: 'open' }], { onSuccess: () => setText('') }); }}><input className="input" aria-label="New point" placeholder="For example: a backup exists" value={text} onChange={(e) => setText(e.target.value)} /><Button type="submit" why={!text.trim() && 'Write the point first'}>Add</Button></form>}
        <SaveError error={save.error} reload={() => save.reset()} /></section>
      <Overlay open={open === 'ship'} onClose={() => setOpen(null)} title={`Did you ship ${r.name}?`}><div className="stack"><p>Foundry publishes nothing. This records that you did. The checklist cannot be changed after that.</p><InlineError error={ship.error} /><div className="row"><Button variant="primary" why={ship.isPending && 'Saving'} onClick={() => ship.mutate(undefined)}>Yes, I shipped it</Button><Button onClick={() => setOpen(null)}>Not yet</Button></div></div></Overlay>
      {open === 'share' ? <Share kind="releases" id={r.id} title={r.name} shipped={done} close={() => setOpen(null)} /> : null}
    </article>
  );
}
