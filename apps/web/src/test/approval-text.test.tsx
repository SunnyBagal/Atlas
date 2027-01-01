import { fireEvent, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import axe from 'axe-core';
import { afterEach, beforeEach, expect, it } from 'vitest';
import { setTransport, type WireRequest } from '@/api/client';
import type { Approval } from '@/api/types';
import { hides, isText } from '@/app/shared-text';
import * as core from '@/fixtures/core';
import { fixtureTransport } from '@/fixtures/server';
import { renderApp } from './render';

const sent: WireRequest[] = [];
const use = (answer: (req: WireRequest) => Promise<Response>) => setTransport((req) => { sent.push(req); return answer(req); });
const kept = { approvals: [...core.approvals], artifacts: [...core.artifacts] };
let asked = 0;
/** One request that shares these texts, in the shape the API sends. */
function ask(texts: { id: string; title: string; text: string; mime?: string; now?: string }[], patch: Partial<Approval> = {}) {
  for (const t of texts) {
    core.artifacts.unshift({ id: t.id, agent: 'lens', kind: 'note', title: t.title, mime: t.mime ?? 'text/markdown', size: 2048, sha256: t.now ?? `hash-${t.id}`, is_demo: true, created_at: new Date().toISOString(), run_id: null });
    core.contents[t.id] = t.text;
  }
  core.approvals.splice(0, core.approvals.length, { ...kept.approvals[0]!, id: `apr-x${++asked}`, agent: 'lens', status: 'pending', title: 'Share "First" with HELM', preview: { to: 'helm', artifact_ids: texts.map((t) => t.id), hashes: texts.map((t) => `hash-${t.id}`) }, affected: texts.map((t) => t.id), ...patch });
}
const approve = () => screen.getByRole('button', { name: 'Approve' });
const blocked = () => expect(approve()).toHaveAttribute('aria-disabled', 'true');
const decisions = () => sent.filter((r) => r.path.endsWith('/decision'));
beforeEach(() => { sent.length = 0; use(fixtureTransport); });
afterEach(() => { setTransport(null); core.approvals.splice(0, core.approvals.length, ...kept.approvals); core.artifacts.splice(0, core.artifacts.length, ...kept.artifacts); });

it('shows every shared text with title and size before the buttons, and runs no HTML', async () => {
  ask([{ id: 'x1', title: 'First', text: '# Plan\n\nWater **daily**.\n\n<script>window.bad = 1</script><b>raw</b>' }, { id: 'x2', title: 'Second', text: '{"a": 1}', mime: 'application/json' }]);
  const { container } = renderApp('/approvals');
  const first = await screen.findByRole('region', { name: 'Text of First' });
  expect(within(first).getByRole('heading', { name: 'Plan' })).toBeVisible();
  expect(first).toHaveTextContent('<b>raw</b>');
  expect(first.querySelector('script, b')).toBeNull();
  expect(first).toHaveAttribute('tabindex', '0');
  expect(await screen.findByRole('region', { name: 'Text of Second' })).toHaveTextContent('{"a": 1}');
  expect(screen.getAllByText('2.0 KB, synthetic data')).toHaveLength(2);
  expect(first.compareDocumentPosition(approve()) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  await waitFor(() => expect(approve()).not.toHaveAttribute('aria-disabled', 'true'));
  expect((await axe.run(container, { rules: { 'color-contrast': { enabled: false } } })).violations).toEqual([]);
  await userEvent.click(approve());
  await waitFor(() => expect(decisions()).toHaveLength(1));
});
it('starts with the exact text when formatting would hide an address', async () => {
  ask([{ id: 'x1', title: 'First', text: 'See [the plan](https://example.invalid/private).' }]);
  renderApp('/approvals');
  const region = await screen.findByRole('region', { name: 'Text of First' });
  expect(region).toHaveTextContent('https://example.invalid/private');
  await userEvent.click(screen.getByRole('button', { name: 'Show formatted' }));
  expect(screen.getByRole('region', { name: 'Text of First' })).not.toHaveTextContent('https://');
  expect(['[a](b)', '![a](b)', '[a][b]', 'x\n[a]: http://b', 'plain [ ] box', '- [x] done'].map(hides)).toEqual([true, true, true, true, false, false]);
});
it('does not approve while a text is loading, and still rejects', async () => {
  ask([{ id: 'x1', title: 'First', text: 'Hello' }]);
  use((req) => (req.path.endsWith('/content') ? new Promise(() => undefined) : fixtureTransport(req)));
  renderApp('/approvals');
  await screen.findByRole('heading', { name: 'First' });
  blocked();
  await userEvent.click(approve());
  fireEvent.submit(approve().closest('form')!);
  expect(decisions()).toHaveLength(0);
  await userEvent.click(screen.getByRole('button', { name: 'Reject' }));
  await waitFor(() => expect(decisions()).toHaveLength(1));
  expect(decisions()[0]!.body).toContain('reject');
});
it('offers a retry when a text does not load', async () => {
  ask([{ id: 'x1', title: 'First', text: 'Hello' }]);
  let broken = true;
  use((req) => (broken && req.path.endsWith('/content') ? Promise.resolve(new Response(JSON.stringify({ error: { code: 'not_found', message: 'Record not found' } }), { status: 404, headers: { 'Content-Type': 'application/json' } })) : fixtureTransport(req)));
  renderApp('/approvals');
  const again = await screen.findByRole('button', { name: 'Try again' });
  blocked();
  broken = false;
  await userEvent.click(again);
  expect(await screen.findByRole('region', { name: 'Text of First' })).toHaveTextContent('Hello');
  await waitFor(() => expect(approve()).not.toHaveAttribute('aria-disabled', 'true'));
});
it('does not approve what cannot be shown as text', async () => {
  ask([{ id: 'x1', title: 'First', text: 'PK', mime: 'application/zip' }]);
  renderApp('/approvals');
  expect(await screen.findByText(/cannot be shown as text \(application\/zip\)/)).toBeVisible();
  blocked();
  expect(sent.some((r) => r.path.endsWith('/content'))).toBe(false);
  expect(['text/plain', 'text/markdown; charset=utf-8', 'application/json', 'application/ld+json', 'image/png', 'application/pdf'].map(isText)).toEqual([true, true, true, true, false, false]);
});
it('does not approve bytes that are no text, whatever their type says', async () => {
  ask([{ id: 'x1', title: 'First', text: 'a\uFFFDb' }]);
  renderApp('/approvals');
  expect(await screen.findByText(/cannot be shown as text/)).toBeVisible();
  blocked();
});
it('pairs each text with its own hash, and stops when one changed', async () => {
  ask([{ id: 'x1', title: 'First', text: 'One' }, { id: 'x2', title: 'Second', text: 'Two', now: 'hash-x1' }]);
  renderApp('/approvals');
  await screen.findByRole('region', { name: 'Text of Second' });
  expect(screen.getAllByText('The content changed after this request was made. A new request is needed.')).toHaveLength(1);
  blocked();
});
it('does not approve when a hash is missing', async () => {
  ask([{ id: 'x1', title: 'First', text: 'One' }], { preview: { to: 'helm', artifact_ids: ['x1'] } });
  renderApp('/approvals');
  expect(await screen.findByText(/The content changed/)).toBeVisible();
  blocked();
});
it('keeps requests without artifacts as they were', async () => {
  ask([]);
  renderApp('/approvals');
  await userEvent.click(await screen.findByRole('button', { name: 'Approve' }));
  await waitFor(() => expect(decisions()).toHaveLength(1));
});
it.each(['approved', 'rejected', 'expired'] as const)('shows the text of a request that is %s', async (status) => {
  ask([{ id: 'x1', title: 'First', text: 'Hello' }], { status });
  renderApp('/approvals');
  expect(await screen.findByRole('region', { name: 'Text of First' })).toHaveTextContent('Hello');
  expect(screen.queryByRole('button', { name: 'Approve' })).toBeNull();
});
it('has sample requests in the format of the API', () => {
  const all = [...kept.approvals, (core.askToShare({ from: 'forge', to: 'vector', title: 'Two', note: 'n', artifact_ids: ['art-2', 'art-0', 'art-2'] }), core.approvals[0]!)];
  for (const a of all) {
    expect(Object.keys(a.preview).toSorted()).toEqual(['artifact_ids', 'expected_output', 'from', 'hashes', 'hop_count', 'intent', 'note', 'to']);
    const ids = a.preview.artifact_ids as string[];
    expect(a).toMatchObject({ action: 'handoff', affected: ids, preview: { from: a.agent, hashes: ids.map((id) => core.artifacts.find((x) => x.id === id)!.sha256) } });
    expect(ids.every((id) => core.contents[id])).toBe(true);
  }
  expect(all.at(-1)!.preview.artifact_ids).toEqual(['art-0', 'art-2']);
  expect(() => core.askToShare({ from: 'forge', to: 'vector', title: 'None', note: '', artifact_ids: [] })).toThrow();
  core.handoffs.shift();
});
it('shows the text of a sample request, and it can be approved', async () => {
  renderApp('/approvals');
  expect(await screen.findByRole('region', { name: 'Text of Centre the columns, unaided pass' })).toHaveTextContent('Passed 4 of 4 tests');
  await waitFor(() => expect(approve()).not.toHaveAttribute('aria-disabled', 'true'));
});
