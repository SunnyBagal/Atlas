import { describe, expect, it } from 'vitest';
import type { PlanBlock } from '@/api/chief';
import { dayState, nextBlock, roomLeft } from '@/features/chief/timeline';

const tz = 'UTC';
const block = (id: string, start: string | null, minutes: number, patch: Partial<PlanBlock> = {}): PlanBlock => ({ id, kind: 'task', task_id: id, title: id, start_at: start ? `2027-01-01T${start}:00.000Z` : null, minutes, locked: false, ...patch });
const plan = [block('a', '09:00', 60), block('b', '10:00', 45), block('call', '11:00', 30, { kind: 'commitment', task_id: null, locked: true })];
const none = () => false;
const day = { minutes: 120, dayStart: '09:00', buffer: 15 };

// The expected numbers come from running the real planner.py on the same days.
describe('room left today', () => {
  it('ends with the working window, as the planner counts it', () => {
    expect(roomLeft([], day, 480, tz)).toEqual({ stop: 660, minutes: 102 });
    expect(roomLeft([], day, 630, tz)).toEqual({ stop: 660, minutes: 26 });
    expect(roomLeft([], day, 1080, tz)).toEqual({ stop: 660, minutes: 0 });
  });
  it('runs to midnight without a day start, and keeps unknown time unknown', () => {
    expect(roomLeft([], { ...day, dayStart: null }, 1080, tz)).toEqual({ stop: 1440, minutes: 102 });
    expect(roomLeft([], { ...day, dayStart: null }, 1410, tz)).toEqual({ stop: 1440, minutes: 26 });
    expect(roomLeft([], { ...day, minutes: null }, 1080, tz).minutes).toBeNull();
    expect(roomLeft(plan, { ...day, minutes: 0 }, 1080, tz).minutes).toBe(0);
  });
});
describe('where the day stands', () => {
  it('knows what is next, missed and over', () => {
    expect(nextBlock(plan, none, 540, tz)?.id).toBe('a');
    expect(nextBlock(plan, none, 610, tz)?.id).toBe('b');
    expect(nextBlock(plan, none, 1080, tz)?.id).toBe('a');
    expect(dayState(plan, none, 610, tz)).toMatchObject({ over: false, missed: [{ id: 'a' }] });
    expect(dayState(plan, none, 1080, tz, 0)).toMatchObject({ over: true, late: true, end: 690 });
    expect(dayState(plan, none, 1080, tz, 100)).toMatchObject({ over: true, late: false });
  });
  it('is not over when everything is done, on another day, or without times', () => {
    expect(dayState(plan, () => true, 1080, tz).over).toBe(false);
    expect(dayState(plan, none, null, tz)).toMatchObject({ over: false, missed: [] });
    expect(dayState([...plan, block('c', null, 30)], none, 1080, tz).over).toBe(false);
  });
});
