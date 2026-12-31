import type { HardCheck, Match, MatchComponent, Recommendation, Weights } from '@/api/career';

export type Part = { name: MatchComponent['name']; weight: number; score: number | null; points: number | null };
export type Score = { parts: Part[]; fit: number | null; confidence: number; recommendation: Recommendation };
export const total = (w: Weights) => Object.values(w).reduce((a, b) => a + b, 0);

/**
 * The contract's formula, used to preview other weights before they are saved. An unknown component is
 * left out of the fit, so it costs confidence and not points. The points of the parts add up to the fit.
 */
export function scoreWith(components: MatchComponent[], hard: HardCheck[], weights: Weights): Score {
  const all = total(weights);
  const known = components.reduce((sum, c) => sum + (c.score === null ? 0 : weights[c.name]), 0);
  const parts = components.map((c): Part => ({ name: c.name, weight: weights[c.name], score: c.score, points: c.score === null ? null : known ? (100 * weights[c.name] * c.score) / known : 0 }));
  const fit = known ? Math.round(parts.reduce((sum, p) => sum + (p.points ?? 0), 0)) : null;
  const confidence = all ? Math.round((100 * known) / all) : 0;
  return { parts, fit, confidence, recommendation: recommend(hard, fit, confidence) };
}
function recommend(hard: HardCheck[], fit: number | null, confidence: number): Recommendation {
  if (hard.some((h) => h.status === 'fail')) return 'skip';
  if (fit === null || confidence < 60) return 'investigate';
  if (fit >= 70) return hard.some((h) => h.status === 'unknown') ? 'investigate' : 'apply';
  return fit >= 45 ? 'stretch' : 'skip';
}
export const weightsOf = (match: Match) => Object.fromEntries(match.components.map((c) => [c.name, c.weight])) as Weights;

/** Scales to a total of 100 in whole numbers, giving the leftovers to the largest remainders. */
export function balance(weights: Weights): Weights {
  const sum = total(weights);
  const entries = Object.entries(weights) as [keyof Weights, number][];
  if (!sum) return weights;
  const exact = entries.map(([name, w]) => ({ name, floor: Math.floor((w * 100) / sum), rest: ((w * 100) / sum) % 1 }));
  let left = 100 - exact.reduce((a, e) => a + e.floor, 0);
  const next = { ...weights };
  for (const e of exact.toSorted((a, b) => b.rest - a.rest)) next[e.name] = e.floor + (left-- > 0 ? 1 : 0);
  return next;
}
