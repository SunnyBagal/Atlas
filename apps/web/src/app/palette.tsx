import { useQuery } from '@tanstack/react-query';
import { Command } from 'cmdk';
import { useDeferredValue, useState } from 'react';
import { useNavigate } from 'react-router';
import { q } from '@/api/endpoints';
import { errorText, Overlay } from '@/ui/kit';
import { words } from '@/ui/format';
import { AGENTS, agentName, PLACES, TABS } from './agents';
import { WORKSPACES } from './workspaces';

export type PaletteAction = { label: string; keys?: string; run: () => void };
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
  const commands = [...actions, ...WORKSPACES.flatMap((w) => (w.commands ?? []).map((c): PaletteAction => ({ label: c.label, run: () => void navigate(c.href) })))].filter((a) => matches(a.label));
  const hits = term.length > 1 ? (found.data?.items ?? []) : [];
  // Enter must always have a row: the chosen one, or the first when that row is gone.
  const rows = [...hits.map((h) => `${h.kind}-${h.id}`), ...commands.map((a) => `do-${a.label}`), ...places.map((p) => p.href)];
  const selected = rows.includes(chosen) ? chosen : (rows[0] ?? '');
  return (
    <Command value={selected} onValueChange={setChosen} shouldFilter={false} label="Search and commands" className="palette">
      <Command.Input value={text} onValueChange={(next) => { setText(next); setChosen(''); }} placeholder="Search your work, or go to a page" />
      <Command.List>
        {hits.length ? <Command.Group heading="Your work">{hits.map((h) => (
          <Command.Item key={`${h.kind}-${h.id}`} value={`${h.kind}-${h.id}`} onSelect={() => go(h.href)}>
            <span className="grow"><span className="clip">{h.title}</span>{h.snippet ? <span className="muted clip">{h.snippet}</span> : null}</span>
            <span className="muted">{h.agent ? `${agentName(h.agent)} ` : ''}{words(h.kind).toLowerCase()}</span>
          </Command.Item>))}</Command.Group> : null}
        {commands.length ? <Command.Group heading="Commands">{commands.map((a) => <Command.Item key={a.label} value={`do-${a.label}`} onSelect={() => { close(); a.run(); }}><span className="grow">{a.label}</span>{a.keys ? <kbd>{a.keys}</kbd> : null}</Command.Item>)}</Command.Group> : null}
        {places.length ? <Command.Group heading="Go to">{places.map((p) => <Command.Item key={p.href} value={p.href} onSelect={() => go(p.href)}>{p.label}</Command.Item>)}</Command.Group> : null}
        {found.error ? <p className="palette-note bad">Search did not answer: {errorText(found.error)}</p> : null}
        {term.length > 1 && found.isFetching && !hits.length ? <p className="palette-note muted">Searching your work</p> : null}
        {term.length > 1 && !found.isFetching && !found.error && !hits.length && !places.length && !commands.length ? <p className="palette-note muted">Nothing matches "{term}".</p> : null}
      </Command.List>
    </Command>
  );
}
