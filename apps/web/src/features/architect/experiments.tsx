import { useQuery } from '@tanstack/react-query';
import { Plus, Sparkles } from 'lucide-react';
import { type ReactNode, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router';
import { architect, architectQ, type Manifest, type Proposal, type ProposalInput, type ProposalStatus } from '@/api/architect';
import { agentName } from '@/app/agents';
import { useHotkeys, useParam, useSubject } from '@/app/hooks';
import { fromNow, plural } from '@/ui/format';
import { Button, Loaded, Loading, Overlay, SaveError, InlineError } from '@/ui/kit';
import { Status } from '@/ui/status';
import { Area, Belongs, FAILURE, Frame, Nothing, useAct, Start, useForm, wayOfAChange } from './shared';

const STATE: Record<ProposalStatus, [string, string]> = { open: ['pending', 'Open'], tested: ['inferred', 'Tested, not decided'], accepted: ['accepted', 'Change accepted'], rejected: ['done', 'Current version kept'] };
const LABEL: Record<string, string> = { diagnosis: 'What goes wrong', change: 'The one change', prediction: 'What should happen then', competing_explanation: 'What else could explain it', regression_cases: 'What must keep working', evaluation_plan: 'How to test it', rollback: 'How to go back' };
export default function Experiments() { return <Frame>{(m) => <Load m={m} />}</Frame>; }
function Load({ m }: { m: Manifest }) {
  const { id } = useParams();
  const [form, setForm] = useForm();
  const navigate = useNavigate();
  useHotkeys({ n: () => setForm('new') });
  return (
    <>
      <Loaded query={useQuery(architectQ.proposals(m.agent))} lines={9}>{({ items }) => {
        const p = id ? items.find((x) => x.id === id) : (items.find((x) => x.status === 'open' || x.status === 'tested') ?? items[0]);
        return items.length || id ? (
          <div className="split">
            <div><div className="pick-head"><strong>{plural(items.length, 'proposal')}</strong><Button small onClick={() => setForm('new')}><Plus />Proposal</Button></div><nav aria-label="Proposals">{items.map((x) => <Link key={x.id} className="pick" aria-current={x.id === p?.id} to={`/loom/experiments/${x.id}?agent=${m.agent}`}><span className="lm-two-lines">{x.diagnosis}</span><span className="row spread"><Status value={STATE[x.status][0]} label={STATE[x.status][1]} /><span className="muted">{fromNow(x.created_at)}</span></span></Link>)}</nav></div>
            {p ? <Detail key={p.id} p={p} m={m} form={form} setForm={setForm} /> : <Nothing title="This proposal is not here" action={<Link className="btn" to={`/loom/experiments?agent=${m.agent}`}>Show all proposals</Link>}>It may have been about another agent.</Nothing>}
          </div>) : <Start title={`Improve ${agentName(m.agent)}, one change at a time`} about="From a failure to a better version" steps={wayOfAChange(m, 'experiments')} action={<Button variant="primary" onClick={() => setForm('new')}>Write a proposal</Button>}>No proposals yet. Start with one thing that goes wrong, then write one change and what you expect from it.</Start>;
      }}</Loaded>
      {form === 'new' ? <Write m={m} proposal={null} close={(made) => { if (made) void navigate(`/loom/experiments/${made.id}?agent=${m.agent}`); else setForm(null); }} /> : null}
    </>
  );
}
function Detail({ p, m, form, setForm }: { p: Proposal; m: Manifest; form: string | null; setForm: (f: string | null) => void }) {
  useSubject('loom_proposal', p.id, `the proposal "${p.diagnosis}"`);
  const open = p.status === 'open' || p.status === 'tested';
  const text = (key: 'change' | 'prediction' | 'competing_explanation' | 'evaluation_plan' | 'rollback') => <Block title={LABEL[key]!}>{p[key].trim() ? <p>{p[key]}</p> : <p className="muted">Not written yet</p>}</Block>;
  return (
    <article className="page lm-proposal">
      <Belongs to={p.agent} shown={m.agent} />
      <div className="page-head"><div><h1>{p.diagnosis}</h1><p className="row wrap"><Status value={STATE[p.status][0]} label={STATE[p.status][1]} /><span>{fromNow(p.created_at)}</span></p></div><Button why={!open && 'This was decided, so it no longer changes'} onClick={() => setForm('edit')}>Edit</Button></div>
      <Block title="Seen in">{p.failure_run_ids.length ? <ul>{p.failure_run_ids.map((run) => <Seen key={run} run={run} agent={p.agent} />)}</ul> : <p className="warn">{p.note ?? 'No run shows this yet'}</p>}</Block>
      <div className="lm-two">{text('change')}{text('prediction')}{text('competing_explanation')}{text('evaluation_plan')}
        <Block title={LABEL.regression_cases!}>{p.regression_cases.length ? <ul className="lm-dots">{p.regression_cases.map((c) => <li key={c}>{c}</li>)}</ul> : <p className="muted">Not written yet</p>}</Block>{text('rollback')}</div>
      {open ? <Suggest p={p} /> : null}
      <Draft p={p} m={m} open={open} />
      {p.result ? <Block title="Result"><p>{p.result}</p></Block> : null}
      {open ? <Decide p={p} setForm={setForm} /> : <p className="note">{p.status === 'accepted' ? 'You accepted the change. The version is used only after its own request under Versions.' : 'You kept the version in use.'}</p>}
      {form === 'edit' && open ? <Write m={m} proposal={p} close={() => setForm(null)} /> : null}
      {form === 'result' && open ? <Result p={p} close={() => setForm(null)} /> : null}
    </article>
  );
}
const Block = ({ title, children }: { title: string; children: ReactNode }) => <section><h2>{title}</h2>{children}</section>;
function Seen({ run, agent }: { run: string; agent: string }) {
  const t = useQuery(architectQ.trace(run));
  return <li><Link className="link" to={`/loom/traces/${run}?agent=${agent}`}>{t.data ? `${t.data.run.label}, ${fromNow(t.data.run.created_at)}` : 'A run'}</Link>{t.data?.failure ? <span className="muted"> {FAILURE[t.data.label?.failure ?? t.data.failure]}</span> : null}</li>;
}
function Draft({ p, m, open }: { p: Proposal; m: Manifest; open: boolean }) {
  const all = useQuery(architectQ.revisions(p.agent));
  const r = all.data?.items.find((x) => x.id === p.revision_id);
  const save = useAct(async (id: string | null) => { const to = id ?? (await architect.addRevision(p.agent, m.active!.revision_id)).id; return architect.saveProposal(p.id, { version: p.version, revision_id: to }); }, { done: 'Version linked' });
  const free = all.data?.items.filter((x) => x.status === 'draft' || x.status === 'evaluated') ?? [];
  return <Block title="Version with the change">{r ? <p><Link className="link" to={`/loom/versions/${r.id}?agent=${p.agent}`}>Version {r.number}</Link><span className="muted"> {r.note || 'No note'}</span></p> : p.revision_id ? <p className="muted">{all.data ? 'This version no longer exists' : 'Loading'}</p> : open ? <div className="row wrap"><Button why={!m.active ? 'No version is in use to start from' : save.isPending && 'Making a draft'} onClick={() => save.mutate(null)}>Make a draft for it</Button>{free.map((x) => <Button key={x.id} variant="plain" why={save.isPending && 'Saving'} onClick={() => save.mutate(x.id)}>Link version {x.number}</Button>)}</div> : <p className="muted">None</p>}</Block>;
}
function Decide({ p, setForm }: { p: Proposal; setForm: (f: string | null) => void }) {
  const act = useAct((to: 'accepted' | 'rejected') => architect.saveProposal(p.id, { version: p.version, status: to, decision: to === 'accepted' ? 'change' : 'keep' }), { quiet: true, done: 'Decision saved' });
  return <section className="stack lm-decide"><div><h2>Your decision</h2><p className="muted">Keeping the current version is a full answer. Accepting does not put the new version to use yet.</p></div><InlineError error={act.error} /><div className="row wrap"><Button onClick={() => setForm('result')}>{p.result ? 'Change the result' : 'Write down the result'}</Button><Button why={!p.revision_id ? 'Link the version with the change first' : act.isPending && 'Saving'} onClick={() => act.mutate('accepted')}>Accept the change</Button><Button why={act.isPending && 'Saving'} onClick={() => act.mutate('rejected')}>Keep the current version</Button></div></section>;
}
function Result({ p, close }: { p: Proposal; close: () => void }) {
  const [text, setText] = useState(p.result ?? '');
  const [version, setVersion] = useState(p.version);
  const save = useAct(() => architect.saveProposal(p.id, { version, status: 'tested', result: text.trim() }), { quiet: true, done: 'Result saved', after: close });
  return <Overlay open onClose={close} title="Result of the test"><form className="stack" onSubmit={(e) => { e.preventDefault(); if (text.trim() && !save.isPending) save.mutate(undefined); }}>{p.prediction ? <p className="muted">You expected: {p.prediction}</p> : null}<Area label="What happened" rows={4} value={text} onChange={setText} /><SaveError error={save.error} reload={() => { setVersion(p.version); setText(p.result ?? ''); save.reset(); }} /><div><Button variant="primary" type="submit" why={!text.trim() ? 'Write what happened' : save.isPending && 'Saving'}>Save the result</Button></div></form></Overlay>;
}
function Write({ m, proposal, close }: { m: Manifest; proposal: Proposal | null; close: (made?: Proposal) => void }) {
  const [asked] = useParam('run_id');
  const first = (p: Proposal | null) => ({ failure_run_ids: p?.failure_run_ids ?? (asked ? [asked] : []), diagnosis: p?.diagnosis ?? '', change: p?.change ?? '', prediction: p?.prediction ?? '', competing_explanation: p?.competing_explanation ?? '', regression_cases: p?.regression_cases.join('\n') ?? '', evaluation_plan: p?.evaluation_plan ?? '', rollback: p?.rollback ?? '' });
  const [f, setF] = useState(() => first(proposal));
  const [version, setVersion] = useState(proposal?.version ?? 0);
  const runs = useQuery(architectQ.traces({ agent: m.agent }));
  const body = (): Partial<ProposalInput> => ({ ...f, diagnosis: f.diagnosis.trim(), regression_cases: f.regression_cases.split('\n').map((x) => x.trim()).filter(Boolean) });
  const save = useAct(() => (proposal ? architect.saveProposal(proposal.id, { version, ...body() }) : architect.addProposal({ ...body(), agent: m.agent, diagnosis: f.diagnosis.trim() })), { quiet: true, done: 'Proposal saved', after: close });
  const why = !f.diagnosis.trim() ? 'Write what goes wrong' : save.isPending && 'Saving';
  const wrong = runs.data?.items.filter((t) => t.failure || t.label || f.failure_run_ids.includes(t.run.id)) ?? [];
  const area = (key: 'diagnosis' | 'change' | 'prediction' | 'competing_explanation' | 'evaluation_plan' | 'rollback' | 'regression_cases', hint?: string, rows = 2) => <Area label={LABEL[key]!} hint={hint} rows={rows} value={f[key]} onChange={(text) => setF((old) => ({ ...old, [key]: text }))} />;
  return (
    <Overlay open onClose={() => close()} title={proposal ? 'Edit the proposal' : 'New proposal'} kind="center wide">
      <form className="stack" onSubmit={(e) => { e.preventDefault(); if (!why) save.mutate(undefined); }}>
        {area('diagnosis')}
        <fieldset className="stack tight"><legend>Runs that show it</legend>{runs.isPending ? <Loading lines={2} /> : runs.error ? <InlineError error={runs.error} /> : wrong.length ? wrong.map((t) => <label key={t.run.id} className="check"><input type="checkbox" checked={f.failure_run_ids.includes(t.run.id)} onChange={(e) => setF({ ...f, failure_run_ids: e.target.checked ? [...f.failure_run_ids, t.run.id] : f.failure_run_ids.filter((x) => x !== t.run.id) })} />{t.run.label}, {fromNow(t.run.created_at)}{t.label ?? t.failure ? `: ${FAILURE[t.label?.failure ?? t.failure!].toLowerCase()}` : ''}</label>) : <p className="muted">No run of this agent failed or has a label. You can still save, and the proposal will say so.</p>}</fieldset>
        <div className="lm-pair">{area('change', 'Only one, so that the test can tell')}{area('prediction', 'Something you can count')}{area('competing_explanation')}{area('evaluation_plan')}{area('regression_cases', 'One on each line')}{area('rollback')}</div>
        <SaveError error={save.error} reload={() => { setF(first(proposal)); setVersion(proposal?.version ?? 0); save.reset(); }} /><div><Button variant="primary" type="submit" why={why}>Save the proposal</Button></div>
      </form>
    </Overlay>
  );
}
function Suggest({ p }: { p: Proposal }) {
  const all = useQuery(architectQ.suggestions(p.id));
  const ask = useAct(() => architect.suggest(p.id));
  const decide = useAct(({ id, item, decision }: { id: string; item: string; decision: 'accept' | 'reject' }) => architect.decideSuggestion(id, item, decision));
  const last = all.data?.items[0]; const writing = last?.status === 'generating' || ask.isPending;
  const items = last?.status === 'ready' ? last.items.filter((i) => !i.decision) : [];
  return (
    <section className="stack">
      {items.length ? null : <div><Button small why={writing && 'Loom is still writing'} onClick={() => ask.mutate(undefined)}><Sparkles />Suggest improvements</Button></div>}
      {writing ? <Loading lines={2} label="Writing suggestions" /> : null}
      {last?.status === 'failed' ? <p className="note bad-edge" role="alert">No suggestion was written. {last.reason ? `${last.reason} ` : ''}Nothing changed.</p> : null}
      {last?.status === 'ready' && last.dropped ? <p className="muted">{plural(last.dropped, 'suggestion')} left out because of a broken rule.</p> : null}
      {items.length ? <div className="stack" role="region" aria-label="Suggestions"><p className="muted">{last!.is_mock ? 'Written by the mock model, so this is sample text.' : `Written by ${last!.model ?? 'an unknown model'}.`} Nothing changes until you accept.</p><ul className="lm-suggestions">{items.map((i, n) => <li key={i.id}><div className="grow"><h3>{LABEL[i.after.field] ?? i.after.field}</h3><p>{Array.isArray(i.after.value) ? i.after.value.join('; ') : String(i.after.value ?? '')}</p><p className="muted">{i.reason}</p></div>
        <div className="row"><Button small aria-label={`Accept suggestion ${n + 1}`} why={decide.isPending && 'Saving'} onClick={() => decide.mutate({ id: last!.id, item: i.id, decision: 'accept' })}>Accept</Button><Button small variant="plain" aria-label={`Reject suggestion ${n + 1}`} why={decide.isPending && 'Saving'} onClick={() => decide.mutate({ id: last!.id, item: i.id, decision: 'reject' })}>Reject</Button></div></li>)}</ul></div> : null}
    </section>
  );
}
