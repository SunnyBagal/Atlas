import { useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import { type Cluster, type ClusterInput, type Decision, type FeedbackInput, type FeedbackItem, type FeedbackKind, intel, intelQ, type Origin, type ParsedFeedback } from '@/api/intel';
import { useHotkeys } from '@/app/hooks';
import { date, plural } from '@/ui/format';
import { FirstVisit } from '@/ui/first-visit';
import { Button, Field, InlineError, Loaded, Overlay, SaveError } from '@/ui/kit';
import { AddButton, Area, Confirm, counted, FEEDBACK, Frame, Line, Source, Suggest, useAct, useForm } from './shared';

const MANY: Record<FeedbackKind, [string, string]> = { usage: ['report of use', 'reports of use'], purchase: ['purchase', 'purchases'], complaint: ['complaint', 'complaints'], request: ['request', 'requests'], opinion: ['opinion', 'opinions'] };
const KINDS = Object.keys(FEEDBACK) as FeedbackKind[];
type Open = { kind: 'group'; cluster: Cluster | null } | { kind: 'record'; item: FeedbackItem } | { kind: 'join' } | { kind: 'split'; cluster: Cluster } | { kind: 'delete'; cluster: Cluster } | { kind: 'merge'; cluster: Cluster } | null;

export default function Feedback() {
  return <Frame>{(d) => <Voices key={d.id} decision={d} />}</Frame>;
}
function Voices({ decision: d }: { decision: Decision }) {
  const feedback = useQuery(intelQ.feedback(d.id));
  const origins = useQuery(intelQ.origins(d.id));
  const clusters = useQuery(intelQ.clusters(d.id));
  const [form, setForm] = useForm();
  const [open, setOpen] = useState<Open>(null);
  const [picked, setPicked] = useState<string[]>([]);
  const undo = useAct((what: 'origins' | 'clusters'): Promise<unknown> => (what === 'origins' ? intel.undoOrigins(d.id) : intel.undoClusters(d.id)), { done: 'Taken back' });
  useHotkeys({ n: () => setForm('import') });
  const close = () => setOpen(null);
  const changed = () => { setPicked([]); close(); };
  return <Loaded query={feedback} lines={9}>{(f) => <Loaded query={origins} lines={9}>{(o) => <Loaded query={clusters} lines={9}>{(c) => {
    const grouped = new Set(c.items.flatMap((x) => x.item_ids));
    const rest = f.items.filter((i) => !grouped.has(i.id)).map((i) => i.id);
    const chosen = picked.filter((id) => f.items.some((i) => i.id === id));
    const list = (ids: string[]) => <Origins ids={ids} items={f.items} origins={o.items} picked={chosen} pick={(more, on) => setPicked(on ? [...new Set([...chosen, ...more])] : chosen.filter((id) => !more.includes(id)))} edit={(item) => setOpen({ kind: 'record', item })} />;
    return <div className={f.items.length ? 'page rd-feedback' : undefined}>
      {f.items.length ? <div className="page-head"><div><h1>{counted({ ...f.counts, denominator: null })}</h1>{f.counts.denominator ? <p>{f.counts.denominator.n} of {f.counts.denominator.of} in the group "{f.counts.denominator.group}".</p> : null}{f.notes.length ? <p>{f.notes.join(' ')}</p> : null}{f.next_cursor ? <p>Only the first {f.items.length} records are listed. The counts include all of them.</p> : null}</div><div className="row">{o.can_undo ? <Button why={undo.isPending && 'Undoing'} onClick={() => undo.mutate('origins')}>Undo the last origin change</Button> : null}{c.can_undo ? <Button why={undo.isPending && 'Undoing'} onClick={() => undo.mutate('clusters')}>Undo the last group change</Button> : null}<AddButton primary onClick={() => setForm('import')}>Import</AddButton></div></div> : null}
      {f.items.length ? <>
        <Suggest decision={d.id} part="clusters" label="Suggest groups" why={!rest.length ? 'Every record is in a group' : f.items.every((i) => i.private) && 'Every record is private, and a model may not read those'} render={(a) => <p><strong>{String(a.task)}</strong> with {plural((a.item_ids as string[]).length, 'record')}: {(a.item_ids as string[]).slice(0, 4).map((id) => `"${f.items.find((i) => i.id === id)?.text ?? 'deleted'}"`).join(', ')}{(a.item_ids as string[]).length > 4 ? ` and ${(a.item_ids as string[]).length - 4} more` : ''}</p>} />
        {c.items.map((x) => <section key={x.id} className="panel rd-group" aria-label={x.task}><header><div className="stack tight grow"><h2>{x.task}</h2><p>{[x.trigger, x.friction, x.consequence].filter(Boolean).map((t) => t.replace(/\.?$/, '.')).join(' ')}</p><p className="muted">{Object.entries(x.by_kind).filter(([, n]) => n).map(([k, n]) => plural(n, ...MANY[k as FeedbackKind])).join(', ')}{x.counterexamples ? `. ${plural(x.counterexamples, 'counterexample')}` : ''}{x.stale ? `. ${x.stale} over a year old` : ''}</p></div>
            <div className="rd-count"><p className="rd-sum"><strong>{x.counts.origins}</strong> {x.counts.origins === 1 ? 'origin' : 'origins'}</p><Heard origins={heard(f.items.filter((i) => x.item_ids.includes(i.id)))} /><span className="muted">{plural(x.counts.records, 'record')}{x.counts.denominator ? `, ${x.counts.denominator.n} of ${x.counts.denominator.of} in "${x.counts.denominator.group}"` : ''}</span></div></header>
          {list(x.item_ids)}
          <div className="row wrap"><Button small aria-label={`Edit the group ${x.task}`} onClick={() => setOpen({ kind: 'group', cluster: x })}>Edit</Button><Button small aria-label={`Join with another group: ${x.task}`} why={c.items.length < 2 && 'There is no other group'} onClick={() => setOpen({ kind: 'merge', cluster: x })}>Join with another</Button><Button small variant="plain" aria-label={`Delete the group ${x.task}`} onClick={() => setOpen({ kind: 'delete', cluster: x })}>Delete the group</Button></div></section>)}
        {rest.length ? <section className="rd-group" aria-label="Not in a group"><header><div className="grow"><h2>Not in a group</h2></div></header>{list(rest)}</section> : null}
        {chosen.length ? <Picked ids={chosen} items={f.items} clusters={c.items} origins={o.items} clear={() => setPicked([])} open={setOpen} moved={changed} /> : null}
      </> : <FirstVisit title="Hear what others say, counted fairly" action={<Button variant="primary" className="lg" onClick={() => setForm('import')}>Import feedback</Button>}
        example={<div className="stack"><div className="rd-sum"><p><strong>2</strong> origins</p><Heard origins={[{ id: 'a', records: 3, against: false }, { id: 'b', records: 1, against: true }]} /></div><strong className="rd-shows">Keep one list for everybody at home</strong><ul className="rd-voices"><li><p>We bought milk twice again.</p><p className="muted">Complaint, forum. Posted in three places, so it counts once</p></li><li><p>Paper on the fridge works for us.</p><p className="muted">Use, interview. <b>Speaks against the problem</b></p></li></ul></div>}
        steps={[{ title: 'Paste what people wrote', text: 'Comments, notes from interviews or rows of a table. Nothing is saved before you have seen the list.' }, { title: 'Check every record', text: 'Addresses and phone numbers are hidden. Copies of one post are counted once.' }, { title: 'Group what belongs together', text: 'Each group shows how many origins it has, and what speaks against it.' }]}>Ten copies of one post are one voice. Radar counts where a report comes from, so that a loud one does not look like many.</FirstVisit>}
      <Overlay open={form === 'import'} onClose={() => setForm(null)} kind="center wide" title="Import feedback"><Import decision={d} close={() => setForm(null)} /></Overlay>
      {open?.kind === 'record' ? <RecordCard key={open.item.id} item={open.item} origin={o.items.find((x) => x.id === open.item.origin_id)} close={close} /> : null}
      <Overlay open={open?.kind === 'group'} onClose={close} title={open?.kind === 'group' && open.cluster ? 'Edit the group' : 'New group'}>{open?.kind === 'group' ? <GroupForm decision={d.id} cluster={open.cluster} ids={chosen} close={() => { setPicked([]); close(); }} /> : null}</Overlay>
      <Overlay open={open?.kind === 'join'} onClose={close} title="These come from one origin"><JoinForm ids={chosen} close={close} done={changed} /></Overlay>
      {open?.kind === 'split' ? <Overlay open onClose={close} title="Split the group"><SplitForm cluster={open.cluster} ids={chosen.filter((id) => open.cluster.item_ids.includes(id))} done={changed} /></Overlay> : null}
      {open?.kind === 'merge' ? <Overlay open onClose={close} title={`Join "${open.cluster.task}" with another group`}><MergeForm cluster={open.cluster} others={c.items.filter((x) => x.id !== open.cluster.id)} done={changed} /></Overlay> : null}
      {open?.kind === 'delete' ? <Confirm title="Delete this group?" label="Delete the group" run={() => intel.deleteCluster(open.cluster.id)} close={close}><p>The group "{open.cluster.task}" is removed. Its records stay.</p></Confirm> : null}
    </div>;
  }}</Loaded>}</Loaded>}</Loaded>;
}
/** One column for each origin, one block for each of its records. What speaks against the problem is only an outline. */
function Heard({ origins }: { origins: { id: string; records: number; against: boolean }[] }) {
  return <div className="rd-heard" aria-hidden>{origins.slice(0, 24).map((o) => <span key={o.id} data-against={o.against}>{Array.from({ length: Math.min(5, o.records) }, (_, i) => <i key={i} />)}</span>)}</div>;
}
const heard = (items: FeedbackItem[]) => [...new Set(items.map((i) => i.origin_id))].map((id) => { const own = items.filter((i) => i.origin_id === id); return { id, records: own.length, against: own.every((i) => i.counterexample) }; }).toSorted((a, b) => b.records - a.records);
/** One line for each origin. Its copies are folded under it. */
function Origins({ ids, items, origins, picked, pick, edit }: { ids: string[]; items: FeedbackItem[]; origins: Origin[]; picked: string[]; pick: (ids: string[], on: boolean) => void; edit: (item: FeedbackItem) => void }) {
  const mine = items.filter((i) => ids.includes(i.id));
  if (!mine.length) return <p className="muted">No record is in this group.</p>;
  const line = (i: FeedbackItem) => <div className="rd-said"><input type="checkbox" aria-label={`Choose: ${i.text} (${i.source})`} checked={picked.includes(i.id)} onChange={(e) => pick([i.id], e.target.checked)} /><div className="stack tight grow"><p>{i.text}</p><p className="muted">{FEEDBACK[i.kind]}, {i.source}, {date(i.posted_on, 'no date')}{i.stale ? ', over a year old' : ''}{i.private ? '. Private' : ''}{i.counterexample ? <b>. Speaks against the problem</b> : null} {i.url ? <Source url={i.url} label="Open the post" /> : null}</p></div><Button small variant="plain" aria-label={`Edit the record: ${i.text} (${i.source})`} onClick={() => edit(i)}>Edit</Button></div>;
  return <ul className="rd-voices">{[...new Set(mine.map((i) => i.origin_id))].map((id) => { const [first, ...copies] = mine.filter((i) => i.origin_id === id); const origin = origins.find((o) => o.id === id); return <li key={id}>{line(first!)}{copies.length ? <details><summary>{plural(copies.length, 'more record')} from the same origin{origin ? `. ${origin.reason}${origin.by === 'owner' ? ', joined by you' : ''}` : ''}</summary>{copies.map((i) => <div key={i.id}>{line(i)}</div>)}</details> : null}</li>; })}</ul>;
}
function Picked({ ids, items, clusters, origins, clear, open, moved }: { ids: string[]; items: FeedbackItem[]; clusters: Cluster[]; origins: Origin[]; clear: () => void; open: (next: Open) => void; moved: () => void }) {
  const from = new Set(items.filter((i) => ids.includes(i.id)).map((i) => i.origin_id));
  const origin = from.size === 1 ? origins.find((o) => from.has(o.id)) : undefined;
  const alone = !origin ? 'Choose records of one origin' : origin.item_ids.length === 1 ? 'It is counted separately already' : origin.item_ids.every((id) => ids.includes(id)) && 'Leave at least one record in the origin';
  const home = clusters.filter((c) => c.item_ids.some((id) => ids.includes(id)));
  const whole = home[0]?.item_ids.every((id) => ids.includes(id));
  const split = useAct(() => intel.splitOrigins(ids), { done: 'Counted separately', after: moved });
  const move = useAct((c: Cluster) => intel.saveCluster(c.id, { version: c.version, item_ids: [...new Set([...c.item_ids, ...ids])] }), { done: 'Moved', after: clear });
  const busy = (split.isPending || move.isPending) && 'Saving';
  return <div className="rd-picked" role="region" aria-label="Chosen records"><strong>{plural(ids.length, 'record')} chosen</strong><div className="row wrap">
    <Button small why={from.size < 2 && 'Choose records from two origins'} onClick={() => open({ kind: 'join' })}>Same origin</Button><Button small why={busy || alone} onClick={() => split.mutate(undefined)}>Count separately</Button>
    <Button small why={home.length > 0 && 'A chosen record is in a group already. Split it from there'} onClick={() => open({ kind: 'group', cluster: null })}>New group</Button><Button small why={home.length !== 1 ? 'Choose records of one group' : whole && 'Leave at least one record in the group'} onClick={() => open({ kind: 'split', cluster: home[0]! })}>Split from its group</Button>
    {clusters.length ? <select className="input" aria-label="Move to a group" value="" onChange={(e) => { const c = clusters.find((x) => x.id === e.target.value); if (c && !busy) move.mutate(c); }}><option value="">Move to a group</option>{clusters.map((c) => <option key={c.id} value={c.id}>{c.task}</option>)}</select> : null}<Button small variant="plain" onClick={clear}>Clear</Button></div></div>;
}
function JoinForm({ ids, close, done }: { ids: string[]; close: () => void; done: () => void }) {
  const [reason, setReason] = useState('');
  const act = useAct(() => intel.mergeOrigins(ids, reason.trim()), { quiet: true, done: 'Counted as one origin', after: done });
  return <form className="stack" onSubmit={(e) => { e.preventDefault(); if (reason.trim() && !act.isPending) act.mutate(undefined); }}><p className="muted">{plural(ids.length, 'record')} will count as one independent report. You can take it back.</p><Line label="Why" hint="For example: the same person in two places" value={reason} onChange={setReason} /><InlineError error={act.error} /><div className="row"><Button type="submit" variant="primary" why={act.isPending ? 'Saving' : !reason.trim() && 'Write why'}>Count as one</Button><Button variant="plain" onClick={close}>Cancel</Button></div></form>;
}
function SplitForm({ cluster, ids, done }: { cluster: Cluster; ids: string[]; done: () => void }) {
  const [task, setTask] = useState('');
  const act = useAct(() => intel.splitCluster(cluster.id, ids, task.trim()), { quiet: true, done: 'Group split', after: done });
  return <form className="stack" onSubmit={(e) => { e.preventDefault(); if (task.trim() && !act.isPending) act.mutate(undefined); }}><p className="muted">{plural(ids.length, 'record')} of "{cluster.task}" get a group of their own.</p><Line label="Task of the new group" value={task} onChange={setTask} /><InlineError error={act.error} /><div><Button type="submit" variant="primary" why={act.isPending ? 'Saving' : !task.trim() && 'Write the task'}>Split</Button></div></form>;
}
function MergeForm({ cluster, others, done }: { cluster: Cluster; others: Cluster[]; done: () => void }) {
  const [id, setId] = useState(() => others[0]!.id); // Read once: after joining the last two groups there is no other one.
  const act = useAct(() => intel.mergeClusters(cluster.id, id), { quiet: true, done: 'Groups joined', after: done });
  return <form className="stack" onSubmit={(e) => { e.preventDefault(); if (!act.isPending) act.mutate(undefined); }}><Field label="Other group" hint={`The words of "${cluster.task}" stay. You can take it back.`}><select className="input" value={id} onChange={(e) => setId(e.target.value)}>{others.map((c) => <option key={c.id} value={c.id}>{c.task}</option>)}</select></Field><InlineError error={act.error} /><div><Button type="submit" variant="primary" why={act.isPending && 'Saving'}>Join</Button></div></form>;
}
function GroupForm({ decision, cluster: c, ids, close }: { decision: string; cluster: Cluster | null; ids: string[]; close: () => void }) {
  const [f, setF] = useState<ClusterInput & { version: number }>({ version: c?.version ?? 0, task: c?.task ?? '', trigger: c?.trigger ?? '', friction: c?.friction ?? '', consequence: c?.consequence ?? '', item_ids: c?.item_ids ?? ids });
  const { version, item_ids, ...words } = f;
  const act = useAct(() => (c ? intel.saveCluster(c.id, { version, ...words }) : intel.addCluster({ decision_id: decision, item_ids, ...words })), { quiet: true, done: 'Group saved', after: close });
  return <form className="stack" onSubmit={(e) => { e.preventDefault(); if (f.task.trim() && !act.isPending) act.mutate(undefined); }}>{c ? null : <p className="muted">With {plural(ids.length, 'chosen record')}. A record is in one group at most.</p>}
    <Line label="What they want to get done" value={f.task} onChange={(task) => setF({ ...f, task })} /><Area label="When it happens" value={f.trigger} onChange={(trigger) => setF({ ...f, trigger })} /><Area label="What goes wrong" value={f.friction} onChange={(friction) => setF({ ...f, friction })} /><Area label="What follows from it" value={f.consequence} onChange={(consequence) => setF({ ...f, consequence })} />
    <SaveError error={act.error} reload={() => { act.reset(); close(); }} /><div><Button type="submit" variant="primary" why={act.isPending ? 'Saving' : !f.task.trim() && 'Write the task'}>Save the group</Button></div></form>;
}
function RecordCard({ item: i, origin, close }: { item: FeedbackItem; origin: Origin | undefined; close: () => void }) {
  const [f, setF] = useState({ kind: i.kind, private: i.private, counterexample: i.counterexample });
  const [gone, setGone] = useState(false);
  const act = useAct(() => intel.saveFeedback(i.id, { version: i.version, ...f }), { quiet: true, done: 'Record saved', after: close });
  if (gone) return <Confirm title="Delete this record?" label="Delete the record" run={() => intel.deleteFeedback(i.id)} close={close}><p>"{i.text}" from {i.source} is removed, and the counts change.</p></Confirm>;
  return <Overlay open onClose={close} title="Feedback record"><form className="stack" onSubmit={(e) => { e.preventDefault(); if (!act.isPending) act.mutate(undefined); }}><p className="rd-quote">{i.text}</p><p className="muted">{i.source}, {date(i.posted_on, 'no date')}. {origin && origin.item_ids.length > 1 ? `Counted once with ${plural(origin.item_ids.length - 1, 'other record')}: ${origin.reason.toLowerCase()}.` : 'The only record from its origin.'}</p>
    <KindSelect value={f.kind} onChange={(kind) => setF({ ...f, kind })} /><Flags value={f} onChange={(more) => setF({ ...f, ...more })} /><InlineError error={act.error} /><div className="row"><Button type="submit" variant="primary" why={act.isPending && 'Saving'}>Save</Button><Button variant="danger" onClick={() => setGone(true)}>Delete the record</Button></div></form></Overlay>;
}
const KindSelect = ({ value, onChange, name }: { value: FeedbackKind; onChange: (k: FeedbackKind) => void; name?: string }) => { const select = <select className="input" aria-label={name} value={value} onChange={(e) => onChange(e.target.value as FeedbackKind)}>{KINDS.map((k) => <option key={k} value={k}>{FEEDBACK[k]}</option>)}</select>; return name ? select : <Field label="Kind" hint="A request or an opinion is not use, and not a purchase">{select}</Field>; };
const Flags = ({ value, onChange }: { value: { private: boolean; counterexample: boolean }; onChange: (more: { private?: boolean; counterexample?: boolean }) => void }) => <div className="row wrap rd-flags"><label className="check"><input type="checkbox" checked={value.private} onChange={(e) => onChange({ private: e.target.checked })} />Private</label><label className="check"><input type="checkbox" checked={value.counterexample} onChange={(e) => onChange({ counterexample: e.target.checked })} />Speaks against the problem</label></div>;

function Import({ decision: d, close }: { decision: Decision; close: () => void }) {
  const [text, setText] = useState('');
  const [csv, setCsv] = useState(false);
  const [parsed, setParsed] = useState<ParsedFeedback | null>(null);
  const read = useAct(() => intel.parseFeedback({ decision_id: d.id, ...(csv ? { csv: text } : { text }) }), { quiet: true, after: setParsed });
  if (parsed) return <Review decision={d} parsed={parsed} back={() => setParsed(null)} close={close} />;
  const why = read.isPending ? 'Reading' : !d.hypothesis.trim() ? 'Write what you expect first, under Decisions' : !text.trim() && 'Paste something first';
  return <form className="stack" onSubmit={(e) => { e.preventDefault(); if (!why) read.mutate(undefined); }}>
    <p className="muted">Names, addresses and numbers of people are hidden before anything is saved. Nothing is saved until you have seen the list.</p>
    <fieldset className="row"><legend className="sr">Format</legend><label className="check"><input type="radio" name="format" checked={!csv} onChange={() => setCsv(false)} />Text, with an empty line between comments</label><label className="check"><input type="radio" name="format" checked={csv} onChange={() => setCsv(true)} />CSV</label></fieldset>
    <Field label={csv ? 'Rows' : 'Comments'} hint={csv ? 'The first line names the columns: text, source, url, date, kind, author. Only text is needed.' : undefined}><textarea className="input" rows={9} value={text} onChange={(e) => setText(e.target.value)} /></Field>
    {csv ? <Field label="Or choose a file"><input type="file" accept=".csv,text/csv" onChange={(e) => { void e.target.files?.[0]?.text().then(setText); }} /></Field> : null}
    <InlineError error={read.error} /><div><Button type="submit" variant="primary" why={why}>Show the list</Button></div></form>;
}
/** A twin is a line of this paste ("line 4") or a record that is stored already. Copies are kept, because they count once anyway. */
const inPaste = (ref: string) => /^line \d+$/.test(ref);
const twin = (i: Pick<ParsedFeedback['items'][number], 'duplicate_of' | 'same_origin_as'>) => i.duplicate_of && !inPaste(i.duplicate_of) ? '. Already imported' : i.duplicate_of ? `. A copy of ${i.duplicate_of}, counted once` : i.same_origin_as ? `. Same origin as ${inPaste(i.same_origin_as) ? i.same_origin_as : 'a record you have'}` : '';
function Review({ decision: d, parsed, back, close }: { decision: Decision; parsed: ParsedFeedback; back: () => void; close: () => void }) {
  const [rows, setRows] = useState(() => parsed.items.map((i) => ({ ...i, keep: !i.duplicate_of || inPaste(i.duplicate_of) })));
  const [group, setGroup] = useState({ name: '', of: '' });
  const people = /^[1-9]\d*$/.test(group.of.trim()) ? Number(group.of) : null;
  const kept = rows.filter((r) => r.keep);
  const save = useAct(() => intel.addFeedback({ import_id: parsed.import_id, decision_id: d.id, asked: group.name.trim() && people ? { group: group.name.trim(), of: people } : null, items: kept.map(({ keep: _keep, line: _line, duplicate_of: _twin, same_origin_as: _same, ...item }): FeedbackInput => item) }), { quiet: true, done: 'Feedback imported', after: close });
  const set = (line: number, more: Partial<(typeof rows)[number]>) => setRows(rows.map((r) => (r.line === line ? { ...r, ...more } : r)));
  const why = save.isPending ? 'Saving' : !kept.length ? 'Keep at least one record' : Boolean(group.name.trim()) !== Boolean(group.of.trim()) ? 'Name the group and say how many people are in it' : group.of.trim() && !people ? 'The number of people must be a whole number' : null;
  return <form className="stack" onSubmit={(e) => { e.preventDefault(); if (!why) save.mutate(undefined); }}>
    <p>{plural(rows.length, 'record')} read.{parsed.masked ? ` ${plural(parsed.masked, 'personal detail')} hidden.` : ''} {parsed.note}</p>
    {parsed.problems.length ? <div className="note warn-edge"><p>{plural(parsed.problems.length, 'line')} could not be used:</p><ul className="rd-dots">{parsed.problems.map((p) => <li key={p.line}>Line {p.line}: {p.reason}{p.text ? `. "${p.text}"` : ''}</li>)}</ul></div> : null}
    <ul className="rd-import">{rows.map((r) => <li key={r.line} data-off={!r.keep || undefined}><label className="check"><input type="checkbox" checked={r.keep} onChange={(e) => set(r.line, { keep: e.target.checked })} /><span className="sr">Keep line {r.line}</span></label><div className="stack tight grow"><p className="wrap-any">{r.text}</p><p className="muted">Line {r.line}, {r.source}, {date(r.posted_on, 'no date')}{twin(r)}</p><Flags value={r} onChange={(more) => set(r.line, more)} /></div><KindSelect name={`Kind of line ${r.line}`} value={r.kind} onChange={(kind) => set(r.line, { kind })} /></li>)}</ul>
    <fieldset className="stack tight"><legend>Did you ask a known group? (optional)</legend><div className="rd-two"><Line label="Group" hint="For example: people in the beta list" value={group.name} onChange={(name) => setGroup({ ...group, name })} /><Line label="People in it" value={group.of} onChange={(of) => setGroup({ ...group, of })} /></div></fieldset>
    <InlineError error={save.error} /><div className="row"><Button type="submit" variant="primary" why={why}>{`Import ${plural(kept.length, 'record')}`}</Button><Button variant="plain" onClick={back}>Back to the text</Button></div></form>;
}
