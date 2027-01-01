import { Ban, Check, CircleDashed, CircleHelp, Copy, FileText, Loader, Lock, Pencil } from 'lucide-react';
import type { ReactNode } from 'react';
import { useQueries } from '@tanstack/react-query';
import { type Blocker, type Draft, sq } from '@/api/content';
import type { Count, DraftStatus, Format, IdeaStatus, Platform, Privacy } from '@/api/content';
import { plural } from '@/ui/format';
import { Tip } from '@/ui/kit';
import './content.css';

export { SaveError } from '@/ui/kit';
export const FORMATS: Record<Format, string> = { post: 'Single post', thread: 'Thread', log: 'Build log', linkedin: 'LinkedIn post' };
export const PLATFORMS: Record<Platform, string> = { x: 'X', linkedin: 'LinkedIn', other: 'Somewhere else' };
export const PRIVACY: Record<Privacy, string> = { ok_to_publish: 'May be public', unsure: 'Not decided', private: 'Private' };
export const IDEA_STATUS: Record<IdeaStatus, string> = { inbox: 'New', drafting: 'In a draft', used: 'Published', dropped: 'Dropped' };
export const NO_POSTING = 'Atlas does not post. You copy the text and post it yourself.';

const states: Record<DraftStatus, { label: string; icon: typeof Check; tone: string }> = {
  generating: { label: 'Being written', icon: Loader, tone: 'muted' }, editing: { label: 'Editing', icon: Pencil, tone: 'muted' }, ready: { label: 'Ready to copy', icon: Check, tone: 'good' },
  published: { label: 'You posted it', icon: Copy, tone: '' }, failed: { label: 'Not written', icon: Ban, tone: 'bad' },
};
export function DraftState({ value }: { value: DraftStatus }) {
  const { label, icon: Icon, tone } = states[value];
  return <span className={`icon-line ${tone}`}><Icon aria-hidden />{label}</span>;
}
/** What still stands between a draft and a text that can be copied. The same count as under Check. */
export function left(d: Draft | undefined): string {
  if (!d || d.status !== 'editing' || !d.blockers.length) return '';
  const n = (kind: Blocker['kind']) => d.blockers.filter((b) => b.kind === kind).length;
  const parts = [n('claim') ? `${plural(n('claim'), 'claim')} to confirm` : '', n('flag') ? `${plural(n('flag'), 'problem')} to fix` : '', n('privacy') ? 'say that it may be public' : '', n('empty') ? 'write the text' : ''].filter(Boolean);
  return `${plural(d.blockers.length, 'point')} left: ${parts.join(', ')}`;
}
/** A finished text, in words that are true: the rules do not see every statement. */
export function checked(d: Draft): string {
  const open = d.unlisted.length;
  const found = d.claims.length === 0 ? 'Atlas found no claim in it.' : d.claims.length === 1 ? 'The claim Atlas found is confirmed.' : `The ${d.claims.length} claims Atlas found are confirmed.`;
  return open ? `${found} ${plural(open, 'sentence')} it did not check: read ${open === 1 ? 'it' : 'them'} yourself.` : found;
}
/** Lists carry only a summary, which cannot say what is left. */
export function useFull(ids: string[]) {
  const all = useQueries({ queries: ids.map((id) => sq.draft(id)) });
  return (id: string) => all[ids.indexOf(id)]?.data;
}
export function PrivacyLine({ value }: { value: Privacy }) {
  const Icon = value === 'ok_to_publish' ? Check : value === 'private' ? Lock : CircleHelp;
  return <span className={`icon-line ${value === 'ok_to_publish' ? 'good' : value === 'private' ? 'muted' : 'warn'}`}><Icon aria-hidden />{PRIVACY[value]}</span>;
}
export const SourceIcon = ({ kind }: { kind: 'note' | 'artifact' | 'link' }) => (kind === 'artifact' ? <FileText aria-hidden /> : <CircleDashed aria-hidden />);

export function Counter({ count: c }: { count: Count }) {
  const about = c.certain ? '' : 'about ';
  const text = c.limit === null ? `${c.used.toLocaleString()} characters` : c.over ? `${about}${c.used - c.limit} over ${c.limit}` : `${about}${c.used} of ${c.limit}`;
  const tone = c.over ? 'bad' : c.limit !== null && (c.used > c.limit - 20 || !c.certain) ? 'warn' : 'muted';
  if (c.certain) return <span className={`sg-count ${tone}`}>{text}</span>;
  return <Tip text="The published counting rules do not settle everything in this text, so the platform may count it differently."><button type="button" className={`sg-count link ${tone}`}>{text}, not certain</button></Tip>;
}

const dayFormat = new Intl.DateTimeFormat(undefined, { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' });
const shortFormat = new Intl.DateTimeFormat(undefined, { day: 'numeric', month: 'short', timeZone: 'UTC' });
const utc = (iso: string) => new Date(`${iso.slice(0, 10)}T00:00:00Z`);
/** A calendar date has no time zone, so it must not move by a day when it is shown. */
export const day = (iso: string | null | undefined, none = 'unknown') => (iso ? dayFormat.format(utc(iso)) : none);
export const shortDay = (iso: string) => shortFormat.format(utc(iso));
export const addDays = (iso: string, by: number) => { const d = utc(iso); d.setUTCDate(d.getUTCDate() + by); return d.toISOString().slice(0, 10); };
export const today = () => new Intl.DateTimeFormat('sv-SE').format(new Date());
/** Only web addresses become links. Imported text could carry `javascript:`. */
export const safeUrl = (url: string | null | undefined) => (url && /^https?:\/\//i.test(url) ? url : null);
export function Outside({ url, children }: { url: string | null; children?: ReactNode }) {
  const href = safeUrl(url);
  return href ? <a className="link wrap-any" href={href} target="_blank" rel="noopener noreferrer">{children ?? href}</a> : <span className="muted wrap-any">{children ?? url ?? 'unknown'}</span>;
}
export const lines = (text: string) => text.split('\n').map((l) => l.trim()).filter(Boolean);
