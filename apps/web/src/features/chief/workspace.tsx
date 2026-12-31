import { lazy } from 'react';
import type { Workspace } from '@/app/workspace';

const Today = lazy(() => import('./today'));
const Week = lazy(() => import('./week'));
const Inbox = lazy(() => import('./inbox'));
const Projects = lazy(() => import('./projects'));
const Decisions = lazy(() => import('./decisions'));
const Handoffs = lazy(() => import('./handoffs'));
const Review = lazy(() => import('./review'));

export const workspace: Workspace = {
  slug: 'helm',
  tabs: [{ path: 'today', label: 'Today' }, { path: 'week', label: 'Week' }, { path: 'inbox', label: 'Inbox' }, { path: 'projects', label: 'Projects' }, { path: 'decisions', label: 'Decisions' }, { path: 'handoffs', label: 'Handoffs' }, { path: 'review', label: 'Review' }],
  routes: [
    { path: 'today', element: <Today /> }, { path: 'week', element: <Week /> }, { path: 'inbox', element: <Inbox /> }, { path: 'projects', element: <Projects /> },
    { path: 'decisions/:id?', element: <Decisions /> }, { path: 'handoffs', element: <Handoffs /> }, { path: 'review', element: <Review /> },
  ],
  commands: [{ label: 'Capture tasks', href: '/helm/inbox?capture=1' }, { label: 'Plan or replan today', href: '/helm/today?plan=1' }, { label: 'Pause a project', href: '/helm/projects?pause=choose' }, { label: 'Review the week', href: '/helm/review' }],
};
