import { useQuery } from '@tanstack/react-query';
import { CircleAlert, CircleCheck, CircleDashed, CircleX } from 'lucide-react';
import { useCallback, useState } from 'react';
import { Link } from 'react-router';
import { type Alternative, type AlternativeKind, type Cell, type CellSource, type Column, type Decision, type FeatureState, intel, intelQ, type Matrix, type MatrixRow, type Price, type Snapshot, type SnapshotInput } from '@/api/intel';
import { useHotkeys, useMedia, useParam } from '@/app/hooks';
import { date, plural } from '@/ui/format';
import { FirstVisit, NextStrip } from '@/ui/first-visit';
import { Button, Field, InlineError, Loaded, Overlay, SaveError } from '@/ui/kit';
import { AddButton, badUrl, Confirm, Frame, Line, readNumber, scope, Source, STATE, today, useAct, useForm } from './shared';

const KIND: Record<AlternativeKind, string> = { manual: 'What you do today', nothing: 'Do nothing', direct: 'Same purpose', substitute: 'Another way', built_in: 'Built into a tool you have' };
const OPTION: Record<FeatureState, string> = { observed: 'Does it, and I saw it', vendor_claimed: 'The vendor says it does', unavailable: 'Does not do it', contradicted: 'This page contradicts itself', unknown: 'Unknown, clear the cell' };
/** Why a cell is empty. Nobody looked, the look failed, and nothing was written down are three different things. */
const gap = (c: Column) => (c.snapshot ? 'Nothing recorded' : c.last_check?.check === 'failed' ? 'Could not be checked' : 'Not checked');
type Open = { kind: 'cell'; column: string; task: string } | { kind: 'record'; column: string; task: string } | { kind: 'page'; alternative: string } | { kind: 'alternative'; id: string } | { kind: 'task'; task: string } | null;

export default function Alternatives() {
  return <Frame>{(d) => <Desk key={d.id} decision={d} />}</Frame>;
}
function Desk({ decision: d }: { decision: Decision }) {
  const [only, setOnly] = useParam('differences');
  const matrix = useQuery({ ...intelQ.matrix(d.id, only === '1'), placeholderData: (old) => old });
  const phone = useMedia('(max-width: 720px)');
  const [open, setOpen] = useState<Open>(null);
  const [form, setForm] = useForm();
  /** A page that was just saved. Its column opens next, so that its words can be marked. */
  const [made, setMade] = useState<string | null>(null);
  useHotkeys({ d: () => setOnly(only ? null : '1'), n: () => setForm('page') });
  const close = () => { setOpen(null); setForm(null); };
  return (
    <div className="rd-desk">
      {matrix.data?.rows.length ? <div className="rd-tools"><h1>What exists, beside what you do today</h1><label className="check"><input type="checkbox" checked={only === '1'} onChange={(e) => setOnly(e.target.checked ? '1' : null)} />Only differences</label>
        <p className="muted" role="status">{matrix.data && only ? matrix.data.hidden ? `${plural(matrix.data.hidden, 'row')} hidden, the same everywhere` : 'No row is the same everywhere' : ''}</p>
        <div className="row"><Button small onClick={() => setForm('alternative')}>Add an alternative</Button><AddButton onClick={() => setForm('page')}>Save a page</AddButton></div></div> : null}
      <Loaded query={matrix} lines={9}>{(m) => { const at = (key: string) => m.columns.find((c) => c.key === key); const fresh = made ? m.columns.find((c) => c.snapshot?.id === made) : undefined; const row = open && 'task' in open ? m.rows.find((r) => r.task === open.task) : undefined; const column = open && 'column' in open ? at(open.column) : undefined; const cell = row && column ? row.cells[m.columns.indexOf(column)] : undefined;
        return <>
          {m.rows.length ? only ? null : <Gap matrix={m} decision={d.id} open={setOpen} /> : <Start matrix={m} open={setOpen} form={setForm} />}
          {m.rows.length || m.columns.some((c) => !['manual', 'nothing'].includes(c.alternative.kind)) ? phone ? <Pair matrix={m} open={setOpen} /> : <Wide matrix={m} open={setOpen} /> : null}
          {column && cell && open?.kind === 'cell' ? <SourceCard column={column} cell={cell} task={open.task} change={() => setOpen({ ...open, kind: 'record' })} close={close} /> : null}
          {column?.snapshot && open?.kind === 'record' ? <Overlay open onClose={close} kind="center wide" title={open.task ? `${column.alternative.name}: ${open.task}` : `What ${column.alternative.name} can do`}><Record column={column} task={open.task} tasks={m.rows.map((r) => r.task)} old={cell} close={close} /></Overlay> : null}
          {fresh ? <Overlay open onClose={() => setMade(null)} kind="center wide" title={`What ${fresh.alternative.name} can do`}><Record column={fresh} task="" tasks={m.rows.map((r) => r.task)} old={undefined} close={() => setMade(null)} /></Overlay> : null}
          <Overlay open={form === 'page' || open?.kind === 'page'} onClose={close} kind="center wide" title="Save a page"><PageForm list={unique(m)} first={open?.kind === 'page' ? open.alternative : undefined} close={(s) => { close(); if (s?.check === 'ok') setMade(s.id); }} /></Overlay>
          <Overlay open={form === 'alternative'} onClose={close} title="Add an alternative"><AlternativeForm decision={d.id} alternative={null} close={close} /></Overlay>
          {open?.kind === 'alternative' ? <AlternativeCard key={open.id} alternative={m.columns.find((c) => c.alternative.id === open.id)?.alternative} page={() => setOpen({ kind: 'page', alternative: open.id })} close={close} /> : null}
          {open?.kind === 'task' && row ? <TaskCard decision={d.id} row={row} close={close} /> : null}
        </>; }}</Loaded>
    </div>
  );
}
/** The gap to close first: a side that nobody looked at comes before single open answers, and what you do today before all others. */
const ORDER: AlternativeKind[] = ['manual', 'nothing', 'direct', 'substitute', 'built_in'];
function Gap({ matrix: m, decision, open }: { matrix: Matrix; decision: string; open: (next: Open) => void }) {
  const gaps = m.columns.map((column, i) => ({ column, tasks: m.rows.filter((r) => r.cells[i]!.state === 'unknown').map((r) => r.task) })).filter((g) => g.tasks.length)
    .toSorted((a, b) => Number(Boolean(a.column.snapshot)) - Number(Boolean(b.column.snapshot)) || ORDER.indexOf(a.column.alternative.kind) - ORDER.indexOf(b.column.alternative.kind) || b.tasks.length - a.tasks.length);
  const g = gaps[0];
  if (!g) return <div className="rd-gap"><NextStrip title="Every task has an answer" action={<Link className="btn primary" to={`/radar/decisions/${decision}`}>Back to the decision</Link>}>Nothing is open in this comparison.</NextStrip></div>;
  const { column: c, tasks } = g;
  const name = c.alternative.name;
  const title = c.snapshot ? `${name} has open answers` : c.last_check?.check === 'failed' ? `${name} could not be checked` : `${name} is not checked yet`;
  const many = tasks.length === 1 ? `It has no answer for "${tasks[0]!}".` : `It has no answer for ${tasks.length} of ${m.rows.length} tasks.`;
  return <div className="rd-gap"><NextStrip title={title} action={c.snapshot ? <Button variant="primary" onClick={() => open({ kind: 'record', column: c.key, task: tasks[0]! })}>Mark the words</Button> : <Button variant="primary" onClick={() => open({ kind: 'page', alternative: c.alternative.id })}>Save a page about it</Button>}>{many}{c.alternative.kind === 'manual' ? ' You compare everything else with it.' : ''}</NextStrip></div>;
}
const exampleCell = (state: FeatureState, text = '') => <td><span className="rd-cell" data-state={state}><strong><State state={state} />{state === 'unknown' ? 'Not checked' : STATE[state]}</strong>{text ? <span>{text}</span> : null}</span></td>;
/** The way to the first row. The step that comes next has the button. */
function Start({ matrix: m, open, form }: { matrix: Matrix; open: (next: Open) => void; form: (next: string) => void }) {
  const others = m.columns.filter((c) => !['manual', 'nothing'].includes(c.alternative.kind));
  const read = m.columns.find((c) => c.snapshot);
  const next = read ? 2 : others.length ? 1 : 0;
  const action = next === 0 ? <Button variant="primary" className="lg" onClick={() => form('alternative')}>Add an alternative</Button> : next === 1 ? <><Button variant="primary" className="lg" onClick={() => form('page')}>Save a page</Button><Button className="lg" onClick={() => form('alternative')}>Add an alternative</Button></> : <Button variant="primary" className="lg" onClick={() => read && open({ kind: 'record', column: read.key, task: '' })}>Mark the words</Button>;
  return <FirstVisit title="See what exists before you build" action={action}
    example={<div className="rd-matrix"><table><thead><tr><th scope="col">Task</th><th scope="col"><span className="rd-name">Paper list</span>What you do today</th><th scope="col"><span className="rd-name">Listable</span>Same purpose</th></tr></thead><tbody><tr><th scope="row">Share it at home</th>{exampleCell('unavailable', 'One copy')}{exampleCell('vendor_claimed', 'Up to five people')}</tr><tr><th scope="row">Use it in the shop</th>{exampleCell('observed', 'Always works')}{exampleCell('unknown')}</tr></tbody></table></div>}
    steps={[{ title: 'Add an alternative', text: 'A tool with the same purpose, or a feature in a tool that you have.', done: next > 0 }, { title: 'Save a page about it', text: 'Paste what the page says. It is kept with its date, so that later changes show.', done: next > 1 }, { title: 'Mark what it can do', text: 'Name a task and mark the words that prove it. That makes the first row.' }]}>Each answer stands on words that you marked on a page. What nobody checked stays unknown.</FirstVisit>;
}
const unique = (m: Matrix) => [...new Map(m.columns.map((c) => [c.alternative.id, c.alternative])).values()];

// ---- The matrix
const SIGN = { observed: CircleCheck, vendor_claimed: CircleDashed, contradicted: CircleAlert, unavailable: CircleX, unknown: null } as const;
function State({ state }: { state: FeatureState }) {
  const Icon = SIGN[state];
  return Icon ? <Icon aria-hidden /> : null;
}
function Head({ column: c, open }: { column: Column; open: (next: Open) => void }) {
  return <><button type="button" className="rd-name" onClick={() => open({ kind: 'alternative', id: c.alternative.id })}>{c.alternative.name}</button>
    {c.snapshot || KIND[c.alternative.kind] !== c.alternative.name ? <span>{c.snapshot ? scope(c.snapshot) : KIND[c.alternative.kind]}</span> : null}
    <span>{c.snapshot ? <>Checked {date(c.snapshot.observed_on)}{c.snapshot.stale ? <b className="warn">, over 90 days ago</b> : null}</> : c.last_check ? null : 'Not checked yet'}</span>
    {c.last_check?.check === 'failed' ? <span className="bad">Check failed {date(c.last_check.observed_on)}</span> : null}</>;
}
function CellButton({ row, column: c, cell, open }: { row: MatrixRow; column: Column; cell: Cell; open: (next: Open) => void }) {
  const empty = cell.state === 'unknown';
  const press = () => open(!empty ? { kind: 'cell', column: c.key, task: row.task } : c.snapshot ? { kind: 'record', column: c.key, task: row.task } : { kind: 'page', alternative: c.alternative.id });
  return <button type="button" className="rd-cell" data-state={cell.state} onClick={press}><span className="sr">{`${c.alternative.name}, ${row.task}:`}</span>{' '}<strong><State state={cell.state} />{empty ? gap(c) : STATE[cell.state]}</strong>{' '}{empty ? null : <span>{cell.conflict ? plural(cell.sources.length, 'source') : cell.text}</span>}</button>;
}
const priceOf = (m: Matrix, c: Column) => m.prices.find((p) => p.column_key === c.key);
/** With one known answer there is nothing to compare yet, and the empty cells already say so. */
const several = (m: Matrix, r: MatrixRow) => r.cells.filter((c, i) => c.state !== 'unknown' && !['manual', 'nothing'].includes(m.columns[i]!.alternative.kind)).length > 1;
/** The reasons once each. "Plan differs: A, B" and "Plan differs: B, A" are one, and an empty cell already says that it is not known. */
const fair = (why: string[]) => { const once = new Map(why.filter((w) => !w.startsWith('Not known for ')).map((w) => { const [head, list] = w.split(': '); return [list ? `${head}: ${list.split(', ').toSorted().join(', ')}` : w, w]; })); return once.size ? `Not like for like. ${[...once.values()].join('. ')}.` : null; };
function Wide({ matrix: m, open }: { matrix: Matrix; open: (next: Open) => void }) {
  return (
    // oxlint-disable-next-line jsx-a11y/no-noninteractive-tabindex
    <div className="rd-matrix" tabIndex={0} role="region" aria-label="Comparison"><table style={{ minWidth: 210 + 172 * m.columns.length }}>
      <thead><tr><th scope="col">Task</th>{m.columns.map((c) => <th key={c.key} scope="col" data-today={c.alternative.kind === 'manual' || undefined}><Head column={c} open={open} /></th>)}</tr></thead>
      <tbody>{m.prices.length ? <tr><th scope="row"><span>Price</span>{fair(m.prices[0]!.why_not) ? <small>{fair([...new Set(m.prices.flatMap((p) => p.why_not))])}</small> : null}</th>{m.columns.map((c) => <td key={c.key} className="rd-price" data-today={c.alternative.kind === 'manual' || undefined}>{priceOf(m, c)?.shown ?? <span className="muted">{c.snapshot ? 'No price recorded' : gap(c)}</span>}</td>)}</tr> : null}
        {m.rows.map((r) => <tr key={r.task}><th scope="row"><button type="button" className="rd-name" onClick={() => open({ kind: 'task', task: r.task })}>{r.task}</button>{several(m, r) && fair(r.why_not) ? <small>{fair(r.why_not)}</small> : null}</th>{r.cells.map((cell, i) => <td key={m.columns[i]!.key} data-today={m.columns[i]!.alternative.kind === 'manual' || undefined}><CellButton row={r} column={m.columns[i]!} cell={cell} open={open} /></td>)}</tr>)}</tbody>
    </table></div>
  );
}
/** On a phone: what you do today beside one alternative. */
function Pair({ matrix: m, open }: { matrix: Matrix; open: (next: Open) => void }) {
  const [chosen, choose] = useParam('beside');
  const today2 = m.columns.find((c) => c.alternative.kind === 'manual') ?? m.columns[0]!;
  const others = m.columns.filter((c) => c !== today2);
  const other = others.find((c) => c.key === chosen) ?? others.find((c) => c.snapshot) ?? others[0];
  const pair = other ? [today2, other] : [today2];
  return (
    <div className="rd-pair">
      <Field label="Compare what you do today with"><select className="input" value={other?.key} onChange={(e) => choose(e.target.value)}>{others.map((c) => <option key={c.key} value={c.key}>{c.alternative.name}{c.snapshot?.plan ? `, ${c.snapshot.plan}` : ''}</option>)}</select></Field>
      <div className="rd-pair-row rd-pair-head">{pair.map((c) => <div key={c.key}><Head column={c} open={open} /></div>)}</div>
      {m.prices.length ? <section aria-label="Price"><h2>Price</h2><div className="rd-pair-row">{pair.map((c) => <p key={c.key} className="rd-price">{priceOf(m, c)?.shown ?? <span className="muted">{c.snapshot ? 'No price recorded' : gap(c)}</span>}</p>)}</div></section> : null}
      {m.rows.map((r) => <section key={r.task} aria-label={r.task}><h2><button type="button" className="rd-name" onClick={() => open({ kind: 'task', task: r.task })}>{r.task}</button></h2><div className="rd-pair-row">{pair.map((c) => <CellButton key={c.key} row={r} column={c} cell={r.cells[m.columns.indexOf(c)]!} open={open} />)}</div></section>)}
    </div>
  );
}

// ---- One cell and its sources
const cut = (text: string, start: number, end: number) => { const all = Array.from(text); return [all.slice(0, start), all.slice(start, end), all.slice(end)].map((x) => x.join('')) as [string, string, string]; };
/** Scrolls only the page text, not the card around it. */
const intoView = (mark: HTMLElement | null) => { const box = mark?.parentElement; if (box) box.scrollTop = mark.offsetTop - box.offsetTop - 40; };
function Passage({ source: s, name }: { source: CellSource; name: string }) {
  const page = useQuery(intelQ.snapshot(s.snapshot_id));
  return <Loaded query={page} lines={4}>{(p) => { const [before, quoted, after] = s.quote && p.text ? cut(p.text, s.quote.start, s.quote.end) : ['', '', p.text ?? ''];
    return <section className="stack tight" aria-label={name}><h3>{STATE[s.state]}{s.text ? `: ${s.text}` : ''}</h3><p className="muted">{scope(p)}, read on {date(p.observed_on)}{p.page_version ? `, version ${p.page_version}` : ''}{p.stale ? '. Over 90 days old' : ''}</p><p><Source url={p.url} /></p>
      {/* oxlint-disable-next-line jsx-a11y/no-noninteractive-tabindex */}
      <div className="rd-page" role="region" tabIndex={0} aria-label={`Text of the page, ${name.toLowerCase()}`}>{before}<mark ref={intoView}>{quoted}</mark>{after}</div></section>; }}</Loaded>;
}
function SourceCard({ column: c, cell, task, change, close }: { column: Column; cell: Cell; task: string; change: () => void; close: () => void }) {
  return <Overlay open onClose={close} kind="sheet" title={`${c.alternative.name}: ${task}`}><div className="stack loose">
    {cell.conflict ? <p className="note bad-edge">{cell.sources.length > 1 ? 'These sources were read on the same day and disagree. Try it yourself to settle it.' : 'You marked this page as contradicting itself.'}</p> : cell.state === 'vendor_claimed' ? <p className="note">Only the vendor says so. Nobody here has seen it work.</p> : null}
    {cell.sources.map((s, i) => <Passage key={s.snapshot_id} source={s} name={`Source ${i + 1}`} />)}<div><Button onClick={change}>Change this cell</Button></div></div></Overlay>;
}
/** The words are marked in the page text, with the mouse or with Shift and the arrow keys. */
function Record({ column: c, task, tasks, old, close }: { column: Column; task: string; tasks: string[]; old: Cell | undefined; close: () => void }) {
  const pages = useQuery(intelQ.snapshots(c.alternative.id));
  const [f, setF] = useState({ page: old?.snapshot_id ?? c.snapshot!.id, task, state: old && old.state !== 'unknown' ? old.state : ('vendor_claimed' as FeatureState), text: old?.text ?? '' });
  const source = old?.sources.find((s) => s.snapshot_id === f.page);
  const [quote, setQuote] = useState<{ start: number; end: number; text: string } | null>(source?.quote ?? null);
  /** The browser's own event, because React's misses a selection that is made with touch handles. */
  const marking = useCallback((box: HTMLTextAreaElement | null) => {
    const read = () => { const { selectionStart: a, selectionEnd: b, value } = box!; if (b > a) { const start = Array.from(value.slice(0, a)).length; const text = value.slice(a, b); setQuote({ start, end: start + Array.from(text).length, text }); } };
    box?.addEventListener('select', read);
    return () => box?.removeEventListener('select', read);
  }, []);
  const act = useAct(() => intel.putFeature({ snapshot_id: f.page, task: f.task.trim(), state: f.state, text: f.text.trim(), quote: f.state === 'unknown' || !quote ? null : { start: quote.start, end: quote.end } }), { quiet: true, done: 'Cell saved', after: close });
  const why = act.isPending ? 'Saving' : !f.task.trim() ? 'Write the task' : f.state !== 'unknown' && !quote ? 'Mark the words on the page that say so' : null;
  return <form className="stack" onSubmit={(e) => { e.preventDefault(); if (!why) act.mutate(undefined); }}>
    {task ? null : <><Line label="Task" hint="What somebody wants to get done, in the same words for every alternative" value={f.task} onChange={(t) => setF({ ...f, task: t })} />{tasks.length ? <p className="muted">Already compared: {tasks.join(', ')}</p> : null}</>}
    <Loaded query={pages} lines={4}>{({ items }) => { const good = items.filter((s) => s.check === 'ok'); const page = good.find((s) => s.id === f.page); return <>
      {good.length > 1 ? <Field label="Page"><select className="input" value={f.page} onChange={(e) => { setF({ ...f, page: e.target.value }); setQuote(old?.sources.find((s) => s.snapshot_id === e.target.value)?.quote ?? null); }}>{good.map((s) => <option key={s.id} value={s.id}>{date(s.observed_on)}, {scope(s)}{s.page_version ? `, ${s.page_version}` : ''}{s.url ? `, ${s.url.replace(/^https?:\/\//, '')}` : ''}</option>)}</select></Field> : null}
      <div className="rd-two"><Field label="What the page says"><select className="input" value={f.state} onChange={(e) => setF({ ...f, state: e.target.value as FeatureState })}>{Object.entries(OPTION).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select></Field><Line label="In a few words" value={f.text} onChange={(text) => setF({ ...f, text })} /></div>
      {f.state === 'unknown' || !page ? null : <><Field label="Mark the words that say so" hint={f.state === 'unavailable' ? 'They must say that it is missing. If the page says nothing, it is unknown' : 'Use the mouse, or Shift and the arrow keys'}><textarea key={page.id} className="input" readOnly rows={7} value={page.text ?? ''} ref={marking} /></Field>
        <p role="status">{quote ? <>Marked: <mark>{quote.text}</mark></> : <span className="muted">Nothing is marked yet</span>}</p></>}</>; }}</Loaded>
    <InlineError error={act.error} /><div><Button type="submit" variant="primary" why={why}>{f.state === 'unknown' ? 'Clear the cell' : 'Save the cell'}</Button></div></form>;
}
function TaskCard({ decision, row, close }: { decision: string; row: MatrixRow; close: () => void }) {
  const [name, setName] = useState(row.task);
  const [gone, setGone] = useState(false);
  const act = useAct(() => intel.renameTask(decision, row.task, name.trim()), { quiet: true, done: 'Task renamed', after: close });
  const known = row.cells.filter((c) => c.state !== 'unknown').length;
  if (gone) return <Confirm title="Delete this row?" label="Delete the row" run={() => intel.deleteTask(decision, row.task)} close={close}><p>"{row.task}" and what you recorded in {plural(known, 'cell')} are removed. The saved pages stay.</p></Confirm>;
  return <Overlay open onClose={close} title="Task"><form className="stack" onSubmit={(e) => { e.preventDefault(); if (name.trim() && name.trim() !== row.task && !act.isPending) act.mutate(undefined); }}><Line label="Task" value={name} onChange={setName} /><p className="muted">{row.comparable ? 'The alternatives in this row are like for like.' : (fair(row.why_not) ?? `${row.why_not.join('. ')}.`)}</p><InlineError error={act.error} /><div className="row"><Button type="submit" variant="primary" why={act.isPending ? 'Saving' : !name.trim() ? 'Write the task' : name.trim() === row.task && 'Nothing changed'}>Rename</Button><Button variant="danger" onClick={() => setGone(true)}>Delete the row</Button></div></form></Overlay>;
}

// ---- Alternatives and pages
function AlternativeForm({ decision, alternative: a, close }: { decision: string; alternative: Alternative | null; close: () => void }) {
  const [f, setF] = useState({ version: a?.version ?? 0, name: a?.name ?? '', aliases: a?.aliases.join(', ') ?? '', kind: a?.kind ?? ('direct' as AlternativeKind), url: a?.url ?? '' });
  const body = { name: f.name.trim(), aliases: f.aliases.split(',').map((x) => x.trim()).filter(Boolean), kind: f.kind, url: f.url.trim() || null };
  const act = useAct(() => (a ? intel.saveAlternative(a.id, { version: f.version, ...body }) : intel.addAlternative({ decision_id: decision, ...body })), { quiet: true, done: a ? 'Saved' : 'Alternative added', after: close });
  const why = act.isPending ? 'Saving' : !body.name ? 'Write a name' : badUrl(f.url);
  return <form className="stack" onSubmit={(e) => { e.preventDefault(); if (!why) act.mutate(undefined); }}>
    <Line label="Name" value={f.name} onChange={(name) => setF({ ...f, name })} /><Field label="Kind"><select className="input" value={f.kind} onChange={(e) => setF({ ...f, kind: e.target.value as AlternativeKind })}>{Object.entries(KIND).filter(([k]) => k !== 'nothing' || a?.kind === 'nothing').map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select></Field>
    <Line label="Other names (optional)" hint="With commas. The same product cannot be added twice." value={f.aliases} onChange={(aliases) => setF({ ...f, aliases })} /><Line label="Address (optional)" value={f.url} onChange={(url) => setF({ ...f, url })} />
    <SaveError error={act.error} reload={() => { act.reset(); close(); }} /><div><Button type="submit" variant="primary" why={why}>{a ? 'Save' : 'Add'}</Button></div></form>;
}
function AlternativeCard({ alternative: a, page, close }: { alternative: Alternative | undefined; page: () => void; close: () => void }) {
  const pages = useQuery({ ...intelQ.snapshots(a?.id ?? ''), enabled: Boolean(a) });
  const [gone, setGone] = useState<'alternative' | Snapshot | null>(null);
  if (!a) return null;
  if (gone === 'alternative') return <Confirm title="Delete this alternative?" label="Delete the alternative" run={() => intel.deleteAlternative(a.id)} close={close}><p>"{a.name}" is removed from this comparison.</p></Confirm>;
  if (gone) return <Confirm title="Delete this page?" label="Delete the page" run={() => intel.deleteSnapshot(gone.id)} close={() => setGone(null)}><p>The saved text of {date(gone.observed_on)} and the cells that cite it are removed. Do this only when the wrong text was pasted. An older page that was right should stay, so that changes show.</p></Confirm>;
  const stays = a.kind === 'nothing' ? 'Every decision is compared with doing nothing' : pages.data?.items.length ? 'Delete its saved pages first' : pages.isLoading && 'Its pages are still loading';
  return <Overlay open onClose={close} kind="sheet" title={a.name}><div className="stack loose">
    <section className="stack"><div className="row spread"><h3>Saved pages</h3><AddButton onClick={page}>Save a page</AddButton></div><Loaded query={pages} lines={3}>{({ items }) => items.length ? <ul className="rd-pages">{items.map((s) => <li key={s.id}><div className="stack tight grow"><p>{date(s.observed_on)}{s.check === 'failed' ? <span className="bad"> Check failed</span> : null}</p><p className="muted">{s.check === 'failed' ? `${s.failure} This does not mean that something is missing.` : scope(s)}</p>{s.url ? <p><Source url={s.url} /></p> : null}{s.text ? <details><summary>Text of the page</summary><p className="rd-page">{s.text}</p></details> : null}</div><Button small variant="plain" aria-label={`Delete the page of ${date(s.observed_on)}${s.plan ? `, ${s.plan}` : ''}`} onClick={() => setGone(s)}>Delete</Button></li>)}</ul> : <p className="muted">Nothing was checked yet.</p>}</Loaded></section>
    <section className="stack"><h3>About it</h3><AlternativeForm decision={a.decision_id} alternative={a} close={close} /></section><div><Button small variant="danger" why={stays} onClick={() => setGone('alternative')}>Delete the alternative</Button></div></div></Overlay>;
}
const PERIOD: Record<Price['period'], string> = { month: 'a month', year: 'a year', once: 'once', free: 'free' };
function PageForm({ list, first, close }: { list: Alternative[]; first: string | undefined; close: (made?: Snapshot) => void }) {
  const [f, setF] = useState<SnapshotInput>({ alternative_id: first ?? list.find((a) => a.kind === 'direct')?.id ?? list[0]!.id, plan: null, region: null, user_type: null, observed_on: today(), page_version: null, url: null, price: null, text: '', check: 'ok', failure: null });
  const [price, setPrice] = useState({ amount: '', currency: 'USD', period: 'month' as Price['period'], per: '' });
  const failed = f.check === 'failed';
  const amount = price.period === 'free' ? 0 : readNumber(price.amount);
  const act = useAct(() => intel.addSnapshot({ ...f, text: failed ? '' : f.text, failure: failed ? f.failure : null, price: failed || amount === null || amount === undefined ? null : { amount, currency: price.currency.trim().toUpperCase(), period: amount === 0 ? 'free' : price.period, per: (price.per || null) as Price['per'] } }), { quiet: true, done: 'Page saved', after: close });
  const line = (key: 'plan' | 'region' | 'user_type' | 'page_version' | 'url', label: string, hint?: string) => <Line label={label} hint={hint} value={f[key] ?? ''} onChange={(text) => setF({ ...f, [key]: text.trim() ? text : null })} />;
  const why = act.isPending ? 'Saving' : failed ? !f.failure?.trim() && 'Say why it could not be read' : !f.text.trim() ? 'Paste the text of the page' : amount === undefined ? 'The price must be a number' : amount !== null && !/^[a-z]{3}$/i.test(price.currency.trim()) ? 'Write the currency with three letters, for example USD' : !f.observed_on ? 'Choose the date' : null;
  const stop = why || badUrl(f.url);
  return <form className="stack" onSubmit={(e) => { e.preventDefault(); if (!stop) act.mutate(undefined); }}>
    <p className="muted">Radar does not open pages. You paste what you read, and it is kept as it was on that day.</p>
    <div className="rd-two"><Field label="Alternative"><select className="input" value={f.alternative_id} onChange={(e) => setF({ ...f, alternative_id: e.target.value })}>{list.map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}</select></Field><Line label="Read on" type="date" value={f.observed_on} onChange={(observed_on) => setF({ ...f, observed_on })} /></div>
    <label className="check"><input type="checkbox" checked={failed} onChange={(e) => setF({ ...f, check: e.target.checked ? 'failed' : 'ok' })} />I could not read the page</label>
    {failed ? <Line label="Why not" hint="This is kept as a failed check. It says nothing about the product." value={f.failure ?? ''} onChange={(failure) => setF({ ...f, failure })} /> : <Field label="Text of the page"><textarea className="input" rows={6} value={f.text} onChange={(e) => setF({ ...f, text: e.target.value })} /></Field>}
    <div className="rd-three">{line('plan', 'Plan')}{line('region', 'Region')}{line('user_type', 'For whom', 'For example: one person')}</div>
    {failed ? null : <fieldset className="field"><legend>Price (optional)</legend><div className="rd-price-form"><input className="input" inputMode="decimal" aria-label="Amount" placeholder="Amount" disabled={price.period === 'free'} value={price.amount} onChange={(e) => setPrice({ ...price, amount: e.target.value })} /><input className="input" aria-label="Currency" maxLength={3} value={price.currency} onChange={(e) => setPrice({ ...price, currency: e.target.value })} /><select className="input" aria-label="Period" value={price.period} onChange={(e) => setPrice({ ...price, period: e.target.value as Price['period'] })}>{Object.entries(PERIOD).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select><select className="input" aria-label="Priced for" value={price.per} onChange={(e) => setPrice({ ...price, per: e.target.value })}><option value="">unit not known</option><option value="user">per user</option><option value="team">per team</option><option value="device">per device</option></select></div></fieldset>}
    <div className="rd-two">{line('url', 'Address (optional)')}{failed ? null : line('page_version', 'Version on the page (optional)')}</div>
    <InlineError error={act.error} /><div><Button type="submit" variant="primary" why={stop}>{failed ? 'Save the failed check' : 'Save the page'}</Button></div></form>;
}
