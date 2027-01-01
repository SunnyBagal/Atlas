/** Screens for scripts/shots.mjs: [name, address, action?, fixture situation?]. */
const button = (name) => async (p) => { await p.getByRole('button', { name }).first().click(); };
const suggest = (name, done) => async (p) => { await button(name)(p); await p.getByRole('button', { name: 'Accept', exact: true }).first().waitFor(); await done?.(p); };
/** Answers the first questions of the guided first visit with its own examples. */
const answer = (n) => async (p) => { for (let i = 0; i < n; i++) { const own = p.locator('.gd-examples .chip'); if (await own.count()) await own.first().click(); await p.locator('.gd-nav button[type=submit]').click(); } };
export const screens = [
  ['build-first-slice', '/foundry/brief', answer(3), 'fresh'], ['build-first-ready', '/foundry/brief', answer(5), 'fresh'], ['build-work-first', '/foundry/work', null, 'fresh'],
  ['build-decisions-empty', '/foundry/decisions?product=prod-2'], ['build-releases-empty', '/foundry/releases?product=prod-2'], ['build-work-empty', '/foundry/work?product=prod-2'], ['build-roadmap-empty', '/foundry/roadmap?product=prod-2'],
  ['build-first', '/foundry/brief', null, 'fresh'], ['build-brief', '/foundry/brief'], ['build-brief-empty', '/foundry/brief?product=prod-2'], ['build-brief-edit', '/foundry/brief', button('Edit Must do')], ['build-brief-suggest', '/foundry/brief', suggest('Suggest changes')],
  ['build-roadmap', '/foundry/roadmap'], ['build-roadmap-table', '/foundry/roadmap', button('Table')], ['build-reduce', '/foundry/roadmap?reduce=mile-1', async (p) => { await p.getByText('Proposed cuts').waitFor(); }], ['build-milestone', '/foundry/roadmap?milestone=mile-1'],
  ['build-architecture', '/foundry/architecture'], ['build-architecture-part', '/foundry/architecture?part=node-2'], ['build-architecture-empty', '/foundry/architecture?product=prod-2'],
  ['build-work', '/foundry/work/work-2'], ['build-task-form', '/foundry/work/work-2?form=edit'], ['build-attach', '/foundry/work/work-2?open=attach'], ['build-prompt', '/foundry/work/work-2?open=prompt', async (p) => { await p.getByText('Copy prompt').waitFor(); }],
  ['build-repo', '/foundry/repo?file=src%2Fpages%2Fadd-book.tsx'], ['build-repo-empty', '/foundry/repo?product=prod-2'], ['build-decisions', '/foundry/decisions'], ['build-decision-done', '/foundry/decisions/adr-1'], ['build-decision-new', '/foundry/decisions/new'],
  ['build-releases', '/foundry/releases'], ['build-offline', '/foundry/brief', null, 'offline'],
];
/** For the live app: fixture id to the real id, or undefined when there is no such record. */
export const liveIds = async (get) => {
  const products = (await get('/build/products')).items;
  const main = products.find((p) => p.active_milestone_id) ?? products[0];
  if (!main) return { 'prod-2': undefined, 'mile-1': undefined, 'node-2': undefined, 'work-2': undefined, 'adr-1': undefined };
  const [work, drawing, adrs] = await Promise.all([get(`/build/work?product_id=${main.id}`), get(`/build/products/${main.id}/architecture`), get(`/build/adrs?product_id=${main.id}`)]);
  return { 'prod-2': products.find((p) => p.id !== main.id)?.id, 'mile-1': main.active_milestone_id, 'node-2': drawing.nodes[0]?.id, 'work-2': work.items.find((w) => w.criteria.length)?.id, 'adr-1': adrs.items.find((a) => a.status === 'accepted')?.id };
};
