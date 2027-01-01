import { expect, it } from 'vitest';
import { freeLift } from '@/ui/kit';

const box = (top: number, bottom: number, left = 1040, right = 1420) => ({ top, bottom, left, right });
it('lifts a message above the controls that it would cover', () => {
  const corner = box(840, 886);
  expect(freeLift(corner, [])).toBe(0);
  expect(freeLift(corner, [box(840, 880, 100, 300)])).toBe(0);
  const up = freeLift(corner, [box(845, 879)]);
  expect(886 - up).toBeLessThanOrEqual(845);
  expect(up).toBeLessThan(50);
  // Controls all the way up: it stays in its corner. Clicks pass through its text.
  expect(freeLift(corner, [box(0, 900)])).toBe(0);
});
