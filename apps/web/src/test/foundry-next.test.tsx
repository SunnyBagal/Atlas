import { expect, it } from 'vitest';
import type { Release, WorkItem } from '@/api/build';
import { releaseOf } from '@/features/build/brief';
import { work } from '@/fixtures/build';

const task = (id: string, criterion: string): WorkItem => ({ ...structuredClone(work[0]!), id, milestone_id: 'm1', status: 'done', criteria: [{ id: criterion, text: 'Works', kind: 'test', state: 'passed', evidence_id: null }] });
const release = (id: string, patch: Partial<Release>): Release => ({ id, version: 1, name: id, milestone_id: null, checklist: [], ready: true, blockers: [], shipped_on: null, ...patch });
const point = { id: 'c1', text: 'Works', state: 'ok' as const, source: 'evidence' as const, ref: null };

it('finds the release of a finished slice, so that a shipped one is not asked for again', () => {
  const own = [task('t1', 'c1')];
  expect(releaseOf('m1', own, [])).toBeUndefined();
  expect(releaseOf('m1', own, [release('other', { milestone_id: 'm2', shipped_on: '2027-01-01' })])).toBeUndefined();
  expect(releaseOf('m1', own, [release('whole product', { checklist: [point] })])?.id).toBe('whole product');
  // The shipped one counts, also when a later list with the same tasks is still open.
  expect(releaseOf('m1', own, [release('next', { milestone_id: 'm1' }), release('0.1', { milestone_id: 'm1', shipped_on: '2027-01-01' })])?.id).toBe('0.1');
});
