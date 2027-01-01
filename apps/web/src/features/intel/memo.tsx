import { useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import { Link } from 'react-router';
import { ApiError } from '@/api/client';
import { approvalPage } from '@/app/names';
import { type Decision, type Evidence, intel, intelQ, type Memo, type MemoInput, type Recommendation } from '@/api/intel';
import { dateTime, plural } from '@/ui/format';
import { Button, Field, InlineError, Loaded, Overlay } from '@/ui/kit';
import { AddButton, ADVICE, Area, counted, STRENGTH, Suggest, useAct } from './shared';

const FIELD = { best_for: 'Strongest support', best_against: 'Strongest objection', decisive_reason: 'What decides it', wrong_if: 'Wrong if', learning_artifact: 'What you will have learned', demand_behaviour: 'Behaviour that would show demand', stop_rule: 'Stop if' } as const;
type TextField = keyof typeof FIELD;

export function Memos({ decision: d, evidence, writing, write }: { decision: Decision; evidence: Evidence[] | undefined; writing: boolean; write: (on: boolean) => void }) {
  const memos = useQuery(intelQ.memos(d.id));
  const [share, setShare] = useState<Memo | null>(null);
  return (
    <section className="stack"><div className="row spread"><h2>Memos</h2><AddButton why={!evidence && 'The evidence is still loading'} onClick={() => write(true)}>Memo</AddButton></div>
      <Loaded query={memos} lines={4}>{({ items }) => items.length ? <ol className="rd-memos">{items.map((m, i) => <li key={m.id}>{i === 0 ? <MemoText memo={m} share={() => setShare(m)} /> : <details><summary>Memo {m.number}: {ADVICE[m.recommendation].toLowerCase()} <span className="muted">{dateTime(m.created_at)}</span></summary><MemoText memo={m} share={() => setShare(m)} /></details>}</li>)}</ol> : <p className="muted">No memo yet. It puts the best support and the best objection on one page.</p>}</Loaded>
      <Overlay open={writing && Boolean(evidence)} onClose={() => write(false)} title="Write a memo" kind="center wide"><MemoForm decision={d} evidence={evidence ?? []} last={memos.data?.items[0]} close={() => write(false)} /></Overlay>
      {share ? <Share memo={share} close={() => setShare(null)} /> : null}
    </section>
  );
}
function MemoText({ memo: m, share }: { memo: Memo; share: () => void }) {
  const [saved, setSaved] = useState<{ id: string; title: string } | null>(null);
  const out = useAct(() => intel.exportMemo(m.id), { after: setSaved });
  const hidden = m.evidence.filter((e) => e.private).length;
  return (
    <article className="stack rd-memo" aria-label={`Memo ${m.number}`}>
      <header className="row wrap spread"><div><h3>{ADVICE[m.recommendation]}</h3><p className="muted">Memo {m.number}, {dateTime(m.created_at)}</p></div><div className="row"><Button small aria-label={`Save as a file: memo ${m.number}`} why={out.isPending && 'Saving'} onClick={() => out.mutate(undefined)}>Save as a file</Button><Button small aria-label={`Share memo ${m.number}`} onClick={share}>Share</Button></div></header>
      {saved ? <p role="status">Saved as <Link className="link" to={`/artifacts/${saved.id}`}>{saved.title}</Link></p> : null}
      {m.leads_with ? <p className="note warn-edge"><strong>{m.leads_with}</strong></p> : null}
      {m.stale ? <p className="note warn-edge">Older than what you know now. {m.stale_reasons.join('. ')}.</p> : null}
      <p className="rd-claim">{m.decisive_reason}</p>
      <dl className="rd-pairs">{(Object.keys(FIELD) as TextField[]).filter((k) => k !== 'decisive_reason' && m[k]).map((k) => <div key={k}><dt>{FIELD[k]}</dt><dd>{m[k]}</dd></div>)}</dl>
      {m.unsupported.length ? <div className="note bad-edge"><p>Not supported by anything recorded here:</p><ul>{m.unsupported.map((u) => <li key={u.field + u.sentence}>"{u.sentence}"</li>)}</ul></div> : null}
      {m.unresolved.length ? <div><h3>Still open</h3><ul className="rd-dots">{m.unresolved.map((u) => <li key={u}>{u}</li>)}</ul></div> : null}
      <p className="muted">Based on {m.counts.records ? counted({ ...m.counts, denominator: null }) : 'no feedback'} and {plural(m.evidence.length, 'piece', 'pieces')} of evidence{m.evidence.length ? `: ${m.evidence.map((e) => `${e.title} (${STRENGTH[e.strength].toLowerCase()})`).join(', ')}` : ''}.{hidden ? ` ${hidden} of them private, so exports only count ${hidden === 1 ? 'it' : 'them'}.` : ''}</p>
    </article>
  );
}
function MemoForm({ decision: d, evidence, last, close }: { decision: Decision; evidence: Evidence[]; last: Memo | undefined; close: () => void }) {
  const market = d.objective.market > 0;
  const [f, setF] = useState<MemoInput>(() => ({ recommendation: last?.recommendation ?? 'investigate', best_for: last?.best_for ?? '', best_against: last?.best_against ?? '', decisive_reason: last?.decisive_reason ?? '', wrong_if: last?.wrong_if ?? '', learning_artifact: last?.learning_artifact ?? null, demand_behaviour: last?.demand_behaviour ?? null, stop_rule: last?.stop_rule ?? null, unresolved: last?.unresolved ?? [], evidence_ids: evidence.map((e) => e.id) }));
  const [openText, setOpenText] = useState(f.unresolved.join('\n'));
  const act = useAct((confirm: boolean) => intel.saveMemo(d.id, { ...f, unresolved: openText.split('\n').map((l) => l.trim()).filter(Boolean), ...(confirm ? { confirm_unsupported: true as const } : {}) }), { quiet: true, done: 'Memo saved', after: close });
  const need: TextField[] = ['best_for', 'best_against', 'decisive_reason', 'wrong_if', ...(market ? ['demand_behaviour', 'stop_rule'] as const : [])];
  const missing = need.find((k) => !f[k]?.trim());
  const why = act.isPending ? 'Saving' : missing ? `Still empty: ${FIELD[missing].toLowerCase()}` : null;
  const field = (k: TextField, hint?: string) => <Area label={need.includes(k) ? FIELD[k] : `${FIELD[k]} (optional)`} hint={hint} value={f[k] ?? ''} onChange={(text) => setF((old) => ({ ...old, [k]: need.includes(k) ? text : text || null }))} />;
  const demand = act.error instanceof ApiError && act.error.code === 'unsupported_demand' ? (act.error.details as { items: Memo['unsupported'] }).items : null;
  const credible = evidence.some((e) => f.evidence_ids.includes(e.id) && (e.strength === 'observed' || e.strength === 'independent'));
  return (
    <form className="stack" onSubmit={(e) => { e.preventDefault(); if (!why) act.mutate(false); }}>
      <p className="muted">A saved memo never changes. A later one gets its own number.</p>
      <Suggest decision={d.id} part="memo" label="Suggest text" render={(a) => <p><strong>{FIELD[a.field as TextField] ?? String(a.field)}:</strong> {String(a.value)}</p>} accepting={(a) => { const key = a.field as TextField, was = f[key]; return () => setF((old) => (old[key] === was ? { ...old, [key]: String(a.value) } : old)); }} />
      <Field label="Recommendation"><select className="input rd-short" value={f.recommendation} onChange={(e) => setF({ ...f, recommendation: e.target.value as Recommendation })}>{Object.entries(ADVICE).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select></Field>
      <div className="rd-two">{field('best_for')}{field('best_against')}{field('decisive_reason')}{field('wrong_if')}{field('demand_behaviour', market ? `A market counts ${d.objective.market}% here, so this is needed` : undefined)}{field('stop_rule')}{field('learning_artifact')}<Area label="Still open, one per line" value={openText} onChange={setOpenText} /></div>
      <fieldset className="stack tight"><legend>Evidence it rests on</legend>{evidence.length ? evidence.map((e) => <label key={e.id} className="check"><input type="checkbox" checked={f.evidence_ids.includes(e.id)} onChange={(x) => setF({ ...f, evidence_ids: x.target.checked ? [...f.evidence_ids, e.id] : f.evidence_ids.filter((i) => i !== e.id) })} /><span>{e.title} <span className="muted">{STRENGTH[e.strength]}</span></span></label>) : <p className="muted">None recorded</p>}</fieldset>
      {credible ? null : <p className="note warn-edge">Without something seen by you or from an independent source, the memo opens with "No credible evidence yet".</p>}
      {demand ? <div className="note bad-edge stack" role="alert"><p>Nothing recorded here supports {demand.length === 1 ? 'this sentence' : 'these sentences'}:</p><ul className="rd-dots">{demand.map((u) => <li key={u.field + u.sentence}>{FIELD[u.field as TextField] ?? u.field}: "{u.sentence}"</li>)}</ul><p>Change {demand.length === 1 ? 'it' : 'them'}, or save the memo with {demand.length === 1 ? 'it' : 'them'} marked as not supported.</p><div><Button small why={act.isPending && 'Saving'} onClick={() => act.mutate(true)}>Save as not supported</Button></div></div> : <InlineError error={act.error} />}
      <div><Button type="submit" variant="primary" why={why}>Save the memo</Button></div>
    </form>
  );
}
function Share({ memo: m, close }: { memo: Memo; close: () => void }) {
  const [to, setTo] = useState<'foundry' | 'helm'>('foundry');
  const [note, setNote] = useState('');
  const act = useAct(() => intel.shareMemo(m.id, { to, note: note.trim() }), { quiet: true });
  return <Overlay open onClose={close} title={`Share memo ${m.number}`}>{act.isSuccess ? <div className="stack"><p>Nothing is shared yet. It waits for your approval, where you can read the exact text.</p><div><Link className="btn primary" to={approvalPage(act.data?.approval_id)}>Review the request</Link></div></div> : <form className="stack" onSubmit={(e) => { e.preventDefault(); if (!act.isPending) act.mutate(undefined); }}>
    <Field label="Share with"><select className="input" value={to} onChange={(e) => setTo(e.target.value as 'foundry')}><option value="foundry">Foundry, to build it</option><option value="helm">Helm, to plan it</option></select></Field><Area label="Note (optional)" hint="It is sent with the memo" value={note} onChange={setNote} />
    <p className="muted">It sends the question and this memo. Private evidence is only counted, and feedback is only given as numbers.</p><InlineError error={act.error} /><div><Button type="submit" variant="primary" why={act.isPending && 'Asking'}>Ask for approval</Button></div></form>}</Overlay>;
}
