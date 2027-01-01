import { type KeyboardEvent, useEffect, useMemo, useRef, useState } from 'react';
import type { SkillGraph } from '@/api/types';
import { directEdges, layoutTrack, skillPath, stateLabel, StateMark } from './shared';

const ROW = 62;
const HEIGHT = 50;
const GAP = 22;
const LEAST = 168;
/** A name needs no more than this; a wider column only gives the lines room. */
const WIDEST = 264;
const BETWEEN = 56;
type Props = { graph: SkillGraph; selected: string | undefined; next: string | undefined; onSelect: (id: string) => void };

/** Every skill by what it needs. Only the way to the chosen skill, and what it opens, is drawn; the rest stays type. */
export function SkillMap({ graph, selected, next, onSelect }: Props) {
  const box = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(1000);
  useEffect(() => {
    const observer = new ResizeObserver(([entry]) => setWidth(entry!.contentRect.width));
    observer.observe(box.current!);
    return () => observer.disconnect();
  }, []);
  const tracks = useMemo(() => graph.tracks.map((t) => { const nodes = layoutTrack(graph, t.slug); return { ...t, nodes, columns: Math.max(1, ...nodes.map((n) => n.column + 1)) }; }), [graph]);
  const edges = useMemo(() => directEdges(graph.edges), [graph.edges]);
  const path = useMemo(() => skillPath(graph.edges, selected), [graph.edges, selected]);
  const nodes = tracks.flatMap((t) => t.nodes);
  // Tracks stand side by side only where every name still has room.
  const all = tracks.reduce((sum, t) => sum + t.columns, 0);
  const shared = (width - BETWEEN * (tracks.length - 1)) / all;
  const beside = shared >= LEAST;

  const move = (event: KeyboardEvent, id: string) => {
    const here = nodes.find((n) => n.skill.id === id)!;
    const pick = {
      ArrowRight: () => graph.edges.find((e) => e.from === id)?.to,
      ArrowLeft: () => graph.edges.findLast((e) => e.to === id)?.from,
      ArrowDown: () => nodes.find((n) => n.skill.track === here.skill.track && n.column === here.column && n.row === here.row + 1)?.skill.id,
      ArrowUp: () => nodes.find((n) => n.skill.track === here.skill.track && n.column === here.column && n.row === here.row - 1)?.skill.id,
    }[event.key];
    if (!pick) return;
    event.preventDefault();
    const target = pick();
    if (target) { onSelect(target); box.current?.querySelector<HTMLElement>(`[data-skill="${CSS.escape(target)}"]`)?.focus(); }
  };

  return (
    <div className="skill-map" ref={box} data-beside={beside} style={{ columnGap: BETWEEN }}>
      {tracks.map((track) => {
        const column = beside ? shared : Math.max(LEAST, (width + GAP) / track.columns);
        const node = Math.min(WIDEST, column - GAP);
        const height = Math.max(1, ...track.nodes.map((n) => n.row + 1)) * ROW;
        const at = new Map(track.nodes.map((n) => [n.skill.id, { x: n.column * column, y: n.row * ROW }]));
        const shown = track.nodes.filter((n) => n.skill.state !== 'not_assessed').length;
        return (
          <section key={track.slug} aria-label={`${track.title} skills`}>
            <h2>{track.title} <span>{shown} of {track.nodes.length} with evidence</span></h2>
            <div className="track" style={{ height, width: track.columns * column - GAP }}>
              <svg width={track.columns * column - GAP} height={height} aria-hidden>
                {edges.map((e) => {
                  // Every line at once would run behind unrelated skills and read as a dependency.
                  const toHere = path.before.has(e.from) && (path.before.has(e.to) || e.to === selected);
                  if (!toHere && e.from !== selected) return null;
                  const a = at.get(e.from); const b = at.get(e.to);
                  if (!a || !b) return null;
                  const x1 = a.x + node; const y1 = a.y + HEIGHT / 2; const y2 = b.y + HEIGHT / 2;
                  const bend = Math.max(11, (b.x - x1) / 2);
                  return <path key={`${e.from}-${e.to}`} className={toHere ? 'before' : 'after'} d={`M${x1} ${y1}C${x1 + bend} ${y1} ${b.x - bend} ${y2} ${b.x} ${y2}`} />;
                })}
              </svg>
              {track.nodes.map(({ skill }) => (
                <button type="button" key={skill.id} data-skill={skill.id} aria-pressed={skill.id === selected}
                  className={`node ${skill.lesson_ids.length ? '' : 'placeholder'} ${path.before.has(skill.id) ? 'before' : path.after.has(skill.id) ? 'after' : ''} ${skill.id === next ? 'next' : ''}`}
                  tabIndex={skill.id === (selected ?? nodes[0]?.skill.id) ? 0 : -1}
                  style={{ left: at.get(skill.id)!.x, top: at.get(skill.id)!.y, width: node, height: HEIGHT }} onClick={() => onSelect(skill.id)} onKeyDown={(e) => move(e, skill.id)}>
                  <StateMark state={skill.state} /><span>{skill.title}</span><span className="sr">, {stateLabel(skill.state).toLowerCase()}{skill.lesson_ids.length ? '' : ', no lesson yet'}{skill.id === next ? ', next' : ''}</span>
                </button>
              ))}
            </div>
          </section>
        );
      })}
    </div>
  );
}

/** The same skills as a staircase of names, for the first questions: further right needs what stands above. */
export function SkillStairs({ graph, asked, answered, results }: { graph: SkillGraph; asked?: string; answered: Set<string>; results?: Map<string, boolean | null> }) {
  return (
    <div className="stairs">{graph.tracks.map((t) => (
      <section key={t.slug} aria-label={`${t.title} skills`}><h3>{t.title}</h3>
        <ol>{layoutTrack(graph, t.slug).map(({ skill, column }) => {
          const result = results?.get(skill.id);
          const state = results?.has(skill.id) ? (result === null ? 'open' : result ? 'right' : 'wrong') : skill.id === asked ? 'asked' : answered.has(skill.id) ? 'answered' : 'rest';
          const says = { open: 'not graded', right: 'correct', wrong: 'not correct', asked: 'this question', answered: 'answered', rest: '' }[state];
          return <li key={skill.id} data-state={state} style={{ marginLeft: column * 13 }}><i aria-hidden /><span>{skill.title}</span>{says ? <em>{says}</em> : null}</li>;
        })}</ol>
      </section>))}
    </div>
  );
}
