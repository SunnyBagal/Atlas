export const NOT_MEASURED = 'not measured';
export const isFuture = (iso: string | null | undefined): iso is string => Boolean(iso) && new Date(iso!).getTime() > Date.now();
const day = new Intl.DateTimeFormat(undefined, { day: 'numeric', month: 'short', year: 'numeric' });
const dayTime = new Intl.DateTimeFormat(undefined, { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });
const relative = new Intl.RelativeTimeFormat(undefined, { numeric: 'auto' });

export const date = (iso: string | null | undefined, none = 'unknown') => (iso ? day.format(new Date(iso)) : none);
export const dateTime = (iso: string | null | undefined, none = 'unknown') => (iso ? dayTime.format(new Date(iso)) : none);
export function fromNow(iso: string | null | undefined, none = 'unknown', now = Date.now()): string {
  if (!iso) return none;
  const minutes = (new Date(iso).getTime() - now) / 60_000;
  const size = Math.abs(minutes);
  if (size < 1) return 'just now';
  if (size < 60) return relative.format(Math.round(minutes), 'minute');
  if (size < 1440) return relative.format(Math.round(minutes / 60), 'hour');
  if (size < 43_200) return relative.format(Math.round(minutes / 1440), 'day');
  return day.format(new Date(iso));
}
export function duration(ms: number | null | undefined): string {
  if (ms === null || ms === undefined) return NOT_MEASURED;
  if (ms < 1000) return `${Math.round(ms)} ms`;
  return ms < 60_000 ? `${(ms / 1000).toFixed(1)} s` : `${Math.floor(ms / 60_000)} min ${Math.round((ms % 60_000) / 1000)} s`;
}
export const integer = (n: number | null | undefined, none = NOT_MEASURED) => (n === null || n === undefined ? none : n.toLocaleString());
export const percent = (ratio: number | null | undefined) => (ratio === null || ratio === undefined ? NOT_MEASURED : `${(ratio * 100).toFixed(1)}%`);
const minus = (text: string) => text.replace('-', '\u2212');
export const points = (pp: number | null | undefined) => (pp === null || pp === undefined ? NOT_MEASURED : `${pp > 0 ? '+' : ''}${minus(pp.toFixed(1))} points`);
export const cost = (usd: number | null | undefined) => (usd === null || usd === undefined ? 'unknown' : `$${usd.toFixed(usd > 0 && usd < 1 ? 4 : 2)}`);
export const bytes = (n: number) => (n < 1024 ? `${n} B` : n < 1_048_576 ? `${(n / 1024).toFixed(1)} KB` : `${(n / 1_048_576).toFixed(1)} MB`);
export const value = (v: unknown) => (v === null || v === undefined ? 'not set' : typeof v === 'string' ? v : JSON.stringify(v));
export const plural = (n: number, one: string, many = `${one}s`) => `${n.toLocaleString()} ${n === 1 ? one : many}`;
export const words = (snake: string) => { const text = snake.replaceAll(/[_.]/g, ' '); return text.charAt(0).toUpperCase() + text.slice(1); };
