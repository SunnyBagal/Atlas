import { useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import { Link, useSearchParams } from 'react-router';
import { architect, architectQ, type Manifest, type Release, type Revision } from '@/api/architect';
import { useParam } from '@/app/hooks';
import { approvalPage } from '@/app/names';
import { dateTime, fromNow, plural } from '@/ui/format';
import { Button, InlineError, Loaded, Loading, Overlay } from '@/ui/kit';
import { Area, Changes, Frame, reaches, RevisionState, source, Steps, useAct, useForm, VerdictMark, wayOfAChange } from './shared';

export default function Releases() { return <Frame>{(m) => <Page m={m} />}</Frame>; }
function Page({ m }: { m: Manifest }) {
  const [form, setForm] = useForm();
  const [params, setParams] = useSearchParams();
  const [, setTo] = useParam('to');
  const to = params.get('to');
  const releases = useQuery(architectQ.releases(m.agent));
  const revisions = useQuery(architectQ.revisions(m.agent));
  const waiting = revisions.data?.items.filter((r) => r.status === 'draft' || r.status === 'evaluated' || r.status === 'awaiting_approval');
  const back = releases.data?.can_roll_back_to.filter((r) => r.agent === m.agent) ?? [];
  const choice = back.find((r) => r.revision_id === to) ?? back[0];
  const close = () => setParams({ agent: m.agent }, { replace: true });
  return (
    <div className="page lm-releases">
      <div className="page-head"><div><h1>{m.active ? `Version ${m.active.number} is in use` : 'No version is in use'}</h1><p>{releases.data && !releases.data.items.length ? 'It still runs with the setup from the code. ' : ''}A switch counts for new runs at once. Runs that have started keep their version.</p></div>
        <Button why={releases.isPending ? 'Loading' : !back.length && 'No earlier version was in use'} onClick={() => setForm('back')}>Go back to an earlier version</Button></div>
      <div className="lm-release-cols"><section className="stack"><h2>Next</h2>{revisions.error ? <InlineError error={revisions.error} /> : !waiting ? <Loading lines={2} /> : waiting.length ? <ul className="lm-waiting">{waiting.map((r) => <Next key={r.id} r={r} m={m} />)}</ul> : <p className="muted">No other version is prepared. <Link className="link" to={`/loom/versions?agent=${m.agent}`}>Make a draft under Versions</Link></p>}</section>
      {releases.data && !releases.data.items.length ? <Steps title="How a new version comes into use" items={wayOfAChange(m)} /> : <section className="stack"><h2>Earlier switches</h2><Loaded query={releases}>{({ items }) => <ol className="lm-timeline">{items.map((x) => <Row key={x.id} x={x} />)}</ol>}</Loaded></section>}</div>
      {form === 'back' && choice && m.active ? <Back m={m} active={m.active} options={back} to={choice.revision_id} choose={setTo} close={close} /> : null}
    </div>
  );
}
function Next({ r, m }: { r: Revision; m: Manifest }) {
  return <li><div className="grow"><p><Link className="link" to={`/loom/versions/${r.id}?agent=${m.agent}`}>Version {r.number}</Link> <span className="muted">{r.note}</span></p>{r.status === 'awaiting_approval' ? <Link className="link" to={approvalPage(r.approval_id)}>Decide about the request</Link> : r.blockers.length ? <p className="muted">Not ready: {r.blockers.map((b) => b.text).join(' ')}</p> : <p className="good">Ready for a request</p>}</div><RevisionState value={r.status} /></li>;
}
function Row({ x }: { x: Release }) {
  return (
    <li><time className="muted" dateTime={x.at} title={dateTime(x.at)}>{fromNow(x.at)}</time>
      <div className="stack tight"><h3>{x.kind === 'rollback' ? 'Back to' : 'Switched to'} <Link className="link" to={`/loom/versions/${x.to.revision_id}?agent=${x.agent}`}>version {x.to.number}</Link>{x.from ? ` from version ${x.from.number}` : ''}</h3>{x.reason ? <p>{x.reason}</p> : null}
        <Changes permissions={x.permission_changes} budget={x.budget_change} />
        <p className="row wrap">{x.evaluation ? <><VerdictMark value={x.evaluation.verdict} /><span className="muted">{source(x.evaluation)}: {x.evaluation.title}</span></> : x.kind === 'rollback' ? null : <span className="warn">Used without an evaluation</span>}</p>{x.running_on_old ? <p className="muted">{plural(x.running_on_old, 'run')} still on the old version</p> : null}</div></li>
  );
}
function Back({ m, active, options, to, choose, close }: { m: Manifest; active: NonNullable<Manifest['active']>; options: { revision_id: string; number: number }[]; to: string; choose: (id: string) => void; close: () => void }) {
  const [reason, setReason] = useState('');
  const [from] = useState(active);
  const diff = useQuery(architectQ.diff(from.revision_id, to));
  const go = useAct(() => architect.rollback(m.agent, { to_revision_id: to, expected_active_id: from.revision_id, reason: reason.trim() }), { quiet: true, done: 'The earlier version is in use', after: close });
  const why = !diff.data ? 'The changes are still loading' : !reason.trim() ? 'Write the reason first' : go.isPending && 'Switching';
  return (
    <Overlay open onClose={close} title="Go back to an earlier version">
      <form className="stack" onSubmit={(e) => { e.preventDefault(); if (!why) go.mutate(undefined); }}>
        <label className="field"><span>Version</span><select className="input" value={to} onChange={(e) => choose(e.target.value)}>{options.map((o) => <option key={o.revision_id} value={o.revision_id}>Version {o.number}</option>)}</select></label>
        <section className="stack tight" aria-live="polite"><h3>What comes back</h3>{diff.data ? <><Changes permissions={diff.data.permission_changes} budget={diff.data.budget_change} />{diff.data.prompt.some((p) => p.kind !== 'same') ? <p>The earlier prompt. {reaches(m.applies_to.prompt)}.</p> : null}{diff.data.settings.map((c) => <p key={c.field}>Model profile: {String(c.old)} becomes {String(c.new)}</p>)}</> : diff.error ? <InlineError error={diff.error} /> : <Loading lines={2} />}</section>
        <p className="muted">It was approved before, so it needs no new request.</p>
        <Area label="Reason" value={reason} onChange={setReason} /><InlineError error={go.error} />
        <div className="row"><Button variant="primary" type="submit" why={why}>Use the earlier version</Button><Button variant="plain" onClick={close}>Keep version {from.number}</Button></div>
      </form>
    </Overlay>
  );
}
