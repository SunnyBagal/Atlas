import { useQuery } from '@tanstack/react-query';
import { Copy } from 'lucide-react';
import { useState } from 'react';
import { Link, useNavigate } from 'react-router';
import { architect, architectQ, type Manifest, type Revision, type Verdict } from '@/api/architect';
import { q } from '@/api/endpoints';
import { approvalPage } from '@/app/names';
import { date, fromNow } from '@/ui/format';
import { Button, Field, InlineError, Loaded, Overlay, toast, toastError } from '@/ui/kit';
import { Area, Changes, reaches, useAct, VERDICT, VerdictMark } from './shared';

/** Link what is known about this version: a comparison from Lens, or the owner's own report. */
export function Evaluate({ r, active, close }: { r: Revision; active: Revision | undefined; close: () => void }) {
  const [kind, setKind] = useState<'comparison' | 'report'>('comparison');
  return (
    <Overlay open onClose={close} title={`Evaluation of version ${r.number}`} kind="center wide">
      <div className="stack loose">
        <div className="row" role="group" aria-label="Kind of evaluation"><Button variant="plain" aria-pressed={kind === 'comparison'} onClick={() => setKind('comparison')}>Comparison in Lens</Button><Button variant="plain" aria-pressed={kind === 'report'} onClick={() => setKind('report')}>Your own report</Button></div>
        {kind === 'comparison' ? <Comparisons r={r} active={active} close={close} /> : <Report r={r} close={close} />}
      </div>
    </Overlay>
  );
}
function Comparisons({ r, active, close }: { r: Revision; active: Revision | undefined; close: () => void }) {
  const link = useAct((comparison_id: string) => architect.evaluate(r.id, { comparison_id }), { done: 'Evaluation linked', quiet: true, after: close });
  return (
    <>
      <Loaded query={useQuery(architectQ.candidates(r.id))} lines={3}>{({ items }) => {
        const fit = items.filter((c) => c.covers_revision); const other = items.length - fit.length;
        return <section className="stack"><h3>{fit.length ? 'Comparisons of this version' : 'No comparison of this version yet'}</h3>
          {fit.length ? <ul className="list">{fit.map((c) => <li key={c.comparison_id} className="lm-candidate"><div className="grow"><p>{c.title}</p><p className="muted">{date(c.created_at)}</p></div><VerdictMark value={c.verdict} /><Button small aria-label={`Link ${c.title}`} why={link.isPending && 'Linking'} onClick={() => link.mutate(c.comparison_id)}>Link</Button></li>)}</ul> : null}
          <p className="muted">{other ? `${other} other ${other === 1 ? 'comparison does' : 'comparisons do'} not name this exact version against the version in use, so ${other === 1 ? 'it cannot' : 'they cannot'} be linked. ` : ''}An edit of the draft needs a new comparison.</p></section>;
      }}</Loaded>
      <InlineError error={link.error} />
      <section className="stack"><h3>Compare it in Lens</h3><p className="muted">Start a run in Lens and paste these settings, A for the version in use and B for this one. They tell Atlas which versions were compared.</p>
        <div className="lm-pair">{active ? <Config side="A" name={`Version ${active.number}, in use`} sha={active.sha256} /> : null}<Config side="B" name={`Version ${r.number}`} sha={r.sha256} /></div><div><Link className="btn" to="/lens/runs">Open Lens</Link></div></section>
    </>
  );
}
function Config({ side, name, sha }: { side: 'A' | 'B'; name: string; sha: string }) {
  const text = JSON.stringify({ revision_sha256: sha });
  return <div className="lm-config"><div className="row spread"><strong>{side}: {name}</strong><Button small aria-label={`Copy the settings for ${side}`} onClick={() => void navigator.clipboard.writeText(text).then(() => toast(`Settings for ${side} copied`), toastError)}><Copy />Copy</Button></div><code className="wrap-any">{text}</code></div>;
}
const SAYS: Record<Verdict, string> = { pass: 'It is better, or at least as good', inconclusive: 'It does not settle it', blocked: 'It must not be used' };
function Report({ r, close }: { r: Revision; close: () => void }) {
  const [report, setReport] = useState(''); const [verdict, setVerdict] = useState<Verdict | ''>('');
  const link = useAct(() => architect.evaluate(r.id, { report_artifact_id: report, verdict: verdict as Verdict }), { done: 'Report linked', quiet: true, after: close });
  return (
    <form className="stack" onSubmit={(e) => { e.preventDefault(); if (report && verdict && !link.isPending) link.mutate(undefined); }}>
      <p className="muted">Atlas did not test anything here. The version and the request will say "your own report".</p>
      <Loaded query={useQuery(q.artifacts())} lines={2}>{({ items }) => (items.length ? <Field label="Report"><select className="input" value={report} onChange={(e) => setReport(e.target.value)}><option value="">Choose a saved text</option>{items.map((a) => <option key={a.id} value={a.id}>{a.title}, {fromNow(a.created_at)}</option>)}</select></Field> : <p>No report is saved yet. Reports come from Lens and from work you save.</p>)}</Loaded>
      <fieldset className="stack tight"><legend>What your report shows</legend>{(Object.keys(SAYS) as Verdict[]).map((v) => <label key={v} className="check"><input type="radio" name="verdict" checked={verdict === v} onChange={() => setVerdict(v)} />{VERDICT[v]}: {SAYS[v].charAt(0).toLowerCase() + SAYS[v].slice(1)}</label>)}</fieldset>
      <InlineError error={link.error} /><div><Button variant="primary" type="submit" why={!report ? 'Choose a report first' : !verdict ? 'Say what it shows' : link.isPending && 'Linking'}>Link my report</Button></div>
    </form>
  );
}

export function Request({ m, r, close }: { m: Manifest; r: Revision; close: () => void }) {
  const navigate = useNavigate();
  const [reason, setReason] = useState('');
  const e = r.evaluation; const needs = !e || e.verdict === 'inconclusive';
  const diff = useQuery({ ...architectQ.diff(m.active?.revision_id ?? '', r.id), enabled: Boolean(m.active) });
  const ask = useAct(() => architect.requestPromotion(r.id, needs ? reason.trim() : undefined), { quiet: true, done: 'Request made. It waits under Approvals.', after: (made) => void navigate(approvalPage(made.id)) });
  const d = diff.data; const prompt = d?.prompt.some((p) => p.kind !== 'same');
  const why = needs && !reason.trim() ? 'Write the reason first' : ask.isPending && 'Asking';
  return (
    <Overlay open onClose={close} title={`Use version ${r.number}?`}>
      <form className="stack" onSubmit={(x) => { x.preventDefault(); if (!why) ask.mutate(undefined); }}>
        <p>New runs will use version {r.number} instead of version {m.active?.number ?? 'unknown'} once you approve the request. Runs that have started keep their version.</p>
        {d ? <section className="stack tight"><h3>What changes</h3>{prompt ? <p>The prompt. {reaches(m.applies_to.prompt)}.</p> : null}{d.settings.map((c) => <p key={c.field}>The model profile. {reaches(m.applies_to.model_profile)}.</p>)}<Changes permissions={d.permission_changes} budget={d.budget_change} /></section> : <InlineError error={diff.error} />}
        {needs ? <><p className="note warn-edge">{e ? 'The evaluation did not settle it.' : 'No evaluation is linked.'} The request says so in its first line.</p><Area label="Why use it anyway" value={reason} onChange={setReason} /></> : <p className="row wrap"><VerdictMark value={e.verdict} /><span>{e.kind === 'owner_report' ? 'by your own report' : 'in Lens'}: {e.title}</span></p>}
        <InlineError error={ask.error} /><div className="row"><Button variant="primary" type="submit" why={why}>Make the request</Button><Button variant="plain" onClick={close}>Not now</Button></div>
      </form>
    </Overlay>
  );
}
