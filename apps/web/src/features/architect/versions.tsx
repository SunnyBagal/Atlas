import { useQuery, useQueryClient } from '@tanstack/react-query';
import { type ReactNode, useState } from 'react';
import { Link, useNavigate, useParams, useSearchParams } from 'react-router';
import { architect, architectQ, type Budget, type Manifest, type Profile, type Revision } from '@/api/architect';
import { agentName } from '@/app/agents';
import { useHotkeys, useMedia, useStored, useSubject } from '@/app/hooks';
import { approvalPage } from '@/app/names';
import { fromNow, integer, plural, words } from '@/ui/format';
import { Button, Field, Loaded, SaveError, toastError } from '@/ui/kit';
import { PromptDiff } from './diff';
import { Evaluate, Request } from './promote';
import { amount, Area, Belongs, Changes, Choice, Confirm, field, Frame, Leave, Line, Nothing, reaches, RevisionState, source, STATE, useAct, useForm, VerdictMark, whole } from './shared';

const PROFILES: Record<Exclude<Profile, 'embedding'>, string> = { fast: 'Fast', balanced: 'Balanced', reasoning: 'Reasoning', local: 'Local', judge: 'Judge' };
export default function Versions() { return <Frame>{(m) => <Load m={m} />}</Frame>; }
function Load({ m }: { m: Manifest }) {
  return <Loaded query={useQuery(architectQ.revisions(m.agent))} lines={9}>{({ items }) => <Split m={m} all={items} />}</Loaded>;
}
const BY = { seed: 'From the code', owner: 'By you', model: 'Proposed by a model' };
function Split({ m, all }: { m: Manifest; all: Revision[] }) {
  const { id } = useParams();
  const r = id ? all.find((x) => x.id === id) : (all.find((x) => x.status === 'awaiting_approval' || x.status === 'evaluated' || x.status === 'draft') ?? all.find((x) => x.status === 'active') ?? all[0]);
  return (
    <div className="split">
      <nav aria-label="Versions">{all.map((x) => <Link key={x.id} className="pick" aria-current={x.id === r?.id} to={`/loom/versions/${x.id}?agent=${m.agent}`}><span className="row spread"><strong>Version {x.number}</strong><span className="muted">{fromNow(x.created_at)}</span></span><RevisionState value={x.status} />{x.note ? <span className="muted clip">{x.note}</span> : null}</Link>)}</nav>
      {r ? <Detail key={r.id} m={m} r={r} all={all} /> : <Elsewhere m={m} id={id} />}
    </div>
  );
}
/** The address can name a version of another agent, for example from a search or an old link. */
function Elsewhere({ m, id }: { m: Manifest; id: string | undefined }) {
  const others = useQuery(architectQ.manifests());
  const owner = others.data?.items.find((x) => x.active?.revision_id === id);
  return owner ? <Belongs to={owner.agent} shown={m.agent} /> : <Nothing title={id ? 'This version does not belong to this agent' : 'No versions yet'} action={id ? <Link className="btn" to={`/loom/versions?agent=${m.agent}`}>Show its versions</Link> : undefined}>{id ? 'It may have been deleted, or it belongs to another agent.' : 'The setup in the code is offered as the first version.'}</Nothing>;
}
function Detail({ m, r, all }: { m: Manifest; r: Revision; all: Revision[] }) {
  const navigate = useNavigate();
  const [form, setForm] = useForm();
  const [mode, setMode] = useStored<'one' | 'two'>('atlas.loom.diff', 'one');
  const phone = useMedia('(max-width: 720px)');
  const active = all.find((x) => x.status === 'active');
  const [params] = useSearchParams();
  // A request for approval names the version that it was compared with.
  const asked = all.find((x) => x.id === params.get('against') && x.id !== r.id)?.id;
  const [against, setAgainst] = useState(() => asked ?? (r.id !== active?.id && active ? active.id : (all.find((x) => x.id === r.parent_id)?.id ?? all.find((x) => x.number < r.number)?.id ?? '')));
  useSubject('revision', r.id, `version ${r.number} of ${agentName(m.agent)}`);
  const draft = r.status === 'draft';
  const editing = draft && form === 'edit';
  const copy = useAct(() => architect.addRevision(m.agent, r.id), { done: 'Draft made', after: (made) => void navigate(`/loom/versions/${made.id}?agent=${m.agent}&form=edit`) });
  useHotkeys({ e: () => { if (draft) setForm('edit'); }, s: () => setMode(mode === 'one' ? 'two' : 'one') }, { enabled: !editing });
  if (editing) return <Editor m={m} r={r} close={() => setForm(null)} />;
  return (
    <div className="lm-version">
      <div className="lm-scroll" data-scroll><article className="page">
        <div className="page-head"><div><h1>Version {r.number}</h1><p>{r.note || 'No note'}</p><p className="row wrap"><RevisionState value={r.status} /><span>{BY[r.created_by]}, {fromNow(r.created_at)}</span></p></div>
          <div className="row wrap">{draft ? <><Button variant="danger" onClick={() => setForm('delete')}>Delete</Button><Button onClick={() => setForm('edit')}>Edit the draft</Button></> : <Button why={copy.isPending && 'Making a draft'} onClick={() => copy.mutate(undefined)}>New draft from this</Button>}</div></div>
        {all.length > 1 ? <section className="stack"><div className="row wrap spread"><label className="row"><span>Compared with</span><select className="input lm-short" value={against} onChange={(e) => setAgainst(e.target.value)}>{against ? null : <option value="">Choose a version</option>}{all.filter((x) => x.id !== r.id).map((x) => <option key={x.id} value={x.id}>Version {x.number}, {STATE[x.status].toLowerCase()}</option>)}</select></label>
          {phone ? null : <div className="row" role="group" aria-label="How to show the changes"><Button small variant="plain" aria-pressed={mode === 'one'} onClick={() => setMode('one')}>One column</Button><Button small variant="plain" aria-pressed={mode === 'two'} onClick={() => setMode('two')}>Side by side</Button></div>}</div>
          {against ? <Compared m={m} from={against} to={r.id} split={mode === 'two' && !phone} /> : null}</section> : null}
        <Whole r={r} m={m} open={all.length === 1} />
        <History r={r} />
      </article></div>
      <Footer m={m} r={r} active={active} open={setForm} />
      {form === 'evaluate' ? <Evaluate r={r} active={active} close={() => setForm(null)} /> : null}
      {form === 'request' ? <Request m={m} r={r} close={() => setForm(null)} /> : null}
      {form === 'delete' && draft ? <Confirm title={`Delete version ${r.number}?`} label="Delete the draft" id={r.id} run={() => architect.deleteRevision(r.id)} close={() => setForm(null)} leave={() => navigate(`/loom/versions${active ? `/${active.id}` : ''}?agent=${m.agent}`, { flushSync: true })}><p>The draft and its text are gone for good. The version in use does not change.</p></Confirm> : null}
    </div>
  );
}
function Compared({ m, from, to, split }: { m: Manifest; from: string; to: string; split: boolean }) {
  return <Loaded query={useQuery(architectQ.diff(from, to))}>{(d) => (
    <div className="stack loose">
      <Part title="Prompt" where={reaches(m.applies_to.prompt)}><PromptDiff parts={d.prompt} split={split} /></Part>
      {d.settings.map((c) => <Part key={c.field} title={field(c.field)} where={reaches(m.applies_to.model_profile)}><p>{amount(c.old)} becomes {amount(c.new)}</p></Part>)}
      <Part title="Tools" where={reaches(m.applies_to.tools)}><Changes permissions={d.permission_changes} budget={[]} none="The tools are the same." /></Part>
      <Part title="Budget" where={reaches(m.applies_to.budget)}><Changes permissions={[]} budget={d.budget_change} none="The budget is the same." /><Effective m={m} calls={d.budget_change.find((c) => c.field === 'max_calls')?.new} /></Part>
    </div>)}</Loaded>;
}
/** The preference of the owner wins over a higher budget, so a higher budget may change nothing. */
export function Effective({ m, calls }: { m: Manifest; calls: unknown }) {
  const capped = m.effective_max_calls < m.budget.max_calls;
  return typeof calls === 'number' && capped && calls > m.effective_max_calls ? <p className="warn">Your settings allow {plural(m.effective_max_calls, 'model call')} for each run. This is lower, so it still wins.</p> : null;
}
const Part = ({ title, where, children }: { title: string; where: string; children: ReactNode }) => <section className="stack tight"><div className="row wrap lm-part"><h2>{title}</h2><span className="muted">{where}</span></div>{children}</section>;
function Whole({ r, m, open }: { r: Revision; m: Manifest; open: boolean }) {
  return <details className="lm-whole" open={open}><summary>The whole setup of version {r.number}</summary><div className="stack"><pre className="code lm-prompt">{r.prompt}</pre><p className="muted">Atlas adds its safety rules to every prompt. They are not shown here and cannot be changed.</p>
    <dl className="kv"><dt>Model profile</dt><dd>{words(r.model_profile)}</dd><dt>Budget</dt><dd>{plural(r.budget.max_calls, 'model call')}, {integer(r.budget.max_tokens)} tokens, {r.budget.timeout_s} s</dd><dt>Tools</dt><dd>{r.tools.length ? r.tools.join(', ') : 'None'} ({r.tools.length} of {m.tools.length})</dd><dt>SHA-256</dt><dd><code>{r.sha256}</code></dd></dl></div></details>;
}
function History({ r }: { r: Revision }) {
  const all = useQuery({ ...architectQ.candidates(r.id), enabled: Boolean(r.evaluation) });
  if (!r.evaluation) return null;
  const linked = all.data?.linked ?? [r.evaluation];
  return <section className="stack"><h2>{linked.length > 1 ? 'Evaluations' : 'Evaluation'}</h2><ol className="lm-evaluations">{linked.map((e, i) => <li key={`${e.linked_at} ${i}`} data-old={i > 0 || undefined}><div className="row wrap spread"><VerdictMark value={e.verdict} /><span className="muted">{i ? 'No longer counts' : 'This one counts'}, {fromNow(e.linked_at)}</span></div><p>{source(e)}: {e.comparison_id ? <Link className="link" to={`/lens/compare/${e.comparison_id}`}>{e.title}</Link> : e.report_artifact_id ? <Link className="link" to={`/artifacts?artifact=${e.report_artifact_id}`}>{e.title}</Link> : e.title}</p>{e.reasons.length ? <ul className="muted">{e.reasons.map((x) => <li key={x}>{x}</li>)}</ul> : null}</li>)}</ol></section>;
}

/** Always visible: what is known about this version, and why it cannot be put to use yet. */
function Footer({ m, r, active, open }: { m: Manifest; r: Revision; active: Revision | undefined; open: (form: string) => void }) {
  const pending = r.status === 'draft' || r.status === 'evaluated';
  const e = r.evaluation;
  const budget = active ? (Object.keys(r.budget) as (keyof Budget)[]).filter((k) => r.budget[k] !== active.budget[k]) : [];
  // A reason can stand in for these two, and for nothing else.
  const excused = (code: string) => code === 'not_evaluated' || (code === 'evaluation' && e?.verdict === 'inconclusive');
  const stops = r.blockers.filter((b) => !excused(b.code));
  return (
    <footer className="lm-foot" aria-label="Before this version is used">
      <dl>
        <div><dt>Evaluation</dt><dd>{e ? <><VerdictMark value={e.verdict} /> <span className="muted">{source(e).toLowerCase()}</span></> : <span className="warn">None</span>}</dd></div>
        {r.status === 'active' ? null : <><div><dt>Budget</dt><dd>{budget.length && active ? budget.map((k) => `${field(k)} ${integer(active.budget[k])} to ${integer(r.budget[k])}`).join(', ') : 'Same as now'}</dd></div>
          <div><dt>Permissions</dt><dd>{r.permission_changes.length ? r.permission_changes.map((p) => `${p.kind === 'added' ? '+' : '\u2212'} ${p.tool}`).join(', ') : 'Same as now'}</dd></div></>}
      </dl>
      {pending ? <div className="lm-foot-act">{stops.length ? <p className="bad">{stops.map((b) => b.text).join(' ')}</p> : null}<div className="row"><Button onClick={() => open('evaluate')}>{e ? 'Link another evaluation' : 'Link an evaluation'}</Button><Button variant="primary" why={stops.map((b) => b.text).join(' ')} onClick={() => open('request')}>Ask to use it</Button></div></div>
        : r.status === 'awaiting_approval' ? <Link className="btn primary" to={approvalPage(r.approval_id)}>Open the request</Link>
          : r.status === 'active' ? <p className="muted">New runs of {agentName(m.agent)} use this version.</p> : <Link className="btn" to={`/loom/releases?agent=${m.agent}&form=back&to=${r.id}`}>Return to this version</Link>}
    </footer>
  );
}

const first = (x: Revision) => ({ prompt: x.prompt, model_profile: x.model_profile, budget: { max_calls: String(x.budget.max_calls), max_tokens: String(x.budget.max_tokens), timeout_s: String(x.budget.timeout_s) }, tools: x.tools, note: x.note });
function Editor({ m, r, close }: { m: Manifest; r: Revision; close: () => void }) {
  // What the form started from. A newer save somewhere else must not be overwritten.
  const [base, setBase] = useState(r);
  const [f, setF] = useState(() => first(r));
  const [saved, setSaved] = useState(false);
  const limits = { max_calls: [1, m.budget_limits.max_calls], max_tokens: [256, m.budget_limits.max_tokens], timeout_s: [10, m.budget_limits.timeout_s] } as const;
  const keys = Object.keys(limits) as (keyof Budget)[];
  const wrong = keys.filter((k) => { const n = whole(f.budget[k]); return n === undefined || n < limits[k][0] || n > limits[k][1]; });
  const dirty = JSON.stringify(f) !== JSON.stringify(first(base));
  const save = useAct(() => architect.saveRevision(r.id, { expected_sha256: base.sha256, prompt: f.prompt, model_profile: f.model_profile, budget: { max_calls: whole(f.budget.max_calls)!, max_tokens: whole(f.budget.max_tokens)!, timeout_s: whole(f.budget.timeout_s)! }, tools: f.tools, note: f.note.trim() }), { done: 'Draft saved', quiet: true, after: () => { setSaved(true); close(); } });
  const why = !dirty ? 'Nothing has changed' : !f.prompt.trim() ? 'Write a prompt first' : wrong.length ? `${field(wrong[0]!)} must be a whole number from ${integer(limits[wrong[0]!][0])} to ${integer(limits[wrong[0]!][1])}` : save.isPending && 'Saving';
  // The list in memory can be older than the save that won, so the version is read again first.
  const client = useQueryClient();
  const reload = async () => {
    const { items } = await client.fetchQuery({ ...architectQ.revisions(m.agent), staleTime: 0 });
    const latest = items.find((x) => x.id === r.id);
    if (latest) { setBase(latest); setF(first(latest)); save.reset(); }
  };
  return (
    <form className="lm-version" onSubmit={(e) => { e.preventDefault(); if (!why) save.mutate(undefined); }}>
      <Leave dirty={dirty && !saved} />
      <div className="lm-scroll" data-scroll><div className="page lm-edit">
        <div><h1>Edit version {r.number}</h1><p className="muted">Runs keep the version in use until you approve this one.</p></div>
        <Area label="Prompt" hint={`${reaches(m.applies_to.prompt)}. ${integer(Array.from(f.prompt).length)} of 20,000 characters. Atlas adds its safety rules itself.`} rows={16} value={f.prompt} onChange={(prompt) => setF({ ...f, prompt })} />
        <fieldset className="stack tight"><legend>Tools</legend>{m.tools.map((t) => <label key={t.name} className="lm-tool" aria-label={t.name}><input type="checkbox" checked={f.tools.includes(t.name)} onChange={(e) => setF({ ...f, tools: e.target.checked ? m.tools.map((x) => x.name).filter((x) => x === t.name || f.tools.includes(x)) : f.tools.filter((x) => x !== t.name) })} /><span><code>{t.name}</code><span className="muted">{t.description}{t.access === 'write' ? '. It writes' : ''}{t.requires_approval ? ', and asks you first' : ''}</span></span></label>)}<small className="muted">{reaches(m.applies_to.tools)}. Only tools in the code can be switched on.</small></fieldset>
        <Choice label="Model profile" hint={`${reaches(m.applies_to.model_profile)}. The model behind a profile is chosen in Settings.`} value={f.model_profile} options={{ ...PROFILES, ...(f.model_profile === 'embedding' ? { embedding: 'Embedding' } : {}) } as Record<Profile, string>} onChange={(model_profile) => setF({ ...f, model_profile })} />
        <fieldset className="stack tight"><legend>Budget of one run</legend><div className="lm-three">{keys.map((k) => <Line key={k} label={field(k)} bad={wrong.includes(k)} hint={`${integer(limits[k][0])} to ${integer(limits[k][1])}`} value={f.budget[k]} onChange={(v) => setF({ ...f, budget: { ...f.budget, [k]: v } })} />)}</div><small className="muted">{reaches(m.applies_to.budget)}.</small><Effective m={m} calls={whole(f.budget.max_calls)} /></fieldset>
        <Field label="Note for yourself" hint="What this version should do better"><input className="input" value={f.note} onChange={(e) => setF({ ...f, note: e.target.value })} /></Field>
      </div></div>
      <footer className="lm-foot"><div className="grow"><SaveError error={save.error} reload={() => void reload().catch(toastError)} /></div><div className="row"><Button variant="plain" onClick={() => { if (!dirty) close(); else { setF(first(base)); close(); } }}>{dirty ? 'Drop my changes' : 'Close'}</Button><Button variant="primary" type="submit" why={why}>Save the draft</Button></div></footer>
    </form>
  );
}
