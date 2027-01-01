import { useQuery } from '@tanstack/react-query';
import { useEffect, useRef } from 'react';
import { Link, useSearchParams } from 'react-router';
import { architectQ, type Manifest } from '@/api/architect';
import { agentName } from '@/app/agents';
import { integer, plural, words } from '@/ui/format';
import { Loaded } from '@/ui/kit';
import { Status } from '@/ui/status';
import { amount, reaches, runsIn, useAgent } from './shared';

export default function Registry() {
  return <Loaded query={useQuery(architectQ.manifests())} lines={9}>{({ items }) => <Split all={items} />}</Loaded>;
}
function Split({ all }: { all: Manifest[] }) {
  const [, setParams] = useSearchParams();
  const m = useAgent(all);
  const list = useRef<HTMLElement>(null);
  // The list is short on a phone, so the chosen agent may be out of sight.
  useEffect(() => { list.current?.querySelector('[aria-current="true"]')?.scrollIntoView({ block: 'nearest' }); }, []);
  return (
    <div className="split">
      <nav ref={list} aria-label="Agents">{all.map((x) => <button key={x.agent} type="button" className="pick" aria-current={x.agent === m?.agent} onClick={() => setParams({ agent: x.agent })}>
        <span className="row spread"><strong>{agentName(x.agent)}</strong><span className="muted">{x.active ? `Version ${x.active.number}` : x.status === 'planned' ? 'Planned' : 'No version'}</span></span><span className="muted">{runsIn(x)}</span></button>)}</nav>
      {m ? <Detail key={m.agent} m={m} /> : null}
    </div>
  );
}
const GAP: Record<string, { tab: string; label: string }> = { no_evaluation: { tab: 'versions', label: 'Open the version' }, prompt_changed: { tab: 'versions', label: 'Open the versions' }, no_spans: { tab: 'traces', label: 'Open the runs' } };
function Detail({ m }: { m: Manifest }) {
  const to = (tab: string) => `/loom/${tab}?agent=${m.agent}`;
  const real = m.runs_30d - m.mock_30d;
  return (
    // oxlint-disable-next-line jsx-a11y/no-noninteractive-tabindex
    <article className="page lm-manifest" tabIndex={m.active ? undefined : 0}>
      <div className="page-head"><div><h1>{agentName(m.agent)}, {m.title.toLowerCase()}</h1><p>{m.purpose}</p></div>
        {m.active ? <div className="row wrap"><Link className="btn" to={to('workflow')}>Its path</Link><Link className="btn" to={to('traces')}>Its runs</Link><Link className="btn primary" to={to('versions')}>Its versions</Link></div> : <Status value="not_run" label={m.status === 'planned' ? 'Planned' : 'No version in use'} />}</div>
      {m.gaps.length ? <section aria-label="Gaps"><ul className="lm-gaps">{m.gaps.map((g) => { const go = GAP[g.kind]; return <li key={`${g.kind} ${g.text}`}><Status value="inconclusive" label={g.text} />{go ? <Link className="link" to={to(go.tab)}>{go.label}</Link> : null}</li>; })}</ul></section> : null}
      {m.active ? null : <p className="note">{m.status === 'planned' ? 'This agent is planned. It has no setup yet, and it cannot run.' : 'No version is in use, so there is no setup to show.'}</p>}
      <section className="stack"><h2>Last 30 days</h2>
        {m.runs_30d ? <><dl className="lm-figures"><div><dt>Runs</dt><dd>{integer(m.runs_30d)}</dd></div><div><dt>Failed</dt><dd className={m.failed_30d ? 'bad' : ''}>{integer(m.failed_30d)}</dd></div><div><dt>Ended well, but a model step failed</dt><dd className={m.failed_steps_30d ? 'warn' : ''}>{integer(m.failed_steps_30d)}</dd></div><div><dt>With the mock model</dt><dd>{integer(m.mock_30d)}</dd></div></dl>
          {m.mock_30d ? <p className="muted">{real ? `${plural(real, 'run')} used a real model.` : 'No run used a real model, so these counts say nothing about its quality.'}</p> : null}</> : <p className="muted">It did not run, so nothing is known about how well it works.</p>}</section>
      <div className="lm-manifest-cols"><div className="lm-manifest-main">{m.active ? <section className="stack"><h2>Setup in use</h2>
        <div className="table-wrap"><table className="table lm-setup"><thead><tr><th scope="col">Setting</th><th scope="col">Now</th><th scope="col">Where it counts</th></tr></thead><tbody>
          <tr><th scope="row">Prompt</th><td>{m.prompt_version === null ? 'unknown' : `From file version ${m.prompt_version}`}</td><td>{reaches(m.applies_to.prompt)}</td></tr>
          <tr><th scope="row">Tools</th><td>{m.tools.length ? `${m.tools.filter((t) => t.enabled).length} of ${m.tools.length} in use` : 'None'}</td><td>{reaches(m.applies_to.tools)}</td></tr>
          <tr><th scope="row">Model profile</th><td>{words(m.model_profile)}</td><td>{reaches(m.applies_to.model_profile)}</td></tr>
          <tr><th scope="row">Budget of a run</th><td>{plural(m.budget.max_calls, 'model call')}, {amount(m.budget.max_tokens)} tokens, {amount(m.budget.timeout_s)} s{m.effective_max_calls < m.budget.max_calls ? <span className="lm-under warn">Your settings allow {plural(m.effective_max_calls, 'call')}, and the lower number wins</span> : null}</td><td>{reaches(m.applies_to.budget)}</td></tr>
        </tbody></table></div></section> : null}
      <section className="stack"><h2>Tools in the code</h2>{m.tools.length ? <ul className="lm-tools">{m.tools.map((t) => <li key={t.name}><div className="grow"><code>{t.name}</code><p className="muted">{t.description}</p></div><span className="muted">{t.access === 'write' ? 'Writes' : 'Reads'}{t.requires_approval ? ', asks you first' : ''}</span><Status value={t.enabled ? 'done' : 'not_run'} label={t.enabled ? 'In use' : 'Switched off'} /></li>)}</ul> : <p className="muted">The code registers no tools.</p>}</section></div>
      <div className="lm-three">
        <section><h2>Jobs</h2><Names items={m.jobs.map(words)} none="Only the chat" /></section>
        <section><h2>Reads from the open page</h2><Names items={m.contexts.map(words)} none="Nothing" /></section>
        <section><h2>Offers to send to</h2><Names items={m.sends_to.map(agentName)} none="Nobody" />{m.sends_to.length ? <p className="muted">You can share with any agent, and each share needs your approval.</p> : null}</section>
      </div></div>
    </article>
  );
}
const Names = ({ items, none }: { items: string[]; none: string }) => (items.length ? <ul>{items.map((x) => <li key={x}>{x}</li>)}</ul> : <p className="muted">{none}</p>);
