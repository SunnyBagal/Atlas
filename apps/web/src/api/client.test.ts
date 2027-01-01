import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ApiError, postOnce, request, setCsrf, setTransport, setUnauthenticatedHandler, type WireRequest } from './client';
import { createParser, followRun } from './sse';
import type { RunEvent } from './types';

const upload = (name: string) => { const form = new FormData(); form.set('file', new File(['%PDF-'], name, { lastModified: 1 })); return form; };
const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status });
const seen: WireRequest[] = [];
const answer = (...replies: (() => Response | Promise<Response>)[]) => setTransport(async (req) => { seen.push(req); return (replies.length > 1 ? replies.shift()! : replies[0]!)(); });
const key = (i: number) => seen[i]!.headers['Idempotency-Key'];
const stream = (...events: [number, string, object][]) => new Response(events.map(([seq, type, data]) => `id: ${seq}\nevent: ${type}\ndata: ${JSON.stringify({ seq, at: '', ...data })}\n\n`).join(''));
const follow = async () => { const events: RunEvent[] = []; const states: string[] = []; await followRun('r1', { signal: new AbortController().signal, onEvent: (e) => events.push(e), onConnection: (s) => states.push(s), wait: async () => {}, maxRetries: 2 }); return { events, states }; };
beforeEach(() => { seen.length = 0; setCsrf('csrf-1'); });
afterEach(() => setTransport(null));

describe('request', () => {
  it('sends the CSRF token on writes and not on reads', async () => {
    answer(() => json(200, {}));
    await request('GET', '/a');
    for (const method of ['POST', 'PATCH', 'PUT', 'DELETE']) await request(method, '/a', {});
    expect(seen.map((r) => r.headers['X-CSRF-Token'])).toEqual([undefined, 'csrf-1', 'csrf-1', 'csrf-1', 'csrf-1']);
  });
  it('sends a form as it is, and a second file with its own key', async () => {
    answer(() => Promise.reject(new TypeError('lost')));
    const first = upload('a.pdf');
    for (const form of [first, upload('a.pdf'), upload('b.pdf')]) await postOnce('/pdf', form).catch(() => null);
    expect(seen[0]!.body).toBe(first); expect(seen[0]!.headers).not.toHaveProperty('Content-Type');
    expect(key(1)).toBe(key(0)); expect(key(2)).not.toBe(key(0));
  });
  it('keeps the code, message and details of a contract error', async () => {
    answer(() => json(409, { error: { code: 'version_conflict', message: 'Changed elsewhere', details: { version: 4 } } }));
    await expect(request('PATCH', '/a', {})).rejects.toMatchObject({ status: 409, code: 'version_conflict', message: 'Changed elsewhere', details: { version: 4 }, offline: false });
  });
  it('explains an error body that is not in the contract shape', async () => {
    answer(() => new Response('<html>', { status: 502 }));
    await expect(request('GET', '/a')).rejects.toMatchObject({ status: 502, code: 'http_502' });
  });
  it('marks a dead connection and a 503 as offline', async () => {
    answer(() => { throw new TypeError('Failed to fetch'); });
    await expect(request('GET', '/a')).rejects.toMatchObject({ code: 'network', offline: true });
    answer(() => json(503, { error: { code: 'unavailable', message: 'No answer' } }));
    await expect(request('GET', '/a')).rejects.toMatchObject({ offline: true });
  });
  it('reports a lost session, but not for the session check itself', async () => {
    const lost = vi.fn();
    setUnauthenticatedHandler(lost);
    answer(() => json(401, { error: { code: 'unauthenticated', message: 'Sign in' } }));
    await expect(request('GET', '/session')).rejects.toBeInstanceOf(ApiError);
    expect(lost).not.toHaveBeenCalled();
    await expect(request('GET', '/home')).rejects.toBeInstanceOf(ApiError);
    expect(lost).toHaveBeenCalledOnce();
  });
  it('returns nothing for 204', async () => {
    answer(() => new Response(null, { status: 204 }));
    await expect(request('DELETE', '/a')).resolves.toBeUndefined();
  });
});

describe('postOnce', () => {
  it('reuses the key when the answer was lost, and starts a new one after success', async () => {
    answer(() => { throw new TypeError('lost'); }, () => json(202, { id: 1 }), () => json(202, { id: 2 }));
    await expect(postOnce('/x', { a: 1 })).rejects.toMatchObject({ code: 'network' });
    await postOnce('/x', { a: 1 });
    await postOnce('/x', { a: 1 });
    expect(key(0)).toBeTruthy();
    expect(key(1)).toBe(key(0));
    expect(key(2)).not.toBe(key(0));
  });
  it('uses another key for another body', async () => {
    answer(() => { throw new TypeError('lost'); });
    await postOnce('/y', { a: 1 }).catch(() => {});
    await postOnce('/y', { a: 2 }).catch(() => {});
    expect(key(1)).not.toBe(key(0));
  });
});

describe('server-sent events', () => {
  it('parses events split across chunks, comments and CRLF', () => {
    const out: unknown[] = [];
    const parse = createParser((e) => out.push(e));
    for (const chunk of [': ping\r\n\r', '\nid: 1\r\nev', 'ent: delta\r\ndata: {"a"', ':1}\r\n\r\nid: 2\ndata: x\ndata: y\n\n']) parse(chunk);
    expect(out).toEqual([{ id: '1', event: 'delta', data: '{"a":1}' }, { id: '2', event: 'message', data: 'x\ny' }]);
  });
  it('resumes after the last sequence number and drops repeats', async () => {
    answer(() => stream([1, 'status', { status: 'running' }], [2, 'delta', { text: 'a' }]), () => stream([2, 'delta', { text: 'a' }], [3, 'delta', { text: 'b' }], [4, 'status', { status: 'succeeded' }]));
    const { events, states } = await follow();
    expect(events.map((e) => e.seq)).toEqual([1, 2, 3, 4]);
    expect(seen.map((r) => r.headers['Last-Event-ID'])).toEqual([undefined, '2']);
    expect(states).toEqual(['live', 'reconnecting', 'live']);
  });
  it('gives up after repeated failures, and at once on a definite answer', async () => {
    answer(() => { throw new TypeError('down'); });
    await expect(follow()).rejects.toMatchObject({ code: 'network' });
    expect(seen).toHaveLength(3);
    seen.length = 0;
    answer(() => json(404, { error: { code: 'not_found', message: 'No such run' } }));
    await expect(follow()).rejects.toMatchObject({ status: 404 });
    expect(seen).toHaveLength(1);
  });
});
