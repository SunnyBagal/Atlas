import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { type ReactNode, useEffect } from 'react';
import { Link, useBlocker, useSearchParams } from 'react-router';
import { architectQ, type Evaluation, type Failure, type Manifest, type OptionKind, type Revision, type RevisionStatus, type Verdict } from '@/api/architect';
import { ApiError } from '@/api/client';
import { agentName } from '@/app/agents';
import { integer, plural, words } from '@/ui/format';
import { Button, Empty, Field, InlineError, Loaded, Overlay, toast, toastError } from '@/ui/kit';
import { Status } from '@/ui/status';
import './architect.css';

export const FAILURE: Record<Failure, string> = { model_error: 'The model failed', tool_error: 'A tool failed', timeout: 'Out of time', budget: 'Budget used up', cancelled: 'Stopped', invalid_output: 'Answer in the wrong form', other: 'Another reason' };
export const OPTION: Record<OptionKind, string> = { function: 'Plain function', prompt: 'One prompt', assistant: 'Assistant with tools', workflow: 'Workflow with several steps' };
export const VERDICT: Record<Verdict, string> = { pass: 'Passed', blocked: 'Blocked', inconclusive: 'Not settled' };
export const STATE: Record<RevisionStatus, string> = { draft: 'Draft', evaluated: 'Evaluated', awaiting_approval: 'Waiting for your approval', active: 'In use', retired: 'Used before' };
const MARK: Record<RevisionStatus, string> = { draft: 'not_run', evaluated: 'pending', awaiting_approval: 'awaiting_approval', active: 'done', retired: 'not_run' };
export const FIELD: Record<string, string> = { max_calls: 'Model calls', max_tokens: 'Tokens', timeout_s: 'Seconds', model_profile: 'Model profile', prompt: 'Prompt', tools: 'Tools' };
export const field = (name: string) => FIELD[name] ?? words(name);
export const amount = (v: unknown) => (typeof v === 'number' ? integer(v) : v === null || v === undefined ? 'unknown' : String(v));
export const RevisionState = ({ value }: { value: RevisionStatus }) => <Status value={MARK[value]} label={STATE[value]} />;
export const VerdictMark = ({ value }: { value: Verdict }) => <Status value={value === 'blocked' ? 'block' : value} label={VERDICT[value]} />;
/** An owner report is the owner's word. Nothing was tested here. */
export const source = (e: Evaluation) => (e.kind === 'owner_report' ? 'Your own report' : 'Comparison in Lens');
/** What a setting reaches, in words. The prompt and the tools reach the chat only. */
export const reaches = (jobs: string[]) => { const rest = jobs.filter((j) => j !== 'chat').map((j) => words(j).toLowerCase()); return !rest.length ? (jobs.length ? 'Changes the chat only' : 'Reaches nothing yet') : `Changes ${[...(jobs.includes('chat') ? ['the chat'] : []), ...rest].join(', ')}`; };
export const whole = (text: string) => (/^\d+$/.test(text.trim()) ? Number(text.trim()) : undefined);

/** A write that refreshes everything Loom shows. Pass `quiet` when the form shows the error itself. */
export function useAct<I, O>(mutationFn: (input: I) => Promise<O>, options: { done?: string; after?: (out: O) => void; quiet?: boolean } = {}) {
  const client = useQueryClient();
  return useMutation({
    mutationFn,
    onSuccess: async (out) => {
      await Promise.all(['architect', 'approvals', 'notifications', 'home', 'agents'].map((key) => client.invalidateQueries({ queryKey: [key], refetchType: key === 'approvals' ? 'all' : 'active' }))); // the page of a new request must already know it
      if (options.done) toast(options.done);
      options.after?.(out);
    },
    onError: (error) => {
      if (error instanceof ApiError && error.status === 409) void client.invalidateQueries({ queryKey: ['architect'] });
      if (!options.quiet) toastError(error);
    },
  });
}
/** Which form is open. It is in the address, so that the palette and the back button work. */
export function useForm(): [string | null, (next: string | null) => void] {
  const [params, setParams] = useSearchParams();
  return [params.get('form'), (next) => setParams((old) => { const p = new URLSearchParams(old); p.delete('run_id'); if (next) p.set('form', next); else p.delete('form'); return p; }, { replace: !next })];
}

const LAST = 'atlas.loom.agent';
export function useAgent(all: Manifest[]): Manifest | undefined {
  const [params] = useSearchParams();
  const asked = params.get('agent') ?? localStorage.getItem(LAST);
  const current = all.find((m) => m.agent === asked) ?? all.find((m) => m.status === 'active' && m.runs_30d > 0) ?? all.find((m) => m.status === 'active') ?? all[0];
  const agent = current?.agent;
  useEffect(() => { if (agent) localStorage.setItem(LAST, agent); }, [agent]);
  return current;
}
/** The agent that every tab but the registry is about. Only its name is remembered. */
export function Frame({ children }: { children: (agent: Manifest) => ReactNode }) {
  return <Loaded query={useQuery(architectQ.manifests())} lines={9}>{({ items }) => <Inside all={items}>{children}</Inside>}</Loaded>;
}
function Inside({ all, children }: { all: Manifest[]; children: (agent: Manifest) => ReactNode }) {
  const [, setParams] = useSearchParams();
  const m = useAgent(all);
  if (!m) return <Empty title="No agents">The registry is empty.</Empty>;
  return (
    <div className="lm">
      <header className="lm-head">
        <select className="input" aria-label="Agent" value={m.agent} onChange={(e) => setParams({ agent: e.target.value })}>{all.map((x) => <option key={x.agent} value={x.agent}>{agentName(x.agent)}{x.status === 'planned' ? ', planned' : ''}</option>)}</select>
        <p className="muted clip">{m.active ? `Version ${m.active.number} in use` : 'No version in use'}</p>
      </header>
      <div className="lm-body" key={m.agent}>{m.status === 'planned' ? <Nothing title={`${agentName(m.agent)} is planned`}>It has no setup and no runs yet, so there is nothing to show here.</Nothing> : children(m)}</div>
    </div>
  );
}
/** An address can name a record of another agent. The record wins. */
export function Belongs({ to, shown }: { to: string; shown: string }) {
  const [, setParams] = useSearchParams();
  useEffect(() => { if (to !== shown) setParams((old) => { const p = new URLSearchParams(old); p.set('agent', to); return p; }, { replace: true }); }, [to, shown, setParams]);
  return null;
}
/** Asks before unsaved changes are lost. */
export function Leave({ dirty }: { dirty: boolean }) {
  const blocker = useBlocker(({ currentLocation: a, nextLocation: b }) => dirty && (a.pathname !== b.pathname || new URLSearchParams(a.search).get('agent') !== new URLSearchParams(b.search).get('agent')));
  useEffect(() => { if (!dirty) return; const stop = (e: BeforeUnloadEvent) => e.preventDefault(); window.addEventListener('beforeunload', stop); return () => window.removeEventListener('beforeunload', stop); }, [dirty]);
  return <Overlay open={blocker.state === 'blocked'} onClose={() => blocker.reset?.()} title="Leave without saving?"><div className="stack"><p>Your changes on this page are not saved.</p><div className="row"><Button variant="danger" onClick={() => blocker.proceed?.()}>Drop my changes</Button><Button variant="plain" onClick={() => blocker.reset?.()}>Stay here</Button></div></div></Overlay>;
}
/** Deletes a record. The page leaves it before anything is read again, so nothing asks for a record that is gone. */
export function Confirm({ title, children, label, id, run, close, leave }: { title: string; children: ReactNode; label: string; id: string; run: () => Promise<unknown>; close: () => void; leave: () => void | Promise<void> }) {
  const client = useQueryClient();
  const act = useAct(async () => {
    await run();
    await leave();
    client.setQueriesData<{ items?: { id?: string }[] }>({ queryKey: ['architect'] }, (old) => (Array.isArray(old?.items) && old.items.some((x) => x.id === id) ? { ...old, items: old.items.filter((x) => x.id !== id) } : old));
  }, { quiet: true });
  return <Overlay open onClose={close} title={title}><div className="stack">{children}<InlineError error={act.error} /><div className="row"><Button variant="danger" why={act.isPending && 'Deleting'} onClick={() => act.mutate(undefined)}>{label}</Button><Button variant="plain" onClick={close}>Keep it</Button></div></div></Overlay>;
}
export const Area = ({ label, hint, value, onChange, rows = 2 }: { label: string; hint?: ReactNode; value: string; onChange: (text: string) => void; rows?: number }) => <Field label={label} hint={hint}><textarea className="input" rows={rows} value={value} onChange={(e) => onChange(e.target.value)} /></Field>;
export const Line = ({ label, hint, value, onChange, type, bad }: { label: string; hint?: ReactNode; value: string; onChange: (text: string) => void; type?: string; bad?: boolean }) => <Field label={label} hint={hint}><input className="input" type={type} inputMode={type ? undefined : 'text'} aria-invalid={bad || undefined} value={value} onChange={(e) => onChange(e.target.value)} /></Field>;
export const Choice = <V extends string>({ label, hint, value, options, onChange }: { label: string; hint?: ReactNode; value: V; options: Record<V, string>; onChange: (v: V) => void }) => <Field label={label} hint={hint}><select className="input" value={value} onChange={(e) => onChange(e.target.value as V)}>{(Object.entries(options) as [V, string][]).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select></Field>;

/** A tab without a record. It is the page itself, so its title is the main heading. */
export const Nothing = ({ title, children, action }: { title: string; children?: ReactNode; action?: ReactNode }) => <div className="state"><h1 className="state-title">{title}</h1>{children ? <p>{children}</p> : null}{action}</div>;

/** A first visit: what this page will answer, and the step that fills it. Each step says its real state. */
export type Step = { title: string; text: ReactNode; go?: ReactNode; done?: boolean };
export const Steps = ({ title, items }: { title: string; items: Step[] }) => <section className="panel lm-path"><h2>{title}</h2><ol>{items.map((x, i) => <li key={x.title} data-done={x.done || undefined}><span className="lm-number" aria-hidden>{i + 1}</span><div className="stack tight"><h3>{x.title}</h3><p className="muted">{x.text}</p>{x.go}</div></li>)}</ol></section>;
export const Start = ({ title, children, action, steps, about }: { title: string; children: ReactNode; action: ReactNode; steps: Step[]; about: string }) => <div className="page lm-start"><div className="lm-start-lead"><h1>{title}</h1><p>{children}</p><div className="row wrap">{action}</div></div><Steps title={about} items={steps} /></div>;
/** How a change comes into use. The four steps are the same for every agent. */
export function wayOfAChange(m: Manifest, here?: 'experiments'): Step[] {
  const to = (tab: string, label: string) => <Link className="link" to={`/loom/${tab}?agent=${m.agent}`}>{label}</Link>;
  return [
    { title: 'Find a run that went wrong', text: m.runs_30d ? `${agentName(m.agent)} has ${runsIn(m)} in the last 30 days.` : `${agentName(m.agent)} has not run in the last 30 days, so nothing can be seen yet.`, go: m.runs_30d ? to('traces', 'Look at its runs') : <Link className="link" to={`/${m.agent}`}>Open {agentName(m.agent)}</Link> },
    { title: 'Write one change, and what you expect from it', text: 'Only one, so that the test can tell if it helped.', go: here ? undefined : to('experiments', 'Open Experiments') },
    { title: 'Make a draft and compare it', text: 'The draft changes nothing while you work on it. Compare it with the version in use.', go: to('versions', 'Open Versions') },
    { title: 'You decide', text: 'New runs use it only after you approve the request. You can go back at any time.' },
  ];
}

/** Permissions and budget that a switch of versions changes. Used before every switch, and after it. */
export function Changes({ permissions, budget, none = 'Permissions and budget stay the same.' }: { permissions: Revision['permission_changes']; budget: { field: string; old: unknown; new: unknown }[]; none?: string }) {
  if (!permissions.length && !budget.length) return <p className="muted">{none}</p>;
  return <ul className="lm-changes">{permissions.map((p) => <li key={p.tool} data-kind={p.kind}><span className="lm-sign" aria-hidden>{p.kind === 'added' ? '+' : '\u2212'}</span><span>{p.text}</span></li>)}{budget.map((b) => <li key={b.field}><span className="lm-sign" aria-hidden>{'\u2192'}</span><span>{field(b.field)}: {amount(b.old)} becomes {amount(b.new)}</span></li>)}</ul>;
}
export const runsIn = (m: Manifest) => (m.runs_30d ? `${plural(m.runs_30d, 'run')}, ${m.failed_30d} failed` : 'No runs');
