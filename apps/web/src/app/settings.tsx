import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { type ReactNode, useState } from 'react';
import { Link } from 'react-router';
import { api, q } from '@/api/endpoints';
import type { ModelProfile, Preferences, Provider } from '@/api/types';
import { useAnswering } from '@/app/answering';
import { fromNow, plural, words } from '@/ui/format';
import { Button, Field, InlineError, Loaded, Overlay, toast, toastError } from '@/ui/kit';
import { Status } from '@/ui/status';
import './pages.css';

const sections = [['appearance', 'Appearance'], ['providers', 'Model providers'], ['models', 'Model profiles'], ['privacy', 'Privacy and limits'], ['experiments', 'Experiments'], ['system', 'System'], ['session', 'Session']] as const;
export function Settings() {
  const answering = useAnswering();
  const client = useQueryClient();
  const preferences = useQuery(q.preferences());
  const save = useMutation({
    mutationFn: (patch: Partial<Preferences>) => api.savePreferences({ ...patch, version: preferences.data!.version }),
    onSuccess: (next) => { client.setQueryData(q.preferences().queryKey, next); toast('Saved'); },
    onError: (error) => { toastError(error); void client.invalidateQueries({ queryKey: ['preferences'] }); },
  });
  return (
    <div className="settings">
      <nav aria-label="Settings sections">{sections.map(([id, label]) => <a key={id} href={`#${id}`}>{label}</a>)}</nav>
      <div className="sections">
        <div className="stack"><h1>Settings</h1>{answering ? <p className={`set-now ${answering.test ? 'warn' : ''}`}>{answering.text}</p> : null}</div>
        <Loaded query={preferences}>{(p) => <>
          <section id="appearance"><h2>Appearance</h2><Row title="Theme"><select className="input" aria-label="Theme" value={p.theme} onChange={(e) => save.mutate({ theme: e.target.value as Preferences['theme'] })}><option value="dark">Dark</option><option value="light">Light</option><option value="system">Match the system</option></select></Row></section>
          <Providers />
          <Profiles />
          <section id="privacy"><h2>Privacy and limits</h2><Limits key={p.version} preferences={p} save={save.mutate} /><Row title="Memory" text="Read, correct or delete what agents may use."><Link className="btn" to="/memory">Open memory</Link></Row></section>
          <section id="experiments"><h2>Experiments</h2><Row title="Blood scorer for Lens" text="Scores saved outputs with the experimental Blood program. If it fails, Python scores them and the comparison says so."><label className="check"><input type="checkbox" checked={p.blood_flags.lens} onChange={(e) => save.mutate({ blood_flags: { ...p.blood_flags, lens: e.target.checked } })} />Use Blood</label></Row></section>
        </>}</Loaded>
        <System />
        <SignOut />
      </div>
    </div>
  );
}
const Row = ({ title, text, children }: { title: string; text?: ReactNode; children: ReactNode }) => <div className="setting"><div><h3>{title}</h3>{text ? <p>{text}</p> : null}</div>{children}</div>;

function Limits({ preferences: p, save }: { preferences: Preferences; save: (patch: Partial<Preferences>) => void }) {
  const [form, setForm] = useState({ time_zone: p.time_zone, retention_days: p.retention_days, daily_token_budget: p.daily_token_budget, max_calls_per_run: p.max_calls_per_run });
  const changed = Object.entries(form).some(([k, v]) => p[k as keyof typeof form] !== v);
  const number = (key: 'retention_days' | 'daily_token_budget' | 'max_calls_per_run', label: string) => <input className="input" type="number" min={1} required aria-label={label} value={Number.isNaN(form[key]) ? '' : form[key]} onChange={(e) => setForm({ ...form, [key]: e.target.valueAsNumber })} />;
  return (
    <form onSubmit={(e) => { e.preventDefault(); if (changed) save(form); }}>
      <Row title="Keep conversations for" text="Days. Older messages are no longer shown or used. They are not deleted.">{number('retention_days', 'Days to keep conversations')}</Row>
      <Row title="Daily token budget" text="New runs stop when it is used up.">{number('daily_token_budget', 'Daily token budget')}</Row>
      <Row title="Model calls per run" text="The most a single run may make.">{number('max_calls_per_run', 'Model calls per run')}</Row>
      <Row title="Time zone"><input className="input" aria-label="Time zone" value={form.time_zone} onChange={(e) => setForm({ ...form, time_zone: e.target.value })} /></Row>
      <Button type="submit" variant="primary" why={changed ? null : 'Nothing has changed'}>Save limits</Button>
    </form>
  );
}
function Providers() {
  const client = useQueryClient();
  const providers = useQuery(q.providers());
  const [asking, setAsking] = useState<Provider | null>(null);
  const toggle = useMutation({ mutationFn: (p: Provider) => api.enableProvider(p.id, !p.enabled), onSuccess: () => { setAsking(null); void client.invalidateQueries({ queryKey: ['providers'] }); }, onError: toastError });
  return (
    <section id="providers"><h2>Model providers</h2><p className="muted">Where your text goes when an agent runs. Keys are read from the server environment and never shown here.</p>
      <Loaded query={providers}>{({ items }) => <ul className="list">{items.map((p) => (
        <li key={p.id} className="setting"><div><h3>{p.label}</h3><p>{p.location === 'local' ? 'Stays on this computer' : 'Leaves this computer'}: <code className="wrap-any">{p.destination}</code></p><p>{p.reason ?? (p.reachable === null ? 'Not checked' : p.reachable ? `Answering, ${plural(p.models.length, 'model')}` : 'Not answering')}</p></div>
          <Button why={p.configured || p.enabled ? toggle.isPending && 'Saving' : (p.reason ?? 'Not configured on the server')} onClick={() => (p.location === 'hosted' && !p.enabled ? setAsking(p) : toggle.mutate(p))}>{p.enabled ? 'Turn off' : 'Turn on'}</Button></li>))}</ul>}</Loaded>
      <Overlay title={`Turn on ${asking?.label ?? ''}?`} open={Boolean(asking)} onClose={() => setAsking(null)}><div className="stack"><p>Messages, page context and tool results for runs on this provider will be sent to <code className="wrap-any">{asking?.destination}</code>. It may charge for them.</p><div className="row"><Button variant="primary" onClick={() => asking && toggle.mutate(asking)}>Turn on</Button><Button variant="plain" onClick={() => setAsking(null)}>Keep off</Button></div></div></Overlay>
    </section>
  );
}
function Profiles() {
  const client = useQueryClient();
  const profiles = useQuery(q.modelProfiles());
  const providers = useQuery(q.providers());
  const [editing, setEditing] = useState<ModelProfile | null>(null);
  const save = useMutation({ mutationFn: api.saveProfile, onSuccess: () => { setEditing(null); toast('Saved'); void client.invalidateQueries({ queryKey: ['model-profiles'] }); void client.invalidateQueries({ queryKey: ['health'] }); } });
  const usable = providers.data?.items.filter((p) => p.enabled) ?? [];
  const models = usable.find((p) => p.id === editing?.provider)?.models.filter((m) => m.kind === (editing?.profile === 'embedding' ? 'embedding' : 'chat')) ?? [];
  return (
    <section id="models"><h2>Model profiles</h2><p className="muted">Agents ask for a profile, never for a particular model.</p>
      <Loaded query={profiles}>{({ items }) => <div className="table-wrap"><table className="table"><thead><tr><th>Profile</th><th>Model</th><th className="num">Temperature</th><th className="num">Token limit</th><th><span className="sr">Edit</span></th></tr></thead><tbody>{items.map((p) => <tr key={p.profile}><td>{words(p.profile)}</td><td>{p.unconfigured ? <Status value="unverified" label="No model chosen" /> : <><code>{p.model}</code> <span className="muted">{p.provider}</span></>}</td><td className="num">{p.temperature ?? 'default'}</td><td className="num">{p.max_tokens?.toLocaleString() ?? 'default'}</td><td className="num"><Button small aria-label={`Edit ${p.profile}`} onClick={() => { save.reset(); setEditing(p); }}>Edit</Button></td></tr>)}</tbody></table></div>}</Loaded>
      <Overlay title={`${words(editing?.profile ?? '')} profile`} open={Boolean(editing)} onClose={() => setEditing(null)}>{editing ? (
        <form className="stack" onSubmit={(e) => { e.preventDefault(); save.mutate(editing); }}>
          <Field label="Provider" hint="Only providers that are turned on"><select className="input" value={editing.provider} onChange={(e) => setEditing({ ...editing, provider: e.target.value, model: '' })}>{usable.some((p) => p.id === editing.provider) ? null : <option value={editing.provider}>{editing.provider}{providers.data ? ' (off)' : ''}</option>}{usable.map((p) => <option key={p.id} value={p.id}>{p.label}</option>)}</select></Field>
          <Field label="Model"><input className="input" list="models" required value={editing.model} onChange={(e) => setEditing({ ...editing, model: e.target.value })} /></Field><datalist id="models">{models.map((m) => <option key={m.id} value={m.id}>{m.id}</option>)}</datalist>
          <Field label="Temperature" hint="Empty uses the model's default"><input className="input" type="number" step="0.1" min={0} max={2} value={editing.temperature ?? ''} onChange={(e) => setEditing({ ...editing, temperature: e.target.value === '' ? null : Number(e.target.value) })} /></Field>
          <Field label="Token limit" hint="Empty uses the model's default"><input className="input" type="number" min={1} value={editing.max_tokens ?? ''} onChange={(e) => setEditing({ ...editing, max_tokens: e.target.value === '' ? null : Number(e.target.value) })} /></Field>
          <InlineError error={save.error} /><div><Button type="submit" variant="primary">Save profile</Button></div>
        </form>) : null}</Overlay>
    </section>
  );
}
function System() {
  const health = useQuery(q.health());
  return <section id="system"><h2>System</h2><Loaded query={health} lines={2}>{(h) => <dl className="kv" style={{ marginTop: 10 }}>
    <dt>Database</dt><dd><Status value={h.db ? 'passed' : 'failed'} label={h.db ? 'Connected' : 'Not reachable'} /></dd>
    <dt>Worker</dt><dd><Status value={h.worker.alive ? 'passed' : 'failed'} label={h.worker.alive ? `Alive, seen ${fromNow(h.worker.last_heartbeat)}` : 'Not running'} /></dd>
    <dt>Code sandbox</dt><dd><Status value={h.sandbox.available ? 'passed' : 'unverified'} label={h.sandbox.available ? 'Available' : `Not available: ${h.sandbox.reason ?? 'no reason given'}`} /></dd>
    <dt>Models</dt><dd><Status value={h.models.status === 'ok' ? 'passed' : 'unverified'} label={h.models.detail} /></dd>
    <dt>Version</dt><dd>{h.version}</dd></dl>}</Loaded></section>;
}
function SignOut() {
  const out = useMutation({ mutationFn: api.signOut, onSuccess: () => location.assign('/'), onError: toastError });
  return <section id="session"><h2>Session</h2><Row title="Sign out of this browser" text="To come back, open the sign-in address that scripts/dev.sh prints."><Button onClick={() => out.mutate()}>Sign out</Button></Row></section>;
}
