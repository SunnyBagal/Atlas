import { useQuery } from '@tanstack/react-query';
import { Check, Circle, Trash2 } from 'lucide-react';
import { useEffect, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router';
import { type Decision, type Estimate, type EstimateInput, type Evidence, type EvidenceInput, type EvidenceKind, type HistoryItem, type InboxItem, intel, intelQ, type Outcome, type Recommendation, type Side, type Strength } from '@/api/intel';
import { agentName } from '@/app/agents';
import { useHotkeys, useSubject } from '@/app/hooks';
import { date, dateTime, plural } from '@/ui/format';
import { Button, Empty, Field, IconButton, InlineError, Loaded, Loading, Overlay } from '@/ui/kit';
import { Lead } from '@/ui/lead';
import { DecisionForm } from './decision-form';
import { First } from './first';
import { Memos } from './memo';
import { AddButton, ADVICE, Area, badUrl, Confirm, counted, Line, OUTCOME, RangeInput, remember, Source, STRENGTH, textOr, today, Trust, useAct, useForm } from './shared';

const SIDE: Record<Side, string> = { for: 'For it', against: 'Against it', neutral: 'Neither' };
const KIND: Record<EvidenceKind, string> = { usage: 'My own use', interview: 'Interview', owner_note: 'My note', release_note: 'Release note', pricing: 'Pricing page', docs: 'Documentation', feedback: 'Feedback', research: 'Research' };
const RANK: Strength[] = ['observed', 'independent', 'vendor', 'guess'];

/** On a phone the list is short, so the open decision is moved into it. */
const shown = (pick: HTMLAnchorElement | null) => { const list = pick?.parentElement; if (list && (pick.offsetTop < list.scrollTop || pick.offsetTop + pick.offsetHeight > list.scrollTop + list.clientHeight)) list.scrollTop = pick.offsetTop - list.offsetTop - 60; };

export default function Decisions() {
  const { id } = useParams();
  const navigate = useNavigate();
  const [form, setForm] = useForm();
  const open = (to: string) => { remember(to); void navigate(`/radar/decisions/${to}`); };
  useHotkeys({ n: () => setForm('new') });
  return <Loaded query={useQuery(intelQ.decisions())} lines={9}>{({ items }) => {
    if (!items.length) return <First done={open} />;
    const last = localStorage.getItem('atlas.radar.decision');
    const current = id ? items.find((d) => d.id === id) : (items.find((d) => d.id === last) ?? items.find((d) => d.status !== 'decided') ?? items[0]);
    return (
      <div className="split rd-split">
        <nav aria-label="Decisions"><div className="pick-head"><h2>Decisions</h2><AddButton onClick={() => setForm('new')}>New</AddButton></div>
          {items.map((d) => <Link key={d.id} ref={d.id === current?.id ? shown : undefined} className="pick" aria-current={d.id === current?.id} to={`/radar/decisions/${d.id}`}><span>{d.question}</span><span className="muted">{d.status === 'decided' ? ADVICE[d.recommendation!] : d.decide_by ? `Decide by ${date(d.decide_by)}` : 'Not decided'}</span></Link>)}</nav>
        {current ? <Detail key={current.id} decision={current} form={form} setForm={setForm} /> : <Empty title="This decision does not exist" action={<Link className="btn" to="/radar/decisions">Show the open one</Link>} />}
        <Overlay open={form === 'new'} onClose={() => setForm(null)} title="New decision"><DecisionForm decision={null} close={(made) => { if (made) open(made.id); }} /></Overlay>
      </div>
    );
  }}</Loaded>;
}

function Detail({ decision: d, form, setForm }: { decision: Decision; form: string | null; setForm: (next: string | null) => void }) {
  const evidence = useQuery(intelQ.evidence(d.id));
  const history = useQuery(intelQ.history(d.id));
  const [item, setItem] = useState<InboxItem | null>(null);
  useEffect(() => remember(d.id), [d.id]);
  useSubject('product_decision', d.id, `the decision "${d.question}"`);
  const decided = d.status === 'decided';
  const situation = [['Who', d.user], ['When', d.situation], ['Today', d.workaround], ['Problem', d.friction], ['Good result', d.outcome], ['Reaches them by', d.distribution]] as const;
  const gaps = situation.filter(([, text]) => !text.trim());
  const made = history.data?.items.find((h) => h.kind === 'decided');
  const close = () => { setForm(null); setItem(null); };
  return (
    <article className="page rd-decision">
      <header className="rd-title" data-long={d.question.length > 90 || undefined}><div><h1>{d.question}</h1><p className="muted">{[decided ? `Decided${made ? ` on ${date(made.at)}` : ''}` : d.decide_by ? `Not decided. You want to decide by ${date(d.decide_by)}` : 'Not decided, and no date is set', d.is_demo ? 'synthetic data' : ''].filter(Boolean).join(', ')}</p></div><Button onClick={() => setForm('edit')}>Edit</Button></header>
      {decided ? <Lead agent="radar" when="Your decision" title={ADVICE[d.recommendation!]} why={d.reason} actions={<Button className="lg" onClick={() => setForm('reopen')}>Open again</Button>} side={<dl className="rd-after"><div><dt>You are wrong if</dt><dd>{d.wrong_if}</dd></div>{d.revisit_when ? <div><dt>Look again when</dt><dd>{d.revisit_when}</dd></div> : null}</dl>} /> : <Next decision={d} evidence={evidence.data?.items} failed={evidence.isError} open={setForm} />}
      {d.warnings.length ? <ul className="note warn-edge stack tight" aria-label="Warnings">{d.warnings.map((w) => <li key={w.text}>{w.text} {w.kind === 'change' ? <Link className="link" to={`/radar/changes?decision=${d.id}`}>See the change</Link> : null}</li>)}</ul> : null}
      <section className="panel rd-known" aria-label="Evidence"><div className="row spread"><h2>What you know</h2><AddButton onClick={() => setForm('evidence')}>Evidence</AddButton></div>
        <Loaded query={evidence} lines={5}>{({ items }) => <Sides items={items} />}</Loaded></section>
      <Inbox use={(i) => { setItem(i); setForm('evidence'); }} />
      <div className="rd-lower">
        <div className="stack loose">
          <section className="stack tight"><h2>What you expected</h2><p className="rd-quote">{textOr(d.hypothesis, 'Write this before you collect evidence. It is locked with the first piece, so that you can compare later.')}</p>{d.hypothesis.trim() ? null : <div><Button onClick={() => setForm('edit')}>Write what you expect</Button></div>}{d.hypothesis_locked_at ? <p className="muted">Locked on {date(d.hypothesis_locked_at)}, with the first evidence</p> : null}</section>
          <Memos decision={d} evidence={evidence.data?.items} writing={form === 'memo'} write={(on) => setForm(on ? 'memo' : null)} />
          <section><details className="rd-history"><summary>History</summary><Loaded query={history} lines={3}>{({ items }) => <ol>{items.map((h) => <Event key={h.id} item={h} />)}</ol>}</Loaded></details></section>
        </div>
        <aside className="rd-about" aria-label="About this decision">
          <section className="stack"><h2>Situation</h2>{gaps.length ? <div className="stack tight"><p className="muted">{gaps.length === situation.length ? 'Who has the problem, when, and what do they do today? The comparison starts from that.' : `Still open: ${gaps.map(([name]) => name.toLowerCase()).join(', ')}.`}</p>{decided ? null : <div><Button small onClick={() => setForm('edit')}>{gaps.length === situation.length ? 'Describe the situation' : 'Fill in'}</Button></div>}</div> : null}
            <dl>{situation.filter(([, text]) => text.trim()).map(([name, text]) => <div key={name}><dt>{name}</dt><dd>{text}</dd></div>)}
              <div><dt>For</dt><dd>{[[d.objective.personal, 'my own use'], [d.objective.learning, 'learning'], [d.objective.market, 'a market']].filter(([n]) => n).map(([n, t]) => `${n}% ${t}`).join(', ')}</dd></div><div><dt>Feedback</dt><dd><Link className="link" to={`/radar/feedback?decision=${d.id}`}>{d.counts.records ? counted(d.counts) : 'None yet'}</Link></dd></div></dl></section>
          <section className="stack"><div className="row spread"><h2>Time</h2><Button small why={decided && 'This is decided. Open it again to change it'} onClick={() => setForm('estimate')}>{d.estimate ? 'Change' : 'Estimate'}</Button></div>{d.estimate ? <Time estimate={d.estimate} ceiling={d.hours_ceiling} /> : <p className="muted">No estimate yet. It compares the hours to build with the hours saved each week. {d.hours_ceiling === null ? 'You have set no limit.' : `Your limit is ${d.hours_ceiling} hours.`}</p>}</section>
        </aside>
      </div>
      <Overlay open={form === 'edit'} onClose={close} title="Edit the decision"><DecisionForm decision={d} close={close} /></Overlay>
      <Overlay open={form === 'estimate' && !decided} onClose={close} title="Estimate the time"><EstimateForm decision={d} close={close} /></Overlay>
      <Overlay open={form === 'evidence'} onClose={close} title="Add evidence"><EvidenceForm key={item?.handoff_id} decision={d} item={item} close={close} /></Overlay>
      <Overlay open={form === 'decide' && !decided} onClose={close} title="Decide"><DecideForm decision={d} close={close} /></Overlay>
      <Overlay open={form === 'reopen' && decided} onClose={close} title="Open the decision again"><ReopenForm decision={d} close={close} /></Overlay>
    </article>
  );
}
const byStrength = (a: Evidence, b: Evidence) => RANK.indexOf(a.strength) - RANK.indexOf(b.strength) || b.observed_on.localeCompare(a.observed_on);
const TRADED = ['manual', 'nothing'];
const goTo = (to: string, label: string) => <Link className="btn primary lg" to={to}>{label}</Link>;
/** What is there, and the one thing that is missing before this can be decided. */
function Next({ decision: d, evidence, failed, open }: { decision: Decision; evidence: Evidence[] | undefined; failed: boolean; open: (form: string) => void }) {
  const matrix = useQuery(intelQ.matrix(d.id, false));
  const trials = useQuery(intelQ.trials(d.id));
  const changes = useQuery(intelQ.changes(d.id));
  const memos = useQuery(intelQ.memos(d.id));
  if (failed || [matrix, trials, changes, memos].some((q) => q.isError)) return <div className="ld panel"><div className="ld-text"><p className="ld-when">Radar could not read everything, so it does not say what is missing.</p><div className="ld-do"><Button onClick={() => open('decide')}>Decide</Button></div></div></div>;
  if (!evidence || !matrix.data || !trials.data || !changes.data || !memos.data) return <div className="ld panel"><Loading lines={4} /></div>;
  const pro = evidence.filter((e) => e.side === 'for').length, con = evidence.filter((e) => e.side === 'against').length;
  const others = new Set(matrix.data.columns.filter((c) => !TRADED.includes(c.alternative.kind)).map((c) => c.alternative.id)).size;
  const running = trials.data.items.find((t) => t.status === 'running'), closed = trials.data.items.filter((t) => t.status === 'closed').length;
  const unseen = changes.data.items.filter((c) => (c.consequential || c.kind === 'text') && c.changes_decision === null).length;
  const memo = memos.data.items[0];
  const guesses = evidence.filter((e) => e.strength === 'guess').length;
  const credible = evidence.some((e) => e.strength === 'observed' || e.strength === 'independent');
  const at = (view: string, more = '') => `/radar/${view}?decision=${d.id}${more}`;
  const press = (form: string, label: string) => <Button variant="primary" className="lg" onClick={() => open(form)}>{label}</Button>;
  const [title, why, action] = !d.hypothesis.trim() ? ['Write what you expect', 'Before the first evidence, so that you can see later if you were right.', press('edit', 'Write it')] as const
    : !evidence.length ? ['Record the first thing you know', 'A timed test of what you do today is a good start. It is worth more than any product page.', press('evidence', 'Add evidence')] as const
    : unseen ? [`${plural(unseen, 'change')} since you last looked`, 'A page says something new. Say if it changes your decision.', goTo(at('changes'), 'See what changed')] as const
    : running ? ['Finish the trial that is running', running.claim, goTo(at('trials'), 'Open the trial')] as const
    : !pro || !con ? [pro ? 'Look for what speaks against it' : con ? 'Look for what speaks for it' : 'Find what speaks for it, and what against', 'So far you have heard one side only.', press('evidence', 'Add evidence')] as const
    : !credible ? ['See it for yourself', 'Everything here is a guess or comes from a vendor. One small trial tells you more.', goTo(at('trials', '&form=new'), 'Plan a trial')] as const
    : !others ? ['See what exists already', 'So far you only compare with what you do today and with doing nothing.', goTo(at('alternatives'), 'Compare alternatives')] as const
    : !memo ? ['Put both sides on one page', 'A memo names the best support, the best objection and what decides it.', press('memo', 'Write the memo')] as const
    : memo.stale ? ['Write the memo again', `Memo ${memo.number} is older than what you know now.`, press('memo', 'Write a new memo')] as const
    : ['You can decide', `Memo ${memo.number} says: ${ADVICE[memo.recommendation].toLowerCase()}. ${memo.decisive_reason}`, press('decide', 'Decide')] as const;
  const have: [name: string, text: string, done: boolean, to?: string][] = [
    ['Expectation', d.hypothesis.trim() ? 'Written' : 'Not written', Boolean(d.hypothesis.trim())],
    ['Evidence', evidence.length ? `${plural(evidence.length, 'piece')}${[guesses ? `, ${guesses === evidence.length ? 'only guesses' : `${guesses} of them a guess`}` : '', pro ? '' : ', none for it', con ? '' : ', none against it'].join('')}` : 'None', evidence.length > 0],
    ['Comparison', others ? `${plural(others, 'alternative')}, ${plural(matrix.data.rows.length, 'task')}` : 'Only today and doing nothing', others > 0 && matrix.data.rows.length > 0, at('alternatives')],
    ['Trials', running ? 'One is running' : closed ? `${closed} closed` : 'None, if you need one', closed > 0 && !running, at('trials')],
    ['Memo', memo ? `Memo ${memo.number}${memo.stale ? ', out of date' : ''}` : 'Not written', Boolean(memo && !memo.stale)],
  ];
  return <Lead agent="radar" when="Before you decide" title={title} why={why} actions={<>{action}{title === 'You can decide' ? null : <Button className="lg" onClick={() => open('decide')}>Decide</Button>}</>}
    side={<dl className="rd-have">{have.map(([name, text, done, to]) => <div key={name} data-done={done}><dt>{done ? <Check aria-hidden /> : <Circle aria-hidden />}{name}<span className="sr">{done ? ', done' : ', open'}</span></dt><dd>{to ? <Link to={to}>{text}</Link> : text}</dd></div>)}</dl>} />;
}
/** The API sends the words of the record. What happened to them is said here. */
function told({ kind, text, recommendation: r }: HistoryItem): [string, string?] {
  const advice = r ? `: ${ADVICE[r].toLowerCase()}` : '';
  if (kind === 'opened') return ['Opened', text];
  if (kind === 'hypothesis_locked') return ['What you expected was locked', text];
  if (kind === 'decided') return [`Decided${advice}`];
  if (kind === 'reopened') return ['Opened again'];
  if (kind === 'memo') return [`${text}${advice}`];
  const end = kind === 'trial_closed' ? /^Trial closed: (success|stop|inconclusive)\. ([^]*)$/.exec(text) : null;
  return end ? [`Trial closed. ${OUTCOME[end[1] as Outcome]}`, end[2]] : [text];
}
function Event({ item: h }: { item: HistoryItem }) {
  const [title, words] = told(h);
  return <li><time className="muted">{dateTime(h.at)}</time><div><p>{title}</p>{words ? <p className="muted">{words}</p> : null}{h.reason ? <p className="muted">{h.reason}</p> : null}{h.wrong_if ? <p className="muted">Wrong if: {h.wrong_if}</p> : null}</div></li>;
}
const span = (r: { low: number; high: number }, unit: string) => (r.low === r.high ? `${r.low} ${unit}` : `${r.low} to ${r.high} ${unit}`);
function Time({ estimate: e, ceiling }: { estimate: Estimate; ceiling: number | null }) {
  return <div className="stack tight"><p className="rd-claim">{e.text}</p><p className="muted">{span(e.build_hours, 'hours')} to build. {span(e.saved_per_week, 'hours')} saved and {span(e.upkeep_per_week, 'hours')} of upkeep a week, so {span(e.net_per_week, 'hours')} a week remain.{ceiling === null ? '' : ` Your limit is ${ceiling} hours.`}</p></div>;
}
function EstimateForm({ decision: d, close }: { decision: Decision; close: () => void }) {
  const [form, setForm] = useState<Partial<EstimateInput>>(d.estimate ? { build_hours: d.estimate.build_hours, saved_per_week: d.estimate.saved_per_week, upkeep_per_week: d.estimate.upkeep_per_week } : {});
  const full = form.build_hours && form.saved_per_week && form.upkeep_per_week ? (form as EstimateInput) : null;
  const act = useAct((body: EstimateInput) => intel.estimate(d.id, body), { quiet: true, after: close });
  return <form className="stack" onSubmit={(e) => { e.preventDefault(); if (full && !act.isPending) act.mutate(full); }}>
    <RangeInput label="Hours to build" value={form.build_hours} onChange={(build_hours) => setForm({ ...form, build_hours })} /><RangeInput label="Hours saved each week" hint="Compared with what you do today. Zero is a fair answer." value={form.saved_per_week} onChange={(saved_per_week) => setForm({ ...form, saved_per_week })} /><RangeInput label="Hours of upkeep each week" value={form.upkeep_per_week} onChange={(upkeep_per_week) => setForm({ ...form, upkeep_per_week })} />
    <InlineError error={act.error} /><div><Button type="submit" variant="primary" why={act.isPending ? 'Saving' : !full && 'Fill in the lowest and highest number in each line'}>Save the estimate</Button></div></form>;
}

/** Both sides next to each other, the strongest first, so that one of them cannot be overlooked. */
function Sides({ items }: { items: Evidence[] }) {
  const [gone, setGone] = useState<Evidence | null>(null);
  const one = (e: Evidence) => <li key={e.id}><div className="stack tight grow"><p className="rd-shows">{e.title}</p>{e.excerpt ? <p>{e.excerpt}</p> : null}<p className="rd-source"><Trust strength={e.strength} /><span>{KIND[e.kind]}, {date(e.observed_on)}{e.private ? ', private' : ''}{e.from_agent ? `, from ${agentName(e.from_agent)}` : ''}</span>{e.url ? <Source url={e.url} /> : null}</p></div>
    <IconButton small variant="plain" label={`Delete the evidence ${e.title}`} onClick={() => setGone(e)}><Trash2 /></IconButton></li>;
  const side = (key: Side, none: string) => { const own = items.filter((e) => e.side === key).toSorted(byStrength); return <section aria-label={SIDE[key]} data-side={key}><h3>{SIDE[key]}{own.length ? <span className="muted">{own.length}</span> : null}</h3>{own.length ? <ul className="rd-evidence">{own.map(one)}</ul> : <p className="rd-empty-side">{none}</p>}</section>; };
  return <><div className="rd-sides">{side('for', 'Nothing speaks for it yet')}{side('against', 'Nothing speaks against it yet')}</div>{items.some((e) => e.side === 'neutral') ? side('neutral', '') : null}
    {gone ? <Confirm title="Delete this evidence?" label="Delete the evidence" run={() => intel.deleteEvidence(gone.id)} close={() => setGone(null)}><p>"{gone.title}" is removed from this decision. {gone.private ? 'Memos that used it then only say that a private item was deleted.' : 'Memos that used it keep its title.'}</p></Confirm> : null}</>;
}
function Inbox({ use }: { use: (item: InboxItem) => void }) {
  const inbox = useQuery(intelQ.inbox());
  if (inbox.isError) return <div><InlineError error={inbox.error} /></div>;
  if (!inbox.data?.items.length) return null;
  return <section className="stack rd-inbox" aria-label="Shared with Radar"><h2>Shared with Radar</h2><ul className="stack">{inbox.data.items.map((i) => <li key={i.handoff_id} className="row spread"><p className="wrap-any">{i.artifacts.map((a) => <Link key={a.id} className="link" to={`/artifacts/${a.id}`}>{a.title}</Link>)} <span className="muted">from {agentName(i.from)}{i.note ? `: ${i.note}` : ''}</span></p><Button small aria-label={`Use as evidence: ${i.artifacts[0]?.title ?? 'shared work'}`} onClick={() => use(i)}>Use as evidence</Button></li>)}</ul></section>;
}
const pick = <K extends string>(label: string, value: K, options: Record<K, string>, set: (v: K) => void) => <Field label={label}><select className="input" value={value} onChange={(e) => set(e.target.value as K)}>{(Object.entries(options) as [K, string][]).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select></Field>;
function EvidenceForm({ decision: d, item, close }: { decision: Decision; item: InboxItem | null; close: () => void }) {
  const shared = item?.artifacts[0];
  const [f, setF] = useState<EvidenceInput>({ decision_id: d.id, kind: item ? 'research' : 'owner_note', strength: item ? 'independent' : 'observed', side: 'for', title: shared?.title ?? '', excerpt: '', url: null, observed_on: today(), private: true, ...(item ? { handoff_id: item.handoff_id, ...(shared ? { artifact_id: shared.id } : {}) } : {}) });
  const act = useAct(() => intel.addEvidence({ ...f, title: f.title.trim() }), { quiet: true, done: 'Evidence added', after: close });
  const long = Array.from(f.excerpt).length;
  const why = act.isPending ? 'Saving' : !d.hypothesis.trim() ? 'Write what you expect first, under Edit' : !f.title.trim() ? 'Write what it shows' : long > 600 ? 'The excerpt is too long' : !f.observed_on ? 'Choose the date' : badUrl(f.url);
  return <form className="stack" onSubmit={(e) => { e.preventDefault(); if (!why) act.mutate(undefined); }}>
    {d.hypothesis.trim() ? null : <p className="note warn-edge">Write what you expect before the first evidence. Use Edit on the decision.</p>}
    {item ? <p className="muted">From {agentName(item.from)}. Say what it means for this question, and how far you trust it.</p> : null}
    {item && item.artifacts.length > 1 ? <Field label="Which one"><select className="input" value={f.artifact_id} onChange={(e) => setF({ ...f, artifact_id: e.target.value, title: item.artifacts.find((a) => a.id === e.target.value)!.title })}>{item.artifacts.map((a) => <option key={a.id} value={a.id}>{a.title}</option>)}</select></Field> : null}
    <Line label="What it shows" value={f.title} onChange={(title) => setF({ ...f, title })} />
    <Area label="Excerpt" hint={`${long} of 600 characters`} rows={3} value={f.excerpt} onChange={(excerpt) => setF({ ...f, excerpt })} />
    <div className="rd-two">{pick('It speaks', f.side, SIDE, (side) => setF({ ...f, side }))}{pick('How strong', f.strength, STRENGTH, (strength) => setF({ ...f, strength }))}{pick('Kind', f.kind, KIND, (kind) => setF({ ...f, kind }))}<Line label="Seen on" type="date" value={f.observed_on} onChange={(observed_on) => setF({ ...f, observed_on })} /></div>
    <Line label="Address (optional)" value={f.url ?? ''} onChange={(url) => setF({ ...f, url: url.trim() || null })} />
    <label className="check"><input type="checkbox" checked={f.private} onChange={(e) => setF({ ...f, private: e.target.checked })} />Private. Exports and shares only count it</label>
    <InlineError error={act.error} /><div><Button type="submit" variant="primary" why={why}>Add evidence</Button></div></form>;
}
function DecideForm({ decision: d, close }: { decision: Decision; close: () => void }) {
  const memos = useQuery(intelQ.memos(d.id));
  const last = memos.data?.items[0];
  const [typed, setTyped] = useState<{ recommendation?: Recommendation; reason?: string; wrong_if?: string }>({});
  const f = { recommendation: typed.recommendation ?? last?.recommendation, reason: typed.reason ?? last?.decisive_reason ?? '', wrong_if: typed.wrong_if ?? last?.wrong_if ?? '' };
  const act = useAct(() => intel.decide(d.id, { recommendation: f.recommendation!, reason: f.reason.trim(), wrong_if: f.wrong_if.trim() }), { quiet: true, closes: true, done: 'Decided', after: close });
  const why = act.isPending ? 'Saving' : !f.recommendation ? 'Choose what to do' : !f.reason.trim() ? 'Write the reason' : !f.wrong_if.trim() ? 'Write what would show that you are wrong' : null;
  return <form className="stack" onSubmit={(e) => { e.preventDefault(); if (!why) act.mutate(undefined); }}>
    {last ? <p className="muted">Filled in from memo {last.number}{last.stale ? ', which is older than what you know now' : ''}.</p> : <p className="muted">You have not written a memo. {d.evidence ? plural(d.evidence, 'piece', 'pieces') : 'No'} of evidence recorded.</p>}
    <fieldset className="rd-choices"><legend>What to do</legend>{(Object.keys(ADVICE) as Recommendation[]).map((k) => <label key={k} className="check"><input type="radio" name="advice" checked={f.recommendation === k} onChange={() => setTyped({ ...typed, recommendation: k })} />{ADVICE[k]}</label>)}</fieldset>
    <Area label="Reason" value={f.reason} onChange={(reason) => setTyped({ ...typed, reason })} /><Area label="You are wrong if" hint="Something that you could see happen" value={f.wrong_if} onChange={(wrong_if) => setTyped({ ...typed, wrong_if })} />
    <InlineError error={act.error} /><div><Button type="submit" variant="primary" why={why}>Decide</Button></div></form>;
}
function ReopenForm({ decision: d, close }: { decision: Decision; close: () => void }) {
  const [reason, setReason] = useState('');
  const act = useAct(() => intel.reopen(d.id, reason.trim()), { quiet: true, closes: true, done: 'The decision is open again', after: close });
  return <form className="stack" onSubmit={(e) => { e.preventDefault(); if (reason.trim() && !act.isPending) act.mutate(undefined); }}><p className="muted">The earlier decision and its reason stay in the history.</p><Area label="What changed" value={reason} onChange={setReason} /><InlineError error={act.error} /><div><Button type="submit" variant="primary" why={act.isPending ? 'Saving' : !reason.trim() && 'Write what changed'}>Open again</Button></div></form>;
}
