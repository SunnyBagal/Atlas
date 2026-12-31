import { Ban, Check, CircleDashed, CircleHelp, Clock3, Hourglass, Loader, ShieldQuestion, TriangleAlert, X } from 'lucide-react';
import { words } from './format';

const marks = {
  good: ['succeeded', 'passed', 'approved', 'accepted', 'completed', 'confirmed', 'pass', 'done'],
  bad: ['failed', 'error', 'block', 'rejected', 'disputed'],
  warn: ['timeout', 'inconclusive', 'awaiting_approval', 'needs_approval', 'unverified', 'expired', 'inferred'],
} as const;
const icons: Record<string, typeof Check> = { failed: X, error: TriangleAlert, block: Ban, rejected: Ban, cancelled: Ban, timeout: Hourglass, running: Loader, queued: Clock3, pending: Clock3, awaiting_approval: ShieldQuestion, needs_approval: ShieldQuestion, not_run: CircleDashed };
export const DECISIONS = { pass: 'Pass', block: 'Blocked', inconclusive: 'Inconclusive' };
/** A status is always an icon and a word; the tone only supports them. */
export function Status({ value, label }: { value: string; label?: string }) {
  const tone = (Object.keys(marks) as (keyof typeof marks)[]).find((key) => (marks[key] as readonly string[]).includes(value));
  const Icon = icons[value] ?? (tone === 'good' ? Check : tone ? CircleHelp : CircleDashed);
  return <span className={`icon-line ${tone ?? 'muted'}`}><Icon aria-hidden />{label ?? words(value)}</span>;
}
