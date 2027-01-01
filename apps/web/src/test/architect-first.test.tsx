import axe from 'axe-core';
import { screen } from '@testing-library/react';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { setTransport } from '@/api/client';
import { renderApp } from './render';

// The sample data reads the situation once, when it is loaded.
beforeAll(async () => { localStorage.setItem('atlas.scenario', 'fresh'); const { fixtureTransport } = await import('@/fixtures/server'); setTransport(fixtureTransport); });
beforeEach(() => localStorage.setItem('atlas.scenario', 'fresh'));
afterAll(() => { setTransport(null); localStorage.removeItem('atlas.scenario'); });
const heading = (name: string) => screen.findByRole('heading', { level: 1, name });
const clean = async () => expect((await axe.run(document.body, { rules: { 'color-contrast': { enabled: false } } })).violations.map((v) => v.id)).toEqual([]);

describe('the first visit to LOOM', () => {
  it('leads from no runs to the agent that can make one', async () => { renderApp('/loom/traces?agent=signal'); expect(await heading('Signal has no runs yet')).toBeInTheDocument(); expect(screen.getByRole('link', { name: 'Open Signal' })).toHaveAttribute('href', '/signal'); expect(screen.queryByRole('combobox', { name: 'State' })).toBeNull(); await clean(); });
  it('keeps the filters when a filter hides everything', async () => { renderApp('/loom/traces?agent=signal&status=failed'); expect(await screen.findByText('No run fits')).toBeInTheDocument(); expect(screen.getByRole('button', { name: 'Show all runs' })).toBeInTheDocument(); expect(screen.getByRole('combobox', { name: 'State' })).toHaveValue('failed'); });
  it('shows the way of a change with its real state', async () => { renderApp('/loom/experiments?agent=signal'); expect(await heading('Improve Signal, one change at a time')).toBeInTheDocument(); expect(screen.getByText(/has not run in the last 30 days/)).toBeInTheDocument(); await clean(); });
  it('says why there is no way back yet', async () => { renderApp('/loom/releases?agent=signal'); expect(await screen.findByRole('heading', { name: 'How a new version comes into use' })).toBeInTheDocument(); expect(screen.getByRole('button', { name: 'Go back to an earlier version' })).toHaveAttribute('aria-disabled', 'true'); await clean(); });
  it('offers a plan when the path is not described', async () => { renderApp('/loom/workflow?agent=signal'); expect(await heading('The path of this agent is not described')).toBeInTheDocument(); expect(screen.getByRole('button', { name: 'Plan a workflow' })).toBeInTheDocument(); await clean(); });
});
