import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, expect, it } from 'vitest';
import { setTransport } from '@/api/client';
import * as core from '@/fixtures/core';
import { fixtureTransport } from '@/fixtures/server';
import { renderApp } from './render';

const DAY = 86_400_000;
const at = (days: number) => new Date(Date.now() - days * DAY).toISOString();
const kept = { runs: [...core.runs], artifacts: [...core.artifacts], memories: [...core.memories], providers: structuredClone(core.providers), profiles: structuredClone(core.profiles) };
const put = <T,>(list: T[], items: T[]) => { list.splice(0, list.length, ...items); };
beforeEach(() => { localStorage.removeItem('atlas.failures_seen'); setTransport(fixtureTransport); });
afterEach(() => { setTransport(null); localStorage.removeItem('atlas.failures_seen'); put(core.runs, kept.runs); put(core.artifacts, kept.artifacts); put(core.memories, kept.memories); put(core.providers, structuredClone(kept.providers)); put(core.profiles, structuredClone(kept.profiles)); });
const piece = (id: string, days: number) => ({ ...kept.artifacts[0]!, id, title: `Piece ${id}`, created_at: at(days) });
const job = (id: string, days: number, status: 'failed' | 'succeeded') => core.run(id, 'forge', `Job ${id}`, status, days * 1440);
const titles = async (name: RegExp) => { await screen.findAllByRole('button', { name }); return screen.getAllByRole('button', { name }).map((b) => b.textContent); };

it('puts the newest artifact first, whatever order the server sends', async () => {
  put(core.artifacts, [piece('b', 2), piece('c', 9), piece('a', 1)]);
  renderApp('/artifacts');
  expect(await titles(/^Piece/)).toEqual(['Piece a', 'Piece b', 'Piece c']);
});
it('names failed runs of the last 7 days until they were opened', async () => {
  const user = userEvent.setup();
  put(core.runs, [job('old', 9, 'failed'), job('good', 2, 'succeeded'), job('bad', 1, 'failed')]);
  const view = renderApp('/activity');
  expect(await titles(/^Job/)).toEqual(['Job bad', 'Job good', 'Job old']);
  const next = screen.getByRole('region', { name: 'Next' });
  expect(next).toHaveTextContent('One run failed in the last 7 days');
  await user.click(within(next).getByRole('button', { name: 'See what happened' }));
  await screen.findByRole('dialog');
  await user.keyboard('{Escape}');
  await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
  expect(screen.queryByRole('region', { name: 'Next' })).toBeNull();
  await waitFor(() => expect(screen.getByRole('main')).toHaveFocus());
  view.unmount();
  renderApp('/activity');
  await titles(/^Job/);
  expect(screen.queryByRole('region', { name: 'Next' })).toBeNull();
});
it('shows no cost for a day without calls', async () => {
  renderApp('/activity');
  const table = await screen.findByRole('region', { name: 'Usage by day' });
  const rows = within(table).getAllByRole('row').slice(1);
  expect(rows.filter((r) => r.textContent!.includes('unknown'))).toHaveLength(rows.filter((r) => within(r).getAllByRole('cell')[1]!.textContent !== '0').length);
});
it('says where a memory comes from in words, and warns when no agent may read it', async () => {
  const user = userEvent.setup();
  renderApp('/memory');
  expect((await screen.findAllByRole('button', { name: 'Explain gradient accumulation' })).length).toBeGreaterThan(0);
  expect(document.querySelector('main')).not.toHaveTextContent(/run-4|semantic/);
  await user.click(screen.getByRole('button', { name: 'Add memory' }));
  const dialog = within(await screen.findByRole('dialog', { name: 'Add memory' }));
  expect(dialog.getByText(/No agent is ticked/)).toBeVisible();
  await user.click(dialog.getByRole('checkbox', { name: 'Forge' }));
  expect(dialog.queryByText(/No agent is ticked/)).toBeNull();
});
it('says which model answers, in the settings and on Home', async () => {
  const view = renderApp('/settings');
  expect(await screen.findByText('Atlas answers with a test model. Its texts are made up. Turn on Ollama for real ones.')).toBeVisible();
  view.unmount();
  const home = renderApp('/');
  expect(await screen.findByText(/Atlas answers with a test model/)).toBeVisible();
  home.unmount();
  Object.assign(core.providers.find((p) => p.id === 'ollama')!, { enabled: true });
  for (const p of core.profiles) Object.assign(p, { provider: 'ollama', model: 'small-1' });
  renderApp('/settings');
  expect(await screen.findByText('Atlas answers with small-1 from Ollama. Your text stays on this computer.')).toBeVisible();
});
it('keeps every field of a request on the page, the technical ones in the details', async () => {
  const user = userEvent.setup();
  renderApp('/approvals');
  const summary = await screen.findByText('Technical details');
  await user.click(summary);
  const details = summary.closest('details')!;
  const a = core.approvals[0]!;
  for (const text of [a.action, a.payload_hash, ...(a.preview.hashes as string[])]) expect(details).toHaveTextContent(text);
  for (const key of ['From', 'To', 'Intent', 'Note', 'Expected output', 'Artifact ids', 'Hashes', 'Hop count']) expect(within(details).getByText(key)).toBeInTheDocument();
});
