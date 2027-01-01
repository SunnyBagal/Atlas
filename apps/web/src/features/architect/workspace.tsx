import { lazy } from 'react';
import type { Workspace } from '@/app/workspace';

const Registry = lazy(() => import('./registry'));
const Workflow = lazy(() => import('./workflow'));
const Traces = lazy(() => import('./traces'));
const Versions = lazy(() => import('./versions'));
const Experiments = lazy(() => import('./experiments'));
const Releases = lazy(() => import('./releases'));

export const workspace: Workspace = {
  slug: 'loom',
  tabs: [{ path: 'registry', label: 'Registry' }, { path: 'workflow', label: 'Workflow' }, { path: 'traces', label: 'Traces' }, { path: 'versions', label: 'Versions' }, { path: 'experiments', label: 'Experiments' }, { path: 'releases', label: 'Releases' }],
  routes: [{ path: 'registry', element: <Registry /> }, { path: 'workflow/:id?', element: <Workflow /> }, { path: 'traces/:id?', element: <Traces /> }, { path: 'versions/:id?', element: <Versions /> }, { path: 'experiments/:id?', element: <Experiments /> }, { path: 'releases', element: <Releases /> }],
  commands: [{ label: 'See which runs failed', href: '/loom/traces?status=failed' }, { label: 'Propose a change to an agent', href: '/loom/experiments?form=new' }, { label: 'Plan a workflow', href: '/loom/workflow?form=new' }, { label: 'Compare ways to do a task', href: '/loom/workflow?form=compare' }, { label: 'Return an agent to an earlier version', href: '/loom/releases?form=back' }],
};
