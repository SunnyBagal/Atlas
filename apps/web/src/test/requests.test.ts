import { afterEach, expect, it } from 'vitest';
import { request, setTransport } from '@/api/client';

afterEach(() => setTransport(null));
const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status });
const click = (title: string) => request<{ id: number }>('POST', '/build/work', { title });

it('sends one request for a double click, and a new one afterwards', async () => {
  let sent = 0;
  setTransport(async () => { const id = ++sent; await new Promise((r) => setTimeout(r, 5)); return json(201, { id }); });
  const [a, b, other] = await Promise.all([click('One'), click('One'), click('Two')]);
  expect(a).toEqual(b);
  expect(other.id).not.toBe(a.id);
  expect(sent).toBe(2);
  await click('One');
  expect(sent).toBe(3);
});
it('can send the same again after a failure', async () => {
  let sent = 0;
  setTransport(async () => (++sent === 1 ? json(500, { error: { code: 'x', message: 'No' } }) : json(201, { id: 1 })));
  await expect(request('POST', '/a', {})).rejects.toMatchObject({ message: 'No' });
  await expect(request('POST', '/a', {})).resolves.toEqual({ id: 1 });
});
it('names the field that was refused', async () => {
  setTransport(async () => json(422, { error: { code: 'validation_error', message: 'Invalid request', details: [{ loc: ['body', 'title'], type: 'string_too_long' }] } }));
  await expect(request('POST', '/build/work', { title: 'x' })).rejects.toMatchObject({ code: 'validation_error', message: 'Not saved: "title" is too long.' });
});
it('says that the API is down when only the server in front of it answers', async () => {
  setTransport(async () => new Response('<h1>Bad gateway</h1>', { status: 502 }));
  await expect(request('GET', '/session')).rejects.toMatchObject({ offline: true, message: 'The ATLAS API did not answer.' });
});
