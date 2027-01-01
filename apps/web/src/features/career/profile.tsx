import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Check, CircleDashed, Plus, UserRound, X } from 'lucide-react';
import { useState } from 'react';
import { useNavigate } from 'react-router';
import { career, type CareerSkill, type ComponentName, cq, type InboxItem, type Profile, type WorkMode } from '@/api/career';
import { agentName } from '@/app/agents';
import { useParam } from '@/app/hooks';
import { date, words } from '@/ui/format';
import { FirstVisit } from '@/ui/first-visit';
import { Button, Field, IconButton, InlineError, Loaded, Overlay, toast, toastError } from '@/ui/kit';
import { COMPONENTS, lines, MODES, Outside, SaveError } from './shared';

export default function ProfilePage() {
  const profile = useQuery(cq.profile());
  const inbox = useQuery(cq.inbox());
  const client = useQueryClient();
  const refresh = () => client.invalidateQueries({ queryKey: ['career'] });
  const p = profile.data;
  const shared = inbox.data?.items.length ? <section className="stack" aria-label="Shared with you"><h2>Shared with Vector</h2><ul className="list panel vc-inbox">{inbox.data.items.flatMap((h) => h.artifacts.map((a) => <Shared key={`${h.handoff_id}-${a.id}`} item={h} artifact={a} />))}</ul></section> : null;
  if (p && !p.headline && !p.target_roles.length && !p.locations.length && !p.work_modes.length) {
    return (
      <>
        <FirstVisit title="What kind of job do you want?" action={<Wanted key={p.version} profile={p} refresh={refresh} />} label="What each answer changes in a match" example={<Changes />}
          steps={[{ title: 'Add your résumé', text: 'Its lines become claims that you confirm.', to: '/vector/documents?add=1' }, { title: 'Name your skills', text: 'Below on this page, each with what shows it.' }, { title: 'Paste a listing', text: 'Then you see what fits and why.', to: '/vector/opportunities' }]}>
          Three answers are enough to start. What you leave empty stays unknown, and a match says so.
        </FirstVisit>
        <div className="page vc-profile"><InlineError error={inbox.error} />{shared}<Skills /><details><summary>All other fields: level, pay, limits, where you may work, links</summary><div className="vc-all"><About key={p.version} profile={p} refresh={refresh} /></div></details></div>
      </>
    );
  }
  return (
    <div className="page vc-profile"><header className="page-head"><div><h1>Profile</h1><p>Matches and drafts use only what you write or confirm here. What you leave empty stays unknown.</p></div></header>
      <InlineError error={inbox.error} />{shared}
      <div className="vc-halves"><div><Loaded query={profile} lines={9}>{(now) => <About key={now.version} profile={now} refresh={refresh} />}</Loaded></div><Skills /></div>
    </div>
  );
}
const parts = (text: string) => text.split(',').map((x) => x.trim()).filter(Boolean);
/** The first three answers. They save into the same profile as the full form. */
function Wanted({ profile, refresh }: { profile: Profile; refresh: () => Promise<void> }) {
  const [roles, setRoles] = useState('');
  const [places, setPlaces] = useState('');
  const [modes, setModes] = useState<WorkMode[]>([]);
  const save = useMutation({ mutationFn: () => career.saveProfile({ ...profile, target_roles: parts(roles), locations: parts(places), work_modes: modes }), onSuccess: async () => { await refresh(); toast('Profile saved'); } });
  const why = parts(roles).length || parts(places).length || modes.length ? save.isPending && 'Saving' : 'Answer at least one';
  return (
    <form className="stack" onSubmit={(e) => { e.preventDefault(); if (!why) save.mutate(); }}>
      <Field label="Roles"><input className="input big" placeholder="ML engineer, data engineer" value={roles} onChange={(e) => setRoles(e.target.value)} /></Field>
      <Field label="Places"><input className="input" placeholder="Separate them with commas" value={places} onChange={(e) => setPlaces(e.target.value)} /></Field>
      <fieldset><legend><span style={{ fontWeight: 500 }}>How you want to work</span></legend><div className="row wrap">{(Object.keys(MODES) as WorkMode[]).map((m) => <label key={m} className="check"><input type="checkbox" checked={modes.includes(m)} onChange={(e) => setModes(e.target.checked ? [...modes, m] : modes.filter((x) => x !== m))} />{MODES[m]}</label>)}</div></fieldset>
      <SaveError error={save.error} reload={() => { save.reset(); void refresh(); }} />
      <div><Button type="submit" variant="primary" className="lg" why={why}>Save what I want</Button></div>
    </form>
  );
}
const ASKS: [ComponentName, string][] = [['preference', 'Roles'], ['location', 'Places, and how you want to work'], ['scope', 'Level'], ['skills', 'Skills, each with what shows it'], ['learning', 'Skills you do not have yet']];
/** The real weights of the owner's criteria, so this is not an example. */
function Changes() {
  const criteria = useQuery(cq.criteria());
  return <Loaded query={criteria} lines={5}>{({ weights }) => <ul className="vc-asks">{ASKS.map(([name, answer]) => <li key={name}><div><strong>{answer}</strong><span className="muted vc-sub">{COMPONENTS[name]}</span></div><span className="vc-meter" aria-hidden><i style={{ width: `${weights[name]}%` }} /></span><span>{weights[name]} of 100</span></li>)}</ul>}</Loaded>;
}
function Shared({ item, artifact }: { item: InboxItem; artifact: InboxItem['artifacts'][number] }) {
  const client = useQueryClient();
  const [, openArtifact] = useParam('artifact');
  const skills = useQuery(cq.skills());
  const [skill, setSkill] = useState('');
  const use = useMutation({
    mutationFn: async () => { const e = await career.addEvidence({ skill_ids: [skill], kind: 'artifact', title: artifact.title, artifact_id: artifact.id, note: item.note }); return career.confirmEvidence(e.id); },
    onSuccess: async () => { await client.invalidateQueries({ queryKey: ['career'] }); toast('Evidence confirmed'); },
  });
  return (
    <li><div className="grow"><button type="button" className="link" onClick={() => openArtifact(artifact.id)}>{artifact.title}</button><p className="muted">From {agentName(item.from)}. {item.note}</p><InlineError error={use.error} /></div>
      <div className="row wrap"><select className="input" aria-label={`Skill that ${artifact.title} shows`} value={skill} onChange={(e) => setSkill(e.target.value)}><option value="">Which skill does it show?</option>{skills.data?.items.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}</select>
        <Button variant="primary" why={skill ? use.isPending && 'Saving' : skills.data?.items.length ? 'Choose the skill first' : 'Add a skill below first'} onClick={() => use.mutate()}>Confirm as evidence</Button></div></li>
  );
}
const levels = { evidenced: { label: 'Evidence confirmed', icon: Check, tone: 'good' }, claimed: { label: 'Claimed, no confirmed evidence', icon: UserRound, tone: 'warn' }, unverified: { label: 'Not shown yet', icon: CircleDashed, tone: 'muted' } };
function Skills() {
  const client = useQueryClient();
  const refresh = () => client.invalidateQueries({ queryKey: ['career'] });
  const skills = useQuery(cq.skills());
  const [name, setName] = useState('');
  const [adding, setAdding] = useState<CareerSkill | null>(null);
  const [removing, setRemoving] = useState<CareerSkill | null>(null);
  const add = useMutation({ mutationFn: () => career.addSkill(name.trim()), onSuccess: async () => { setName(''); await refresh(); } });
  const remove = useMutation({ mutationFn: (id: string) => career.deleteSkill(id), onSuccess: async () => { setRemoving(null); await refresh(); } });
  const confirm = useMutation({ mutationFn: career.confirmEvidence, onSuccess: refresh, onError: toastError });
  const drop = useMutation({ mutationFn: career.deleteEvidence, onSuccess: refresh, onError: toastError });
  return (
    <section className="stack"><h2>Skills and evidence</h2>
      <Loaded query={skills} lines={4}>{({ items }) => (items.length ? <ul className="list panel vc-skills">{items.map((s) => { const { label, icon: Icon, tone } = levels[s.level]; return (
        <li key={s.id}><div className="row wrap spread"><strong>{s.name}</strong><span className={`icon-line ${tone}`}><Icon aria-hidden />{label}</span><span className="row"><Button small onClick={() => setAdding(s)}>Add evidence</Button><IconButton small label={`Remove ${s.name}`} onClick={() => setRemoving(s)}><X /></IconButton></span></div>
          {s.evidence.length ? <ul className="vc-evidence">{s.evidence.map((e) => <li key={e.id}><span className="grow">{e.url ? <Outside url={e.url}>{e.title}</Outside> : e.title}<span className="muted vc-sub">{e.source_agent ? `Made in ${agentName(e.source_agent)}. ` : ''}{e.note} {e.confirmed_at ? `Confirmed ${date(e.confirmed_at)}.` : 'Not confirmed, so it does not count yet.'}</span></span>
            {e.confirmed_at ? null : <Button small why={confirm.isPending && 'Saving'} onClick={() => confirm.mutate(e.id)}>Confirm</Button>}<IconButton small label={`Remove evidence: ${e.title}`} onClick={() => drop.mutate(e.id)}><X /></IconButton></li>)}</ul> : null}</li>); })}</ul> : <p className="muted">No skills yet. Add the ones you would name in an interview.</p>)}</Loaded>
      <form className="row vc-add" onSubmit={(e) => { e.preventDefault(); if (name.trim() && !add.isPending) add.mutate(); }}><input className="input" aria-label="New skill" placeholder="Add a skill" value={name} onChange={(e) => setName(e.target.value)} /><Button type="submit" why={name.trim() ? add.isPending && 'Adding' : 'Write the skill first'}><Plus />Add</Button></form><InlineError error={add.error} />
      {adding ? <AddEvidence skill={adding} onClose={() => setAdding(null)} /> : null}
      <Overlay title={`Remove ${removing?.name ?? ''}?`} open={removing !== null} onClose={() => setRemoving(null)}><div className="stack"><p>Requirements linked to it become unknown, and your matches go out of date.</p><InlineError error={remove.error} /><div className="row"><Button variant="danger" onClick={() => removing && remove.mutate(removing.id)}>Remove skill</Button><Button variant="plain" onClick={() => setRemoving(null)}>Keep it</Button></div></div></Overlay>
    </section>
  );
}
function AddEvidence({ skill, onClose }: { skill: CareerSkill; onClose: () => void }) {
  const client = useQueryClient();
  const [title, setTitle] = useState('');
  const [url, setUrl] = useState('');
  const [note, setNote] = useState('');
  const [truth, setTruth] = useState(false);
  const save = useMutation({
    mutationFn: async () => { const e = await career.addEvidence({ skill_ids: [skill.id], kind: url.trim() ? 'link' : 'owner', title: title.trim(), url: url.trim() || undefined, note: note.trim() }); return truth ? career.confirmEvidence(e.id) : e; },
    onSuccess: async () => { await client.invalidateQueries({ queryKey: ['career'] }); toast(truth ? 'Evidence confirmed' : 'Evidence saved'); onClose(); },
  });
  const why = !title.trim() ? 'Say what shows this skill' : url.trim() && !/^https?:\/\//i.test(url.trim()) ? 'The link must start with https://' : save.isPending && 'Saving';
  return (
    <Overlay title={`Evidence for ${skill.name}`} open onClose={onClose}><form className="stack" onSubmit={(e) => { e.preventDefault(); if (!why) save.mutate(); }}>
      <Field label="What shows it?" hint="A project, a repository, or work you did"><input className="input" value={title} onChange={(e) => setTitle(e.target.value)} /></Field><Field label="Link" hint="Optional"><input className="input" type="url" value={url} onChange={(e) => setUrl(e.target.value)} /></Field><Field label="Details"><textarea className="input" rows={3} value={note} onChange={(e) => setNote(e.target.value)} /></Field>
      <label className="check"><input type="checkbox" checked={truth} onChange={(e) => setTruth(e.target.checked)} />This is true and I could explain it in an interview</label><InlineError error={save.error} /><div><Button type="submit" variant="primary" why={why}>Save evidence</Button></div></form></Overlay>
  );
}
function About({ profile, refresh }: { profile: Profile; refresh: () => Promise<void> }) {
  const navigate = useNavigate();
  const [form, setForm] = useState(profile);
  const [text, setText] = useState({ roles: profile.target_roles.join('\n'), locations: profile.locations.join('\n'), constraints: profile.constraints.join('\n') });
  const change = (patch: Partial<Profile>) => setForm({ ...form, ...patch });
  const next: Profile = { ...form, target_roles: lines(text.roles), locations: lines(text.locations), constraints: lines(text.constraints), compensation_note: form.compensation_note?.trim() || null, eligibility: form.eligibility.filter((e) => e.region.trim()), links: form.links.filter((l) => l.url.trim()).map((l) => ({ label: l.label.trim() || l.url.trim(), url: l.url.trim() })) };
  const dirty = JSON.stringify(next) !== JSON.stringify(profile);
  const save = useMutation({ mutationFn: () => career.saveProfile(next), onSuccess: async () => { await refresh(); toast('Profile saved. Your matches are now out of date.'); } });
  const mode = (m: WorkMode, on: boolean) => change({ work_modes: on ? [...form.work_modes, m] : form.work_modes.filter((x) => x !== m) });
  const area = (key: keyof typeof text, label: string) => <Field label={label} hint="One per line"><textarea className="input" rows={3} value={text[key]} onChange={(e) => setText({ ...text, [key]: e.target.value })} /></Field>;
  return (
    <form className="stack loose" onSubmit={(e) => { e.preventDefault(); if (dirty && !save.isPending) save.mutate(); }}>
      <section className="stack"><h2>What you are looking for</h2>{profile.completeness.missing.length ? <p className="muted">Still unknown: {profile.completeness.missing.map((m) => (m === 'resume' ? 'résumé' : words(m).toLowerCase())).join(', ')}.</p> : null}
        <Field label="Headline"><input className="input" value={form.headline} onChange={(e) => change({ headline: e.target.value })} /></Field>
        <div className="vc-form">{area('roles', 'Target roles')}{area('locations', 'Locations')}{area('constraints', 'Limits')}</div>
        <div className="vc-form"><Field label="Level"><select className="input" value={form.seniority ?? ''} onChange={(e) => change({ seniority: e.target.value || null })}><option value="">unknown</option>{[...new Set(['junior', 'mid', 'senior', 'staff', ...(profile.seniority ? [profile.seniority] : [])])].map((l) => <option key={l}>{l}</option>)}</select></Field><Field label="Pay" hint="Never shared with other agents"><input className="input" value={form.compensation_note ?? ''} placeholder="unknown" onChange={(e) => change({ compensation_note: e.target.value || null })} /></Field>
          <fieldset><legend><span style={{ fontWeight: 500 }}>Work mode</span></legend><div className="row wrap">{(Object.keys(MODES) as WorkMode[]).map((m) => <label key={m} className="check"><input type="checkbox" checked={form.work_modes.includes(m)} onChange={(e) => mode(m, e.target.checked)} />{MODES[m]}</label>)}</div></fieldset></div></section>
      <section className="stack"><h2>Where you may work</h2>{form.eligibility.map((e, i) => { const set = (patch: Partial<typeof e>) => change({ eligibility: form.eligibility.map((x, n) => (n === i ? { ...x, ...patch } : x)) }); return (
        <div key={i} className="vc-need"><input className="input" aria-label={`Region ${i + 1}`} placeholder="Region" value={e.region} onChange={(ev) => set({ region: ev.target.value })} /><select className="input" aria-label={`Region ${i + 1}: allowed`} value={e.status} onChange={(ev) => set({ status: ev.target.value as 'yes' })}><option value="yes">Allowed</option><option value="no">Not allowed</option><option value="unknown">Unknown</option></select><input className="input" aria-label={`Region ${i + 1}: note`} placeholder="Note" value={e.note} onChange={(ev) => set({ note: ev.target.value })} /><IconButton label={`Remove region ${i + 1}`} onClick={() => change({ eligibility: form.eligibility.filter((_, n) => n !== i) })}><X /></IconButton></div>); })}
        <div><Button small onClick={() => change({ eligibility: [...form.eligibility, { region: '', status: 'unknown', note: '' }] })}><Plus />Add a region</Button></div></section>
      <section className="stack"><h2>Links</h2>{form.links.map((l, i) => { const set = (patch: Partial<typeof l>) => change({ links: form.links.map((x, n) => (n === i ? { ...x, ...patch } : x)) }); return (
        <div key={i} className="vc-need vc-links"><input className="input" aria-label={`Link ${i + 1}: name`} placeholder="Name" value={l.label} onChange={(ev) => set({ label: ev.target.value })} /><input className="input" type="url" aria-label={`Link ${i + 1}: address`} placeholder="https://" value={l.url} onChange={(ev) => set({ url: ev.target.value })} /><IconButton label={`Remove link ${i + 1}`} onClick={() => change({ links: form.links.filter((_, n) => n !== i) })}><X /></IconButton></div>); })}
        <div className="row"><Button small onClick={() => change({ links: [...form.links, { label: '', url: '' }] })}><Plus />Add a link</Button><Button small onClick={() => void navigate('/vector/documents')}>Résumés</Button></div></section>
      <SaveError error={save.error} reload={() => { save.reset(); void refresh(); }} />
      <div className="vc-save"><Button type="submit" variant="primary" why={dirty ? save.isPending && 'Saving' : 'No unsaved changes'}>Save profile</Button></div>
    </form>
  );
}
