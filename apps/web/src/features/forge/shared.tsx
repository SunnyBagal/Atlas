import { useQuery } from '@tanstack/react-query';
import { Link } from 'react-router';
import { q } from '@/api/endpoints';
import type { RoadmapItem, Skill, SkillGraph, SkillState } from '@/api/types';
import { words } from '@/ui/format';
import './forge.css';

export const STATES: { id: SkillState; label: string; meaning: string }[] = [
  { id: 'not_assessed', label: 'Not assessed', meaning: 'No submitted attempt yet' },
  { id: 'assisted', label: 'Assisted', meaning: 'Passed after hints or the solution' },
  { id: 'independent', label: 'Independent', meaning: 'Passed all tests without help' },
  { id: 'retained', label: 'Retained', meaning: 'Still correct at least a week later' },
];
/** What moves a skill on from each state. These are the rules of the API, in plain words. */
export const MOVES_ON: Record<SkillState, string> = {
  not_assessed: 'Submit an exercise that passes all tests.',
  assisted: 'Pass once without hints, the solution or AI.',
  independent: 'Answer its review well, at least a week after the pass.',
  retained: 'Nothing to do. Its reviews come back now and then.',
};
export const stateLabel = (state: SkillState) => STATES.find((s) => s.id === state)!.label;

/** Four shapes, so the state reads without colour. */
export function StateMark({ state, size = 14 }: { state: SkillState; size?: number }) {
  return (
    <svg className={`state-mark ${state}`} width={size} height={size} viewBox="0 0 16 16" aria-hidden>
      {state === 'not_assessed' ? <circle cx="8" cy="8" r="6" fill="none" stroke="currentColor" strokeWidth="1.5" strokeDasharray="2.6 2.1" /> : null}
      {state === 'assisted' ? <><circle cx="8" cy="8" r="6" fill="none" stroke="currentColor" strokeWidth="1.5" /><path d="M8 2a6 6 0 0 1 0 12z" fill="currentColor" /></> : null}
      {state === 'independent' ? <circle cx="8" cy="8" r="6.5" fill="currentColor" /> : null}
      {state === 'retained' ? <><circle cx="8" cy="8" r="7" fill="none" stroke="currentColor" strokeWidth="1.5" /><circle cx="8" cy="8" r="4" fill="currentColor" /></> : null}
    </svg>
  );
}
export const SkillStateLabel = ({ state }: { state: SkillState }) => <span className="icon-line"><StateMark state={state} />{stateLabel(state)}</span>;
export const CONFIDENCE = ['Guessing', 'Unsure', 'Fairly sure', 'Sure', 'Could teach it'];

export type Placed = { skill: Skill; column: number; row: number };
/** Columns are prerequisite depth; rows stay close to the skills they depend on. */
export function layoutTrack(graph: SkillGraph, track: string): Placed[] {
  const skills = graph.skills.filter((s) => s.track === track);
  const inside = new Set(skills.map((s) => s.id));
  const needs = new Map(skills.map((s) => [s.id, graph.edges.filter((e) => e.to === s.id && inside.has(e.from)).map((e) => e.from)]));
  const depth = new Map<string, number>();
  const visit = (id: string, path: Set<string>): number => {
    const known = depth.get(id);
    if (known !== undefined) return known;
    if (path.has(id)) return 0; // A cycle would be a data error; the map still draws.
    const d = Math.max(-1, ...needs.get(id)!.map((n) => visit(n, new Set([...path, id])))) + 1;
    depth.set(id, d);
    return d;
  };
  for (const s of skills) visit(s.id, new Set());
  const placed = new Map<string, Placed>();
  for (let column = 0; column <= Math.max(0, ...depth.values()); column += 1) {
    const pull = (s: Skill) => { const rows = needs.get(s.id)!.map((n) => placed.get(n)?.row ?? 0); return rows.length ? rows.reduce((a, b) => a + b, 0) / rows.length : 0; };
    skills.filter((s) => depth.get(s.id) === column).toSorted((a, b) => pull(a) - pull(b) || a.position - b.position).forEach((skill, row) => placed.set(skill.id, { skill, column, row }));
  }
  return [...placed.values()];
}
/** Drops edges already implied by a longer path. Used for drawing only. */
export function directEdges(edges: SkillGraph['edges']): SkillGraph['edges'] {
  const next = Map.groupBy(edges, (e) => e.from);
  const reaches = (from: string, to: string, seen = new Set<string>()): boolean => (next.get(from) ?? []).some((e) => e.to === to || (!seen.has(e.to) && reaches(e.to, to, seen.add(e.to))));
  return edges.filter((e) => !(next.get(e.from) ?? []).some((other) => other.to !== e.to && reaches(other.to, e.to)));
}

/** What to practise, in order. The stored order does not move on by itself, so a skill you already showed without help is passed over. */
export function upNext(items: RoadmapItem[], skills: Skill[]): string[] {
  const shown = new Set(skills.filter((s) => s.state === 'independent' || s.state === 'retained').map((s) => s.id));
  const open = items.filter((i) => i.status !== 'done' && !shown.has(i.skill_id)).toSorted((a, b) => a.position - b.position);
  return [...open.filter((i) => i.status !== 'later'), ...open.filter((i) => i.status === 'later')].map((i) => i.skill_id);
}
/** The same for the pages that open the next lesson or exercise. null while it is not known yet. */
export function useUpNext(): string[] | null {
  const roadmap = useQuery(q.roadmap());
  const skills = useQuery(q.skills());
  return roadmap.isLoading || skills.isLoading ? null : upNext(roadmap.data?.items ?? [], skills.data?.skills ?? []);
}
/** All that a skill builds on, directly or not, and what it opens next. */
export function skillPath(edges: SkillGraph['edges'], id: string | undefined): { before: Set<string>; after: Set<string> } {
  const before = new Set<string>();
  const queue = id ? [id] : [];
  for (let at = queue.pop(); at; at = queue.pop()) for (const e of edges) if (e.to === at && e.from !== id && !before.has(e.from)) { before.add(e.from); queue.push(e.from); }
  return { before, after: new Set(directEdges(edges).filter((e) => e.from === id).map((e) => e.to)) };
}

/** The API may repeat the outcome in both fields; say it once. */
export const attemptSummary = (item: { summary: string; kind: string }) => {
  const summary = item.summary.replaceAll(' \u00b7 ', ', ');
  const kind = words(item.kind).toLowerCase();
  return summary.toLowerCase().includes(kind) ? summary : `${summary}, ${kind}`;
};

/** The first step on a page without work: the first questions while they are open, after that the lab. */
export function FirstStep({ label }: { label: string }) {
  const diagnostic = useQuery(q.diagnostic());
  const open = diagnostic.data?.completed_at === null && diagnostic.data.questions.length > 0;
  if (diagnostic.isPending) return null;
  return open ? <><Link className="btn primary lg" to="/forge/roadmap">Answer the first questions</Link><p className="muted">They choose where you start. Or go straight to <Link className="link" to="/forge/lab">Code Lab</Link>.</p></> : <Link className="btn primary lg" to="/forge/lab">{label}</Link>;
}
