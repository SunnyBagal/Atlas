import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, expect, it } from 'vitest';
import { setTransport } from '@/api/client';
import * as core from '@/fixtures/core';
import { fixtureTransport } from '@/fixtures/server';
import { renderApp } from './render';

const kept = [...core.handoffs];
beforeEach(() => { localStorage.clear(); setTransport(fixtureTransport); });
afterEach(() => { setTransport(null); localStorage.clear(); core.handoffs.splice(0, core.handoffs.length, ...kept); });

it('names approved work for Foundry on its brief, until the owner is done with it', async () => {
  const work = core.artifacts[0]!;
  core.handoffs.push({ ...kept[0]!, id: 'for-foundry', from: 'radar', to: 'foundry', status: 'accepted', note: 'Build the small one', artifact_ids: [work.id] });
  const user = userEvent.setup();
  const view = renderApp('/foundry/brief');
  const shared = await screen.findByRole('region', { name: 'Shared with Foundry' });
  expect(shared).toHaveTextContent('from Radar: Build the small one');
  expect(within(shared).getByRole('link', { name: work.title })).toHaveAttribute('href', `/artifacts/${work.id}`);
  await user.click(within(shared).getByRole('button', { name: `Done with ${work.title}` }));
  await waitFor(() => expect(screen.queryByRole('region', { name: 'Shared with Foundry' })).toBeNull());
  view.unmount();
  // Remembered by the server, not by this browser.
  localStorage.clear();
  renderApp('/foundry/brief');
  await screen.findByRole('article', { name: 'Brief' });
  expect(screen.queryByRole('region', { name: 'Shared with Foundry' })).toBeNull();
});

it('keeps the work in view when putting it away fails, and says so', async () => {
  const work = core.artifacts[0]!;
  core.handoffs.push({ ...kept[0]!, id: 'for-foundry-2', from: 'radar', to: 'foundry', status: 'accepted', note: 'Build the small one', artifact_ids: [work.id] });
  setTransport(async (sent) => (sent.path.endsWith('/done') ? new Response(JSON.stringify({ error: { code: 'x', message: 'The disk is full.' } }), { status: 500 }) : fixtureTransport(sent)));
  renderApp('/foundry/brief');
  await userEvent.click(await screen.findByRole('button', { name: `Done with ${work.title}` }));
  expect(await screen.findByText('The disk is full.')).toBeInTheDocument();
  expect(screen.getByRole('region', { name: 'Shared with Foundry' })).toBeInTheDocument();
});
