import { useQuery } from '@tanstack/react-query';
import { ChevronRight } from 'lucide-react';
import { Fragment, useState } from 'react';
import { q } from '@/api/endpoints';
import type { Skill } from '@/api/types';
import { date, dateTime, duration, words } from '@/ui/format';
import { FirstVisit } from '@/ui/first-visit';
import { Button, Loaded, Overlay } from '@/ui/kit';
import { Code } from '@/ui/markdown';
import { Status } from '@/ui/status';
import { attemptSummary, CONFIDENCE, FirstStep, StateMark, STATES } from './shared';

export default function Evidence() {
  const skills = useQuery(q.skills());
  const evidence = useQuery(q.evidence());
  const [open, setOpen] = useState<string | null>(null);
  const [attempt, setAttempt] = useState<string | null>(null);
  const [all, setAll] = useState(false);
  return (
    <Loaded query={skills} lines={8}>{(graph) => <Loaded query={evidence} lines={8}>{({ rows }) => {
      if (!rows.some((r) => r.items.length)) return (
        <FirstVisit title="See what you can really do" action={<FirstStep label="Open Code Lab" />}
          steps={STATES.slice(1).map((x) => ({ title: x.label, text: `${x.meaning}.` }))} stepsTitle="What a state means"
          example={<div className="stack"><strong className="ex-title">Shapes and broadcasting</strong><ol className="ladder">{STATES.slice(1).map((x, i) => <li key={x.id} data-on={i < 2} data-here={i === 1}><StateMark state={i < 2 ? x.id : 'not_assessed'} size={18} /><span>{x.label}</span></li>)}</ol><div className="ex-lines"><p><span>Centre the columns, no hints</span><span className="muted">4 of 4 tests</span></p><p><span>Centre the columns, 2 hints</span><span className="muted">4 of 4 tests</span></p></div></div>}>
          Each attempt you submit is kept with its code, its tests and any help you used. Only that moves a skill, never the time you spent.
        </FirstVisit>);
      const visible = (s: Skill) => all || s.state !== 'not_assessed' || rows.some((r) => r.skill_id === s.id && r.items.length > 0);
      return (
        <div className="page">
          <div className="page-head"><div><h1>Evidence</h1><p>A state moves only when you submit work or pass a later review. Confidence is what you said, and never moves it.</p></div><Button small onClick={() => setAll(!all)}>{all ? 'Only skills with evidence' : `All ${graph.skills.length} skills`}</Button></div>
          <div className="table-wrap panel"><table className="table matrix">
            <thead><tr><th>Skill</th>{STATES.map((s) => <th key={s.id} className="state-cell" title={s.meaning}>{s.label}</th>)}<th className="num">Unaided passes</th><th className="num">Assisted passes</th><th className="num">Failed</th><th>Confidence</th><th>Retained since</th></tr></thead>
            {graph.tracks.map((track) => {
              const shown = graph.skills.filter((s) => s.track === track.slug && visible(s));
              return shown.length ? <tbody key={track.slug}><tr className="track-row"><th colSpan={10} scope="rowgroup">{track.title}</th></tr>{shown.map((s) => {
                const row = rows.find((r) => r.skill_id === s.id);
                const state = row?.state ?? s.state;
                const reached = STATES.findIndex((x) => x.id === state);
                return (
                  <Fragment key={s.id}>
                    <tr>
                      <th scope="row">{row?.items.length ? <button type="button" className="expander" aria-expanded={open === s.id} onClick={() => setOpen(open === s.id ? null : s.id)}><ChevronRight aria-hidden />{s.title}</button> : <span className="no-expander">{s.title}</span>}</th>
                      {STATES.map((x, i) => <td key={x.id} className={`state-cell ${i <= reached && reached > 0 ? 'reached' : ''}`}>{x.id === state ? <><StateMark state={state} size={16} /><span className="sr">{x.label}</span></> : null}</td>)}
                      <td className="num">{row?.independent_passes ?? 0}</td><td className="num">{row?.assisted_passes ?? 0}</td><td className="num">{row?.failed ?? 0}</td><td className="muted">{s.confidence === null ? 'unknown' : CONFIDENCE[s.confidence]}</td><td className="muted">{date(row?.retained_at, 'not yet')}</td>
                    </tr>
                    {open === s.id && row ? <tr className="drill"><td colSpan={10}><ul>{row.items.map((i) => <li key={i.attempt_id}><span>{date(i.at)}</span><span>{attemptSummary(i)}</span><Button small onClick={() => setAttempt(i.attempt_id)}>Open attempt</Button></li>)}</ul></td></tr> : null}
                  </Fragment>
                );
              })}</tbody> : null;
            })}
          </table></div>
          <Overlay kind="center wide" title="Attempt" open={Boolean(attempt)} onClose={() => setAttempt(null)}>{attempt ? <AttemptRecord id={attempt} /> : null}</Overlay>
        </div>
      );
    }}</Loaded>}</Loaded>
  );
}
function AttemptRecord({ id }: { id: string }) {
  const attempt = useQuery(q.attempt(id));
  return <Loaded query={attempt}>{(a) => <div className="stack loose">
    <dl className="kv"><dt>Result</dt><dd><Status value={a.status} /></dd><dt>When</dt><dd>{dateTime(a.created_at)}</dd><dt>Help</dt><dd>{a.assisted ? `${a.hints_used} hints${a.solution_viewed ? ' and the solution' : ''}` : 'none'}</dd><dt>Time</dt><dd>{duration(a.duration_ms)}</dd><dt>Code hash</dt><dd><code>{a.code_hash?.slice(0, 16) ?? 'not recorded'}</code></dd></dl>
    <ul className="tests">{a.tests.map((t) => <li key={t.name}><Status value={t.status} label={words(t.name.replace(/^test_/, ''))} /></li>)}</ul>
    {a.code ? <Code code={a.code} label="Submitted code" /> : <p className="muted">No code was stored with this attempt.</p>}
  </div>}</Loaded>;
}
