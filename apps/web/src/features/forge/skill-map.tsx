import { type KeyboardEvent, useEffect, useMemo, useRef, useState } from 'react';
import type { SkillGraph } from '@/api/types';
import { directEdges, layoutTrack, stateLabel, StateMark } from './shared';

const ROW = 68;
const HEIGHT = 56;
const GAP = 20;
type Props = { graph: SkillGraph; selected: string | undefined; next: string | undefined; onSelect: (id: string) => void };

export function SkillMap({ graph, selected, next, onSelect }: Props) {
  const box = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(1000);
  useEffect(() => {
    const observer = new ResizeObserver(([entry]) => setWidth(entry!.contentRect.width));
    observer.observe(box.current!);
    return () => observer.disconnect();
  }, []);
  const tracks = useMemo(() => graph.tracks.map((t) => ({ ...t, nodes: layoutTrack(graph, t.slug) })), [graph]);
  const edges = useMemo(() => directEdges(graph.edges), [graph.edges]);
  const nodes = tracks.flatMap((t) => t.nodes);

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
    <div className="skill-map" ref={box}>
      <p className="muted map-note">Lines show what the selected skill builds on and what it leads to.</p>
      {tracks.map((track) => {
        const columns = Math.max(1, ...track.nodes.map((n) => n.column + 1));
        const column = Math.min(210, Math.max(142, (width + GAP) / columns));
        const height = Math.max(1, ...track.nodes.map((n) => n.row + 1)) * ROW;
        const at = new Map(track.nodes.map((n) => [n.skill.id, { x: n.column * column, y: n.row * ROW }]));
        return (
          <section key={track.slug} aria-label={`${track.title} skills`}>
            <h2>{track.title}</h2>
            <div className="track" style={{ height, width: columns * column - GAP }}>
              <svg width={columns * column} height={height} aria-hidden>
                {edges.map((e) => {
                  // Every line at once would run behind unrelated skills and read as a dependency.
                  if (e.from !== selected && e.to !== selected) return null;
                  const a = at.get(e.from); const b = at.get(e.to);
                  if (!a || !b) return null;
                  const x1 = a.x + column - GAP; const y1 = a.y + HEIGHT / 2; const y2 = b.y + HEIGHT / 2;
                  const bend = Math.max(14, (b.x - x1) / 2);
                  return <path key={`${e.from}-${e.to}`} className="on" d={`M${x1} ${y1}C${x1 + bend} ${y1} ${b.x - bend} ${y2} ${b.x} ${y2}`} />;
                })}
              </svg>
              {track.nodes.map(({ skill }) => (
                <button type="button" key={skill.id} data-skill={skill.id} className={`node ${skill.lesson_ids.length ? '' : 'placeholder'}`} aria-pressed={skill.id === selected}
                  tabIndex={skill.id === (selected ?? nodes[0]?.skill.id) ? 0 : -1}
                  style={{ left: at.get(skill.id)!.x, top: at.get(skill.id)!.y, width: column - GAP, height: HEIGHT }} onClick={() => onSelect(skill.id)} onKeyDown={(e) => move(e, skill.id)}>
                  <StateMark state={skill.state} /><span>{skill.title}</span><span className="sr">, {stateLabel(skill.state).toLowerCase()}{skill.lesson_ids.length ? '' : ', no lesson yet'}</span>{skill.id === next ? <em>next</em> : null}
                </button>
              ))}
            </div>
          </section>
        );
      })}
    </div>
  );
}
