import axe from 'axe-core';
import { screen, waitFor } from '@testing-library/react';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { setTransport } from '@/api/client';
import { fixtureTransport } from '@/fixtures/server';
import { renderApp } from './render';

beforeAll(() => setTransport(fixtureTransport));
afterAll(() => setTransport(null));
describe('LOOM', () => {
  it.each(['/loom/registry?agent=signal', '/loom/workflow/wfl-2?agent=signal', '/loom/traces/run-s1?agent=signal', '/loom/versions/rev-s3?agent=signal', '/loom/versions/rev-s3?agent=signal&form=edit', '/loom/experiments/pro-1?agent=signal', '/loom/releases?agent=signal'])('%s has no axe violations', async (path) => {
    renderApp(path); await screen.findAllByRole('heading', { level: 1 }); await waitFor(() => expect(document.querySelector('.skeleton')).toBeNull()); const { violations } = await axe.run(document.body, { rules: { 'color-contrast': { enabled: false } } }); expect(violations.map((v) => `${v.id}: ${v.nodes.map((n) => n.html.slice(0, 160)).join(' | ')}`)).toEqual([]);
  });
});
