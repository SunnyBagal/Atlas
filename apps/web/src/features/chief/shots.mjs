/** Screens for scripts/shots.mjs: [name, address, action?, fixture situation?]. */
const button = (name) => async (p) => { await p.getByRole('button', { name }).first().click(); };
const propose = async (p) => { await button('Propose a plan')(p); await p.getByRole('button', { name: 'Accept this plan' }).waitFor(); };
export const screens = [
  ['chief-first-run', '/helm/today', null, 'fresh'], ['chief-today', '/helm/today'], ['chief-today-task', '/helm/today?task=task-1'], ['chief-replan', '/helm/today?plan=1', propose],
  ['chief-week', '/helm/week'], ['chief-commitment', '/helm/week', button('Add commitment')], ['chief-inbox', '/helm/inbox'],
  ['chief-capture', '/helm/inbox', async (p) => { await p.getByLabel(/^One task per line/).fill('Send the labelling notes tomorrow 30 min #evaluation\nAsk Mira for a second opinion by 03/04\nLook at the desk lamp warranty'); await button('Read the lines')(p); await p.getByText('Nothing is saved yet').waitFor(); }],
  ['chief-projects', '/helm/projects?project=proj-1'], ['chief-pause', '/helm/projects?pause=proj-1'], ['chief-decisions', '/helm/decisions'], ['chief-decision-new', '/helm/decisions/new'], ['chief-handoffs', '/helm/handoffs'],
  ['chief-review', '/helm/review', async (p) => { await button('Start the review')(p); await p.getByText('What the records show').waitFor(); }], ['chief-reviewed', '/helm/review', async (p) => { await button(/Finished$/)(p); await p.getByText('Next improvement').waitFor(); }],
  ['chief-offline', '/helm/today', null, 'offline'], ['chief-inbox-empty', '/helm/inbox', null, 'fresh'],
];
/** For the live app: fixture id to the real id, or undefined when there is no such record. */
export const liveIds = async (get) => {
  const [tasks, projects] = await Promise.all([get('/chief/tasks'), get('/chief/projects')]);
  return { 'task-1': tasks.items.find((t) => t.status === 'open')?.id, 'proj-1': projects.items.find((p) => p.status === 'active')?.id };
};
