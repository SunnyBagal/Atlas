import { useQuery } from '@tanstack/react-query';
import { ChevronDown, Copy, Download, Plus, X } from 'lucide-react';
import { type ReactNode, useState } from 'react';
import { Link, useNavigate, useParams, useSearchParams } from 'react-router';
import { build, buildQ, type Criterion, type EvidenceInput, type EvidenceKind, type FileState, type Product, type TestEvidence, type WorkInput, type WorkItem, type WorkKind, type WorkStatus } from '@/api/build';
import { useParam, useSubject } from '@/app/hooks';
import { useEdit } from '@/features/chief/shared';
import { fromNow, plural } from '@/ui/format';
import { FirstVisit } from '@/ui/first-visit';
import { Button, Empty, Field, IconButton, InlineError, Loaded, Overlay, SaveError, toast } from '@/ui/kit';
import { Code } from '@/ui/markdown';
import { Frame, hours, HoursInput, isOpen, KINDS, LinesInput, PRIORITY, useAct, waitsFor, WORK } from './shared';
import { CriterionState } from './roadmap';
import { Share } from './share';
import { Strip } from './slice';

const FILE: Record<FileState, [string, string]> = { indexed: ['In the last scan', 'muted'], changed: ['Changed after the last scan', 'warn'], missing: ['Not found', 'bad'], not_checked: ['Not checked', 'muted'] };
const PROOF: Record<EvidenceKind, string> = { test_output: 'Test output', commit: 'Commit', link: 'Link', owner: 'I checked it myself' };
/** Why a task cannot take this status yet. The server decides; this says it before you try. */
export function blocked(w: Pick<WorkItem, 'criteria'>, status: WorkStatus): string | null {
  if (status === 'ready' && !w.criteria.length) return 'Ready needs at least one criterion.';
  if (status !== 'done') return null;
  const open = w.criteria.filter((c) => c.state !== 'passed').length;
  return !w.criteria.length ? 'Done needs at least one criterion with a passed result.' : open ? `Done needs a passed result for ${open === 1 ? '1 more criterion' : `${open} more criteria`}.` : null;
}
export default function WorkPage() {
  const { id } = useParams();
  const item = useQuery({ ...buildQ.item(id ?? ''), enabled: Boolean(id) });
  if (!id) return <Frame>{(p) => <Bench product={p} item={null} />}</Frame>;
  return <Loaded query={item} lines={9}>{(w) => <Frame owner={w.product_id}>{(p) => <Bench product={p} item={w} />}</Frame>}</Loaded>;
}
function Bench({ product, item: asked }: { product: Product; item: WorkItem | null }) {
  const work = useQuery(buildQ.work(product.id));
  const navigate = useNavigate();
  const [params] = useSearchParams();
  const [show, setShow] = useState<'open' | 'all'>('open');
  const [form, setForm] = useParam('form');
  return <Loaded query={work} lines={8}>{({ items }) => {
    // Without a task in the address the next one is open, so that the page is never half empty.
    const item = asked ?? items.find((w) => w.id === product.next_items[0]?.id) ?? null;
    const sheet = <Overlay open={form === 'task' || (form === 'edit' && Boolean(item))} onClose={() => setForm(null)} title={form === 'edit' ? 'Edit task' : 'New task'} kind="sheet">
      <ItemForm product={product.id} item={form === 'edit' ? item : null} all={items} first={{ milestone_id: params.get('in') ?? product.active_milestone_id, component_ids: params.get('part') ? [params.get('part')!] : [] }} done={(w) => { if (form === 'edit') setForm(null); else void navigate(`/foundry/work/${w.id}`); }} /></Overlay>;
    if (!items.length) return <><FirstTask add={() => setForm('task')} />{sheet}</>;
    const listed = items.filter((w) => show === 'all' || isOpen(w) || w.id === item?.id);
    return (
      <div className="split fd-split">
        <div><div className="pick-head"><select className="input fd-filter" aria-label="Show" value={show} onChange={(e) => setShow(e.target.value as 'open')}><option value="open">Open tasks</option><option value="all">All tasks</option></select><Button small onClick={() => setForm('task')}><Plus />Task</Button></div>
          {(Object.keys(WORK) as WorkStatus[]).map((s) => { const own = listed.filter((w) => w.status === s).toSorted((a, b) => a.priority - b.priority); return own.length ? <section key={s} aria-label={WORK[s]}><h2 className="fd-group">{WORK[s]}</h2>{own.map((w) => <Link key={w.id} className="pick" aria-current={w.id === item?.id} to={`/foundry/work/${w.id}`}><span>{w.title}</span><span className="muted">{[w.kind === 'task' ? null : KINDS[w.kind], waitsFor(w, items).length && isOpen(w) ? 'waits for another task' : null, w.criteria.length ? `${w.criteria.filter((c) => c.state === 'passed').length} of ${w.criteria.length} passed` : 'no criteria'].filter(Boolean).join(', ')}</span></Link>)}</section> : null; })}</div>
        {item ? <Detail key={item.id} item={item} all={items} edit={() => setForm('edit')} /> : listed.length ? <Empty title="No task can start now">Choose one on the left to see its criteria, results and coding prompt.</Empty> : <Empty title="No open tasks">Choose All tasks to see the finished ones, or add the next task.</Empty>}
        {sheet}
      </div>
    );
  }}</Loaded>;
}
function Detail({ item: w, all, edit }: { item: WorkItem; all: WorkItem[]; edit: () => void }) {
  const navigate = useNavigate();
  const [open, setOpen] = useParam('open');
  const evidence = useQuery(buildQ.evidence(w.id));
  const parts = useQuery(buildQ.architecture(w.product_id));
  const milestone = useQuery(buildQ.milestones(w.product_id)).data?.items.find((m) => m.id === w.milestone_id);
  const [refused, setRefused] = useState<string | null>(null);
  const save = useAct((status: WorkStatus) => build.saveWork(w.id, { version: w.version, status }), { quiet: true });
  const remove = useAct(() => build.deleteWork(w.id), { quiet: true, done: 'Task deleted', gone: w.id, after: () => void navigate('/foundry/work', { replace: true }) });
  useSubject('work_item', w.id, `the task ${w.title}`);
  const proofs = evidence.data?.items ?? [];
  return (
    <article className="page fd-item">
      <div className="page-head"><div><h1>{w.title}</h1><p>{[KINDS[w.kind], PRIORITY[w.priority].toLowerCase(), hours(w.estimate), milestone?.title, w.is_demo ? 'synthetic data' : null].filter(Boolean).join(', ')}</p></div>
        <div className="row wrap"><Button variant="primary" onClick={() => setOpen('prompt')}>Coding prompt</Button><Button onClick={edit}>Edit</Button></div></div>
      <div className="fd-task">
        <div className="stack loose">
          {w.detail ? <p className="fd-lead">{w.detail}</p> : null}
          <section className="stack"><div className="row spread"><h2>Done when</h2>{w.criteria.length ? <p className="muted">{w.criteria.filter((c) => c.state === 'passed').length} of {w.criteria.length} passed</p> : null}</div>
            {w.criteria.length ? <><Strip states={w.criteria.map((c) => c.state)} /><ul className="panel list fd-criteria">{w.criteria.map((c) => <CriterionRow key={c.id} criterion={c} proof={proofs.find((e) => e.id === c.evidence_id)} />)}</ul><div><Button onClick={() => setOpen('attach')}>Attach a result</Button></div></> : <div className="panel pad stack"><p>No criteria yet, so nobody can tell when this is done.</p><div><Button onClick={edit}>Add a criterion</Button></div></div>}</section>
          {evidence.error ? <InlineError error={evidence.error} /> : proofs.length ? <section className="stack"><h2>Results</h2><ul className="panel list">{proofs.map((e) => <Proof key={e.id} proof={e} criteria={w.criteria} />)}</ul></section> : null}
        </div>
        <aside className="fd-about" aria-label="About this task">
          <div className="stack tight"><Field label="Status"><select className="input" value={w.status} onChange={(e) => { const next = e.target.value as WorkStatus; const why = blocked(w, next); setRefused(why); if (!why) save.mutate(next); }}>{(Object.keys(WORK) as WorkStatus[]).map((s) => <option key={s} value={s}>{WORK[s]}</option>)}</select></Field>
            {refused ? <p className="note warn-edge" role="alert">{refused}</p> : null}<SaveError error={save.error} reload={() => save.reset()} /></div>
          {list('Waits for', w.depends_on.length ? <ul className="fd-plain">{w.depends_on.map((id) => { const o = all.find((x) => x.id === id); return <li key={id}>{o ? <><Link className="link" to={`/foundry/work/${id}`}>{o.title}</Link><span className="muted">{WORK[o.status]}</span></> : 'A task that is gone'}</li>; })}</ul> : <p className="muted">Nothing</p>)}
          {list('Files', w.files.length ? <ul className="fd-plain">{w.files.map((f) => <li key={f.path}>{f.state === 'missing' || f.state === 'not_checked' ? <code>{f.path}</code> : <Link className="link" to={`/foundry/repo?file=${encodeURIComponent(f.path)}`}><code>{f.path}</code></Link>}<span className={FILE[f.state][1]}>{FILE[f.state][0]}</span></li>)}</ul> : <p className="muted">None named</p>)}
          {list('Parts', w.component_ids.length ? <ul className="fd-plain">{w.component_ids.map((id) => <li key={id}><Link className="link" to={`/foundry/architecture?part=${id}`}>{parts.data?.nodes.find((n) => n.id === id)?.name ?? 'Part'}</Link></li>)}</ul> : <p className="muted">None linked</p>)}
          {w.notes ? list('Notes', <p className="fd-text">{w.notes}</p>) : null}
        </aside>
      </div>
      <InlineError error={remove.error} />
      <div className="row"><Button small onClick={() => setOpen('share')}>Share</Button><Button small variant="danger" why={proofs.length > 0 && 'A task with results is kept. Set it to Cut instead'} onClick={() => { remove.reset(); setOpen('delete'); }}>Delete</Button></div>
      <Overlay open={open === 'attach'} onClose={() => setOpen(null)} title="Attach a result"><Attach item={w} close={() => setOpen(null)} /></Overlay>
      <Overlay open={open === 'prompt'} onClose={() => setOpen(null)} title="Coding prompt" kind="center wide"><PromptView item={w} /></Overlay>
      <Overlay open={open === 'delete'} onClose={() => setOpen(null)} title="Delete this task?"><div className="stack"><p>Its criteria are deleted too. This cannot be undone. To keep it, set it to Cut.</p><div className="row"><Button variant="danger" why={remove.isPending && 'Deleting'} onClick={() => { remove.mutate(undefined); setOpen(null); }}>Delete task</Button><Button onClick={() => setOpen(null)}>Keep it</Button></div></div></Overlay>
      {open === 'share' ? <Share kind="work" id={w.id} title={w.title} shipped={false} close={() => setOpen(null)} /> : null}
    </article>
  );
}
const list = (title: string, body: ReactNode) => <section><h2>{title}</h2>{body}</section>;
const exampleRow = (text: string, how: string, state: Criterion['state']) => <li className="fd-criterion"><div className="grow">{text}<span className="muted fd-below">{how}</span></div><CriterionState state={state} /></li>;
function FirstTask({ add }: { add: () => void }) {
  return <FirstVisit title="Write a task you can prove" action={<Button variant="primary" className="lg" onClick={add}>Add the first task</Button>}
    example={<div className="stack"><div><strong className="fd-big">Save one recipe</strong><p className="muted">Must have, 2 to 3 h</p></div><p>Done when</p><Strip states={['passed', 'open', 'open']} /><ul className="panel list">{exampleRow('An empty title is refused with a message', 'A test shows it', 'passed')}{exampleRow('The recipe is still there after a reload', 'A test shows it', 'open')}{exampleRow('It works with one hand on the phone', 'You check it by hand', 'open')}</ul></div>}
    steps={[{ title: 'Take the coding prompt', text: 'It is put together from the brief, your decisions and the task. You give it to a coding agent.' }, { title: 'Attach what you saw', text: 'A test output, a commit or your own check. Foundry never claims that it ran a test.' }, { title: 'Set it to done', text: 'That works when each criterion has a passed result.' }]}>A task is small enough to finish and test in one go. Its criteria say when it is done, so that "done" is never a feeling.</FirstVisit>;
}
function CriterionRow({ criterion: c, proof }: { criterion: Criterion; proof: TestEvidence | undefined }) {
  return <li className="fd-criterion"><div className="grow">{c.text}<span className="muted fd-below">{proof ? `You attached "${proof.title}" ${fromNow(proof.attached_at)}` : c.kind === 'test' ? 'A test shows it' : 'You check it by hand'}</span></div><CriterionState state={c.state} /></li>;
}
function Proof({ proof: e, criteria }: { proof: TestEvidence; criteria: Criterion[] }) {
  const about = criteria.filter((c) => e.criterion_ids.includes(c.id)).map((c) => c.text);
  const known = e.known === null ? (e.commit?.length ?? 0) < 40 ? 'not checked. Only a full hash of 40 characters can be looked up' : 'could not be checked in a linked repository' : e.known ? 'found in the linked repository' : 'not found in the linked repository';
  return (
    <li className="fd-proof"><details><summary><ChevronDown aria-hidden /><span className="grow">{e.title}<span className="muted fd-below">You attached this result {fromNow(e.attached_at)}. {PROOF[e.kind]}.</span></span><CriterionState state={e.result} /></summary>
      <div className="stack tight">{about.length ? <p>For: {about.join('; ')}</p> : null}{e.commit ? <p>Commit <code>{e.commit}</code>, <span className={e.known === false ? 'bad' : 'muted'}>{known}</span></p> : null}{e.url ? /^https?:\/\//.test(e.url) ? <a className="link wrap-any" href={e.url} target="_blank" rel="noreferrer">{e.url}</a> : <p>{e.url}</p> : null}{e.text ? <Code plain label={`Output of ${e.title}`} code={e.text} /> : null}{e.truncated ? <p className="warn">The output was too long. Only the first part was kept.</p> : null}</div></details></li>
  );
}
function Attach({ item: w, close }: { item: WorkItem; close: () => void }) {
  const [form, setForm] = useState<EvidenceInput>({ work_item_id: w.id, criterion_ids: w.criteria.length === 1 ? [w.criteria[0]!.id] : [], kind: 'test_output', title: '', result: 'passed' });
  const [body, setBody] = useState('');
  const act = useAct(() => build.attach({ ...form, title: form.title.trim(), ...(body.trim() ? { [{ test_output: 'text', commit: 'commit', link: 'url', owner: 'text' }[form.kind]]: form.kind === 'test_output' || form.kind === 'owner' ? body : body.trim() } : {}) }), { quiet: true, done: 'Result attached', after: close });
  const why = !form.criterion_ids.length ? 'Choose what it shows' : !form.title.trim() ? 'Name the result' : form.kind !== 'owner' && !body.trim() ? 'Add the result itself' : form.kind === 'commit' && !/^[a-f0-9]{7,40}$/i.test(body.trim()) ? 'A commit has 7 to 40 characters, 0 to 9 and a to f' : form.kind === 'link' && !/^https?:\/\/\S+$/.test(body.trim()) ? 'The address starts with https://' : null;
  return (
    <form className="stack" onSubmit={(e) => { e.preventDefault(); if (!why && !act.isPending) act.mutate(undefined); }}>
      <p className="muted">Foundry does not run tests. Run them yourself and paste what you saw.</p>
      <fieldset className="stack tight"><legend>What does it show?</legend>{w.criteria.map((c) => <label key={c.id} className="check"><input type="checkbox" checked={form.criterion_ids.includes(c.id)} onChange={(e) => setForm({ ...form, criterion_ids: e.target.checked ? [...form.criterion_ids, c.id] : form.criterion_ids.filter((x) => x !== c.id) })} />{c.text}</label>)}</fieldset>
      <fieldset className="row wrap"><legend>Result</legend>{(['passed', 'failed'] as const).map((r) => <label key={r} className="check"><input type="radio" name="result" checked={form.result === r} onChange={() => setForm({ ...form, result: r })} />{r === 'passed' ? 'It passed' : 'It failed'}</label>)}</fieldset>
      <div className="fd-pair"><Field label="Kind"><select className="input" value={form.kind} onChange={(e) => setForm({ ...form, kind: e.target.value as EvidenceKind })}>{Object.entries(PROOF).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select></Field><Field label="Name"><input className="input" placeholder="For example: store tests" value={form.title} onChange={(e) => setForm({ ...form, title: e.target.value })} /></Field></div>
      {form.kind === 'commit' || form.kind === 'link' ? <Field label={form.kind === 'commit' ? 'Commit' : 'Address'} hint={form.kind === 'commit' ? 'Use the full hash, so it can be looked up in the linked repository' : undefined}><input className="input mono" placeholder={form.kind === 'commit' ? '40 characters' : 'https://'} value={body} onChange={(e) => setBody(e.target.value)} /></Field> : <Field label={form.kind === 'owner' ? 'What you saw (optional)' : 'Output'} hint={form.kind === 'owner' ? undefined : 'Secrets are masked. Up to 64 KB is kept.'}><textarea className="input mono" rows={6} value={body} onChange={(e) => setBody(e.target.value)} /></Field>}
      <InlineError error={act.error} /><div><Button type="submit" variant="primary" why={why}>Attach result</Button></div>
    </form>
  );
}
const copy = async (text: string) => { try { await navigator.clipboard.writeText(text); toast('Prompt copied'); } catch { toast('The browser did not allow copying. Select the text and copy it.', 'bad'); } };
function PromptView({ item: w }: { item: WorkItem }) {
  const save = (text: string) => { const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob([text], { type: 'text/markdown' })); a.download = `${w.title.toLowerCase().replaceAll(/[^a-z0-9]+/g, '-').replaceAll(/^-|-$/g, '') || 'task'}.md`; a.click(); URL.revokeObjectURL(a.href); };
  return <Loaded query={useQuery({ ...buildQ.prompt(w.id), staleTime: 0 })} lines={8}>{(p) => (
    <div className="stack">
      <p className="muted">Put together from the brief, the decisions and this task. {p.commit ? <>It names commit <code>{p.commit.slice(0, 7)}</code>.</> : 'It names no commit.'} Foundry sends it nowhere.</p>
      {p.warnings.length ? <ul className="note warn-edge fd-plain" aria-label="Warnings">{p.warnings.map((t) => <li key={t}>{t}</li>)}</ul> : null}
      <Code plain label="Prompt" code={p.markdown} />
      <div className="fd-foot row wrap"><Button variant="primary" onClick={() => void copy(p.markdown)}><Copy />Copy prompt</Button><Button onClick={() => save(p.markdown)}><Download />Download</Button></div>
    </div>
  )}</Loaded>;
}
type Form = Pick<WorkItem, 'version' | 'title' | 'detail' | 'kind' | 'priority' | 'milestone_id' | 'estimate' | 'depends_on' | 'component_ids' | 'notes'> & { criteria: { id?: string; text: string; kind: Criterion['kind'] }[]; files: { path: string }[] };
const blank: Form = { version: 0, title: '', detail: '', kind: 'task', priority: 2, milestone_id: null, estimate: null, depends_on: [], component_ids: [], notes: '', criteria: [], files: [] };
function ItemForm({ product, item, all, first, done }: { product: string; item: WorkItem | null; all: WorkItem[]; first: Partial<Form>; done: (w: WorkItem) => void }) {
  const edit = useEdit<Form>(item ?? { ...blank, ...first });
  const f = edit.form;
  const [range, setRange] = useState(true);
  const milestones = useQuery(buildQ.milestones(product)).data?.items ?? [];
  const parts = useQuery(buildQ.architecture(product)).data?.nodes ?? [];
  const act = useAct(() => {
    const changes: Partial<Form> = edit.changes;
    const body: WorkInput = { ...changes, ...(changes.criteria ? { criteria: changes.criteria.filter((c) => c.text.trim()).map(({ id, text, kind }) => ({ ...(id ? { id } : {}), text: text.trim(), kind })) } : {}), ...(changes.files ? { files: changes.files.map(({ path }) => ({ path })) } : {}) };
    delete (body as { version?: number }).version;
    return item ? build.saveWork(item.id, { ...body, version: edit.base.version }) : build.createWork({ product_id: product, milestone_id: f.milestone_id, component_ids: f.component_ids, ...body });
  }, { quiet: true, done: 'Task saved', after: done });
  const why = !f.title.trim() ? 'Enter a title' : !range ? 'Check the hours' : null;
  const criterion = (i: number, patch: Partial<Form['criteria'][number]>) => edit.change({ criteria: f.criteria.map((c, n) => (n === i ? { ...c, ...patch } : c)) });
  const toggle = (key: 'depends_on' | 'component_ids', id: string) => edit.change({ [key]: f[key].includes(id) ? f[key].filter((x) => x !== id) : [...f[key], id] });
  const others = all.filter((w) => w.id !== item?.id && (isOpen(w) || f.depends_on.includes(w.id)));
  const passed = item?.criteria.filter((c) => c.state === 'passed' && f.criteria.find((x) => x.id === c.id)?.text !== c.text) ?? [];
  return (
    <form className="stack" onSubmit={(e) => { e.preventDefault(); if (!why && !act.isPending) act.mutate(undefined); }}>
      <Field label="Title"><input className="input" value={f.title} onChange={(e) => edit.change({ title: e.target.value })} /></Field>
      <Field label="What should change"><textarea className="input" rows={3} value={f.detail} onChange={(e) => edit.change({ detail: e.target.value })} /></Field>
      <fieldset className="stack tight"><legend>Done when</legend>{f.criteria.map((c, i) => <div key={c.id ?? i} className="fd-criterion-edit"><input className="input" aria-label={`Criterion ${i + 1}`} value={c.text} onChange={(e) => criterion(i, { text: e.target.value })} /><select className="input" aria-label={`How criterion ${i + 1} is checked`} value={c.kind} onChange={(e) => criterion(i, { kind: e.target.value as Criterion['kind'] })}><option value="test">By a test</option><option value="manual">By hand</option></select><IconButton small label={`Remove criterion ${i + 1}`} onClick={() => edit.change({ criteria: f.criteria.filter((_, n) => n !== i) })}><X /></IconButton></div>)}
        <div><Button small onClick={() => edit.change({ criteria: [...f.criteria, { text: '', kind: 'test' }] })}><Plus />Criterion</Button></div>{passed.length ? <p className="warn">{plural(passed.length, 'criterion', 'criteria')} passed before. With a new text, the result has to be attached again.</p> : null}</fieldset>
      <div className="fd-pair"><Field label="Milestone"><select className="input" value={f.milestone_id ?? ''} onChange={(e) => edit.change({ milestone_id: e.target.value || null })}><option value="">None</option>{milestones.map((m) => <option key={m.id} value={m.id}>{m.title}</option>)}</select></Field><Field label="Priority"><select className="input" value={f.priority} onChange={(e) => edit.change({ priority: Number(e.target.value) as 1 })}>{Object.entries(PRIORITY).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select></Field></div>
      <div className="fd-pair"><Field label="Kind"><select className="input" value={f.kind} onChange={(e) => edit.change({ kind: e.target.value as WorkKind })}>{Object.entries(KINDS).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select></Field><HoursInput value={f.estimate} onChange={(estimate) => { setRange(estimate !== undefined); if (estimate !== undefined) edit.change({ estimate }); }} /></div>
      {others.length ? <details className="fd-more" open={f.depends_on.length > 0}><summary><ChevronDown aria-hidden />Waits for{f.depends_on.length ? ` ${f.depends_on.length}` : ''}</summary><div className="stack tight">{others.map((w) => <label key={w.id} className="check"><input type="checkbox" checked={f.depends_on.includes(w.id)} onChange={() => toggle('depends_on', w.id)} />{w.title}</label>)}</div></details> : null}
      {parts.length ? <details className="fd-more" open={f.component_ids.length > 0}><summary><ChevronDown aria-hidden />Parts it touches{f.component_ids.length ? ` ${f.component_ids.length}` : ''}</summary><div className="stack tight">{parts.map((n) => <label key={n.id} className="check"><input type="checkbox" checked={f.component_ids.includes(n.id)} onChange={() => toggle('component_ids', n.id)} />{n.name}</label>)}</div></details> : null}
      <Field label="Files" hint="One path per line, from the top of the repository"><Paths value={f.files.map((x) => x.path)} onChange={(paths) => edit.change({ files: paths.map((path) => ({ path })) })} /></Field>
      <Field label="Private notes" hint="Never shared and never in the prompt"><textarea className="input" rows={2} value={f.notes} onChange={(e) => edit.change({ notes: e.target.value })} /></Field>
      <SaveError error={act.error} reload={() => { edit.reset(); act.reset(); }} /><div className="fd-foot"><Button type="submit" variant="primary" why={why}>Save task</Button></div>
    </form>
  );
}
function Paths({ value, onChange }: { value: string[]; onChange: (paths: string[]) => void }) {
  return <LinesInput value={value} onChange={(next) => onChange([...new Set(next)])} />;
}
