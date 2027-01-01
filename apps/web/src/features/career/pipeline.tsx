import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Undo2 } from 'lucide-react';
import { type CSSProperties, type DragEvent, type KeyboardEvent, useEffect, useRef, useState } from 'react';
import { useNavigate, useParams } from 'react-router';
import { type Application, career, cq, type Stage } from '@/api/career';
import { useHotkeys, useStored } from '@/app/hooks';
import { plural } from '@/ui/format';
import { FirstVisit, NextStrip } from '@/ui/first-visit';
import { Button, Field, InlineError, Loaded, Overlay, Partial, toastError } from '@/ui/kit';
import { ApplicationSheet } from './application';
import { day, isFinal, rate, STAGE_ORDER, STAGES, today } from './shared';

const said = (a: Application) => `${a.job.title} at ${a.job.employer}`;
type Move = { app: Application; to: Stage };
export const overdue = (a: Application) => Boolean(a.follow_up_on && a.follow_up_on < today() && !isFinal(a.status));
export function FollowUp({ app }: { app: Application }) {
  if (!app.follow_up_on || isFinal(app.status)) return null;
  return <span className={overdue(app) ? 'warn' : 'muted'}>{overdue(app) ? 'Follow-up was due' : 'Follow up'} {day(app.follow_up_on)}</span>;
}
export default function Pipeline() {
  const { id } = useParams();
  const navigate = useNavigate();
  const client = useQueryClient();
  const [view, setView] = useStored<'board' | 'table'>('atlas.pipeline', 'board');
  const apps = useQuery(cq.applications());
  const stats = useQuery(cq.stats());
  const [last, setLast] = useState<{ id: string; text: string } | null>(null);
  const [asking, setAsking] = useState<Move | null>(null);
  const focusOn = useRef<string | null>(null);
  // The card moves together with the message about it. The other counts follow.
  const show = (a: Application) => {
    focusOn.current = a.id;
    client.setQueryData(cq.applications().queryKey, (old) => old && { ...old, items: old.items.map((x) => (x.id === a.id ? a : x)) });
    void client.invalidateQueries({ queryKey: ['career'] });
  };
  const move = useMutation({
    mutationFn: ({ app, to, on = today(), note = '' }: Move & { on?: string; note?: string }) => career.move(app.id, { to, on, note }),
    onSuccess: (a) => { setAsking(null); setLast({ id: a.id, text: `${said(a)} moved to ${STAGES[a.status]}.` }); show(a); },
    onError: (e, { to }) => { if (to !== 'applied') toastError(e); },
  });
  const undo = useMutation({ mutationFn: (appId: string) => career.undo(appId), onSuccess: (a) => { setLast(null); show(a); }, onError: toastError });
  // One step at a time, so that an undo and a move cannot overtake each other.
  const busy = move.isPending || undo.isPending;
  const ask = (m: Move) => {
    if (m.to === m.app.status || busy) return;
    move.reset();
    if (m.to === 'applied') setAsking(m); else move.mutate(m);
  };
  useHotkeys({ u: () => { if (last && !busy) undo.mutate(last.id); } });
  const board = useRef<HTMLDivElement>(null);
  const items = apps.data?.items;
  // A moved card is a new element in another column, so it has to take the focus back.
  // oxlint-disable-next-line react/exhaustive-effect-dependencies -- runs when the cards were redrawn
  useEffect(() => { if (focusOn.current) { board.current?.querySelector<HTMLElement>(`[data-card="${CSS.escape(focusOn.current)}"]`)?.focus(); focusOn.current = null; } }, [items]);
  return (
    <Loaded query={apps} lines={8}>{({ items: all, next_cursor }) => (
      <>
        {all.length ? (
          <div className="vc-pipeline" ref={board}>
            <header className="vc-pipe-head"><h1>Pipeline</h1>
              {stats.data ? <p className="muted">{plural(stats.data.applied, 'application')} sent by you in the last 90 days. Any answer: {rate(stats.data.response_rate)}. Interview: {rate(stats.data.interview_rate)}.</p> : <p className="muted">{stats.error ? 'The counts did not load.' : 'Counting'}</p>}
              <div className="row"><Button small variant="plain" aria-pressed={view === 'board'} onClick={() => setView('board')}>Board</Button><Button small variant="plain" aria-pressed={view === 'table'} onClick={() => setView('table')}>Table</Button></div></header>
            <NextUp items={all} onOpen={(a) => void navigate(`/vector/pipeline/${a.id}`)} />
            {view === 'board' ? <Board items={all} onMove={ask} onOpen={(a) => void navigate(`/vector/pipeline/${a.id}`)} /> : <Table items={all} onMove={ask} onOpen={(a) => void navigate(`/vector/pipeline/${a.id}`)} />}
            <Partial more={next_cursor} />
            <div className="vc-undo" role="status">{last ? <><span>{last.text}</span><Button small why={busy && 'Saving'} onClick={() => undo.mutate(last.id)}><Undo2 />Undo <kbd>U</kbd></Button></> : <span className="muted vc-keys">{view === 'board' ? 'Drag a card, or focus it and press Shift with an arrow key. ' : ''}Changing the stage only records what you did.</span>}</div>
          </div>
        ) : <FirstVisit title="Know where each application stands" action={<Button variant="primary" className="lg" onClick={() => void navigate('/vector/opportunities')}>Choose a job to track</Button>}
          steps={[{ title: 'Save a job', text: 'From its page, with one button.' }, { title: 'Prepare it', text: 'Draft a résumé or a letter from claims you confirmed.' }, { title: 'Apply yourself', text: 'Then record the day. Atlas never sends an application.' }, { title: 'Follow up', text: 'Set a date, and it comes first here when it is due.' }]}
          example={<div className="vc-ex-board">{([['Preparing', 'Evaluation engineer', 'Harbour Labs', ''], ['Applied', 'ML engineer', 'Linden AI', 'Follow-up due'], ['Interview', 'Data engineer', 'Oak Metrics', '']] as const).map(([stage, title, at, due]) => <div key={stage}><p className="muted">{stage}</p><div className="vc-ex-card"><strong>{title}</strong><span className="muted">{at}</span>{due ? <span className="warn">{due}</span> : null}</div></div>)}</div>}>
          Every job you save moves through the same stages here, from the first look to the offer.
        </FirstVisit>}
        {asking ? <AppliedDialog move={asking} error={move.error} busy={move.isPending} onClose={() => setAsking(null)} onSave={(on, note) => move.mutate({ ...asking, on, note })} /> : null}
        {id ? <ApplicationSheet id={id} onClose={() => void navigate('/vector/pipeline')} /> : null}
      </>
    )}</Loaded>
  );
}
function AppliedDialog({ move, error, busy, onClose, onSave }: { move: Move; error: unknown; busy: boolean; onClose: () => void; onSave: (on: string, note: string) => void }) {
  const [on, setOn] = useState(today());
  const [note, setNote] = useState('');
  return (
    <Overlay title="Record that you applied" open onClose={onClose}><form className="stack" onSubmit={(e) => { e.preventDefault(); if (on && !busy) onSave(on, note); }}>
      <p>{move.app.job.title} at {move.app.job.employer}. Atlas did not send anything. Record this after you applied yourself.</p>
      <Field label="Date you applied"><input className="input" type="date" required max={today()} value={on} onChange={(e) => setOn(e.target.value)} /></Field>
      <Field label="Note"><input className="input" value={note} onChange={(e) => setNote(e.target.value)} /></Field>
      <InlineError error={error} /><div className="row"><Button type="submit" variant="primary" why={on ? busy && 'Saving' : 'Choose the date'}>I applied</Button><Button variant="plain" onClick={onClose}>Not yet</Button></div>
    </form></Overlay>
  );
}

/** The application that needs the owner first: a follow-up that was due, then the next date, then one not sent yet. */
function NextUp({ items, onOpen }: { items: Application[]; onOpen: (a: Application) => void }) {
  const dated = items.filter((a) => a.follow_up_on && !isFinal(a.status)).toSorted((a, b) => a.follow_up_on!.localeCompare(b.follow_up_on!));
  const late = dated.filter(overdue);
  const a = late[0] ?? items.find((x) => x.status === 'preparing') ?? dated[0] ?? items.find((x) => x.status === 'saved');
  if (!a) return null;
  const sent = a.applied_on ? `You applied on ${day(a.applied_on)}. ` : '';
  const [title, why] = overdue(a) ? [`Follow up with ${a.job.employer}`, `${sent}The follow-up was due ${day(a.follow_up_on)}${late.length > 1 ? `, and ${plural(late.length - 1, 'other')} ${late.length === 2 ? 'is' : 'are'} late too` : ''}.`]
    : a.status === 'preparing' ? [`Finish the application to ${a.job.employer}`, a.drafts.length ? `${plural(a.drafts.length, 'draft')} started, not sent yet.` : 'No draft yet, and not sent.']
      : a.follow_up_on ? [`Next: ${a.job.employer}`, `${sent}Follow up on ${day(a.follow_up_on)}.`] : [`Start the application to ${a.job.employer}`, a.drafts.length ? `${plural(a.drafts.length, 'draft')} written, not sent yet.` : 'You saved it and did nothing with it yet.'];
  return <div className="vc-next"><NextStrip title={title} action={<Button variant="primary" onClick={() => onOpen(a)}>Open application</Button>}>{a.job.title}. {why}</NextStrip></div>;
}
type ViewProps = { items: Application[]; onMove: (m: Move) => void; onOpen: (a: Application) => void };
function Board({ items, onMove, onOpen }: ViewProps) {
  const [dragged, setDragged] = useState<Application | null>(null);
  const [over, setOver] = useState<Stage | null>(null);
  const root = useRef<HTMLDivElement>(null);
  const column = (stage: Stage) => items.filter((a) => a.status === stage);
  const keys = (e: KeyboardEvent, app: Application) => {
    const by = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] }[e.key];
    if (!by || e.metaKey || e.ctrlKey || e.altKey) return;
    e.preventDefault();
    const at = STAGE_ORDER.indexOf(app.status);
    if (e.shiftKey) { const to = STAGE_ORDER[at + by[0]!]; if (by[0] && to) onMove({ app, to }); return; }
    const row = column(app.status).indexOf(app);
    let next = column(app.status)[row + by[1]!];
    if (by[0]) for (let c = at + by[0]; c >= 0 && c < STAGE_ORDER.length; c += by[0]) { const list = column(STAGE_ORDER[c]!); if (list.length) { next = list[Math.min(row, list.length - 1)]; break; } }
    if (next) root.current?.querySelector<HTMLElement>(`[data-card="${CSS.escape(next.id)}"]`)?.focus();
  };
  const drop = (stage: Stage) => ({
    onDragOver: (e: DragEvent) => { if (dragged) { e.preventDefault(); setOver(stage); } },
    onDragLeave: () => setOver((o) => (o === stage ? null : o)),
    onDrop: (e: DragEvent) => { e.preventDefault(); setOver(null); if (dragged) onMove({ app: dragged, to: stage }); setDragged(null); },
  });
  return (
    <div className="vc-board" ref={root} style={{ '--stages': STAGE_ORDER.map((s) => (column(s).length ? 'minmax(170px, 1fr)' : '114px')).join(' ') } as CSSProperties} data-dragging={dragged ? true : undefined}>
      {STAGE_ORDER.map((stage) => (
        <section key={stage} aria-label={`${STAGES[stage]}, ${column(stage).length}`} data-empty={!column(stage).length || undefined} className={`vc-col ${isFinal(stage) ? 'final' : ''} ${over === stage ? 'over' : ''}`} {...drop(stage)}>
          <h2>{STAGES[stage]} <span className="muted">{column(stage).length}</span></h2>
          <ul>{column(stage).map((a) => (
            <li key={a.id}><button type="button" className="vc-card" data-card={a.id} draggable onDragStart={(e) => { e.dataTransfer.setData('text/plain', a.id); e.dataTransfer.effectAllowed = 'move'; setDragged(a); }} onDragEnd={() => { setDragged(null); setOver(null); }} onKeyDown={(e) => keys(e, a)} onClick={() => onOpen(a)}>
              <strong>{a.job.title}</strong><span className="muted">{a.job.employer}</span><FollowUp app={a} /></button></li>))}</ul>
        </section>))}
    </div>
  );
}
type Sort = 'follow_up_on' | 'status' | 'employer';
function Table({ items, onMove, onOpen }: ViewProps) {
  const [sort, setSort] = useState<Sort>('follow_up_on');
  const [down, setDown] = useState(false);
  const key = (a: Application) => (sort === 'employer' ? a.job.employer.toLowerCase() : sort === 'status' ? String(STAGE_ORDER.indexOf(a.status)) : a.follow_up_on);
  // Without a date there is nothing to sort by, so those rows stay last in both directions.
  const rows = items.toSorted((a, b) => { const [x, y] = [key(a), key(b)]; if (x === null || y === null) return x === y ? 0 : x === null ? 1 : -1; return (down ? -1 : 1) * x.localeCompare(y); });
  const head = (id: Sort, label: string) => <th aria-sort={sort === id ? (down ? 'descending' : 'ascending') : 'none'}><button type="button" className="vc-sort" onClick={() => { setDown(sort === id && !down); setSort(id); }}>{label}<span aria-hidden>{sort === id ? (down ? ' ↓' : ' ↑') : ''}</span></button></th>;
  return (
    <div className="table-wrap panel"><table className="table"><thead><tr><th>Job</th>{head('employer', 'Employer')}{head('status', 'Stage')}<th>Applied</th>{head('follow_up_on', 'Follow up')}</tr></thead>
      <tbody>{rows.map((a) => <tr key={a.id}><td><button type="button" className="link" data-card={a.id} onClick={() => onOpen(a)}>{a.job.title}</button></td><td>{a.job.employer}</td>
        <td><select className="input" aria-label={`Stage of ${a.job.title}`} value={a.status} disabled={isFinal(a.status)} onChange={(e) => onMove({ app: a, to: e.target.value as Stage })}>{STAGE_ORDER.map((s) => <option key={s} value={s}>{STAGES[s]}</option>)}</select></td>
        <td>{day(a.applied_on, 'not yet')}</td><td className={overdue(a) ? 'warn' : ''}>{day(a.follow_up_on, 'not set')}{overdue(a) ? ', overdue' : ''}</td></tr>)}</tbody></table></div>
  );
}
