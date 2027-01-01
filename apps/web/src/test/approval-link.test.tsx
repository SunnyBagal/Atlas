import { screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, expect, it } from 'vitest';
import { setTransport } from '@/api/client';
import { approvalPage } from '@/app/names';
import * as core from '@/fixtures/core';
import { fixtureTransport } from '@/fixtures/server';
import { renderApp } from './render';

const kept = [...core.approvals];
const at = (minutes: number) => new Date(Date.now() - minutes * 60_000).toISOString();
const one = (id: string, title: string, minutes: number) => ({ ...kept[0]!, id, title, status: 'pending' as const, created_at: at(minutes), affected: [], preview: { to: 'helm' } });
beforeEach(() => {
  setTransport(fixtureTransport);
  core.approvals.splice(0, core.approvals.length, one('apr-new', 'The newest request', 1), one('apr-old', 'The request I asked for', 50));
});
afterEach(() => { setTransport(null); core.approvals.splice(0, core.approvals.length, ...kept); });

it('opens the request that a link names, not the newest one', async () => {
  const { router } = renderApp(approvalPage('apr-old'));
  expect(await screen.findByRole('heading', { name: 'The request I asked for' })).toBeVisible();
  await userEvent.click(screen.getByRole('button', { name: /^The newest request/ }));
  expect(await screen.findByRole('heading', { name: 'The newest request' })).toBeVisible();
  expect(router.state.location.search).toBe('?id=apr-new');
});
it('says so when the request is not there, and never shows another one in its place', async () => {
  renderApp(approvalPage('apr-gone'));
  expect(await screen.findByText('This request is not in the list')).toBeVisible();
  expect(screen.queryByRole('button', { name: 'Approve' })).toBeNull();
});
it('opens the newest one without a name', async () => {
  renderApp(approvalPage());
  expect(await screen.findByRole('heading', { name: 'The newest request' })).toBeVisible();
});
