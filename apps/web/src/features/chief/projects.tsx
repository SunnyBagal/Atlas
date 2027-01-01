import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Pause, Play, Plus, X } from 'lucide-react';
import { useState } from 'react';
import { Link } from 'react-router';
import { useParam } from '@/app/hooks';
import { type Commitment, type Goal, type GoalStatus, helm, helmQ, type Project, type TaskSummary } from '@/api/chief';
import { plural, words } from '@/ui/format';
import { Button, Field, IconButton, InlineError, Loaded, Overlay } from '@/ui/kit';
import { clockOf, dayShort, Due, FormError, RefLink, TaskLine, useAct, useEdit, useNow, useZone, zoned } from './shared';
import { Fact, Starter } from './starter';
import { TaskSheet } from './task';

const IMPACT = { 1: 'Low impact', 2: 'Medium impact', 3: 'High impact' };
export function EvidenceList({ items }: { items: { title: string; ref: string }[] }) {
  return <ul className="hm-plain">{items.map((e) => <li key={`${e.title}${e.ref}`}><RefLink to={e.ref}>{e.title}</RefLink>{e.ref && !/^(\/|https:\/\/|task:)/.test(e.ref) ? <span className="muted wrap-any">{e.ref}</span> : null}</li>)}</ul>;
}
type Open = { kind: 'goal'; goal: Goal | null } | { kind: 'project'; project: Project | null; goalId: string | null } | null;
export default function Projects() {
  const goals = useQuery(helmQ.goals());
  const projects = useQuery(helmQ.projects());
  const [editing, setEditing] = useState<Open>(null);
  const [pausing, setPausing] = useParam('pause');
  const [shown, setShown] = useParam('project');
  return (
    <div className="page hm-projects">
      <div className="page-head"><h1>Projects</h1><div className="row wrap"><Button onClick={() => setEditing({ kind: 'goal', goal: null })}><Plus />Goal</Button><Button onClick={() => setEditing({ kind: 'project', project: null, goalId: null })}><Plus />Project</Button></div></div>
      <Loaded query={goals} lines={6}>{({ items }) => <Loaded query={projects} lines={6}>{({ items: all }) => {
        const lane = (goal: Goal | null) => { const own = all.filter((p) => (goal ? p.goal_id === goal.id : !p.goal_id || !items.some((g) => g.id === p.goal_id))); return goal || own.length ? <Lane key={goal?.id ?? 'none'} goal={goal} projects={own} shown={shown} show={setShown} edit={setEditing} pause={setPausing} /> : null; };
        return <>{items.length || all.length ? <>{items.map(lane)}{lane(null)}</> : <Starter title="No goals or projects yet" example={<><strong>Publish a small tool</strong><Fact name="Reached when">Three people use it every week</Fact><div className="hm-example-tree"><p>First version<span className="muted">Project</span></p><p>Write the one-page description<span className="muted">Task</span></p><p>Ask two people to try it<span className="muted">Task</span></p></div></>} action={<Button variant="primary" onClick={() => setEditing({ kind: 'goal', goal: null })}>Write the first goal</Button>}>A goal says what you want and how you will see it. Projects and tasks hang below it, and plans prefer the tasks with the most impact.</Starter>}
          <Overlay title="Pause a project" open={Boolean(pausing)} onClose={() => setPausing(null)}>{pausing ? <PauseForm projects={all.filter((p) => p.status === 'active')} id={pausing} done={() => setPausing(null)} /> : null}</Overlay>
          <Overlay title={editing?.kind === 'goal' ? (editing.goal ? 'Goal' : 'New goal') : editing?.project ? 'Project' : 'New project'} open={Boolean(editing)} onClose={() => setEditing(null)}>{editing?.kind === 'goal' ? <GoalForm goal={editing.goal} done={() => setEditing(null)} /> : editing ? <ProjectForm project={editing.project} goalId={editing.goalId} goals={items} done={() => setEditing(null)} /> : null}</Overlay></>;
      }}</Loaded>}</Loaded>
      <TaskSheet />
    </div>
  );
}
function Lane({ goal, projects, shown, show, edit, pause }: { goal: Goal | null; projects: Project[]; shown: string | null; show: (id: string | null) => void; edit: (o: Open) => void; pause: (id: string) => void }) {
  const { date } = useNow();
  const resume = useAct((id: string) => helm.resumeProject(id), { done: 'Project resumed' });
  return (
    <section className="hm-lane panel" aria-label={goal?.title ?? 'Without a goal'}>
      <div className="hm-lane-goal">{goal ? <><button type="button" className="hm-goal" onClick={() => edit({ kind: 'goal', goal })}><h2>{goal.title}</h2></button>
        <p><span className="muted">Reached when: </span>{goal.measure || 'not written'}</p><p className="muted">{IMPACT[goal.impact]}, {goal.status === 'active' ? (goal.target_on ? <span className={goal.target_on < date ? 'bad' : ''}>{goal.target_on < date ? 'target date passed on' : 'by'} {dayShort(goal.target_on)}</span> : 'no target date') : words(goal.status).toLowerCase()}{goal.is_demo ? ', synthetic data' : ''}</p>
        {goal.evidence.length ? <details><summary>{plural(goal.evidence.length, 'piece')} of evidence</summary><EvidenceList items={goal.evidence} /></details> : <p className="muted">No evidence yet</p>}</> : <><h2>Without a goal</h2><p className="muted">Plans treat these tasks as low impact.</p></>}</div>
      <div>{projects.length ? <ul className="list">{projects.map((p) => (
        <li key={p.id} className="hm-project"><div className="row spread wrap"><div className="grow"><button type="button" className="hm-line-main" aria-expanded={shown === p.id} onClick={() => show(shown === p.id ? null : p.id)}><span>{p.title}</span><span className="muted">{p.open_tasks} open, {p.done_tasks} done{p.is_demo ? ', synthetic data' : ''}</span></button></div>
          <span className="row"><Button small variant="plain" onClick={() => edit({ kind: 'project', project: p, goalId: p.goal_id })}>Edit</Button>{p.status === 'paused' ? <Button small onClick={() => resume.mutate(p.id)} why={resume.isPending && 'Resuming'}><Play />Resume</Button> : p.status === 'active' ? <Button small variant="plain" onClick={() => pause(p.id)}><Pause />Pause</Button> : <span className="muted">{words(p.status)}</span>}</span></div>
          {p.status === 'paused' ? <p className="hm-paused"><b>Paused.</b> {p.paused_reason ?? 'No reason written.'} <span className="muted">{p.revisit_on ? `Look at it again ${dayShort(p.revisit_on)}` : 'No date to look at it again'}{p.revisit_on && p.revisit_on <= date ? <b className="warn"> (that is due)</b> : null}</span></p> : null}
          {shown === p.id ? <ProjectTasks id={p.id} /> : null}</li>))}</ul> : <p className="muted hm-lane-none">No project yet</p>}
        {goal ? <Button small variant="plain" onClick={() => edit({ kind: 'project', project: null, goalId: goal.id })}><Plus />Add project</Button> : null}</div>
    </section>
  );
}
function ProjectTasks({ id }: { id: string }) {
  const { date } = useNow();
  const [, open] = useParam('task');
  return <Loaded query={useQuery(helmQ.tasks({ project_id: id }))} lines={3}>{({ items }) => (items.length ? <ul className="list hm-nested">{items.map((t) => <TaskLine key={t.id} task={t} today={date} open={open}>{t.status === 'open' ? null : <span className="muted">{words(t.status)}</span>}</TaskLine>)}</ul> : <p className="muted hm-nested">No tasks. Capture some in <Link className="link" to="/helm/inbox?capture=1">Inbox</Link>.</p>)}</Loaded>;
}
function PauseForm({ projects, id, done }: { projects: Project[]; id: string; done: () => void }) {
  const tz = useZone();
  const { date } = useNow();
  const [chosen, setChosen] = useState(projects.some((p) => p.id === id) ? id : '');
  const [reason, setReason] = useState('');
  const [revisit, setRevisit] = useState('');
  const [affected, setAffected] = useState<{ commitments: Commitment[]; tasks: TaskSummary[] } | null>(null);
  const pause = useAct(() => helm.pauseProject(chosen, { reason: reason.trim(), revisit_on: revisit || null }), { quiet: true, done: 'Project paused', after: (p) => { if (p.affected_commitments.length || p.affected_tasks.length) setAffected({ commitments: p.affected_commitments, tasks: p.affected_tasks }); else done(); } });
  if (affected) return (
    <div className="stack"><p>The project is paused. Nothing was cancelled, so these still stand:</p>
      <ul className="hm-plain">{affected.commitments.map((c) => <li key={c.id}>{c.title}<span className="muted">{dayShort(zoned(c.start_at, tz).date)}, {clockOf(c.start_at, tz)}</span></li>)}{affected.tasks.map((t) => <li key={t.id}>{t.title}<Due on={t.due_on} today={date} /></li>)}</ul>
      <p className="muted">Tell the people involved yourself. Atlas does not contact anybody.</p><div><Button variant="primary" onClick={done}>Close</Button></div></div>
  );
  const why = !chosen ? 'Choose a project' : !reason.trim() ? 'Write the reason' : pause.isPending && 'Pausing';
  return (
    <form className="stack" onSubmit={(e) => { e.preventDefault(); if (!why) pause.mutate(undefined); }}>
      <Field label="Project"><select className="input" value={chosen} onChange={(e) => setChosen(e.target.value)}><option value="" disabled>Choose a project</option>{projects.map((p) => <option key={p.id} value={p.id}>{p.title}</option>)}</select></Field>
      <Field label="Why pause it?"><textarea className="input" rows={2} value={reason} onChange={(e) => setReason(e.target.value)} /></Field>
      <Field label="Look at it again on" hint="Its tasks stay out of plans until you resume it"><input className="input" type="date" min={date} value={revisit} onChange={(e) => setRevisit(e.target.value)} /></Field>
      <InlineError error={pause.error} /><div><Button type="submit" variant="primary" why={why}>Pause project</Button></div>
    </form>
  );
}
const STATES: GoalStatus[] = ['active', 'paused', 'done', 'dropped'];
const blankGoal: Omit<Goal, 'id' | 'version'> = { title: '', why: '', measure: '', target_on: null, status: 'active', impact: 2, evidence: [] };
function GoalForm({ goal, done }: { goal: Goal | null; done: () => void }) {
  const client = useQueryClient();
  const { base, form, changes, change } = useEdit(goal ?? (blankGoal as Goal));
  const save = useAct(() => (goal ? helm.saveGoal(goal.id, { ...changes, version: base.version }) : helm.createGoal({ ...blankGoal, ...changes })), { quiet: true, done: 'Goal saved', after: done });
  const evidence = (i: number, patch: Partial<Goal['evidence'][number]>) => change({ evidence: form.evidence.map((e, n) => (n === i ? { ...e, ...patch } : e)) });
  const why = !form.title.trim() ? 'Write the goal' : form.evidence.some((e) => !e.title.trim()) ? 'Name each piece of evidence' : save.isPending && 'Saving';
  return (
    <form className="stack" onSubmit={(e) => { e.preventDefault(); if (!why) save.mutate(undefined); }}>
      <Field label="Goal"><input className="input" value={form.title} onChange={(e) => change({ title: e.target.value })} /></Field>
      <Field label="Reached when" hint="Something you can observe"><input className="input" value={form.measure} onChange={(e) => change({ measure: e.target.value })} /></Field>
      <Field label="Why it matters"><textarea className="input" rows={2} value={form.why} onChange={(e) => change({ why: e.target.value })} /></Field>
      <div className="form-3"><Field label="Impact"><select className="input" value={form.impact} onChange={(e) => change({ impact: Number(e.target.value) as Goal['impact'] })}>{([3, 2, 1] as const).map((i) => <option key={i} value={i}>{IMPACT[i]}</option>)}</select></Field><Field label="Target date"><input className="input" type="date" value={form.target_on ?? ''} onChange={(e) => change({ target_on: e.target.value || null })} /></Field><Field label="Status"><select className="input" value={form.status} onChange={(e) => change({ status: e.target.value as GoalStatus })}>{STATES.map((s) => <option key={s} value={s}>{words(s)}</option>)}</select></Field></div>
      <EvidenceEditor items={form.evidence} edit={evidence} set={(items) => change({ evidence: items })} />
      <FormError error={save.error} reload={() => { void client.invalidateQueries({ queryKey: ['chief'] }); done(); }} /><div><Button type="submit" variant="primary" why={why}>Save goal</Button></div>
    </form>
  );
}
export function EvidenceEditor({ items, edit, set }: { items: Goal['evidence']; edit: (i: number, patch: Partial<Goal['evidence'][number]>) => void; set: (items: Goal['evidence']) => void }) {
  return (
    <fieldset className="stack tight"><legend>Evidence</legend>
      {items.map((e, i) => <div key={i} className="hm-evidence"><input className="input" aria-label={`Evidence ${i + 1}`} placeholder="What it shows" value={e.title} onChange={(x) => edit(i, { title: x.target.value })} /><input className="input" aria-label={`Where to find evidence ${i + 1}`} placeholder="Link or place" value={e.ref} onChange={(x) => edit(i, { ref: x.target.value })} /><IconButton small label={`Remove evidence ${i + 1}`} onClick={() => set(items.filter((_, n) => n !== i))}><X /></IconButton></div>)}
      <div><Button small onClick={() => set([...items, { title: '', ref: '' }])}><Plus />Add evidence</Button></div></fieldset>
  );
}
function ProjectForm({ project, goalId, goals, done }: { project: Project | null; goalId: string | null; goals: Goal[]; done: () => void }) {
  const client = useQueryClient();
  const { base, form, changes, change } = useEdit(project ?? ({ title: '', goal_id: goalId, status: 'active' } as Project));
  const save = useAct(() => (project ? helm.saveProject(project.id, { ...changes, version: base.version }) : helm.createProject({ title: form.title.trim(), goal_id: form.goal_id })), { quiet: true, done: 'Project saved', after: done });
  const why = !form.title.trim() ? 'Give it a title' : save.isPending && 'Saving';
  return (
    <form className="stack" onSubmit={(e) => { e.preventDefault(); if (!why) save.mutate(undefined); }}>
      <Field label="Project"><input className="input" value={form.title} onChange={(e) => change({ title: e.target.value })} /></Field>
      <Field label="Goal"><select className="input" value={form.goal_id ?? ''} onChange={(e) => change({ goal_id: e.target.value || null })}><option value="">No goal</option>{goals.map((g) => <option key={g.id} value={g.id}>{g.title}</option>)}</select></Field>
      {project && project.status !== 'paused' ? <Field label="Status" hint="Use Pause to stop it for a while, with a reason"><select className="input" value={form.status} onChange={(e) => change({ status: e.target.value as GoalStatus })}>{(['active', 'done', 'dropped'] as const).map((s) => <option key={s} value={s}>{words(s)}</option>)}</select></Field> : null}
      <FormError error={save.error} reload={() => { void client.invalidateQueries({ queryKey: ['chief'] }); done(); }} /><div><Button type="submit" variant="primary" why={why}>Save project</Button></div>
    </form>
  );
}
