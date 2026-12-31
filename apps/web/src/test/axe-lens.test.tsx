import axe from 'axe-core';
import { screen, waitFor } from '@testing-library/react';
import { afterAll, beforeAll, expect, it } from 'vitest';
import { setTransport } from '@/api/client';
import { fixtureTransport } from '@/fixtures/server';
import { renderApp } from './render';

beforeAll(() => setTransport(fixtureTransport));
afterAll(() => setTransport(null));

const pages: [string, RegExp][] = [
  ['/lens/compare/cmp-1', /^Gate$/], ['/lens/contracts/con-1', /^Résumé edit/], ['/lens/contracts/con-2', /^Résumé edit/], ['/lens/datasets/ds-1', /^Résumé edit/], ['/lens/runs', /^Score saved/], ['/lens/review/cmp-1', /^Which answer/], ['/lens/reports', /^Reports$/],
];
it.each(pages)('%s has no axe violations', async (path, heading) => {
  renderApp(path);
  await screen.findAllByRole('heading', { name: heading });
  await waitFor(() => expect(document.querySelector('main .skeleton')).toBeNull());
  // Colour contrast needs a real browser; scripts/shots.mjs checks it there.
  const { violations } = await axe.run(document.body, { rules: { 'color-contrast': { enabled: false } } });
  expect(violations.map((v) => `${v.id}: ${v.nodes.map((n) => n.html.slice(0, 160)).join(' | ')}`)).toEqual([]);
});
