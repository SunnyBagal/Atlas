import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { ArrowDown, ArrowUp, Lock, LockOpen } from 'lucide-react';
import { useState } from 'react';
import { Link } from 'react-router';
import { useMedia, useStored } from '@/app/hooks';
import { api, q } from '@/api/endpoints';
import type { Roadmap as RoadmapData, RoadmapItem, Skill, SkillGraph } from '@/api/types';
import { fromNow, words } from '@/ui/format';
import { Button, Empty, IconButton, Loaded, toast, toastError } from '@/ui/kit';
import { Diagnostic } from './diagnostic';
import { CONFIDENCE, SkillStateLabel, stateLabel, StateMark, STATES } from './shared';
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
      const next = items.find((i) => i.status === 'next' || i.status === 'in_progress')?.skill_id;
      const selected = chosen ?? next ?? graph.skills[0]?.id;
      const skill = graph.skills.find((s) => s.id === selected);
      if (!graph.skills.length) return <Empty title="The curriculum is empty">Run <code>scripts/dev.sh</code> to import the skills and lessons.</Empty>;
      return (
        <div className="plan">
          <section className="plan-main">
            <h1 className="sr">Roadmap</h1>
            <div className="plan-bar">
              <ul className="legend">{STATES.map((s) => <li key={s.id} title={s.meaning}><SkillStateLabel state={s.id} /></li>)}</ul>
              {phone ? null : <div className="row">{(['map', 'list'] as const).map((v) => <Button key={v} small variant="plain" aria-pressed={view === v} onClick={() => setView(v)}>{v === 'map' ? 'Skill map' : 'Ordered list'}</Button>)}</div>}
            </div>
            {view === 'map' ? <SkillMap graph={graph} selected={selected} next={next} onSelect={setChosen} />
              : <Loaded query={roadmap}>{(r) => <OrderedList key={r.version} roadmap={r} graph={graph} selected={selected} onSelect={setChosen} />}</Loaded>}
          </section>
          {skill ? <aside className="plan-side"><SkillPanel skill={skill} graph={graph} item={items.find((i) => i.skill_id === skill.id)} onSelect={setChosen} /></aside> : null}
        </div>
      );
    }}</Loaded>
  );
}

function SkillPanel({ skill, graph, item, onSelect }: { skill: Skill; graph: SkillGraph; item: RoadmapItem | undefined; onSelect: (id: string) => void }) {
  const lessons = useQuery(q.lessons());
  const needs = graph.edges.filter((e) => e.to === skill.id).flatMap((e) => graph.skills.filter((s) => s.id === e.from));
  const mine = lessons.data?.items.filter((l) => skill.lesson_ids.includes(l.id)) ?? [];
  const exercise = mine.flatMap((l) => l.exercise_ids)[0];
  return (
    <div className="stack loose">
      <div className="stack"><h2 className="skill-title">{skill.title}</h2><SkillStateLabel state={skill.state} /><p className="muted">{skill.description}</p>{item ? <p>{item.reason}</p> : null}</div>
      {mine.length ? <div className="row wrap">{mine.map((l) => <Link key={l.id} className="btn primary" to={`/forge/learn/${l.id}`}>{l.progress.completed_sections.length ? 'Continue lesson' : 'Start lesson'}</Link>)}{exercise ? <Link className="btn" to={`/forge/lab/${exercise}`}>Practise</Link> : null}</div>
        : skill.lesson_ids.length ? null : <p className="note">No lesson has been written for this skill yet.</p>}
      <dl className="kv"><dt>Attempts</dt><dd>{skill.attempts}</dd><dt>Last</dt><dd>{fromNow(skill.last_attempt_at, 'never')}</dd><dt>Next review</dt><dd>{fromNow(skill.next_review_at, 'not scheduled')}</dd><dt>Your confidence</dt><dd>{skill.confidence === null ? 'unknown' : CONFIDENCE[skill.confidence]}</dd></dl>
      <section><h3>Builds on</h3>{needs.length ? <ul className="needs">{needs.map((s) => <li key={s.id}><button type="button" className="line-link" onClick={() => onSelect(s.id)}><span>{s.title}</span><SkillStateLabel state={s.state} /></button></li>)}</ul> : <p className="muted">Nothing. You can start here.</p>}</section>
    </div>
  );
}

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
            <select className="input" aria-label={`Status of ${name(item.skill_id)}`} value={item.status} disabled={save.isPending} onChange={(e) => change(items.map((x) => (x.id === item.id ? { ...x, status: e.target.value as RoadmapItem['status'] } : x)))}>{statuses.map((s) => <option key={s} value={s}>{words(s)}</option>)}</select>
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
