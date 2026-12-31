import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Plus } from 'lucide-react';
import { useState } from 'react';
import { useNavigate, useParams } from 'react-router';
import { useSubject } from '@/app/hooks';
import { api, q } from '@/api/endpoints';
import type { Contract } from '@/api/types';
import { cost, date, plural } from '@/ui/format';
import { Button, Empty, Field, InlineError, Changed, Loaded, Overlay, SaveError, toast, toastError } from '@/ui/kit';
import './shared';

const blank: Partial<Contract> = { name: '', decision: '', target_users: '', task_boundary: '', unit_of_analysis: '', primary_metric: 'pass_rate', slices: [], unacceptable_failures: [], max_regressions: 0, critical_case_ids: [], min_matched: 20, acceptable_drop_pp: 0, budget: { max_calls: 0, max_cost_usd: 0 }, decision_rule: '' };
export default function Contracts() {
  const { id } = useParams();
  const navigate = useNavigate();
  const contracts = useQuery(q.contracts());
  return <Loaded query={contracts} lines={7}>{({ items }) => {
    const sorted = items.toSorted((a, b) => a.name.localeCompare(b.name) || b.revision - a.revision);
    const current = id === 'new' ? undefined : (sorted.find((c) => c.id === id) ?? sorted[0]);
    return (
      <div className="split">
        <div><div className="pick-head"><h2>Contracts</h2><Button small onClick={() => void navigate('/lens/contracts/new')}><Plus />New</Button></div>
          {sorted.map((c) => <button type="button" key={c.id} className="pick" aria-current={c.id === current?.id} onClick={() => void navigate(`/lens/contracts/${c.id}`)}><span>{c.name}</span><span className="muted">Revision {c.revision}, {c.status}</span></button>)}</div>
        {id === 'new' ? <Page key="new" contract={null} /> : current ? <Page key={current.id} contract={current} />
          : <Empty title="No contract yet" action={<Button variant="primary" onClick={() => void navigate('/lens/contracts/new')}>Write the first one</Button>}>A contract says what you are deciding and which result would stop you, before you see any numbers.</Empty>}
      </div>
    );
  }}</Loaded>;
}
const listText = (items: string[]) => (items.length ? items.join('; ') : 'none');
function Locked({ contract: c }: { contract: Contract }) {
  const client = useQueryClient();
  const navigate = useNavigate();
  useSubject('contract', c.id, `the contract "${c.name}"`);
  const revise = useMutation({ mutationFn: () => api.reviseContract(c.id), onSuccess: async (next) => { await client.invalidateQueries({ queryKey: ['eval', 'contracts'] }); void navigate(`/lens/contracts/${next.id}`); }, onError: toastError });
  return (
    <div className="page contract">
      <div className="page-head"><div><h1>{c.name}</h1><p>Revision {c.revision}, locked {date(c.locked_at)}. It cannot change; results refer to it.</p></div><div className="row"><Button onClick={() => revise.mutate()} why={revise.isPending && 'Creating the draft'}>Revise</Button><Button variant="primary" onClick={() => void navigate(`/lens/runs?contract=${c.id}`)}>Run with it</Button></div></div>
      <section className="stack"><h2>Decision</h2><p className="lead">{c.decision || 'Not written'}</p></section>
      <section className="stack"><h2>Rule</h2><p>{c.decision_rule || 'Not written'}</p>
        <dl className="kv"><dt>Blocks if</dt><dd>any critical case is lost{c.max_regressions === null ? '' : `, or more than ${plural(c.max_regressions, 'case')} lost in all`}</dd><dt>Critical cases</dt><dd>{c.critical_case_ids.length ? <code>{c.critical_case_ids.join(', ')}</code> : 'none'}</dd><dt>Needs</dt><dd>at least {plural(c.min_matched, 'matched case')}, otherwise inconclusive</dd><dt>Accepts</dt><dd>a paired drop of up to {c.acceptable_drop_pp} points</dd><dt>Budget</dt><dd>{plural(c.budget.max_calls, 'model call')}, {cost(c.budget.max_cost_usd)}</dd></dl></section>
      <section className="stack"><h2>Scope</h2><dl className="kv"><dt>For</dt><dd>{c.target_users || 'not written'}</dd><dt>Task</dt><dd>{c.task_boundary || 'not written'}</dd><dt>One unit is</dt><dd>{c.unit_of_analysis || 'not written'}</dd><dt>Metric</dt><dd>Pass rate over eligible cases</dd><dt>Slices</dt><dd>{listText(c.slices)}</dd><dt>Never acceptable</dt><dd>{listText(c.unacceptable_failures)}</dd></dl></section>
    </div>
  );
}
const toLines = (text: string) => text.split('\n').map((x) => x.trim()).filter(Boolean);
const fill = (c: Contract) => ({ ...c, slicesText: c.slices.join('\n'), failuresText: c.unacceptable_failures.join('\n'), criticalText: c.critical_case_ids.join('\n') });
/** Unsaved text stays open even when the contract was changed or locked in another tab. */
function Page({ contract }: { contract: Contract | null }) {
  const [dirty, setDirty] = useState(!contract);
  return contract?.status === 'locked' && !dirty ? <Locked contract={contract} /> : <Draft contract={contract} dirty={dirty} setDirty={setDirty} />;
}
function Draft({ contract, dirty, setDirty }: { contract: Contract | null; dirty: boolean; setDirty: (dirty: boolean) => void }) {
  const client = useQueryClient();
  const navigate = useNavigate();
  const [base, setBase] = useState(contract);
  const [form, setForm] = useState(() => fill(contract ?? (blank as Contract)));
  const newer = contract !== null && base !== null && contract.version > base.version;
  if (newer && !dirty) { setBase(contract); setForm(fill(contract)); }
  const [locking, setLocking] = useState(false);
  const change = (patch: Partial<typeof form>) => { setForm({ ...form, ...patch }); setDirty(true); };
  const save = useMutation({
    mutationFn: (form: ReturnType<typeof fill>) => {
      const { name, decision, target_users, task_boundary, unit_of_analysis, primary_metric, max_regressions, min_matched, acceptable_drop_pp, budget, decision_rule } = form;
      const body = { name, decision, target_users, task_boundary, unit_of_analysis, primary_metric, max_regressions, min_matched, acceptable_drop_pp, budget, decision_rule, slices: toLines(form.slicesText), unacceptable_failures: toLines(form.failuresText), critical_case_ids: toLines(form.criticalText) };
      return contract ? api.saveContract(contract.id, { ...body, version: base!.version }) : api.createContract(body);
    },
    onSuccess: async (saved, sent) => { toast('Draft saved'); setBase(saved); if (sent === form) setDirty(false); await client.invalidateQueries({ queryKey: ['eval', 'contracts'] }); void navigate(`/lens/contracts/${saved.id}`); },
    onError: () => client.invalidateQueries({ queryKey: ['eval', 'contracts'] }),
  });
  const lock = useMutation({ mutationFn: () => api.lockContract(contract!.id), onSuccess: () => { setLocking(false); toast('Contract locked'); void client.invalidateQueries({ queryKey: ['eval', 'contracts'] }); } });
  const text = (key: 'name' | 'decision' | 'target_users' | 'task_boundary' | 'unit_of_analysis' | 'decision_rule', label: string, hint?: string, rows?: number) => <Field label={label} hint={hint}>{rows ? <textarea className="input" rows={rows} value={form[key]} onChange={(e) => change({ [key]: e.target.value })} /> : <input className="input" value={form[key]} onChange={(e) => change({ [key]: e.target.value })} />}</Field>;
  const missing = !form.name.trim() || !form.decision.trim();
  const locked = contract?.status === 'locked';
  const why = locked ? 'It was locked somewhere else' : missing ? 'Fill in the name and the decision' : dirty ? save.isPending && 'Saving' : 'No unsaved changes';
  const reload = async () => { await client.invalidateQueries({ queryKey: ['eval', 'contracts'] }); save.reset(); setDirty(false); };
  return (
    <form className="page contract" onSubmit={(e) => { e.preventDefault(); if (!why) save.mutate(form); }}>
      <div className="page-head"><div><h1>{contract ? contract.name : 'New contract'}</h1><p>{contract ? `Revision ${contract.revision}, draft. ` : ''}Write it before you look at results, then lock it.</p></div>
        <div className="row"><Button type="submit" variant={dirty ? 'primary' : 'default'} why={why}>Save draft</Button><Button variant={dirty ? 'default' : 'primary'} onClick={() => setLocking(true)} why={contract ? (dirty ? 'Save the draft first' : !contract.decision_rule && 'Write the decision rule first') : 'Save the draft first'}>Lock</Button></div></div>
      {(newer || locked) && dirty ? <Changed locked={locked} reload={() => void reload()} /> : <SaveError error={save.error} reload={() => void reload()} />}
      <section className="stack"><h2>Decision</h2>{text('name', 'Name')}{text('decision', 'What are you deciding?', 'A practical question with a yes or no answer', 2)}</section>
      <section className="stack"><h2>Rule</h2>
        <div className="form-row"><Field label="Lost cases allowed" hint="Empty means no limit"><input className="input" type="number" min={0} value={form.max_regressions ?? ''} onChange={(e) => change({ max_regressions: e.target.value === '' ? null : Number(e.target.value) })} /></Field><Field label="Matched cases needed" hint="Fewer is inconclusive"><input className="input" type="number" min={1} required value={form.min_matched} onChange={(e) => change({ min_matched: Number(e.target.value) })} /></Field><Field label="Accepted drop, points" hint="Paired pass rate"><input className="input" type="number" min={0} step="0.1" required value={form.acceptable_drop_pp} onChange={(e) => change({ acceptable_drop_pp: Number(e.target.value) })} /></Field></div>
        <Field label="Critical case IDs" hint="One per line. Losing any of them blocks."><textarea className="input mono" rows={2} value={form.criticalText} onChange={(e) => change({ criticalText: e.target.value })} /></Field>{text('decision_rule', 'The rule in words', undefined, 2)}</section>
      <section className="stack"><h2>Scope</h2>{text('target_users', 'Who is it for?')}{text('task_boundary', 'What is inside the task?', undefined, 2)}{text('unit_of_analysis', 'What is one unit?')}
        <div className="form-row two"><Field label="Slices to report" hint="One per line, matching case tags"><textarea className="input" rows={3} value={form.slicesText} onChange={(e) => change({ slicesText: e.target.value })} /></Field><Field label="Never acceptable" hint="One per line"><textarea className="input" rows={3} value={form.failuresText} onChange={(e) => change({ failuresText: e.target.value })} /></Field></div>
        <div className="form-row two"><Field label="Most model calls" hint="Replaying saved outputs uses none"><input className="input" type="number" min={0} required value={form.budget.max_calls} onChange={(e) => change({ budget: { ...form.budget, max_calls: Number(e.target.value) } })} /></Field><Field label="Most spend, USD"><input className="input" type="number" min={0} step="0.01" required value={form.budget.max_cost_usd} onChange={(e) => change({ budget: { ...form.budget, max_cost_usd: Number(e.target.value) } })} /></Field></div></section>
      <Overlay title="Lock this contract?" open={locking} onClose={() => setLocking(false)}><div className="stack"><p>After this it cannot be edited, only revised. That is what makes a later result fair.</p><InlineError error={lock.error} /><div className="row"><Button variant="primary" onClick={() => lock.mutate()}>Lock</Button><Button variant="plain" onClick={() => setLocking(false)}>Keep editing</Button></div></div></Overlay>
    </form>
  );
}
