import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { Link } from 'react-router';
import { agentName } from '@/app/agents';
import { useParam } from '@/app/hooks';
import { api, q } from '@/api/endpoints';
import { approvalPage } from '@/app/names';
import type { Artifact, Handoff } from '@/api/types';
import { date } from '@/ui/format';
import { FirstVisit } from '@/ui/first-visit';
import { Button, Field, InlineError, Loaded, Overlay, toast } from '@/ui/kit';
import { Status } from '@/ui/status';
import { attemptSummary, FirstStep } from './shared';

export default function Projects() {
  const artifacts = useQuery(q.artifacts({ agent: 'forge' }));
  const handoffs = useQuery(q.handoffs({ from: 'forge' }));
  const evidence = useQuery(q.evidence());
  const skills = useQuery(q.skills());
  const [, open] = useParam('artifact');
  const [saving, setSaving] = useState<string | null>(null);
  const [sharing, setSharing] = useState<Artifact | null>(null);
  const passes = (evidence.data?.rows ?? []).flatMap((r) => r.items.map((i) => ({ ...i, skill: skills.data?.skills.find((s) => s.id === r.skill_id)?.title ?? '' }))).toSorted((a, b) => b.at.localeCompare(a.at));
  if (artifacts.data && !artifacts.data.items.length && evidence.data && !passes.length) {
    return <FirstVisit title="Turn practice into work you can show" action={<FirstStep label="Open Code Lab" />}
      steps={[{ title: 'Submit an exercise', text: 'The attempt keeps its code, its tests and any help you used.' }, { title: 'Save it as work', text: 'Give it a title, and say in your own words what it shows.' }, { title: 'Share it if you want', text: 'Vector can use it as career evidence, Signal as a source. You approve the exact content first.' }]}
      example={<div className="stack"><strong className="ex-title">Centre the columns, unaided pass</strong><p className="muted">4 of 4 tests, no hints</p><p>I can say which dimension a mean removes, and why a square batch hides the mistake.</p><p className="ex-foot"><span>Private to Forge</span><span className="muted">until you approve a request</span></p></div>}>
      An attempt with its tests says more than a line in a résumé. Here you give it a title and decide who may see it.
    </FirstVisit>;
  }
  return (
    <div className="page projects">
      <div className="page-head"><div><h1>Projects</h1><p>Turn an attempt into a piece of work you can show. Nothing leaves Forge until you approve the exact content.</p></div></div>
      <div className="projects-two">
      <section className="stack"><h2>Your work</h2>
      <Loaded query={artifacts}>{({ items }) => (items.length ? (
        <ul className="works">{items.map((a) => <li key={a.id} className="work panel"><div className="grow"><button type="button" onClick={() => open(a.id)}><strong>{a.title}</strong></button><p className="muted">Saved {date(a.created_at)}{a.is_demo ? ', synthetic data' : ''}</p></div><div className="work-foot"><ShareState handoffs={handoffs.data?.items.filter((h) => h.artifact_ids.includes(a.id)) ?? []} /><Button small onClick={() => setSharing(a)}>Share</Button></div></li>)}</ul>
      ) : <p className="note">Nothing saved yet. Choose an attempt and give it a title.</p>)}</Loaded></section>
      <section className="stack"><h2>Attempts you can save</h2>
        <Loaded query={evidence} lines={3}>{() => (passes.length ? <ul className="list">{passes.map((p) => <li key={p.attempt_id} className="line-link"><span>{attemptSummary(p)}<span className="muted" style={{ display: 'block' }}>{p.skill ? `${p.skill}, ` : ''}{date(p.at)}</span></span><Button small onClick={() => setSaving(p.attempt_id)}>Save as work</Button></li>)}</ul> : <p className="muted">Submit an exercise in <Link className="link" to="/forge/lab">Code Lab</Link> first.</p>)}</Loaded>
        <p className="muted">Larger project briefs with acceptance tests are not in this version.</p>
      </section>
      </div>
      <Overlay title="Save as work" open={Boolean(saving)} onClose={() => setSaving(null)}>{saving ? <SaveForm attemptId={saving} done={() => setSaving(null)} /> : null}</Overlay>
      <Overlay title={`Share "${sharing?.title ?? ''}"`} open={Boolean(sharing)} onClose={() => setSharing(null)}>{sharing ? <ShareForm artifact={sharing} done={() => setSharing(null)} /> : null}</Overlay>
    </div>
  );
}
function ShareState({ handoffs }: { handoffs: Handoff[] }) {
  if (!handoffs.length) return <span className="muted">Private to Forge</span>;
  return <span className="stack tight">{handoffs.map((h) => (h.status === 'needs_approval' ? <Link key={h.id} to={approvalPage(h.approval_id)} className="link"><Status value={h.status} label={`${agentName(h.to)}: needs your approval`} /></Link> : <Status key={h.id} value={h.status} label={`${agentName(h.to)}: ${h.status}`} />))}</span>;
}
function SaveForm({ attemptId, done }: { attemptId: string; done: () => void }) {
  const client = useQueryClient();
  const [title, setTitle] = useState('');
  const [note, setNote] = useState('');
  const save = useMutation({ mutationFn: () => api.saveWork({ attempt_id: attemptId, title, note }), onSuccess: () => { toast('Saved'); void client.invalidateQueries({ queryKey: ['artifacts'] }); done(); } });
  return <form className="stack" onSubmit={(e) => { e.preventDefault(); if (title.trim()) save.mutate(); }}><Field label="Title"><input className="input" value={title} onChange={(e) => setTitle(e.target.value)} /></Field><Field label="What it shows" hint="In your own words. The code and test results are attached."><textarea className="input" rows={4} value={note} onChange={(e) => setNote(e.target.value)} /></Field><InlineError error={save.error} /><div><Button type="submit" variant="primary" why={title.trim() ? save.isPending && 'Saving' : 'Give it a title first'}>Save work</Button></div></form>;
}
function ShareForm({ artifact, done }: { artifact: Artifact; done: () => void }) {
  const client = useQueryClient();
  const [to, setTo] = useState<'vector' | 'signal'>('vector');
  const [note, setNote] = useState('');
  const share = useMutation({ mutationFn: () => api.shareWork(artifact.id, to, note), onSuccess: () => { for (const key of ['handoffs', 'approvals', 'notifications', 'home']) void client.invalidateQueries({ queryKey: [key] }); toast('Waiting in Approvals. Nothing is shared yet.'); done(); } });
  return <form className="stack" onSubmit={(e) => { e.preventDefault(); share.mutate(); }}><Field label="Agent"><select className="input" value={to} onChange={(e) => setTo(e.target.value as 'vector')}><option value="vector">Vector, as career evidence</option><option value="signal">Signal, as source for a draft</option></select></Field><Field label="Note for the agent"><textarea className="input" rows={3} value={note} onChange={(e) => setNote(e.target.value)} /></Field><p className="muted">This creates a request. You then approve or reject the exact content in Approvals.</p><InlineError error={share.error} /><div><Button type="submit" variant="primary" why={share.isPending && 'Sending'}>Request approval</Button></div></form>;
}
