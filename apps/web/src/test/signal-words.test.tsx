import { screen } from '@testing-library/react';
import { afterEach, beforeEach, expect, it } from 'vitest';
import { setTransport } from '@/api/client';
import { fixtureTransport } from '@/fixtures/server';
import { renderApp } from './render';

beforeEach(() => setTransport(fixtureTransport));
afterEach(() => setTransport(null));
it('does not call a text confirmed when some sentences were not checked', async () => {
  renderApp('/signal/studio');
  expect(await screen.findByText('The claim Atlas found is confirmed. 2 sentences it did not check: read them yourself.')).toBeVisible();
});
it('counts what is left the same way in the list and in the draft', async () => {
  const list = renderApp('/signal/studio');
  expect(await screen.findByText(/^4 points left: 2 claims to confirm, 1 problem to fix, say that it may be public/)).toBeVisible();
  list.unmount();
  renderApp('/signal/studio/drf-s3');
  expect(await screen.findByRole('button', { name: 'Check, 4 left' })).toBeVisible();
});
it('marks a confirmed claim in the text, so that no mark means not checked', async () => {
  renderApp('/signal/studio/drf-s1');
  await screen.findByText('No mark: not checked by Atlas');
  expect([...document.querySelectorAll('.sg-blocks .m-sure')].map((e) => e.textContent)).toEqual(['The mean went from 0.71 to 0.83 on 48 saved cases.']);
});
