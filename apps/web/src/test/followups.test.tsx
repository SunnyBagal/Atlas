import { act, fireEvent, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { setTransport, type Transport, type WireRequest } from '@/api/client';
import { SignIn } from '@/app/app';
import * as core from '@/fixtures/core';
import { contracts } from '@/fixtures/eval';
import { fixtureTransport } from '@/fixtures/server';
import { renderAlone, renderApp } from './render';

let sent: WireRequest[] = [];
const use = (transport: Transport) => setTransport((req) => { sent.push(req); return transport(req); });
beforeEach(() => { sent = []; use(fixtureTransport); });
afterEach(() => setTransport(null));
const json = (body: unknown) => new Response(JSON.stringify(body), { headers: { 'Content-Type': 'application/json' } });
const never = () => new Promise<Response>(() => {});

it('continues an unfinished chat run when the assistant opens again', async () => {
  let done = false;
  let stream!: ReadableStreamDefaultController<Uint8Array>;
  const push = (seq: number, event: string, data: object) => stream.enqueue(new TextEncoder().encode(`id: ${seq}\nevent: ${event}\ndata: ${JSON.stringify({ seq, ...data })}\n\n`));
  const at = new Date().toISOString();
  use(async (req) => {
    if (req.path === '/agents/forge/sessions') return json({ items: [{ id: 'ses-x', created_at: at }], next_cursor: null });
    if (req.path.startsWith('/sessions/ses-x/messages')) return json({ items: [{ id: 'm1', role: 'user', content: 'Why pairs?', run_id: 'run-x', created_at: at }, ...(done ? [{ id: 'm2', role: 'assistant', content: 'Because each case is its own control.', run_id: 'run-x', created_at: at }] : [])], next_cursor: null });
    if (req.path === '/runs/run-x') return json({ ...core.runs[0], id: 'run-x', status: done ? 'succeeded' : 'running', result: null });
    if (req.path === '/runs/run-x/events') return new Response(new ReadableStream({ start: (c) => { stream = c; push(1, 'status', { status: 'running' }); } }));
    return fixtureTransport(req);
  });
  renderApp('/forge/learn');
  await userEvent.click(await screen.findByRole('button', { name: 'Assistant' }));
  expect(await screen.findByRole('button', { name: 'Stop' })).toBeVisible();
  await userEvent.click(screen.getByRole('button', { name: 'Tools and limits' }));
  expect(screen.queryByRole('button', { name: 'Stop' })).toBeNull();
  await userEvent.click(screen.getByRole('button', { name: 'Ask Forge' }));
  expect(await screen.findByRole('button', { name: 'Stop' })).toBeVisible();
  done = true;
  act(() => push(2, 'status', { status: 'succeeded' }));
  expect(await screen.findByText('Because each case is its own control.')).toBeVisible();
  expect(screen.queryByRole('button', { name: 'Stop' })).toBeNull();
});

it('runs the only command left after typing when Enter is pressed', async () => {
  const user = userEvent.setup();
  const { router } = renderApp('/vector/gaps');
  await screen.findByRole('heading', { name: 'Skill gaps' });
  await user.keyboard('{Meta>}k{/Meta}');
  await user.type(await screen.findByRole('combobox', { name: 'Search and commands' }), 'capture');
  await waitFor(() => expect(screen.getByRole('option', { name: 'Capture tasks' })).toHaveAttribute('aria-selected', 'true'));
  await user.keyboard('{Enter}');
  await waitFor(() => expect(router.state.location.pathname).toMatch(/^\/helm/));
});

it('asks the API for the artifacts of one agent', async () => {
  renderApp('/artifacts');
  await userEvent.selectOptions(await screen.findByRole('combobox', { name: 'Agent' }), 'forge');
  await waitFor(() => expect(sent.some((r) => r.path.startsWith('/artifacts?') && r.path.includes('agent=forge'))).toBe(true));
});

it('sends an approval once, however often Enter is pressed', async () => {
  use((req) => (req.path.endsWith('/decision') ? never() : fixtureTransport(req)));
  renderApp('/approvals');
  const form = (await screen.findByRole('button', { name: 'Approve' })).closest('form')!;
  await waitFor(() => expect(screen.getByRole('button', { name: 'Approve' })).not.toHaveAttribute('aria-disabled', 'true'));
  fireEvent.submit(form);
  await waitFor(() => expect(screen.getByRole('button', { name: 'Approve' })).toHaveAttribute('aria-disabled', 'true'));
  fireEvent.submit(form);
  await act(() => new Promise((r) => setTimeout(r, 20)));
  expect(sent.filter((r) => r.path.endsWith('/decision'))).toHaveLength(1);
});

it('does not send an empty sign-in, or the same one twice', async () => {
  use(never);
  renderAlone(<SignIn error={null} enter={vi.fn()} />);
  const field = screen.getByLabelText('Access token');
  fireEvent.submit(field.closest('form')!);
  expect(sent).toHaveLength(0);
  await userEvent.type(field, 'abc{Enter}{Enter}');
  expect(sent).toHaveLength(1);
});

const field = () => screen.getByRole('textbox', { name: 'Who is it for?' });
it('keeps an unsaved contract when another tab changed it, then when another tab locked it', async () => {
  const user = userEvent.setup();
  const draft = { ...contracts[0]!, id: 'con-tab', name: 'Two tabs', status: 'draft' as const, locked_at: null, version: 1 };
  contracts.push(draft);
  renderApp('/lens/contracts/con-tab');
  await screen.findByRole('heading', { name: 'Two tabs' });
  await user.clear(field()); await user.type(field(), 'my words');
  Object.assign(draft, { version: 2, target_users: 'their words' });
  await user.click(screen.getByRole('button', { name: 'Save draft' }));
  const alert = await screen.findByRole('alert');
  // Long enough for the refetch that used to replace the form.
  await act(() => new Promise((r) => setTimeout(r, 200)));
  expect(field()).toHaveValue('my words');
  await user.click(within(alert.isConnected ? alert : screen.getByRole('alert')).getByRole('button', { name: 'Load the saved version' }));
  await waitFor(() => expect(field()).toHaveValue('their words'));
  await user.type(field(), ' and mine');
  Object.assign(draft, { status: 'locked', locked_at: new Date().toISOString() });
  await user.click(screen.getByRole('button', { name: 'Save draft' }));
  expect(await screen.findByText(/locked somewhere else, so/)).toBeVisible();
  expect(field()).toHaveValue('their words and mine');
  contracts.splice(contracts.indexOf(draft), 1);
});
