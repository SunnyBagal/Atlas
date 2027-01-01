import { useQuery } from '@tanstack/react-query';
import { Plus, X } from 'lucide-react';
import { useState } from 'react';
import { Link, useNavigate, useParams, useSearchParams } from 'react-router';
import { type Adr, type AdrOption, build, buildQ, type Product } from '@/api/build';
import { useSubject } from '@/app/hooks';
import { useEdit } from '@/features/chief/shared';
import { FirstVisit } from '@/ui/first-visit';
import { Button, Empty, Field, IconButton, InlineError, Loaded, SaveError } from '@/ui/kit';
import { Frame, LinesInput, useAct } from './shared';

const NEW = '/foundry/decisions/new';
const STATE = { proposed: 'Open', accepted: 'Accepted', superseded: 'Replaced' };
const BACK = { true: 'Easy to undo', false: 'Hard to undo', null: 'Not known' };
export default function Decisions() {
  return <Frame>{(p) => <List product={p} />}</Frame>;
}
function List({ product }: { product: Product }) {
  const { id } = useParams();
  const navigate = useNavigate();
  const [params] = useSearchParams();
  return <Loaded query={useQuery(buildQ.adrs(product.id))} lines={8}>{({ items }) => {
    const sorted = items.toSorted((a, b) => b.number - a.number);
    const current = id === 'new' ? undefined : id ? sorted.find((a) => a.id === id) : (sorted.find((a) => a.status === 'proposed') ?? sorted[0]);
    const old = sorted.find((a) => a.id === params.get('replaces')) ?? null;
    if (!items.length && id !== 'new') return <FirstDecision add={() => void navigate(NEW)} />;
    return (
      <div className="split fd-split">
        <div><div className="pick-head"><h2>Decisions</h2><Button small onClick={() => void navigate(NEW)}><Plus />New</Button></div>{sorted.map((a) => <Link key={a.id} className="pick" aria-current={a.id === current?.id} to={`/foundry/decisions/${a.id}`}><span>{a.number}. {a.title}</span><span className="muted">{STATE[a.status]}{a.choice ? `: ${a.choice}` : ''}</span></Link>)}</div>
        {id === 'new' ? <AdrForm key={`new ${old?.id}`} product={product.id} adr={null} replaces={old} close={(made) => void navigate(made ? `/foundry/decisions/${made.id}` : '/foundry/decisions')} /> : current ? <Detail key={current.id} adr={current} all={sorted} />
          : <Empty title="This decision is not part of this product" action={<Link className="btn" to="/foundry/decisions">Show the open one</Link>} />}
      </div>
    );
  }}</Loaded>;
}
function FirstDecision({ add }: { add: () => void }) {
  return <FirstVisit title="Write down why, before you forget" action={<Button variant="primary" className="lg" onClick={add}>Compare two options</Button>}
    example={<div className="stack"><div><strong className="fd-big">Where the recipes are kept</strong><p className="muted">They must open in the kitchen without a connection.</p></div>
      <div className="fd-versus"><div data-chosen><p><strong>On the phone</strong><span className="fd-chosen">Chosen</span></p><ul className="fd-list"><li>Works offline</li><li>One device only</li></ul><p className="muted">Easy to undo</p></div><div><p><strong>On a server</strong></p><ul className="fd-list"><li>Several devices</li><li>Needs an account</li></ul><p className="muted">Hard to undo</p></div></div>
      <p><span className="muted">Look again when </span>I want the list on two devices</p></div>}
    steps={[{ title: 'Accept it', text: 'With a choice and a reason. Accepted decisions go into every coding prompt.' }, { title: 'Look again', text: 'You wrote down what would change your mind.' }, { title: 'Replace it', text: 'The old decision stays readable, with its reasons.' }]}>Write a technical decision down when it is hard to undo, or when you will ask yourself later why you did it.</FirstVisit>;
}
function Detail({ adr: a, all }: { adr: Adr; all: Adr[] }) {
  const navigate = useNavigate();
  const [editing, setEditing] = useState(false);
  const accept = useAct(() => build.saveAdr(a.id, { version: a.version, status: 'accepted' }), { quiet: true, done: 'Decision accepted' });
  useSubject('adr', a.id, `the decision ${a.title}`);
  const before = all.find((x) => x.id === a.supersedes);
  const after = all.find((x) => x.supersedes === a.id && x.status !== 'proposed');
  if (editing) return <AdrForm product={a.product_id} adr={a} replaces={before ?? null} close={() => setEditing(false)} />;
  const why = accept.isPending ? 'Saving' : !a.choice ? 'Choose an option first' : !a.reason ? 'Write the reason first' : null;
  return (
    <article className="page fd-item">
      <div className="page-head"><div><h1>{a.title}</h1><p>Decision {a.number}, {STATE[a.status].toLowerCase()}{a.is_demo ? ', synthetic data' : ''}</p></div>
        {a.status === 'proposed' ? <div className="row"><Button variant={why ? 'default' : 'primary'} why={why} onClick={() => accept.mutate(undefined)}>Accept</Button><Button variant={why ? 'primary' : 'default'} onClick={() => setEditing(true)}>{a.choice ? 'Edit' : 'Choose and edit'}</Button></div> : a.status === 'accepted' ? <Button onClick={() => void navigate(`/foundry/decisions/new?replaces=${a.id}`)}>Replace it</Button> : null}</div>
      <InlineError error={accept.error} />
      {before ? <p className="note">Replaces <Link className="link" to={`/foundry/decisions/${before.id}`}>{before.title}</Link>{a.status === 'proposed' ? ' once you accept it' : ''}</p> : null}{after ? <p className="note warn-edge">Replaced by <Link className="link" to={`/foundry/decisions/${after.id}`}>{after.title}</Link></p> : null}
      {a.context ? <p className="fd-lead">{a.context}</p> : null}
      {a.options.length ? <Options options={a.options} choice={a.choice} /> : <p className="muted">No options yet</p>}
      {a.reason ? <section><h2>Why</h2><p className="fd-text">{a.reason}</p></section> : null}{a.revisit_when ? <section><h2>Look again when</h2><p className="fd-text">{a.revisit_when}</p></section> : null}
    </article>
  );
}
function Options({ options, choice }: { options: AdrOption[]; choice: string | null }) {
  const row = (name: string, cell: (o: AdrOption) => string | string[]) => <tr><th scope="row">{name}</th>{options.map((o) => { const v = cell(o); return <td key={o.name} data-chosen={o.name === choice || undefined}>{Array.isArray(v) ? v.length ? <ul className="fd-list">{v.map((t) => <li key={t}>{t}</li>)}</ul> : <span className="muted">None written</span> : v || <span className="muted">Not known</span>}</td>; })}</tr>;
  return (
    // oxlint-disable-next-line jsx-a11y/no-noninteractive-tabindex
    <div className="table-wrap" tabIndex={0} role="region" aria-label="Options"><table className="table fd-options"><thead><tr><th scope="col"><span className="sr">Point</span></th>{options.map((o) => <th key={o.name} scope="col" data-chosen={o.name === choice || undefined}>{o.name}{o.name === choice ? <span className="fd-chosen">Chosen</span> : null}</th>)}</tr></thead>
      <tbody>{row('For it', (o) => o.pros)}{row('Against it', (o) => o.cons)}{row('Effort', (o) => o.effort)}{row('Undo', (o) => BACK[String(o.reversible) as keyof typeof BACK])}</tbody></table></div>
  );
}
type Form = Pick<Adr, 'version' | 'title' | 'context' | 'options' | 'choice' | 'reason' | 'revisit_when'>;
const option = (): AdrOption => ({ name: '', pros: [], cons: [], effort: '', reversible: null });
function AdrForm({ product, adr, replaces, close }: { product: string; adr: Adr | null; replaces: Adr | null; close: (made?: Adr) => void }) {
  const edit = useEdit<Form>(adr ?? { version: 0, title: replaces?.title ?? '', context: replaces?.context ?? '', options: replaces?.options ?? [option(), option()], choice: null, reason: '', revisit_when: '' });
  const f = edit.form;
  const act = useAct(() => { const clean = { title: f.title.trim(), context: f.context, choice: f.choice, reason: f.reason, revisit_when: f.revisit_when, options: f.options.filter((o) => o.name.trim()).map((o) => ({ ...o, name: o.name.trim() })) }; return adr ? build.saveAdr(adr.id, { version: edit.base.version, ...clean }) : build.createAdr({ product_id: product, supersedes: replaces?.id ?? null, ...clean }); }, { quiet: true, done: 'Decision saved', after: close });
  const put = (i: number, patch: Partial<AdrOption>) => edit.change({ options: f.options.map((o, n) => (n === i ? { ...o, ...patch } : o)), ...(patch.name !== undefined && f.choice === f.options[i]!.name ? { choice: patch.name || null } : {}) });
  const names = f.options.map((o) => o.name.trim()).filter(Boolean);
  const why = !f.title.trim() ? 'Enter a title' : new Set(names).size < names.length ? 'Give each option its own name' : null;
  return (
    <form className="page fd-item" onSubmit={(e) => { e.preventDefault(); if (!why && !act.isPending) act.mutate(undefined); }}>
      <div className="page-head"><div><h1>{adr ? 'Edit decision' : replaces ? 'Replace a decision' : 'New decision'}</h1>{replaces && !adr ? <p>"{replaces.title}" stays in force until you accept the new one.</p> : null}</div></div>
      <Field label="What has to be decided"><input className="input" value={f.title} onChange={(e) => edit.change({ title: e.target.value })} /></Field><Field label="Situation"><textarea className="input" rows={2} value={f.context} onChange={(e) => edit.change({ context: e.target.value })} /></Field>
      <div className="fd-option-forms">{f.options.map((o, i) => (
        <fieldset key={i} className="stack"><legend className="sr">Option {i + 1}</legend><div className="row"><input className="input" aria-label={`Name of option ${i + 1}`} placeholder={`Option ${i + 1}`} value={o.name} onChange={(e) => put(i, { name: e.target.value })} />{f.options.length > 1 ? <IconButton small label={`Remove option ${i + 1}`} onClick={() => edit.change({ options: f.options.filter((_, n) => n !== i), ...(f.choice === o.name ? { choice: null } : {}) })}><X /></IconButton> : null}</div>
          <Field label="For it, one per line"><LinesInput rows={2} value={o.pros} onChange={(pros) => put(i, { pros })} /></Field><Field label="Against it, one per line"><LinesInput rows={2} value={o.cons} onChange={(cons) => put(i, { cons })} /></Field>
          <div className="fd-pair"><Field label="Effort"><input className="input" placeholder="unknown" value={o.effort} onChange={(e) => put(i, { effort: e.target.value })} /></Field><Field label="Undo"><select className="input" value={String(o.reversible)} onChange={(e) => put(i, { reversible: e.target.value === 'null' ? null : e.target.value === 'true' })}>{Object.entries(BACK).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select></Field></div></fieldset>))}</div>
      <div><Button small onClick={() => edit.change({ options: [...f.options, option()] })}><Plus />Option</Button></div>
      <div className="fd-pair"><Field label="Choice"><select className="input" value={f.choice ?? ''} onChange={(e) => edit.change({ choice: e.target.value || null })}><option value="">Not decided</option>{[...new Set(names)].map((n) => <option key={n} value={n}>{n}</option>)}</select></Field><Field label="Look again when"><input className="input" value={f.revisit_when} onChange={(e) => edit.change({ revisit_when: e.target.value })} /></Field></div>
      <Field label="Why"><textarea className="input" rows={2} value={f.reason} onChange={(e) => edit.change({ reason: e.target.value })} /></Field>
      <SaveError error={act.error} reload={() => close()} /><div className="row"><Button type="submit" variant="primary" why={why}>Save decision</Button><Button variant="plain" onClick={() => close()}>Cancel</Button></div>
    </form>
  );
}
