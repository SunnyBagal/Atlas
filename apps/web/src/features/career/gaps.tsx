import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { useNavigate } from 'react-router';
import { career, cq, type Gap } from '@/api/career';
import { approvalPage } from '@/app/names';
import { plural } from '@/ui/format';
import { FirstVisit } from '@/ui/first-visit';
import { Lead } from '@/ui/lead';
import { Button, Field, InlineError, Loaded, Overlay } from '@/ui/kit';
import { ReqState } from './shared';

const why = (g: Gap) => (g.state === 'claimed' ? 'You say you have it, but nothing confirmed shows it yet.' : g.state === 'gap' ? 'You have not shown it. Forge can teach it.' : 'It is unknown whether you have it.');

export default function Gaps() {
  const navigate = useNavigate();
  const gaps = useQuery(cq.gaps());
  const jobs = useQuery(cq.jobs());
  const skills = useQuery(cq.skills());
  const listed = new Set(skills.data?.items.map((s) => s.name.toLowerCase()));
  const [asking, setAsking] = useState<Gap | null>(null);
  const jobName = (id: string) => jobs.data?.items.find((j) => j.id === id);
  const act = (g: Gap, first = false) => {
    const look = first ? { variant: 'primary' as const } : { small: true };
    if (g.state === 'claimed' || (g.state === 'unknown' && listed.has(g.skill.toLowerCase()))) return <Button {...look} onClick={() => void navigate('/vector/profile')}>Add evidence</Button>;
    if (g.state === 'unknown') return <Button {...look} onClick={() => void navigate(`/vector/opportunities/${g.job_ids[0]}?edit=1`)}>Link a skill</Button>;
    return <Button {...look} onClick={() => setAsking(g)}>Ask Forge to teach it</Button>;
  };
  const employers = (g: Gap) => g.job_ids.map((id, i) => { const j = jobName(id); return <span key={id}>{i ? ', ' : ''}{j ? <button type="button" className="link" onClick={() => void navigate(`/vector/opportunities/${id}`)}>{j.employer}</button> : jobs.isPending ? '…' : 'a job that is no longer listed'}</span>; });
  return (
    <Loaded query={gaps} lines={8}>{({ items }) => {
      const [first, ...rest] = items;
      if (!first) {
        return <FirstVisit title="What to learn for the jobs you want" action={<Button variant="primary" className="lg" onClick={() => void navigate('/vector/opportunities')}>Go to opportunities</Button>}
          example={<ul className="vc-ex-needs">{([['Kubernetes', 3, 'gap'], ['PyTorch', 2, 'claimed']] as const).map(([name, n, state]) => <li key={name}><span><strong>{name}</strong><span className="muted vc-sub">{n} of 4 jobs require it</span></span><ReqState value={state} /></li>)}</ul>}>
          Gaps come from the requirements of the jobs you save. {jobs.data?.items.length ? 'Nothing is missing for your saved jobs, or their requirements are not recorded yet.' : 'Save a few, and the skill that most of them ask for comes first.'}
        </FirstVisit>;
      }
      return (
        <div className="page vc-gap-page"><h1 className="sr">Skill gaps</h1>
          <Lead agent="vector" when="The gap that matters most" title={first.skill} why={`${first.required} of ${plural(first.jobs, 'saved job')} ${first.required === 1 ? 'requires' : 'require'} it. ${why(first)}`} actions={act(first, true)}
            side={<dl className="vc-gap-facts"><div><dt>What you have</dt><dd><ReqState value={first.state} /></dd></div><div><dt>Jobs</dt><dd>{employers(first)}</dd></div></dl>} />
          {rest.length ? <section className="stack"><h2>After that</h2><div className="table-wrap panel"><table className="table vc-gaps"><thead><tr><th>Skill</th><th>What you have</th><th>Required by</th><th>Jobs</th><th><span className="sr">Action</span></th></tr></thead>
            <tbody>{rest.map((g) => <tr key={g.skill}><th scope="row">{g.skill}</th><td><ReqState value={g.state} /></td><td><span className="vc-share"><span className="vc-meter" aria-hidden><i style={{ width: `${(g.required / g.jobs) * 100}%` }} /></span>{g.required} of {plural(g.jobs, 'job')}</span></td><td>{employers(g)}</td><td className="num">{act(g)}</td></tr>)}</tbody></table></div></section> : null}
          {asking ? <AskForge gap={asking} onClose={() => setAsking(null)} /> : null}</div>);
    }}</Loaded>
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
