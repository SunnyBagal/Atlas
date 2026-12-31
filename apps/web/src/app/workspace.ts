import type { RouteObject } from 'react-router';
import type { AgentSlug } from '@/api/types';

/** What one agent adds to the shell. Screens must be `lazy()`, because this file loads with the shell. */
export type Workspace = {
  slug: AgentSlug;
  /** The first tab is the start page. An agent without tabs still shows its "planned" page. */
  tabs: { path: string; label: string }[];
  /** Paths are relative to `/<slug>`, for example `pipeline/:id?`. */
  routes: RouteObject[];
  /** Palette commands. Each opens an address, so an overlay is a parameter: `/helm/inbox?capture=1`. */
  commands?: { label: string; href: string }[];
};
