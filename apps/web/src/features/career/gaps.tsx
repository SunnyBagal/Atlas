import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { useNavigate } from 'react-router';
import { career, cq, type Gap } from '@/api/career';
import { approvalPage } from '@/app/names';
import { plural } from '@/ui/format';
import { Button, Empty, Field, InlineError, Loaded, Overlay } from '@/ui/kit';
import { ReqState } from './shared';

export default function Gaps() {
  const navigate = useNavigate();
  const gaps = useQuery(cq.gaps());
  const jobs = useQuery(cq.jobs());
  const skills = useQuery(cq.skills());
  const listed = new Set(skills.data?.items.map((s) => s.name.toLowerCase()));
  const [asking, setAsking] = useState<Gap | null>(null);
  const jobName = (id: string) => jobs.data?.items.find((j) => j.id === id);
  return (
    <Loaded query={gaps} lines={8}>{({ items }) => (items.length ? (
      <div className="page"><header className="page-head"><div><h1>Skill gaps</h1><p>What your saved jobs ask for and you cannot show yet. The skills that most jobs require come first.</p></div></header>
        <div className="table-wrap panel"><table className="table vc-gaps"><thead><tr><th>Skill</th><th>What you have</th><th className="num">Required by</th><th>Jobs</th><th><span className="sr">Action</span></th></tr></thead>
          <tbody>{items.map((g) => <tr key={g.skill}><th scope="row">{g.skill}</th><td><ReqState value={g.state} /></td><td className="num">{g.required} of {plural(g.jobs, 'job')}</td>
            <td>{g.job_ids.map((id, i) => { const j = jobName(id); return <span key={id}>{i ? ', ' : ''}{j ? <button type="button" className="link" onClick={() => void navigate(`/vector/opportunities/${id}`)}>{j.employer}</button> : jobs.isPending ? '…' : 'a job that is no longer listed'}</span>; })}</td>
            <td className="num">{g.state === 'claimed' || (g.state === 'unknown' && listed.has(g.skill.toLowerCase())) ? <Button small onClick={() => void navigate('/vector/profile')}>Add evidence</Button> : g.state === 'unknown' ? <Button small onClick={() => void navigate(`/vector/opportunities/${g.job_ids[0]}?edit=1`)}>Link a skill</Button> : <Button small onClick={() => setAsking(g)}>Ask Forge to teach it</Button>}</td></tr>)}</tbody></table></div>
        {asking ? <AskForge gap={asking} onClose={() => setAsking(null)} /> : null}</div>
    ) : <><h1 className="sr">Skill gaps</h1><Empty title="No gaps to show" action={<Button onClick={() => void navigate('/vector/opportunities')}>Go to opportunities</Button>}>Gaps come from the requirements of the jobs you save. Either none are recorded yet, or you have evidence for all of them.</Empty></>)}</Loaded>
  );
}
function AskForge({ gap, onClose }: { gap: Gap; onClose: () => void }) {
  const client = useQueryClient();
  const navigate = useNavigate();
  const [note, setNote] = useState(`${plural(gap.required, 'saved job')} ${gap.required === 1 ? 'requires' : 'require'} ${gap.skill}.`);
  const ask = useMutation({ mutationFn: () => career.requestGap({ skill: gap.skill, note: note.trim() }), onSuccess: () => { for (const key of ['approvals', 'handoffs', 'notifications', 'home']) void client.invalidateQueries({ queryKey: [key] }); } });
  return (
    <Overlay title={`Learn ${gap.skill}`} open onClose={onClose}>{ask.isSuccess ? <div className="stack"><p>The request is ready. Forge sees it after you approve it.</p><div className="row"><Button variant="primary" onClick={() => void navigate(approvalPage(ask.data?.approval_id))}>Review the request</Button><Button variant="plain" onClick={onClose}>Later</Button></div></div> : (
      <form className="stack" onSubmit={(e) => { e.preventDefault(); if (!ask.isPending) ask.mutate(); }}><Field label="Note for Forge" hint="Forge gets the skill and this note, not your jobs or résumé."><textarea className="input" rows={3} value={note} onChange={(e) => setNote(e.target.value)} /></Field><InlineError error={ask.error} /><div><Button type="submit" variant="primary" why={ask.isPending && 'Asking'}>Ask Forge</Button></div></form>)}</Overlay>
  );
}
