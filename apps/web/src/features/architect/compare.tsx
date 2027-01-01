import { useMutation } from '@tanstack/react-query';
import { useState } from 'react';
import { architect, type Need, type OptionKind } from '@/api/architect';
import { cost, plural } from '@/ui/format';
import { Button, InlineError, Overlay } from '@/ui/kit';
import { Status } from '@/ui/status';
import { Area, OPTION, whole } from './shared';

const NEED: Record<Need, string> = { fixed_rules: 'Fixed rules are enough', language: 'It must understand or write language', tools: 'It must look things up or act', several_steps: 'It has several steps with their own checks' };
const SHORT: Record<Need, string> = { fixed_rules: 'fixed rules', language: 'language', tools: 'tools', several_steps: 'several steps' };
const KINDS: OptionKind[] = ['function', 'prompt', 'assistant', 'workflow'];
type Row = { use: boolean; model_calls: string; steps: string; hours: string };
const START: Record<OptionKind, Row> = { function: { use: true, model_calls: '0', steps: '1', hours: '' }, prompt: { use: true, model_calls: '1', steps: '1', hours: '' }, assistant: { use: true, model_calls: '3', steps: '3', hours: '' }, workflow: { use: true, model_calls: '4', steps: '6', hours: '' } };
const hoursOf = (t: string) => { const s = t.trim().replace(',', '.'); return s ? (/^\d+(\.\d+)?$/.test(s) ? Number(s) : undefined) : null; };
/** The simplest way that does what the owner says is needed. Nothing is saved. */
export function CompareOptions({ close }: { close: () => void }) {
  const [text, setText] = useState(''); const [needs, setNeeds] = useState<Need[]>([]); const [rows, setRows] = useState(START);
  const run = useMutation({ mutationFn: () => architect.compare({ task: { text: text.trim(), needs }, options: KINDS.filter((k) => rows[k].use).map((kind) => ({ kind, model_calls: whole(rows[kind].model_calls)!, steps: whole(rows[kind].steps)!, maintenance_hours: hoursOf(rows[kind].hours)! })) }) });
  const used = KINDS.filter((k) => rows[k].use);
  const wrong = used.some((k) => { const [a, b] = [whole(rows[k].model_calls), whole(rows[k].steps)]; return a === undefined || b === undefined || a > 1000 || b > 1000 || hoursOf(rows[k].hours) === undefined; });
  const why = !text.trim() ? 'Describe the task first' : !needs.length ? 'Choose what the task needs' : !used.length ? 'Choose at least one option' : wrong ? 'Use whole numbers up to 1,000' : run.isPending && 'Comparing';
  const set = (k: OptionKind, patch: Partial<Row>) => { setRows({ ...rows, [k]: { ...rows[k], ...patch } }); run.reset(); };
  const r = run.data;
  return (
    <Overlay open onClose={close} title="Compare ways to do a task" kind="center wide">
      <form className="stack loose" onSubmit={(e) => { e.preventDefault(); if (!why) run.mutate(); }}>
        <Area label="Task that comes back" hint="What goes in, and what should come out" value={text} onChange={(t) => { setText(t); run.reset(); }} />
        <fieldset className="stack tight"><legend>What it needs</legend>{(Object.keys(NEED) as Need[]).map((n) => <label key={n} className="check"><input type="checkbox" checked={needs.includes(n)} onChange={(e) => { setNeeds(e.target.checked ? [...needs, n] : needs.filter((x) => x !== n)); run.reset(); }} />{NEED[n]}</label>)}</fieldset>
        <fieldset><legend>Your estimates for one run</legend><div className="table-wrap"><table className="table lm-options"><thead><tr><th scope="col">Option</th><th scope="col">Model calls</th><th scope="col">Steps</th><th scope="col">Hours of care a month</th></tr></thead><tbody>{KINDS.map((k) => <tr key={k}><th scope="row"><label className="check"><input type="checkbox" checked={rows[k].use} onChange={(e) => set(k, { use: e.target.checked })} />{OPTION[k]}</label></th>{(['model_calls', 'steps', 'hours'] as const).map((f) => <td key={f}><input className="input" inputMode="decimal" disabled={!rows[k].use} placeholder={f === 'hours' ? 'unknown' : undefined} aria-label={`${OPTION[k]}, ${f === 'model_calls' ? 'model calls' : f === 'steps' ? 'steps' : 'hours of care a month'}`} value={rows[k][f]} onChange={(e) => set(k, { [f]: e.target.value })} /></td>)}</tr>)}</tbody></table></div></fieldset>
        <InlineError error={run.error} /><div><Button variant="primary" type="submit" why={why}>Compare</Button></div>
        {r ? <section className="stack" role="status"><h3 className="lm-gain">{r.simplest ? `${OPTION[r.simplest]} is enough` : 'None of these is enough'}</h3><p>{r.why}</p><ul className="lm-compared">{r.rows.map((x) => <li key={x.kind} data-best={x.kind === r.simplest || undefined}><strong>{OPTION[x.kind]}</strong><Status value={x.meets ? 'done' : 'not_run'} label={x.meets ? 'Does all of it' : `Lacks ${x.missing.map((n) => SHORT[n]).join(', ')}`} /><span className="muted">{plural(x.model_calls, 'model call')}, {plural(x.steps, 'step')}, care {x.maintenance_hours === null ? 'unknown' : `${x.maintenance_hours} h`}, cost {cost(x.cost_usd)}</span></li>)}</ul><p className="muted">The order comes from your choices above, not from the text of the task. Nothing is saved.</p></section> : null}
      </form>
    </Overlay>
  );
}
