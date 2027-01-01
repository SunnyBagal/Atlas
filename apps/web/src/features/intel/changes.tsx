import { useQuery } from '@tanstack/react-query';
import { Link } from 'react-router';
import { type Change, type Decision, type FeatureState, intel, intelQ } from '@/api/intel';
import { date, plural } from '@/ui/format';
import { Button, Loaded } from '@/ui/kit';
import { Frame, scope, STATE, Steps, textOr, useAct } from './shared';

export default function Changes() {
  return <Frame>{(d) => <List key={d.id} decision={d} />}</Frame>;
}
function List({ decision: d }: { decision: Decision }) {
  return <Loaded query={useQuery(intelQ.changes(d.id))} lines={8}>{({ items }) => {
    const real = items.filter((c) => c.consequential || c.kind === 'text').toSorted((a, b) => Number(a.changes_decision !== null) - Number(b.changes_decision !== null) || b.after.observed_on.localeCompare(a.after.observed_on));
    const small = items.filter((c) => !real.includes(c));
    const open = real.filter((c) => c.changes_decision === null).length;
    if (!items.length) return <Steps main title="No change seen yet" steps={[['Save a page again', 'Read the same plan, region and user type on a second day, and paste what the page says now.', <Link key="p" className="btn primary" to={`/radar/alternatives?decision=${d.id}&form=page`}>Save a page again</Link>], ['See both texts side by side', 'Prices, tasks and the text are compared. A page that could not be read is not a change.'], ['Say if it matters', 'A change that affects the decision is shown on it until you decide again.']]} />;
    return <div className="page rd-changes"><div className="page-head"><div><h1>{open ? `${plural(open, 'change')} to look at` : 'You have looked at every change'}</h1><p>Between the last two times that you read the same plan. Say whether it changes your decision.</p></div></div>
      {real.length ? <ul>{real.map((c) => <li key={c.id}><One change={c} /></li>)}</ul> : <p className="muted">Nothing that could matter changed.</p>}
      {small.length ? <details><summary>{plural(small.length, 'change')} in spacing or punctuation only</summary><ul>{small.map((c) => <li key={c.id}>{c.alternative.name}, {date(c.before.observed_on)} to {date(c.after.observed_on)}</li>)}</ul></details> : null}</div>;
  }}</Loaded>;
}
/** A cell arrives as "vendor claimed: its words". The state gets the same name as in the comparison. */
const said = (c: Change, text: string) => { const cell = c.kind === 'feature' ? /^(observed|vendor claimed|contradicted|unavailable)(?:: ([^]*))?$/.exec(text) : null; return cell ? `${STATE[cell[1]!.replace(' ', '_') as FeatureState]}${cell[2] ? `: ${cell[2]}` : ''}` : text; };
function One({ change: c }: { change: Change }) {
  const act = useAct((to: boolean | null) => intel.markChange(c.id, to));
  const name = `${c.alternative.name}, ${c.task?.toLowerCase() ?? (c.kind === 'price' ? 'price' : 'page text')}`;
  const choice = (value: boolean, label: string) => <Button small aria-label={`${label}: ${name}`} aria-pressed={c.changes_decision === value} why={act.isPending && 'Saving'} onClick={() => act.mutate(c.changes_decision === value ? null : value)}>{label}</Button>;
  return <article className="stack" aria-label={name}><header className="row wrap spread"><div><h2>{c.alternative.name}: {c.task ?? (c.kind === 'price' ? 'price' : 'page text')}</h2><p className="muted">{scope(c.scope)}</p></div><div className="row rd-toggle">{choice(true, 'Changes my decision')}{choice(false, 'Does not')}</div></header>
    <div className="rd-before">{([['Before', c.before], ['Now', c.after]] as const).map(([label, side]) => <div key={label}><p className="muted">{label}, {date(side.observed_on)}</p><p className="wrap-any rd-said-text">{textOr(said(c, side.text), 'The page did not say this')}</p></div>)}</div></article>;
}
