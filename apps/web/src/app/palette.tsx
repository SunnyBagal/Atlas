import { useQuery } from '@tanstack/react-query';
import { Command } from 'cmdk';
import { Activity, Brain, CornerDownLeft, FileBox, House, Search, Settings2, ShieldCheck } from 'lucide-react';
import { useDeferredValue, useState } from 'react';
import { useNavigate } from 'react-router';
import { q } from '@/api/endpoints';
import { errorText, Overlay } from '@/ui/kit';
import { words } from '@/ui/format';
import { AgentTile } from '@/ui/marks';
import type { AgentSlug } from '@/api/types';
import { AGENTS, agentName, PLACES, TABS } from './agents';
import { WORKSPACES } from './workspaces';

const placeIcons: Record<string, typeof House> = { '/': House, '/approvals': ShieldCheck, '/artifacts': FileBox, '/activity': Activity, '/memory': Brain, '/settings': Settings2 };
/** Who a row belongs to: the agent's mark, or the sign of a shared page. */
function RowIcon({ href, agent }: { href?: string; agent?: string | null }) {
  const slug = agent ?? AGENTS.find((a) => href?.split(/[/?]/)[1] === a.slug)?.slug;
  if (slug && AGENTS.some((a) => a.slug === slug)) return <AgentTile agent={slug as AgentSlug} size="sm" />;
  const Icon = placeIcons[href ?? ''] ?? CornerDownLeft;
  return <span className="palette-icon" aria-hidden><Icon /></span>;
}
export type PaletteAction = { label: string; keys?: string; href?: string; run: () => void };
export function Palette({ open, onClose, actions }: { open: boolean; onClose: () => void; actions: PaletteAction[] }) {
  return <Overlay bare title="Search and commands" open={open} onClose={onClose}>{open ? <PaletteBody close={onClose} actions={actions} /> : null}</Overlay>;
}
function PaletteBody({ close, actions }: { close: () => void; actions: PaletteAction[] }) {
  const navigate = useNavigate();
  const [text, setText] = useState('');
  const [chosen, setChosen] = useState('');
  const term = useDeferredValue(text.trim());
  const found = useQuery({ ...q.search(term), enabled: term.length > 1 });
  const go = (href: string) => { close(); void navigate(href); };
  const matches = (label: string) => label.toLowerCase().includes(term.toLowerCase());
  const places = [
    { label: 'Home', href: '/' },
    ...AGENTS.flatMap((a) => TABS[a.slug]?.map((t) => ({ label: `${a.name}: ${t.label}`, href: `/${a.slug}/${t.path}` })) ?? [{ label: a.name, href: `/${a.slug}` }]),
    ...PLACES.map((p) => ({ label: p.label, href: p.path })),
  ].filter((p) => matches(p.label));
  const commands = [...actions, ...WORKSPACES.flatMap((w) => (w.commands ?? []).map((c): PaletteAction => ({ label: c.label, href: c.href, run: () => void navigate(c.href) })))].filter((a) => matches(a.label));
  const hits = term.length > 1 ? (found.data?.items ?? []) : [];
  // Enter must always have a row: the chosen one, or the first when that row is gone.
  const rows = [...hits.map((h) => `${h.kind}-${h.id}`), ...commands.map((a) => `do-${a.label}`), ...places.map((p) => p.href)];
  const selected = rows.includes(chosen) ? chosen : (rows[0] ?? '');
  return (
    <Command value={selected} onValueChange={setChosen} shouldFilter={false} label="Search and commands" className="palette">
      <div className="palette-input"><Search size={18} aria-hidden /><Command.Input value={text} onValueChange={(next) => { setText(next); setChosen(''); }} placeholder="Search your work, or go to a page" /></div>
      <Command.List>
        {hits.length ? <Command.Group heading="Your work">{hits.map((h) => (
          <Command.Item key={`${h.kind}-${h.id}`} value={`${h.kind}-${h.id}`} onSelect={() => go(h.href)}><RowIcon href={h.href} agent={h.agent} />
            <span className="grow"><span className="clip">{h.title}</span>{h.snippet ? <span className="muted clip">{h.snippet}</span> : null}</span>
            <span className="muted">{h.agent ? `${agentName(h.agent)} ` : ''}{words(h.kind).toLowerCase()}</span>
          </Command.Item>))}</Command.Group> : null}
        {commands.length ? <Command.Group heading="Commands">{commands.map((a) => <Command.Item key={a.label} value={`do-${a.label}`} onSelect={() => { close(); a.run(); }}><RowIcon href={a.href} /><span className="grow">{a.label}</span>{a.keys ? <kbd>{a.keys}</kbd> : null}</Command.Item>)}</Command.Group> : null}
        {places.length ? <Command.Group heading="Go to">{places.map((p) => <Command.Item key={p.href} value={p.href} onSelect={() => go(p.href)}><RowIcon href={p.href} />{p.label}</Command.Item>)}</Command.Group> : null}
        {found.error ? <p className="palette-note bad">Search did not answer: {errorText(found.error)}</p> : null}
        {term.length > 1 && found.isFetching && !hits.length ? <p className="palette-note muted">Searching your work</p> : null}
        {term.length > 1 && !found.isFetching && !found.error && !hits.length && !places.length && !commands.length ? <p className="palette-note muted">Nothing matches "{term}".</p> : null}
      </Command.List>
    </Command>
  );
}
