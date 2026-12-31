import { afterEach, expect, it } from 'vitest';
import { request, setTransport, type WireRequest } from '@/api/client';
import { openSession } from './session';

afterEach(() => setTransport(null));
it('exchanges the token once, removes it from the address first, and keeps the rest of the URL', async () => {
  history.replaceState(null, '', '/lens/compare?token=secret&case=c1');
  const seen: (WireRequest & { url: string })[] = [];
  setTransport(async (req) => { seen.push({ ...req, url: location.href }); return new Response(JSON.stringify({ csrf_token: 'fresh', profile: { name: '', time_zone: 'UTC' }, workspace_id: 'w' })); });
  await openSession();
  expect(location.pathname + location.search).toBe('/lens/compare?case=c1');
  expect(seen[0]).toMatchObject({ method: 'POST', path: '/session', body: '{"token":"secret"}' });
  expect(seen[0]!.url).not.toContain('secret');
  await request('POST', '/x', {});
  expect(seen[1]!.headers['X-CSRF-Token']).toBe('fresh');
  await openSession();
  expect(seen[2]).toMatchObject({ method: 'GET', path: '/session' });
});
