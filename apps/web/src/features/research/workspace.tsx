import { lazy } from 'react';
import type { Workspace } from '@/app/workspace';

const Discover = lazy(() => import('./discover'));
const Library = lazy(() => import('./library'));
const Reader = lazy(() => import('./reader'));
const Compare = lazy(() => import('./compare'));
const Lab = lazy(() => import('./lab'));
const Notes = lazy(() => import('./notes'));

export const workspace: Workspace = {
  slug: 'prism',
  tabs: [{ path: 'discover', label: 'Discover' }, { path: 'library', label: 'Library' }, { path: 'compare', label: 'Compare' }, { path: 'lab', label: 'Lab' }, { path: 'notes', label: 'Notes' }],
  routes: [
    { path: 'discover', element: <Discover /> }, { path: 'library', element: <Library /> }, { path: 'library/:id', element: <Reader /> }, { path: 'compare', element: <Compare /> },
    { path: 'lab/:id?', element: <Lab /> }, { path: 'notes', element: <Notes /> },
  ],
  commands: [{ label: 'Add a paper', href: '/prism/library?form=new' }, { label: 'Search for papers', href: '/prism/discover' }, { label: 'Compare reviews', href: '/prism/compare' }, { label: 'Plan an experiment', href: '/prism/lab?form=new' }, { label: 'Write a research note', href: '/prism/notes?form=new' }],
};
