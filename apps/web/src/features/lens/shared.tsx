import type { CaseRow, Transition } from '@/api/types';
import './lens.css';

/** Losses first: they decide the gate. */
export const TRANSITIONS: { id: Transition; label: string; a: 'on' | 'off' | 'none'; b: 'on' | 'off' | 'none' }[] = [
  { id: 'regressed', label: 'Regressed', a: 'on', b: 'off' },
  { id: 'improved', label: 'Improved', a: 'off', b: 'on' },
  { id: 'both_pass', label: 'Both passed', a: 'on', b: 'on' },
  { id: 'both_fail', label: 'Both failed', a: 'off', b: 'off' },
  { id: 'unmatched', label: 'Unmatched', a: 'none', b: 'none' },
];
type CaseResult = CaseRow['transition'];
export const transitionLabel = (id: CaseResult) => TRANSITIONS.find((t) => t.id === id)?.label ?? 'Awaiting reference';
export const FAILURES = ['retrieval', 'reasoning', 'unsupported claim', 'tool selection', 'argument', 'execution', 'permissions', 'formatting', 'missing context', 'ambiguous reference', 'grader'];

/** Upper half is A, lower half is B. Filled means passed. */
export function PairMark({ id }: { id: CaseResult }) {
  const t = TRANSITIONS.find((x) => x.id === id) ?? { a: 'none', b: 'none' };
  return <span className={`pair-mark ${id}`} aria-hidden><i className={t.a} /><i className={t.b} /></span>;
}
export const TransitionLabel = ({ id }: { id: CaseResult }) => <span className="icon-line"><PairMark id={id} />{transitionLabel(id)}</span>;
