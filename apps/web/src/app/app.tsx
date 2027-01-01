import { QueryClient, QueryClientProvider, useQueryClient } from '@tanstack/react-query';
import { Tooltip } from 'radix-ui';
import { lazy, useEffect, useState } from 'react';
import { createBrowserRouter, Navigate, type RouteObject, useParams, useRouteError } from 'react-router';
import { RouterProvider } from 'react-router/dom';
import { ApiError, setUnauthenticatedHandler } from '@/api/client';
import { api } from '@/api/endpoints';
import { Button, ErrorState, Field, InlineError, Loading } from '@/ui/kit';
import { Home } from '@/features/home/home';
import { AGENTS, TABS } from './agents';
import { ActivityPage, Approvals, Artifacts, MemoryPage, NotFound, PlannedAgent } from './pages';
import { openSession, remember } from './session';
import { Settings } from './settings';
import { Shell } from './shell';
import { WORKSPACES } from './workspaces';

const Roadmap = lazy(() => import('@/features/forge/roadmap'));
const Learn = lazy(() => import('@/features/forge/learn'));
const Lab = lazy(() => import('@/features/forge/lab'));
const ForgeReview = lazy(() => import('@/features/forge/review'));
const Projects = lazy(() => import('@/features/forge/projects'));
const Evidence = lazy(() => import('@/features/forge/evidence'));
const Compare = lazy(() => import('@/features/lens/compare'));
const Contracts = lazy(() => import('@/features/lens/contracts'));
const Datasets = lazy(() => import('@/features/lens/datasets'));
const Runs = lazy(() => import('@/features/lens/runs'));
const LensReview = lazy(() => import('@/features/lens/review'));
const Reports = lazy(() => import('@/features/lens/reports'));

/** The API links to records by path; here they open as an overlay on their list. */
function OpenRecord({ list, param }: { list: string; param: string }) {
  const { id = '' } = useParams();
  return <Navigate to={`${list}?${param}=${encodeURIComponent(id)}`} replace />;
}
function Crash() {
  return <main className="gate"><ErrorState error={useRouteError()} retry={() => location.reload()} /></main>;
}
export const routes: RouteObject[] = [{
  element: <Shell />, errorElement: <Crash />,
  children: [
    { index: true, element: <Home /> },
    { path: 'forge', element: <Navigate to="roadmap" replace /> },
    { path: 'forge/roadmap', element: <Roadmap /> }, { path: 'forge/learn/:id?', element: <Learn /> }, { path: 'forge/lab/:id?', element: <Lab /> },
    { path: 'forge/review', element: <ForgeReview /> }, { path: 'forge/projects', element: <Projects /> }, { path: 'forge/evidence', element: <Evidence /> },
    { path: 'lens', element: <Navigate to="compare" replace /> },
    { path: 'lens/compare/:id?', element: <Compare /> }, { path: 'lens/contracts/:id?', element: <Contracts /> }, { path: 'lens/datasets/:id?', element: <Datasets /> },
    { path: 'lens/runs', element: <Runs /> }, { path: 'lens/review/:id?', element: <LensReview /> }, { path: 'lens/reports', element: <Reports /> },
    ...WORKSPACES.map((w) => ({ path: w.slug, children: [{ index: true, element: <Navigate to={w.tabs[0]!.path} replace /> }, ...w.routes] })),
    ...AGENTS.filter((a) => !TABS[a.slug]).map((a) => ({ path: a.slug, element: <PlannedAgent slug={a.slug} /> })),
    { path: 'approvals', element: <Approvals /> }, { path: 'artifacts', element: <Artifacts /> }, { path: 'activity', element: <ActivityPage /> }, { path: 'memory', element: <MemoryPage /> }, { path: 'settings', element: <Settings /> },
    { path: 'runs', element: <Navigate to="/activity" replace /> }, { path: 'runs/:id', element: <OpenRecord list="/activity" param="run" /> }, { path: 'artifacts/:id', element: <OpenRecord list="/artifacts" param="artifact" /> },
    { path: '*', element: <NotFound /> },
  ],
}];

export const makeClient = () => new QueryClient({
  defaultOptions: { queries: { staleTime: 10_000, retry: (count, error) => count < 1 && !(error instanceof ApiError && error.status > 0 && error.status < 500), networkMode: 'always' }, mutations: { networkMode: 'always' } },
});

// One exchange per page load: StrictMode mounts twice, and a token works once.
let opening: ReturnType<typeof openSession> | null = null;
type Gate = { state: 'opening' } | { state: 'open' } | { state: 'closed'; error: unknown };
function Session() {
  const client = useQueryClient();
  const [gate, setGate] = useState<Gate>({ state: 'opening' });
  // Created after the token has left the URL, so the router never sees it.
  const [router, setRouter] = useState<ReturnType<typeof createBrowserRouter> | null>(null);
  useEffect(() => {
    const enter = () => { setRouter((old) => old ?? createBrowserRouter(routes)); setGate({ state: 'open' }); };
    setUnauthenticatedHandler(() => { client.clear(); setGate({ state: 'closed', error: null }); });
    (opening ??= openSession()).then(enter, (error: unknown) => setGate({ state: 'closed', error }));
  }, [client]);
  if (gate.state === 'opening') return <Loading label="Opening Atlas" />;
  if (gate.state === 'open' && router) return <RouterProvider router={router} />;
  return <SignIn error={gate.state === 'closed' ? gate.error : null} enter={() => { setRouter((old) => old ?? createBrowserRouter(routes)); setGate({ state: 'open' }); }} />;
}
export function SignIn({ error, enter }: { error: unknown; enter: () => void }) {
  const [token, setToken] = useState('');
  const [problem, setProblem] = useState<unknown>(null);
  const [sending, setSending] = useState(false);
  if (error instanceof ApiError && error.offline) return <main className="gate"><ErrorState error={error} retry={() => location.reload()} /></main>;
  const why = token.trim() ? sending && 'Signing in' : 'Paste the token first';
  const submit = async () => {
    if (why) return;
    setSending(true); setProblem(null);
    try { remember(await api.exchangeToken(token.trim())); enter(); } catch (e) { setProblem(e); setSending(false); }
  };
  return (
    <main className="gate"><form onSubmit={(e) => { e.preventDefault(); void submit(); }}>
      <h1>Sign in to Atlas</h1><p className="muted">Open the address that <code>scripts/dev.sh</code> prints, or paste the access token from <code>.data/token</code>.</p>
      <Field label="Access token"><input className="input" type="password" autoComplete="off" value={token} onChange={(e) => setToken(e.target.value)} /></Field>
      <InlineError error={problem ?? (error instanceof ApiError && error.status !== 401 ? error : null)} />
      <div><Button variant="primary" type="submit" why={why}>Sign in</Button></div>
    </form></main>
  );
}
const client = makeClient();
export const App = () => <QueryClientProvider client={client}><Tooltip.Provider delayDuration={400}><Session /></Tooltip.Provider></QueryClientProvider>;
