import { lazy } from 'react';
import type { Workspace } from '@/app/workspace';

const Brief = lazy(() => import('./brief'));
const Roadmap = lazy(() => import('./roadmap'));
const Architecture = lazy(() => import('./architecture'));
const Work = lazy(() => import('./work'));
const Repo = lazy(() => import('./repo'));
const Decisions = lazy(() => import('./decisions'));
const Releases = lazy(() => import('./releases'));

export const workspace: Workspace = {
  slug: 'foundry',
  tabs: [{ path: 'brief', label: 'Brief' }, { path: 'roadmap', label: 'Roadmap' }, { path: 'architecture', label: 'Architecture' }, { path: 'work', label: 'Work' }, { path: 'repo', label: 'Repo' }, { path: 'decisions', label: 'Decisions' }, { path: 'releases', label: 'Releases' }],
  routes: [
    { path: 'brief', element: <Brief /> }, { path: 'roadmap', element: <Roadmap /> }, { path: 'architecture', element: <Architecture /> }, { path: 'work/:id?', element: <Work /> },
    { path: 'repo', element: <Repo /> }, { path: 'decisions/:id?', element: <Decisions /> }, { path: 'releases', element: <Releases /> },
  ],
  commands: [{ label: 'Start a product', href: '/foundry/brief?form=new' }, { label: 'Add a build task', href: '/foundry/work?form=task' }, { label: 'Reduce scope', href: '/foundry/roadmap?reduce=choose' }, { label: 'Write a technical decision', href: '/foundry/decisions/new' }],
};
