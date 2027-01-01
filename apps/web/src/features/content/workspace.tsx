import { lazy } from 'react';
import type { Workspace } from '@/app/workspace';

const Ideas = lazy(() => import('./ideas'));
const Studio = lazy(() => import('./studio'));
const Calendar = lazy(() => import('./calendar'));
const Archive = lazy(() => import('./archive'));
const Analytics = lazy(() => import('./analytics'));
const Voice = lazy(() => import('./voice'));

export const workspace: Workspace = {
  slug: 'signal',
  tabs: [{ path: 'ideas', label: 'Ideas' }, { path: 'studio', label: 'Studio' }, { path: 'calendar', label: 'Calendar' }, { path: 'archive', label: 'Archive' }, { path: 'analytics', label: 'Analytics' }, { path: 'voice', label: 'Voice' }],
  routes: [
    { path: 'ideas/:id?', element: <Ideas /> }, { path: 'studio/:id?', element: <Studio /> }, { path: 'calendar', element: <Calendar /> },
    { path: 'archive', element: <Archive /> }, { path: 'analytics', element: <Analytics /> }, { path: 'voice', element: <Voice /> },
  ],
  commands: [{ label: 'Add a post idea', href: '/signal/ideas?add=1' }, { label: 'Write something', href: '/signal/studio?new=1' }, { label: 'Record a post', href: '/signal/archive?record=1' }, { label: 'Import post numbers', href: '/signal/analytics?import=1' }],
};
