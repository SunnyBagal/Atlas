import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { ArrowDown, ArrowUp, Lock, LockOpen } from 'lucide-react';
import { useState } from 'react';
import { Link } from 'react-router';
import { useMedia, useStored } from '@/app/hooks';
import { api, q } from '@/api/endpoints';
import type { Roadmap as RoadmapData, RoadmapItem, Skill, SkillGraph } from '@/api/types';
import { fromNow, plural, words } from '@/ui/format';
import { Button, Empty, IconButton, Loaded, toast, toastError } from '@/ui/kit';
import { Diagnostic } from './diagnostic';
import { CONFIDENCE, MOVES_ON, skillPath, SkillStateLabel, stateLabel, StateMark, STATES, upNext } from './shared';
import { SkillMap } from './skill-map';

export default function Roadmap() {
  const diagnostic = useQuery(q.diagnostic());
  const [done, setDone] = useState(false);
  return <Loaded query={diagnostic} lines={6}>{(d) => (d.completed_at === null && !done ? <Diagnostic data={d} onDone={() => setDone(true)} /> : <Plan />)}</Loaded>;
}

function Plan() {
  const skills = useQuery(q.skills());
  const roadmap = useQuery(q.roadmap());
  const phone = useMedia('(max-width: 720px)');
  const [stored, setView] = useStored<'map' | 'list'>('atlas.roadmap', 'map');
  const view = phone ? 'list' : stored;
  const [chosen, setChosen] = useState<string | null>(null);
  return (
    <Loaded query={skills} lines={8}>{(graph) => {
      const items = (roadmap.data?.items ?? []).toSorted((a, b) => a.position - b.position);
      const next = upNext(items, graph.skills)[0];
      const selected = chosen ?? next ?? graph.skills[0]?.id;
      const skill = graph.skills.find((s) => s.id === selected);
      if (!graph.skills.length) return <Empty title="The curriculum is empty">Run <code>scripts/dev.sh</code> to import the skills and lessons.</Empty>;
      return (
        <div className="plan">
          <h1 className="sr">Roadmap</h1>
          {skill ? <SkillFocus key={skill.id} skill={skill} graph={graph} item={items.find((i) => i.skill_id === skill.id)} next={next} onSelect={setChosen} /> : null}
          <section className="plan-main" aria-label="All skills">
            <div className="plan-bar">
              {phone ? <h2>Your order</h2> : <div className="switch" role="group" aria-label="View">{(['map', 'list'] as const).map((v) => <Button key={v} small variant="plain" aria-pressed={view === v} onClick={() => setView(v)}>{v === 'map' ? 'Skill map' : 'Ordered list'}</Button>)}</div>}
              <ul className="legend">{STATES.map((s) => <li key={s.id} title={s.meaning}><SkillStateLabel state={s.id} /></li>)}{view === 'map' ? <li>Grey names have no lesson yet</li> : null}</ul>
            </div>
            {view === 'map' ? <SkillMap graph={graph} selected={selected} next={next} onSelect={setChosen} />
              : <Loaded query={roadmap}>{(r) => <OrderedList key={r.version} roadmap={r} graph={graph} selected={selected} onSelect={setChosen} />}</Loaded>}
          </section>
        </div>
      );
    }}</Loaded>
  );
}

/** The one skill this page is about: the next one, or the one the owner looks at. */
function SkillFocus({ skill, graph, item, next, onSelect }: { skill: Skill; graph: SkillGraph; item: RoadmapItem | undefined; next: string | undefined; onSelect: (id: string | null) => void }) {
  const lessons = useQuery(q.lessons());
  const reviews = useQuery(q.reviews(true));
  const isNext = skill.id === next;
  const needs = graph.edges.filter((e) => e.to === skill.id).flatMap((e) => graph.skills.filter((s) => s.id === e.from));
  const opens = [...skillPath(graph.edges, skill.id).after].flatMap((id) => graph.skills.filter((s) => s.id === id));
  const mine = lessons.data?.items.filter((l) => skill.lesson_ids.includes(l.id)) ?? [];
  const exercise = mine.flatMap((l) => l.exercise_ids)[0];
  const due = reviews.data?.items.length ?? 0;
  const reached = STATES.findIndex((s) => s.id === skill.state);
  return (
    <section className="focus" data-next={isNext} aria-label={isNext ? 'Your next skill' : 'The chosen skill'}>
      <div className="focus-text">
        <p className="focus-who">{isNext ? <strong>Next for you</strong> : <><span className="muted">{item ? `In your order: ${words(item.status).toLowerCase()}` : 'Not in your order yet'}</span>{next ? <button type="button" className="link" onClick={() => onSelect(null)}>Back to your next skill</button> : null}</>}</p>
        <h2 className="focus-title">{skill.title}</h2>
        <p className="focus-why">{item?.reason ?? skill.description}</p>
        {item ? <p className="muted focus-about">{skill.description}</p> : null}
        <div className="row wrap focus-do">
          {mine.map((l, i) => <Link key={l.id} className={`btn lg ${i ? '' : 'primary'}`} to={`/forge/learn/${l.id}`}>{skill.state === 'independent' || skill.state === 'retained' ? 'Read the lesson again' : l.progress.completed_sections.length ? 'Continue lesson' : 'Start lesson'}</Link>)}
          {exercise ? <Link className="btn lg" to={`/forge/lab/${exercise}`}>Practise</Link> : null}
          {skill.lesson_ids.length ? null : <p className="muted">No lesson has been written for this skill yet.</p>}
          {due ? <Link className="link focus-due" to="/forge/review">{plural(due, 'review question')} due</Link> : null}
        </div>
      </div>
      <div className="focus-state">
        <h3>What you have shown</h3>
        <ol className="ladder" aria-label={`State: ${stateLabel(skill.state)}`}>{STATES.slice(1).map((s, i) => <li key={s.id} data-on={i + 1 <= reached} data-here={i + 1 === reached} aria-current={i + 1 === reached ? 'step' : undefined}><StateMark state={i + 1 <= reached ? s.id : 'not_assessed'} size={18} /><span>{s.label}</span></li>)}</ol>
        <p><span className="muted">{skill.state === 'retained' ? '' : reached ? 'To move on: ' : 'Not assessed yet. To start: '}</span>{MOVES_ON[skill.state]}</p>
        <dl className="focus-facts"><div><dt>Attempts</dt><dd>{skill.attempts ? `${skill.attempts}, last ${fromNow(skill.last_attempt_at)}` : 'none'}</dd></div><div><dt>Next review</dt><dd>{fromNow(skill.next_review_at, 'not scheduled')}</dd></div><div><dt>You felt</dt><dd>{skill.confidence === null ? 'unknown' : CONFIDENCE[skill.confidence]!.toLowerCase()}</dd></div></dl>
      </div>
      <div className="focus-links">
        <section><h3>Builds on</h3>{needs.length ? <Neighbours skills={needs} onSelect={onSelect} /> : <p className="muted">Nothing. You can start here.</p>}</section>
        {opens.length ? <section><h3>Opens</h3><Neighbours skills={opens} onSelect={onSelect} /></section> : null}
      </div>
    </section>
  );
}
const Neighbours = ({ skills, onSelect }: { skills: Skill[]; onSelect: (id: string) => void }) => <ul>{skills.map((s) => <li key={s.id}><button type="button" onClick={() => onSelect(s.id)}><StateMark state={s.state} /><span>{s.title}</span><span className="sr">, {stateLabel(s.state).toLowerCase()}</span></button></li>)}</ul>;

const statuses: RoadmapItem['status'][] = ['next', 'in_progress', 'later', 'done'];
function OrderedList({ roadmap, graph, selected, onSelect }: { roadmap: RoadmapData; graph: SkillGraph; selected: string | undefined; onSelect: (id: string) => void }) {
  const client = useQueryClient();
  const [items, setItems] = useState(() => roadmap.items.toSorted((a, b) => a.position - b.position));
  const save = useMutation({
    mutationFn: (next: RoadmapItem[]) => api.saveRoadmap({ version: roadmap.version, items: next }),
    onSuccess: (next) => { client.setQueryData(q.roadmap().queryKey, next); toast('Roadmap saved'); },
    onError: (error) => { toastError(error); setItems(roadmap.items); void client.invalidateQueries({ queryKey: ['learn', 'roadmap'] }); },
  });
  const change = (next: RoadmapItem[]) => { const numbered = next.map((item, i) => ({ ...item, position: i + 1 })); setItems(numbered); save.mutate(numbered); };
  const swap = (i: number, j: number) => { const next = [...items]; [next[i], next[j]] = [next[j]!, next[i]!]; change(next); };
  const rest = graph.skills.filter((s) => !items.some((i) => i.skill_id === s.id));
  const name = (id: string) => graph.skills.find((s) => s.id === id)?.title ?? 'Unknown skill';
  const busy = save.isPending && 'Saving the last change';
  return (
    <div className="ordered">
      <ol className="list">{items.map((item, i) => {
        const skill = graph.skills.find((s) => s.id === item.skill_id);
        return (
          <li key={item.id} className={item.skill_id === selected ? 'on' : ''}>
            <button type="button" className="ordered-name" onClick={() => onSelect(item.skill_id)}><span className="row">{skill ? <><StateMark state={skill.state} /><span className="sr">{stateLabel(skill.state)}: </span></> : null}<strong>{name(item.skill_id)}</strong></span><span className="muted">{item.reason}</span></button>
            <select className="input" aria-label={`Status of ${name(item.skill_id)}`} value={item.status} disabled={save.isPending || (item.status === 'done' && (skill?.state === 'independent' || skill?.state === 'retained'))} title={skill?.state === 'independent' || skill?.state === 'retained' ? 'Done, because you passed it without help' : undefined} onChange={(e) => change(items.map((x) => (x.id === item.id ? { ...x, status: e.target.value as RoadmapItem['status'] } : x)))}>{statuses.map((s) => <option key={s} value={s}>{words(s)}</option>)}</select>
            <div className="row" style={{ gap: 0 }}>
              <IconButton small label={`Move ${name(item.skill_id)} up`} why={busy || (i === 0 && 'Already first')} onClick={() => swap(i, i - 1)}><ArrowUp /></IconButton>
              <IconButton small label={`Move ${name(item.skill_id)} down`} why={busy || (i === items.length - 1 && 'Already last')} onClick={() => swap(i, i + 1)}><ArrowDown /></IconButton>
              <IconButton small label={item.locked ? 'Fixed in place. Let Forge reorder it' : 'Keep in place when Forge reorders'} why={busy} aria-pressed={item.locked} onClick={() => change(items.map((x) => (x.id === item.id ? { ...x, locked: !x.locked } : x)))}>{item.locked ? <Lock /> : <LockOpen />}</IconButton>
            </div>
          </li>);
      })}</ol>
      {rest.length ? <details><summary>{rest.length} skills not in your order yet</summary><ul className="list">{rest.map((s) => <li key={s.id}><button type="button" className="line-link" onClick={() => onSelect(s.id)}><span>{s.title}</span><SkillStateLabel state={s.state} /></button></li>)}</ul></details> : null}
    </div>
  );
}
