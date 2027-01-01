import type { Count, Format } from '@/api/content';

/**
 * Counts while you type, with the rules of `counting.py` on the server. The server counts again on every save, and its number wins.
 * Both are tested with the examples in `apps/api/tests/counting_cases.json`. Where the rules settle nothing, the higher reading is shown.
 */
const LIGHT: [number, number][] = [[0, 4351], [8192, 8205], [8208, 8223], [8242, 8247]];
const LINK = 23;
// Endings that are certainly in use. Any other ending makes the count uncertain.
const ENDINGS = new Set('com org net edu gov io dev ai app co me info blog tech xyz uk in us de fr eu ca au jp'.split(' '));
const ADDRESS = /https?:\/\/\S+/gi;
const HOST = /^https?:\/\/(?:[a-z0-9](?:[a-z0-9-]*[a-z0-9])?\.)+([a-z]{2,})(?::\d+)?(?=[/?#]|$)/i;
const OUTSIDE = /[^A-Za-z0-9!*';:=+,.$/%#[\]_~@|&?-]/;
const BARE = /(?<![\w@#$./-])(?:[a-z0-9-]+\.)+([a-z]{2,})(?![\w@])(?:\/\S*)?/gi;
const TRAILING = /[.,;:!?'"*~|\][]+$/;
// Made at run time, because the build target does not know this flag. Every emoji that is published as one, with its joined forms.
const EMOJI = new RegExp('^\\p{RGI_Emoji}$', 'v');
const PART = /\p{Extended_Pictographic}|\p{RI}|[\u{E0020}-\u{E007F}]|\u20E3/u;
const HIDDEN = /\p{Cf}|\p{Cn}|\p{Co}|\p{Cc}|[\uFE00-\uFE0F]/u;
const graphemes = new Intl.Segmenter('en', { granularity: 'grapheme' });
type Weighed = { used: number; certain: boolean };
function plainWeight(text: string): Weighed {
  let used = 0; let certain = true;
  for (const { segment } of graphemes.segment(text)) {
    if (EMOJI.test(segment) && !/^[©®]/.test(segment)) { used += 2; continue; }
    let own = 0;
    for (const char of segment) { const code = char.codePointAt(0)!; own += LIGHT.some(([a, b]) => code >= a && code <= b) ? 1 : 2; if (HIDDEN.test(char) && char !== '\n' && char !== '\t') certain = false; }
    // A sign that may be a letter or an emoji, half a flag, or a pair that nothing defines.
    if (/^[©®]/.test(segment)) { own = Math.max(2, own); certain = false; } else if ([...segment].length > 1 ? PART.test(segment) : /\p{RI}/u.test(segment)) certain = false;
    used += own;
  }
  return { used, certain };
}
function linkWeight(text: string, before: string): Weighed & { length: number } {
  const cut = OUTSIDE.exec(text);
  const link = (cut ? text.slice(0, cut.index) : text).replace(TRAILING, '');
  const ending = HOST.exec(link)?.[1]?.toLowerCase();
  const certain = ending !== undefined && ENDINGS.has(ending) && !/[\p{L}\p{N}@#$/\-_.]$/u.test(before) && !(cut && !')}>"”’»'.includes(cut[0])) && /[A-Za-z0-9/=_#&+-]$/.test(link) && !text.includes('(');
  return { length: link.length, used: certain ? LINK : Math.max(LINK, plainWeight(link).used), certain };
}
export const limited = (format: Format) => format === 'post' || format === 'thread';
export function count(raw: string, format: Format, limit: number): Count {
  const text = raw.normalize('NFC');
  if (!limited(format)) return { used: Array.from(text).length, limit: null, over: false, certain: true };
  const spans = [...text.matchAll(ADDRESS)].map((m) => ({ at: m.index, ...linkWeight(m[0], text.slice(0, m.index)) }));
  for (const m of text.matchAll(BARE)) {
    if (spans.some((s) => s.at < m.index + m[0].length && m.index < s.at + s.length)) continue;
    const ending = m[1]!.toLowerCase();
    if (!ENDINGS.has(ending) && ending.length !== 2) continue;
    const link = m[0].replace(/[.,;:!?'"*~|\][)]+$/, '');
    spans.push({ at: m.index, length: link.length, used: Math.max(LINK, plainWeight(link).used), certain: false });
  }
  let used = 0; let certain = true; let at = 0;
  const add = (w: Weighed) => { used += w.used; certain &&= w.certain; };
  for (const s of spans.toSorted((a, b) => a.at - b.at)) { add(plainWeight(text.slice(at, s.at))); add(s); at = s.at + s.length; }
  add(plainWeight(text.slice(at)));
  return { used, limit, over: used > limit, certain };
}

/** The API counts code points and the browser counts UTF-16 units. They differ after every emoji. */
export const toPoints = (text: string, at: number) => Array.from(text.slice(0, at)).length;
export const fromPoints = (text: string, at: number) => [...text].slice(0, at).join('').length;

const segmenter = new Intl.Segmenter('en', { granularity: 'sentence' });
/** The standard rules see no new sentence when it starts with a number ("It ran. 12 passed."), so those are cut here. */
export function sentences(text: string): { index: number; segment: string }[] {
  return [...segmenter.segment(text)].flatMap(({ index, segment }) => {
    let at = index;
    return segment.split(/(?<=\p{L}[.!?]["”’)]*\s+)(?=\d)/u).map((part) => { const s = { index: at, segment: part }; at += part.length; return s; });
  });
}
/** The chosen words, or the sentence around the cursor. Outer spaces are left out. */
export function chosen(text: string, from: number, to: number): { start: number; end: number } | null {
  let [start, end] = [from, to];
  if (start === end) {
    const all = sentences(text);
    const s = all.find((x) => start >= x.index && start < x.index + x.segment.length) ?? all.at(-1);
    if (!s) return null;
    [start, end] = [s.index, s.index + s.segment.length];
  }
  const words = text.slice(start, end);
  start += words.length - words.trimStart().length;
  end -= words.length - words.trimEnd().length;
  return end > start ? { start, end } : null;
}

const split = (t: string) => t.match(/^\s+|\S+\s*/g) ?? [];
export type Piece = { kind: 'same' | 'old' | 'new'; text: string };
/** Word by word, so that the eye goes to what changed. */
export function diff(before: string, after: string): Piece[] {
  const [a, b] = [split(before), split(after)];
  const common = Array.from({ length: a.length + 1 }, () => new Uint16Array(b.length + 1));
  for (let i = a.length - 1; i >= 0; i -= 1) for (let j = b.length - 1; j >= 0; j -= 1) common[i]![j] = a[i] === b[j] ? common[i + 1]![j + 1]! + 1 : Math.max(common[i + 1]![j]!, common[i]![j + 1]!);
  const out: Piece[] = [];
  const add = (kind: Piece['kind'], text: string) => { const last = out.at(-1); if (last?.kind === kind) last.text += text; else out.push({ kind, text }); };
  let [i, j] = [0, 0];
  while (i < a.length || j < b.length) {
    if (i < a.length && j < b.length && a[i] === b[j]) { add('same', a[i]!); i += 1; j += 1; }
    else if (i < a.length && (j === b.length || common[i + 1]![j]! >= common[i]![j + 1]!)) { add('old', a[i]!); i += 1; }
    else { add('new', b[j]!); j += 1; }
  }
  return out;
}
/** Numbers in a text as comparable values: "1,000" and "1000" are one number. */
export const numbers = (text: string) => (text.replaceAll(/https?:\/\/\S+/g, '').match(/\d[\d,]*(?:\.\d+)?/g) ?? []).map((n) => String(Number(n.replaceAll(',', ''))));
