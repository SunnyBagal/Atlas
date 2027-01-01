import { screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { RoadmapItem, Skill } from '@/api/types';
import { upNext } from '@/features/forge/shared';

beforeEach(() => { localStorage.clear(); sessionStorage.clear(); });
afterEach(() => { localStorage.clear(); sessionStorage.clear(); });

const item = (skill_id: string, position: number, status: RoadmapItem['status']) => ({ id: skill_id, skill_id, position, status, reason: '', locked: false }) as RoadmapItem;
const skill = (id: string, state: Skill['state']) => ({ id, state }) as Skill;
it('moves on to the next skill once one is shown without help', () => {
  const order = [item('a', 1, 'next'), item('b', 2, 'later'), item('c', 3, 'later'), item('d', 4, 'done')];
  expect(upNext(order, [skill('a', 'not_assessed')])).toEqual(['a', 'b', 'c']);
  expect(upNext(order, [skill('a', 'assisted')])[0]).toBe('a');
  expect(upNext(order, [skill('a', 'independent')])).toEqual(['b', 'c']);
  // What the owner set as next goes before the plain order.
  expect(upNext([item('a', 1, 'later'), item('b', 2, 'in_progress')], [])).toEqual(['b', 'a']);
});

it('keeps the first answers over a reload', async () => {
  localStorage.setItem('atlas.scenario', 'fresh');
  vi.resetModules();
  const [{ setTransport }, { fixtureTransport }, { renderApp }] = await Promise.all([import('@/api/client'), import('@/fixtures/server'), import('./render')]);
  setTransport(fixtureTransport);
  const user = userEvent.setup();
  const view = renderApp('/forge/roadmap');
  await screen.findByText('Question 1 of 4');
  const choice = screen.queryByRole('radio', { name: 'I do not know' });
  if (choice) await user.click(choice); else await user.type(screen.getByRole('textbox', { name: 'Your answer' }), 'They share a source.');
  await user.click(screen.getByRole('radio', { name: 'Unsure' }));
  await user.click(screen.getByRole('button', { name: 'Next question' }));
  await screen.findByText('Question 2 of 4');
  view.unmount();
  renderApp('/forge/roadmap');
  await screen.findByText('Question 2 of 4');
  await user.click(screen.getByRole('button', { name: 'Back' }));
  expect(screen.getByRole('radio', { name: 'Unsure' })).toBeChecked();
  setTransport(null);
});
