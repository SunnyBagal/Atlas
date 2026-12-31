import { Compass, GraduationCap, Hammer, Megaphone, Microscope, Radar, Scale, Target, Workflow } from 'lucide-react';
import type { AgentSlug } from '@/api/types';
import { WORKSPACES } from './workspaces';

/** Names and icons for navigation. Status and capabilities always come from the API. */
export const AGENTS: { slug: AgentSlug; name: string; title: string; icon: typeof Compass }[] = [
  { slug: 'helm', name: 'Helm', title: 'Chief of staff', icon: Compass },
  { slug: 'forge', name: 'Forge', title: 'Learning', icon: GraduationCap },
  { slug: 'prism', name: 'Prism', title: 'Research', icon: Microscope },
  { slug: 'vector', name: 'Vector', title: 'Career', icon: Target },
  { slug: 'signal', name: 'Signal', title: 'Content', icon: Megaphone },
  { slug: 'foundry', name: 'Foundry', title: 'Product engineering', icon: Hammer },
  { slug: 'radar', name: 'Radar', title: 'Product intelligence', icon: Radar },
  { slug: 'lens', name: 'Lens', title: 'Evaluation', icon: Scale },
  { slug: 'loom', name: 'Loom', title: 'Agent design', icon: Workflow },
];
export const agentName = (slug: string) => AGENTS.find((a) => a.slug === slug)?.name ?? slug;
export const TABS: Partial<Record<AgentSlug, { path: string; label: string }[]>> = {
  forge: [['roadmap', 'Roadmap'], ['learn', 'Learn'], ['lab', 'Code Lab'], ['review', 'Review'], ['projects', 'Projects'], ['evidence', 'Evidence']].map(([path, label]) => ({ path: path!, label: label! })),
  lens: [['compare', 'Compare'], ['contracts', 'Contracts'], ['datasets', 'Datasets'], ['runs', 'Runs'], ['review', 'Review'], ['reports', 'Reports']].map(([path, label]) => ({ path: path!, label: label! })),
  ...Object.fromEntries(WORKSPACES.map((w) => [w.slug, w.tabs])),
};
export const PLACES = [
  { path: '/approvals', label: 'Approvals' }, { path: '/artifacts', label: 'Artifacts' }, { path: '/activity', label: 'Activity' }, { path: '/memory', label: 'Memory' }, { path: '/settings', label: 'Settings' },
];
