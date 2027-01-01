export class Fail extends Error {
  constructor(public status: number, public code: string, message: string, public details?: unknown) { super(message); }
}
/** Which situation to show. Changed from the fixture marker in the top bar. */
export const SCENARIOS = { normal: 'Work in progress', fresh: 'First day', no_sandbox: 'No code sandbox', slow: 'Slow answers', errors: 'Server errors', offline: 'API down' } as const;
export type Scenario = keyof typeof SCENARIOS;
export const scenario = (): Scenario => (globalThis.localStorage?.getItem('atlas.scenario') as Scenario | null) ?? 'normal';

export type Ctx = { params: string[]; search: URLSearchParams; body: Record<string, unknown>; /** Set instead of `body` when a form was sent, for example a file. */ form?: FormData };
/** Adds a route, for example `on('GET', '/career/jobs/:id', ({ params }) => …)`. Throw `Fail` for an error answer. A handler may be async. */
export type On = (method: string, pattern: string, handler: (ctx: Ctx) => unknown) => void;

const now = Date.now();
export const ago = (minutes: number) => new Date(now - minutes * 60_000).toISOString();
export const ahead = (minutes: number) => new Date(now + minutes * 60_000).toISOString();
export const DAY = 1440;
let counter = 0;
export const uid = (prefix: string) => `${prefix}-${(++counter).toString().padStart(4, '0')}`;
export const page = <T>(items: T[]) => ({ items, next_cursor: null });
export function rng(seed: number) {
  let s = seed >>> 0;
  return () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = Math.imul(s ^ (s >>> 15), 1 | s);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
/** Not a real digest, only a stable stand-in with the right shape. */
export function fakeHash(text: string) {
  const next = rng([...text].reduce((h, c) => (Math.imul(h, 31) + c.charCodeAt(0)) | 0, 7));
  return Array.from({ length: 64 }, () => Math.floor(next() * 16).toString(16)).join('');
}
export function find<T extends { id: string }>(items: T[], id: string | undefined, what: string): T {
  const item = items.find((x) => x.id === id);
  if (!item) throw new Fail(404, 'not_found', `This ${what} does not exist.`);
  return item;
}
