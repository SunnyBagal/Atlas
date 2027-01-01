import { useQuery } from '@tanstack/react-query';
import { Popover } from 'radix-ui';
import { Activity, Bell, Brain, FileBox, House, Menu, MessageSquareText, Search, Settings2, ShieldCheck } from 'lucide-react';
import { Suspense, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { NavLink, Outlet, useLocation, useNavigate } from 'react-router';
import { FIXTURES } from '@/api/client';
import { q } from '@/api/endpoints';
import type { AgentSlug } from '@/api/types';
import { fromNow } from '@/ui/format';
import { IconButton, Loaded, Loading, Overlay, Tip, Toaster } from '@/ui/kit';
import { AgentMark, AgentTile } from '@/ui/marks';
import { AGENTS, PLACES, TABS } from './agents';
import { Inspector } from './assistant';
import { useHotkeys, useMedia, useStored } from './hooks';
import { ArtifactViewer, RunDrawer, ShortcutHelp } from './overlays';
import { Palette } from './palette';

const placeIcons: Record<string, typeof House> = { '/approvals': ShieldCheck, '/artifacts': FileBox, '/activity': Activity, '/memory': Brain, '/settings': Settings2 };

function useTheme() {
  const { data } = useQuery(q.preferences());
  const light = useMedia('(prefers-color-scheme: light)');
  const theme = data?.theme ?? (localStorage.getItem('atlas.theme') as 'dark' | 'light' | 'system' | null) ?? 'dark';
  const shown = theme === 'system' ? (light ? 'light' : 'dark') : theme;
  useEffect(() => { document.documentElement.dataset.theme = shown; localStorage.setItem('atlas.theme', theme); }, [shown, theme]);
}

function RailLinks({ wide }: { wide?: boolean }) {
  const approvals = useQuery(q.approvals('pending'));
  const pending = approvals.data?.items.length ?? 0;
  const link = (path: string, label: string, Icon: typeof House | null, extra: { agent?: AgentSlug; count?: number; end?: boolean; small?: boolean } = {}) => {
    const name = extra.count ? `${label}, ${extra.count} waiting` : label;
    const body = (
      <NavLink key={path} to={path} end={extra.end} aria-label={name} data-agent={extra.agent} className={`rail-link ${extra.small ? 'small' : ''}`}>
        <span className="rail-icon">{extra.agent ? <AgentMark agent={extra.agent} size={21} /> : Icon ? <Icon aria-hidden /> : null}{extra.count ? <b aria-hidden>{extra.count}</b> : null}</span><span className="rail-label" aria-hidden>{label}</span>
      </NavLink>
    );
    return wide ? body : <Tip key={path} side="right" text={extra.agent ? `${label}: ${AGENTS.find((a) => a.slug === extra.agent)!.title}` : name}>{body}</Tip>;
  };
  return (
    <>
      {link('/', 'Home', House, { end: true })}
      <div className="rail-agents">{AGENTS.map((a) => link(`/${a.slug}`, a.name, null, { agent: a.slug }))}</div>
      <div className="rail-places">{PLACES.map((p) => link(p.path, p.label, placeIcons[p.path]!, { small: true, count: p.path === '/approvals' ? pending : 0 }))}</div>
    </>
  );
}

function Notifications() {
  const query = useQuery({ ...q.notifications(), refetchInterval: 60_000 });
  const navigate = useNavigate();
  const [open, setOpen] = useState(false);
  const count = query.data?.items.length ?? 0;
  return (
    <Popover.Root open={open} onOpenChange={setOpen}>
      <Popover.Trigger className="btn plain icon" aria-label={count ? `Notifications, ${count}` : 'Notifications'}><span className="rail-icon"><Bell />{count ? <b aria-hidden>{count}</b> : null}</span></Popover.Trigger>
      <Popover.Portal><Popover.Content className="popover" align="end" sideOffset={6} collisionPadding={12} aria-label="Notifications">
        <Loaded query={query} lines={2}>{({ items }) => (items.length ? <ul>{items.map((n) => <li key={n.id}><button type="button" className="menu-row" onClick={() => { setOpen(false); void navigate(n.href); }}><span>{n.title}</span><span className="muted">{fromNow(n.at)}</span></button></li>)}</ul> : <p className="muted" style={{ padding: 10 }}>Nothing needs you right now.</p>)}</Loaded>
      </Popover.Content></Popover.Portal>
    </Popover.Root>
  );
}

const scenarios = { normal: 'Work in progress', fresh: 'First day', no_sandbox: 'No code sandbox', slow: 'Slow answers', errors: 'Server errors', offline: 'API down' };
function FixtureMarker() {
  return (
    <label className="fixture-marker"><span>Synthetic fixtures</span>
      <select aria-label="Fixture situation" defaultValue={localStorage.getItem('atlas.scenario') ?? 'normal'} onChange={(e) => { localStorage.setItem('atlas.scenario', e.target.value); location.reload(); }}>
        {Object.entries(scenarios).map(([id, label]) => <option key={id} value={id}>{label}</option>)}
      </select>
    </label>
  );
}

export function Shell() {
  useTheme();
  const { pathname } = useLocation();
  const navigate = useNavigate();
  const [rail, setRail] = useStored<'wide' | 'narrow'>('atlas.rail', 'wide');
  const [inspector, setInspector] = useStored<'open' | 'closed'>('atlas.inspector', 'closed');
  const [sheet, setSheet] = useState(false);
  // Holds the page the phone menu was opened on, so any navigation closes it.
  const [drawerAt, setDrawerAt] = useState<string | null>(null);
  const drawer = drawerAt === pathname;
  const [palette, setPalette] = useState(false);
  const [help, setHelp] = useState(false);
  const roomy = useMedia('(min-width: 1200px)');
  const phone = useMedia('(max-width: 720px)');
  const tabBar = useRef<HTMLElement>(null);
  const health = useQuery({ ...q.health(), refetchInterval: 20_000 });
  const segment = pathname.split('/')[1] ?? '';
  const agent = AGENTS.find((a) => a.slug === segment);
  const tabs = agent ? TABS[agent.slug] : undefined;
  const tab = tabs?.find((t) => t.path === pathname.split('/')[2]);
  const place = PLACES.find((p) => p.path === `/${segment}`);
  const assistant = Boolean(tabs);
  const toggleInspector = () => { if (roomy) setInspector(inspector === 'open' ? 'closed' : 'open'); else setSheet(!sheet); };
  const step = (by: number) => {
    // Read the address, not the rendered tab: a second quick press arrives before the first has rendered.
    const [, slug = '', path] = window.location.pathname.split('/');
    const list = TABS[slug as keyof typeof TABS];
    if (list) void navigate(`/${slug}/${list[(list.findIndex((t) => t.path === path) + by + list.length) % list.length]!.path}`);
  };
  useHotkeys({ '?': () => setHelp(true), '\\': () => setRail(rail === 'wide' ? 'narrow' : 'wide'), i: () => assistant && toggleInspector(), '[': () => step(-1), ']': () => step(1) });
  // oxlint-disable-next-line react/exhaustive-effect-dependencies -- the active tab changes with the path
  useEffect(() => { tabBar.current?.querySelector('.active')?.scrollIntoView({ block: 'nearest', inline: 'center' }); }, [pathname]);
  useEffect(() => {
    const open = (e: KeyboardEvent) => { if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') { e.preventDefault(); setPalette((v) => !v); } };
    window.addEventListener('keydown', open);
    return () => window.removeEventListener('keydown', open);
  }, []);
  const title = [tab?.label ?? place?.label ?? (segment ? undefined : 'Home'), agent?.name, 'ATLAS'].filter(Boolean).join(', ');
  useEffect(() => { document.title = title; }, [title]);
  // On the root, not the shell: dialogs and menus render outside it and need the same accent.
  const accent = agent?.slug;
  useLayoutEffect(() => { if (accent) document.documentElement.dataset.agent = accent; else delete document.documentElement.dataset.agent; }, [accent]);

  return (
    <div className="shell" data-rail={rail} data-inspector={assistant && roomy && inspector === 'open' ? 'open' : 'closed'}>
      <a href="#main" className="skip">Skip to content</a>
      {phone ? null : <nav className="rail" aria-label="Workspaces"><RailLinks /></nav>}
      <header className="topbar">
        {phone ? <IconButton label="Open menu" onClick={() => setDrawerAt(pathname)}><Menu /></IconButton> : null}
        <nav className="crumbs" aria-label="Breadcrumb"><ol><li className="crumb-root"><NavLink to="/">Atlas</NavLink></li>{agent ? <li>{agent.name}</li> : null}{tab ? <li className="crumb-tab">{tab.label}</li> : null}{place ? <li>{place.label}</li> : null}</ol></nav>
        {FIXTURES ? <FixtureMarker /> : null}
        <button type="button" className="search" onClick={() => setPalette(true)}><Search size={15} aria-hidden /><span>Search</span><kbd>⌘ K</kbd></button>
        <Notifications />
        {assistant ? <IconButton label="Assistant" aria-expanded={roomy ? inspector === 'open' : sheet} onClick={toggleInspector}><MessageSquareText /></IconButton> : null}
      </header>
      <div className="center">
        {health.error ? <p className="banner" role="status">The API is not answering. What you see may be out of date, and changes cannot be saved.</p>
          : health.data && (!health.data.db || !health.data.worker.alive) ? <p className="banner" role="status">{health.data.db ? 'The worker is not running, so new runs will wait in the queue.' : 'The database is not reachable.'}</p> : null}
        {tabs && agent ? <div className="work-head"><AgentTile agent={agent.slug} size="sm" /><nav ref={tabBar} className="tabs" aria-label={`${agent.name} sections`}>{tabs.map((t) => <NavLink key={t.path} to={`/${agent.slug}/${t.path}`}>{t.label}</NavLink>)}</nav></div> : null}
        <main id="main" tabIndex={-1} key={segment}><Suspense fallback={<Loading lines={6} />}><Outlet /></Suspense></main>
      </div>
      {assistant && agent && roomy && inspector === 'open' ? <aside className="inspector" aria-label="Assistant"><Inspector agent={agent.slug} /></aside> : null}
      <Overlay kind="sheet" title={agent ? `${agent.name} assistant` : 'Assistant'} open={sheet && !roomy && assistant} onClose={() => setSheet(false)}>{agent ? <Inspector agent={agent.slug} /> : null}</Overlay>
      <Overlay kind="left" title="Atlas" open={drawer && phone} onClose={() => setDrawerAt(null)}><nav aria-label="Workspaces" className="drawer-nav"><RailLinks wide /></nav></Overlay>
      <RunDrawer />
      <ArtifactViewer />
      <ShortcutHelp open={help} onClose={() => setHelp(false)} />
      <Palette open={palette} onClose={() => setPalette(false)} actions={[
        { label: 'Show keyboard shortcuts', keys: '?', run: () => setHelp(true) },
        { label: rail === 'wide' ? 'Narrow the rail' : 'Widen the rail', keys: '\\', run: () => setRail(rail === 'wide' ? 'narrow' : 'wide') },
        ...(assistant ? [{ label: 'Open or close the assistant', keys: 'i', run: toggleInspector }] : []),
      ]} />
      <Toaster />
    </div>
  );
}
