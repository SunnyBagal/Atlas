import { lazy } from 'react';
import type { Workspace } from '@/app/workspace';

const Decisions = lazy(() => import('./decisions'));
const Alternatives = lazy(() => import('./alternatives'));
const Feedback = lazy(() => import('./feedback'));
const Changes = lazy(() => import('./changes'));
const Trials = lazy(() => import('./trials'));

export const workspace: Workspace = {
  slug: 'radar',
  tabs: [{ path: 'decisions', label: 'Decisions' }, { path: 'alternatives', label: 'Alternatives' }, { path: 'feedback', label: 'Feedback' }, { path: 'changes', label: 'Changes' }, { path: 'trials', label: 'Trials' }],
  routes: [{ path: 'decisions/:id?', element: <Decisions /> }, { path: 'alternatives', element: <Alternatives /> }, { path: 'feedback', element: <Feedback /> }, { path: 'changes', element: <Changes /> }, { path: 'trials', element: <Trials /> }],
  commands: [{ label: 'Open a product decision', href: '/radar/decisions?form=new' }, { label: 'Add evidence to the decision', href: '/radar/decisions?form=evidence' }, { label: 'Save a page of an alternative', href: '/radar/alternatives?form=page' }, { label: 'Import feedback', href: '/radar/feedback?form=import' }, { label: 'Plan a product trial', href: '/radar/trials?form=new' }],
};
