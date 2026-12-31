import { lazy } from 'react';
import type { Workspace } from '@/app/workspace';

const Opportunities = lazy(() => import('./opportunities'));
const Pipeline = lazy(() => import('./pipeline'));
const Documents = lazy(() => import('./documents'));
const Interviews = lazy(() => import('./interview'));
const Gaps = lazy(() => import('./gaps'));
const ProfilePage = lazy(() => import('./profile'));

export const workspace: Workspace = {
  slug: 'vector',
  tabs: [{ path: 'opportunities', label: 'Opportunities' }, { path: 'pipeline', label: 'Pipeline' }, { path: 'documents', label: 'Documents' }, { path: 'interview', label: 'Interview' }, { path: 'gaps', label: 'Skill gaps' }, { path: 'profile', label: 'Profile' }],
  routes: [
    { path: 'opportunities/:id?', element: <Opportunities /> }, { path: 'pipeline/:id?', element: <Pipeline /> }, { path: 'documents/:id?', element: <Documents /> },
    { path: 'interview/:id?', element: <Interviews /> }, { path: 'gaps', element: <Gaps /> }, { path: 'profile', element: <ProfilePage /> },
  ],
  commands: [{ label: 'Add jobs', href: '/vector/opportunities?add=1' }, { label: 'Add a résumé', href: '/vector/documents?add=1' }],
};
