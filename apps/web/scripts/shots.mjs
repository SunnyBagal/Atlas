// Screenshots of every screen at four sizes, with overflow and axe (contrast included) checks in a real browser.
// With ATLAS_LIVE_URL set it uses that running app and its real data instead; ATLAS_TOKEN_FILE names the access token file.
// Usage: `pnpm shots [outDir] [name pattern]`. Builds the app with fixtures, serves it, and drives the installed Google Chrome.
import { mkdirSync, readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import { chromium } from 'playwright';
import * as architect from '../src/features/architect/shots.mjs';
import * as build from '../src/features/build/shots.mjs';
import * as career from '../src/features/career/shots.mjs';
import * as chief from '../src/features/chief/shots.mjs';
import * as content from '../src/features/content/shots.mjs';
import * as intel from '../src/features/intel/shots.mjs';
import * as research from '../src/features/research/shots.mjs';
import { serveFixtures } from './serve.mjs';

const out = path.resolve(process.argv[2] ?? 'shots');
const only = process.argv[3] ?? '';
const axeSource = readFileSync(createRequire(import.meta.url).resolve('axe-core/axe.min.js'), 'utf8');
const sizes = [[1440, 900], [1280, 800], [1024, 768], [390, 844]];
/** Home and Helm are also looked at on a large screen and in the light theme. */
const full = /^(home|chief)/;
const press = (key) => async (page) => { await page.keyboard.press(key); };
const click = (name, role = 'button') => async (page) => { await page.getByRole(role, { name }).first().click(); };

const live = process.env.ATLAS_LIVE_URL;
const fixtureScreens = [
  ['home', '/', null, 'normal', '08:00'], ['home-now', '/', null, 'normal', '11:15'], ['home-over', '/', null, 'normal', '18:00'], ['home-night', '/', null, 'normal', '23:30'],
  ['home-fresh', '/', null, 'fresh'], ['home-offline', '/', null, 'offline'], ['forge-diagnostic', '/forge/roadmap', null, 'fresh'], ['forge-roadmap', '/forge/roadmap'],
  ['forge-roadmap-list', '/forge/roadmap', async (p, w) => { if (w > 720) await click('Ordered list')(p); }],
  ['forge-learn', '/forge/learn/lesson-broadcasting'],
  ['forge-lab', '/forge/lab/ex-center', async (p) => { await click('Run')(p); await p.getByText('Some tests did not pass').waitFor(); }],
  ['forge-lab-written', '/forge/lab/ex-explain-paired'],
  ['forge-review', '/forge/review'],
  ['forge-review-answer', '/forge/review', async (p) => { await p.getByRole('textbox').first().fill('The gradients add up, so the step is too large.'); await click('Show the reference')(p); await p.getByText('How did you do?').waitFor(); }],
  ['forge-projects', '/forge/projects'], ['forge-evidence', '/forge/evidence', click('Shapes and broadcasting')],
  ['lens-compare', '/lens/compare/cmp-1'], ['lens-compare-filtered', '/lens/compare/cmp-1?transition=regressed'], ['lens-case', '/lens/compare/cmp-1?case=res-008'],
  ['lens-contract-locked', '/lens/contracts/con-1'], ['lens-contract-draft', '/lens/contracts/con-2'], ['lens-datasets', '/lens/datasets/ds-1'],
  ['lens-import-errors', '/lens/datasets?import=new', async (p) => { await p.getByRole('textbox', { name: /^Rows/ }).fill('{"id":"a","expected":1,"a":1,"b":0}\n{"id":"a","expected":2,"a":1,"b":0}\n{"id":"c",'); await click('Check rows')(p); await p.getByText(/problems found/).waitFor(); }],
  ['lens-runs', '/lens/runs'], ['lens-review', '/lens/review/cmp-1'], ['lens-reports', '/lens/reports'],
  ['overlay-palette', '/lens/compare/cmp-1', async (p) => { await press('ControlOrMeta+k')(p); await p.getByPlaceholder(/Search your work/).fill('broad'); await p.waitForFunction(() => !/Searching your work/.test(document.body.innerText)); }],
  ['overlay-assistant', '/forge/learn/lesson-broadcasting', async (p) => { await click('Assistant')(p); await p.getByPlaceholder('Ask a question').fill('Why keepdim?'); await click('Send')(p); await p.getByText('Show the trace').waitFor(); await p.waitForTimeout(300); }],
  ['overlay-run', '/activity?run=run-4'], ['overlay-artifact', '/artifacts?artifact=art-1'], ['overlay-shortcuts', '/lens/compare/cmp-1', press('?')],
  ['overlay-notifications', '/', click(/^Notifications/)],
  ['approvals', '/approvals'], ['activity', '/activity'], ['memory', '/memory'], ['settings', '/settings'], ['artifacts', '/artifacts'],
  ['approvals-details', '/approvals', async (p) => { await p.getByText('Technical details').click(); }],
  ...['approvals', 'artifacts', 'activity', 'memory'].map((x) => [`${x}-first`, `/${x}`, null, 'fresh']),
  ...['compare', 'contracts', 'datasets', 'runs', 'review', 'reports'].map((x) => [`lens-${x}-first`, `/lens/${x}`, null, 'fresh']),
  ...['review', 'projects', 'evidence'].map((x) => [`forge-${x}-first`, `/forge/${x}`, null, 'fresh']),
  ...career.screens, ...chief.screens, ...content.screens, ...build.screens, ...research.screens, ...intel.screens, ...architect.screens,
  ['state-offline', '/lens/compare', null, 'offline'], ['state-error', '/forge/evidence', null, 'errors'],
];

mkdirSync(out, { recursive: true });
const server = live ? { base: live, close: () => {} } : await serveFixtures('shots');
const { base } = server;
const token = live && readFileSync(process.env.ATLAS_TOKEN_FILE ?? '../../.data/token', 'utf8').trim();
const screens = (live ? await liveScreens() : fixtureScreens).filter(([name]) => new RegExp(only).test(name));
const browser = await chromium.launch({ channel: 'chrome' });
const problems = new Map();
const report = (text, where) => problems.set(text, new Set([...(problems.get(text) ?? []), where]));

async function get(p) {
  const r = await fetch(`${base}/api${p}`, { headers: { Authorization: `Bearer ${token}` } });
  if (!r.ok) throw new Error(`${p} answered ${r.status}`);
  return r.json();
}
/** The same screens, with the newest real record of each kind. A screen without data is left out and named. */
async function liveScreens() {
  const list = async (p) => (await get(p)).items;
  const [lessons, comparisons, contracts, datasets, runs, artifacts, attempts, due] = await Promise.all(['/learn/lessons', '/eval/comparisons', '/eval/contracts', '/eval/datasets', '/runs', '/artifacts', '/learn/attempts', '/learn/reviews?due=true'].map(list));
  const { completed_at: assessed } = await get('/learn/diagnostic');
  const largest = comparisons.toSorted((a, b) => b.eligible - a.eligible)[0];
  const exercises = await Promise.all(lessons.flatMap((l) => l.exercise_ids).map((id) => get(`/learn/exercises/${id}`)));
  const code = attempts.find((a) => a.status === 'passed')?.exercise_id;
  const written = exercises.find((e) => e.kind === 'written')?.id;
  const failed = largest && (await list(`/eval/comparisons/${largest.id}/cases?transition=regressed`))[0];
  const ids = {
    'lesson-broadcasting': lessons[0]?.id, 'ex-center': code, 'ex-explain-paired': written, 'cmp-1': largest?.id, 'res-008': failed?.case_id,
    'con-1': contracts.find((c) => c.status === 'locked')?.id, 'con-2': contracts.find((c) => c.status === 'draft')?.id,
    'ds-1': datasets.find((d) => d.name === largest?.dataset.name)?.id, 'run-4': runs.find((r) => r.kind === 'replay')?.id, 'art-1': artifacts.find((a) => a.kind === 'report')?.id,
    ...(await career.liveIds(get)), ...(await chief.liveIds(get)), ...(await content.liveIds(get)), ...(await build.liveIds(get)), ...(await research.liveIds(get)), ...(await intel.liveIds(get)), ...(await architect.liveIds(get)),
  };
  const skip = new Set([assessed ? 'forge-diagnostic' : '', due.length ? '' : 'forge-review-answer']);
  const result = [];
  for (const [name, url, act, scenario, time] of fixtureScreens) {
    const missing = Object.keys(ids).find((id) => !ids[id] && url.includes(id));
    if (time && !/^(home|chief-today|chief-replan)$/.test(name)) continue;
    if (skip.has(name) || missing) { console.log(`left out ${name}: ${missing ? `no record for ${missing}` : 'not available in this state'}`); continue; }
    const real = Object.entries(ids).reduce((u, [id, to]) => u.replace(id, to), url);
    result.push([name, real, name === 'forge-lab' ? null : act, scenario]);
  }
  return result;
}
async function runAxe(page) {
  return page.evaluate(async () => (await window.axe.run(document, { resultTypes: ['violations'] })).violations.map((v) => `axe ${v.id}: ${v.nodes.slice(0, 3).map((n) => `${n.target} ${n.any[0]?.data?.contrastRatio ?? ''}`).join(' | ')}`));
}
function layoutProblems() {
  const found = document.documentElement.scrollWidth > innerWidth ? ['page scrolls sideways'] : [];
  for (const el of document.querySelectorAll('main, [data-scroll], .compare-main, .plan-side, .compare-side, .overlay-body, .reader, .lab-scroll, .case-context, .messages, .inspector, .composer, .topbar, .center, .lab-bar')) if (el.scrollWidth > el.clientWidth + 1) found.push(`${el.className || el.tagName} overflows by ${el.scrollWidth - el.clientWidth}`);
  // Badges sit outside their icon on purpose.
  for (const el of document.querySelectorAll('.btn, .node > span, h1, .strip-label, .rail-label')) if (el.scrollWidth > el.clientWidth + 1 && getComputedStyle(el).display !== 'inline' && !el.matches('.sr, :has(.rail-icon)')) found.push(`"${el.textContent?.slice(0, 30)}" is clipped`);
  return found;
}
async function visit(context, [name, url, act, scenario = 'normal', time], [width, height]) {
  const size = `${width}x${height}`;
  const page = await context.newPage();
  await page.setViewportSize({ width, height });
  // Workers share a browser cache but not stored state.
  await page.addInitScript(([s]) => { localStorage.clear(); localStorage.setItem('atlas.scenario', s); }, [scenario]);
  page.setDefaultTimeout(10_000);
  if (time && !live) { const at = new Date(); at.setHours(...time.split(':').map(Number), 0, 0); await page.clock.setFixedTime(at); }
  if (live && scenario === 'offline') await page.route('**/api/health', (r) => r.fulfill({ status: 503, contentType: 'application/json', body: '{"error":{"code":"unavailable","message":"No answer from the ATLAS API."}}' }));
  if (live && scenario === 'offline') await page.route('**/api/eval/**', (r) => r.fulfill({ status: 503, contentType: 'application/json', body: '{"error":{"code":"unavailable","message":"No answer from the ATLAS API."}}' }));
  if (live && scenario === 'errors') await page.route('**/api/learn/**', (r) => r.fulfill({ status: 500, contentType: 'application/json', body: '{"error":{"code":"error","message":"The database refused the query."}}' }));
  page.on('pageerror', (e) => report(`${name}: page error ${e.message}`, size));
  page.on('console', (m) => { if (m.type() === 'error' && scenario === 'normal') report(`${name}: console ${m.text().slice(0, 200)}`, size); });
  const shoot = (suffix = '') => page.screenshot({ path: path.join(out, `${name}-${size}${suffix}.png`) });
  try {
    await page.goto(base + url);
    await page.waitForFunction(() => document.querySelector('main, .overlay') && !document.querySelector('.skeleton') && !/Loading the (skill|exercise)/.test(document.body.innerText));
    await page.evaluate(() => document.fonts.ready);
    if (live) await page.waitForLoadState('networkidle');
    if (act) await act(page, width);
    await page.waitForTimeout(250);
    await shoot();
    for (const text of await page.evaluate(layoutProblems)) report(`${name}: ${text}`, size);
    await page.evaluate(axeSource);
    for (const text of await runAxe(page)) report(`${name}: ${text}`, size);
    if (width === sizes[0][0] && (full.test(name) || /^(lens-compare|forge-roadmap|forge-lab|career-opportunities|chief-today|content-studio|build-architecture|research-library|intel-alternatives|loom-trace)$/.test(name))) {
      await page.evaluate(() => { document.documentElement.dataset.theme = 'light'; });
      await page.waitForTimeout(100);
      await shoot('-light');
      for (const text of await runAxe(page)) report(`${name}: ${text}`, 'light');
    }
  } catch (error) { report(`${name}: ${String(error).split('\n')[0]}`, size); }
  await page.close();
}
const queue = screens.flatMap((screen) => [...sizes, ...(full.test(screen[0]) ? [[1920, 1080]] : [])].map((size) => [screen, size]));
await Promise.all(Array.from({ length: Number(process.env.WORKERS ?? 6) }, async () => {
  const context = await browser.newContext({ reducedMotion: 'reduce', colorScheme: 'dark' });
  if (live) { const page = await context.newPage(); await page.goto(`${base}/?token=${token}`); await page.getByRole('heading', { name: /^(Your agents|What each agent is for)$/ }).waitFor(); await page.close(); }
  for (let job = queue.shift(); job; job = queue.shift()) {
    // A fixed time of day belongs to the whole context, so such a screen gets its own.
    const own = job[0][4] && !live ? await browser.newContext({ reducedMotion: 'reduce', colorScheme: 'dark' }) : null;
    await visit(own ?? context, ...job);
    await own?.close();
  }
}));
await browser.close();
await server.close();
console.log(problems.size ? [...problems].map(([text, where]) => `${text}  [${[...where].join(', ')}]`).toSorted().join('\n') : `No problems in ${screens.length} screens at ${sizes.length} sizes.`);
process.exitCode = problems.size ? 1 : 0;
