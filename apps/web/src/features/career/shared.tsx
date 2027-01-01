import { Ban, Check, CircleDashed, CircleHelp, CircleSlash, Search, TrendingUp, TriangleAlert, UserRound } from 'lucide-react';
import type { ReactNode } from 'react';
import type { ComponentName, Job, JobInput, Match, MatchSummary, Rate, Recommendation, RequirementState, Stage } from '@/api/career';
import './career.css';

export const COMPONENTS: Record<ComponentName, string> = { skills: 'Skills and evidence', scope: 'Scope and level', location: 'Location and work mode', learning: 'Learning direction', preference: 'Preference' };
export const STAGES: Record<Stage, string> = { saved: 'Saved', preparing: 'Preparing', applied: 'Applied', interview: 'Interview', offer: 'Offer', rejected: 'Rejected', withdrawn: 'Withdrawn' };
export const STAGE_ORDER = Object.keys(STAGES) as Stage[];
export const isFinal = (stage: Stage) => stage === 'rejected' || stage === 'withdrawn';
export const MODES = { remote: 'Remote', hybrid: 'Hybrid', onsite: 'On site' };
export const DRAFTS = { resume: 'Résumé', cover: 'Cover letter', outreach: 'Outreach message' };

const dayFormat = new Intl.DateTimeFormat(undefined, { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' });
/** A calendar date has no time zone, so it must not move by a day when it is shown. */
export const day = (iso: string | null | undefined, none = 'unknown') => (iso ? dayFormat.format(new Date(`${iso.slice(0, 10)}T00:00:00Z`)) : none);
/** The server writes dates as 2027-01-17 inside its sentences. */
export const sayDates = (text: string) => text.replaceAll(/\b\d{4}-\d{2}-\d{2}\b/g, (iso) => day(iso));
export const today = () => new Intl.DateTimeFormat('sv-SE').format(new Date());

const recommendations: Record<Recommendation, { label: string; icon: typeof Check; tone: string }> = {
  apply: { label: 'Apply', icon: Check, tone: 'good' }, investigate: { label: 'Investigate', icon: Search, tone: 'warn' },
  stretch: { label: 'Stretch', icon: TrendingUp, tone: '' }, skip: { label: 'Skip', icon: CircleSlash, tone: 'muted' },
};
export function Recommended({ value }: { value: Recommendation }) {
  const { label, icon: Icon, tone } = recommendations[value];
  return <span className={`icon-line ${tone}`}><Icon aria-hidden />{label}</span>;
}
const states: Record<RequirementState, { label: string; icon: typeof Check; tone: string }> = {
  evidence: { label: 'Evidence', icon: Check, tone: 'good' }, claimed: { label: 'Claimed', icon: UserRound, tone: 'warn' },
  gap: { label: 'Gap', icon: TriangleAlert, tone: 'bad' }, unknown: { label: 'Unknown', icon: CircleHelp, tone: 'muted' },
};
export function ReqState({ value }: { value: RequirementState }) {
  const { label, icon: Icon, tone } = states[value];
  return <span className={`icon-line ${tone}`}><Icon aria-hidden />{label}</span>;
}
const checks = { ok: { label: 'OK', icon: Check, tone: 'good' }, fail: { label: 'Fails', icon: Ban, tone: 'bad' }, unknown: { label: 'Unknown', icon: CircleHelp, tone: 'warn' } };
export function HardChecks({ match }: { match: Match }) {
  return <ul className="vc-checks">{match.hard.map((h) => { const { label, icon: Icon, tone } = checks[h.status]; return <li key={h.name}><Icon aria-hidden className={tone} /><p><strong>{h.name[0]!.toUpperCase() + h.name.slice(1)}</strong> <span className={tone}>{label}.</span> <span className="muted">{sayDates(h.reason)}</span></p></li>; })}</ul>;
}
/** The short form in lists. A stale match says so, because the number may no longer hold. */
export function MatchLine({ match }: { match: MatchSummary | null }) {
  if (!match) return <span className="muted icon-line"><CircleDashed aria-hidden />Not matched yet</span>;
  return <span className="row"><Recommended value={match.recommendation} /><span className="muted">{match.fit === null ? 'fit unknown' : `fit ${match.fit}`}{match.stale ? ', out of date' : ''}</span></span>;
}
export const availabilityText = (job: Job) => (job.availability === 'unknown' ? 'Not checked, so it may be closed' : `${job.availability === 'open' ? 'Open' : 'Closed'} when you checked on ${day(job.checked_at)}${job.stale ? ', which is out of date' : ''}`);
/** Listings often write the work mode into the location, so it is not repeated. */
export const place = ({ location, work_mode }: Pick<JobInput, 'location' | 'work_mode'>) => {
  const mode = work_mode && !location?.toLowerCase().replaceAll(/[\s-]/g, '').includes(work_mode) ? MODES[work_mode] : null;
  return [location ?? 'Location unknown', mode].filter(Boolean).join(', ');
};
export const rate = (r: Rate) => (r.value === null ? 'no applications yet' : `${r.numerator} of ${r.denominator} (${Math.round(r.value * 100)}%)`);
/** Only web addresses become links. Imported text could carry `javascript:`. */
export const safeUrl = (url: string | null | undefined) => (url && /^https?:\/\//i.test(url) ? url : null);
export function Outside({ url, children }: { url: string | null; children?: ReactNode }) {
  const href = safeUrl(url);
  return href ? <a className="link wrap-any" href={href} target="_blank" rel="noopener noreferrer">{children ?? href}</a> : <span className="muted wrap-any">{url ?? 'unknown'}</span>;
}
/** A failed save. When someone else changed the record, what you typed stays until you choose to drop it. */
export { SaveError } from '@/ui/kit';
export const lines = (text: string) => text.split('\n').map((l) => l.trim()).filter(Boolean);
