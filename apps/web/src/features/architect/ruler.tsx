import type { Simulation, Span, SpanKind, Trace } from '@/api/architect';
import { duration } from '@/ui/format';

export const KIND: Record<SpanKind, string> = { model: 'Model', tool: 'Tools', local: 'This computer', queue: 'Waiting in the queue', unknown: 'Not measured' };
const ORDER: SpanKind[] = ['model', 'tool', 'local', 'queue', 'unknown'];
const STATE: Partial<Record<Span['state'], string>> = { failed: 'failed', running: 'still running', cancelled: 'stopped', lost: 'the worker stopped' };
const size = (s: Span) => (s.end_ms === null ? 'end unknown' : duration(s.end_ms - s.start_ms));
/** At most six marks, at 1, 2 or 5 times a power of ten. */
export function ticks(total: number): number[] {
  const raw = total / 5; const power = 10 ** Math.floor(Math.log10(raw || 1)); const step = Math.max(1, [1, 2, 5, 10].map((n) => n * power).find((n) => n >= raw) ?? power);
  return Array.from({ length: Math.floor(total / step) + 1 }, (_, i) => i * step);
}
/** All steps on one scale, so that steps at the same time stand below each other. */
export function Ruler({ trace: t, chosen = [], toggle }: { trace: Trace | Simulation; chosen?: string[]; toggle?: (id: string) => void }) {
  const last = Math.max(1, ...t.spans.map((s) => s.end_ms ?? s.start_ms));
  const total = t.wall_ms ?? last * 1.5;
  const at = (ms: number) => `${Math.min(100, (ms / total) * 100)}%`;
  return (
    <div className="lm-ruler" role="group" aria-label={t.run ? 'Steps on one time scale' : 'Simulated steps on one time scale'}>
      <div className="lm-span lm-scale" aria-hidden><span /><span className="lm-track">{ticks(total).filter((m) => m < total * 0.94).map((m) => <i key={m} style={{ left: at(m) }}>{m === 0 ? '0' : duration(m).replace('.0 s', ' s')}</i>)}</span><span /></div>
      {t.spans.map((s) => {
        const critical = t.critical_path.includes(s.id);
        const bar = <><span className="lm-span-name"><span className="clip">{s.label}</span>{STATE[s.state] ? <small className={s.state === 'failed' || s.state === 'lost' ? 'bad' : 'muted'}>{STATE[s.state]}</small> : null}</span>
          <span className="lm-track">{ticks(total).map((m) => <i key={m} style={{ left: at(m) }} />)}<b className={s.kind} data-critical={critical || undefined} data-open={s.end_ms === null || undefined} data-failed={s.state === 'failed' || undefined} style={{ left: at(s.start_ms), right: `calc(100% - ${at(s.end_ms ?? total)})` }} /></span>
          <span className="num">{size(s)}</span><span className="sr">{`, ${KIND[s.kind].toLowerCase()}, starts at ${duration(s.start_ms)}${critical ? ', on the critical path' : ''}`}</span></>;
        return toggle && s.kind !== 'unknown' ? <button key={s.id} type="button" className="lm-span" aria-pressed={chosen.includes(s.id)} onClick={() => toggle(s.id)}>{bar}</button> : <div key={s.id} className="lm-span">{bar}</div>;
      })}
    </div>
  );
}
/** Where the time went. Every moment is counted once. */
export function Shares({ trace: t }: { trace: Trace | Simulation }) {
  const rows = ORDER.map((kind) => ({ kind, ms: t.by_kind[kind] })).filter((r) => r.ms !== 0);
  if (t.wall_ms === null || !t.wall_ms) return <p className="muted">How the time was spent is unknown, because the run was not measured to its end.</p>;
  return <div className="lm-shares"><div className="lm-stack" aria-hidden>{rows.map((r) => <i key={r.kind} className={r.kind} style={{ flexGrow: r.ms ?? 0 }} />)}</div><dl>{rows.map((r) => <div key={r.kind}><dt><i className={r.kind} aria-hidden />{KIND[r.kind]}</dt><dd>{r.ms === null ? 'unknown' : `${duration(r.ms)}, ${((r.ms / t.wall_ms!) * 100).toFixed(r.ms / t.wall_ms! < 0.1 ? 1 : 0)}%`}</dd></div>)}</dl></div>;
}
