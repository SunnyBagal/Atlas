import type { ReactNode } from 'react';
import type { AgentSlug } from '@/api/types';

// One construction for all nine: a soft shape is the material, a solid shape is what the agent does to it.
const S = ({ children }: { children: ReactNode }) => <g opacity={0.36}>{children}</g>;
const line = { fill: 'none', stroke: 'currentColor', strokeWidth: 2.25, strokeLinecap: 'round', strokeLinejoin: 'round' } as const;
const MARKS: Record<AgentSlug, ReactNode> = {
  // A compass card with its needle.
  helm: <><S><circle cx="12" cy="12" r="10" /></S><path d="M17.6 6.4 14.1 14.1 6.4 17.6 9.9 9.9Z" /></>,
  // An anvil: the face is solid, the stand is soft.
  forge: <><S><path d="M9.6 13h5.6v3.4l2.6 1.5a1 1 0 0 1 .5.9V20a1 1 0 0 1-1 1H7.2a1 1 0 0 1-1-1v-1.200a1 1 0 0 1 .6-.9l2.800-1.500Z" /></S><path d="M8 5h13.200a.8.8 0 0 1 .8.9c-.4 3.300-2.700 5.600-6.200 6.100H10c-1.100 0-2-.9-2-2Zm-1.600 1v4.300C4 10.100 2.300 8.800 1.800 6.800a.7.7 0 0 1 .7-.8Z" /></>,
  // A glass body; one face catches the light.
  prism: <><S><path d="M10.700 3.300a1.500 1.500 0 0 1 2.600 0l8.600 15a1.500 1.500 0 0 1-1.300 2.200H3.400a1.500 1.500 0 0 1-1.300-2.200Z" /></S><path d="M12.600 2.700c.3.100.5.300.7.600l8.600 15a1.500 1.500 0 0 1-1.300 2.200h-5.900a1 1 0 0 1-1-.8L11.400 3.900c-.1-.7.500-1.400 1.200-1.200Z" /></>,
  // A direction, measured from an origin.
  vector: <><S><path d="M3 4.500A1.500 1.500 0 0 1 4.500 3 16.500 16.500 0 0 1 21 19.500a1.500 1.500 0 0 1-1.500 1.500h-15A1.500 1.500 0 0 1 3 19.500Z" /></S><path {...line} d="M6.500 17.500 18 6M10.500 5.500H18.500V13.500" /></>,
  // A voice and how far it carries.
  signal: <><S><path d="M4.500 1.900A1.500 1.500 0 0 0 3 3.400v3a1.500 1.500 0 0 0 1.500 1.500 11.600 11.600 0 0 1 11.600 11.600A1.500 1.500 0 0 0 17.600 21h3a1.500 1.500 0 0 0 1.500-1.500A17.600 17.600 0 0 0 4.500 1.900Z" /></S><path d="M4.500 10.600A1.500 1.500 0 0 0 3 12.100v7.400A1.500 1.500 0 0 0 4.500 21h7.400a1.500 1.500 0 0 0 1.500-1.500 8.900 8.900 0 0 0-8.900-8.900Z" /></>,
  // A cast block with its lid on.
  foundry: <><S><path d="M3 9.300 11.200 14v8.300L4 18.200a2 2 0 0 1-1-1.700ZM21 9.300 12.800 14v8.300l7.200-4.100a2 2 0 0 0 1-1.700Z" /></S><path d="M11 1.900a2 2 0 0 1 2 0l7.200 4.100a.9.9 0 0 1 0 1.600L13 11.800a2 2 0 0 1-2 0L3.800 7.600a.9.9 0 0 1 0-1.600Z" /></>,
  // One sweep over the field, and what it found.
  radar: <><S><circle cx="12" cy="12" r="10" /></S><path d="M12 2a10 10 0 0 1 10 10H13a1 1 0 0 1-1-1Z" /><circle cx="7.700" cy="15.500" r="1.900" /></>,
  // Two versions; what counts is where they can be compared.
  lens: <><S><circle cx="8.400" cy="12" r="7.400" /><circle cx="15.600" cy="12" r="7.400" /></S><path d="M12 5.530a7.400 7.400 0 0 1 0 12.940 7.400 7.400 0 0 1 0-12.940Z" /></>,
  // Threads over and under.
  loom: <><S><rect x="5" y="2" width="4.500" height="20" rx="1.600" /><rect x="14.500" y="2" width="4.500" height="20" rx="1.600" /></S><path d="M3.600 5h7.900v4.500H3.600A1.600 1.600 0 0 1 2 7.900V6.600A1.600 1.600 0 0 1 3.600 5ZM20.400 5H21a1 1 0 0 1 1 1v2.500a1 1 0 0 1-1 1h-.6ZM12.500 14.500h7.900a1.600 1.600 0 0 1 1.600 1.600v1.300a1.600 1.600 0 0 1-1.600 1.600h-7.900ZM3.600 14.500H3a1 1 0 0 0-1 1V18a1 1 0 0 0 1 1h.600Z" /></>,
};
export const isAgent = (slug: string): slug is AgentSlug => Object.hasOwn(MARKS, slug);
/** The sign of one agent. It takes the text colour; `AgentTile` gives it the agent's own. */
export function AgentMark({ agent, size = 20 }: { agent: AgentSlug; size?: number }) {
  return <svg className="mark" width={size} height={size} viewBox="0 0 24 24" fill="currentColor" aria-hidden focusable="false">{MARKS[agent]}</svg>;
}
export function AgentTile({ agent, size = 'md' }: { agent: AgentSlug; size?: 'sm' | 'md' | 'lg' }) {
  return <span className={`agent-tile ${size}`} data-agent={agent} aria-hidden><AgentMark agent={agent} size={{ sm: 15, md: 19, lg: 26 }[size]} /></span>;
}
