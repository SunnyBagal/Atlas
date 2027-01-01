/** Screens for scripts/shots.mjs: [name, address, action?, fixture situation?, time of day?]. */
const button = (name) => async (p) => { await p.getByRole('button', { name }).first().click(); };
const propose = async (p) => { await button('Propose a plan')(p); await p.getByRole('button', { name: 'Accept this plan' }).waitFor(); };
const next = button(/^Next$/);
const toTime = async (p) => { await p.getByLabel('Your goal').fill('Publish a small tool that three people use'); await next(p); await button('Skip this')(p); await button('2 h on weekdays')(p); };
const toTask = async (p) => { await toTime(p); await next(p); await button('Skip this')(p); };
const toPlan = async (p) => { await toTask(p); await p.getByLabel('The work').fill('Write the one-page description'); await p.getByLabel(/^Done when/).fill('One page that says who it is for'); await next(p); await p.getByRole('button', { name: 'Save and see my first plan' }).click(); await p.getByRole('button', { name: 'Accept this plan' }).waitFor(); };
export const screens = [
  ['chief-first-run', '/helm/today', null, 'fresh'], ['chief-setup-time', '/helm/today', toTime, 'fresh'], ['chief-setup-task', '/helm/today', toTask, 'fresh'],
  ['chief-first-plan', '/helm/today', toPlan, 'fresh', '10:00'], ['chief-first-plan-late', '/helm/today', toPlan, 'fresh', '18:00'],
  ['chief-today', '/helm/today', null, 'normal', '08:00'], ['chief-today-now', '/helm/today', null, 'normal', '11:15'], ['chief-today-over', '/helm/today', null, 'normal', '18:00'],
  ['chief-evening', '/helm/today', async (p) => { await button('1 h')(p); await p.getByRole('button', { name: 'Accept this plan' }).waitFor(); }, 'normal', '18:00'], ['chief-today-task', '/helm/today?task=task-1'], ['chief-replan', '/helm/today?plan=1', propose, 'normal', '08:00'],
  ['chief-week', '/helm/week'], ['chief-commitment', '/helm/week', button('Add commitment')], ['chief-inbox', '/helm/inbox'],
  ['chief-capture', '/helm/inbox', async (p) => { await p.getByLabel(/^One task per line/).fill('Send the labelling notes tomorrow 30 min #evaluation\nAsk Mira for a second opinion by 03/04\nLook at the desk lamp warranty'); await button('Read the lines')(p); await p.getByText('Nothing is saved yet').waitFor(); }],
  ['chief-projects', '/helm/projects?project=proj-1'], ['chief-pause', '/helm/projects?pause=proj-1'], ['chief-decisions', '/helm/decisions'], ['chief-decision-new', '/helm/decisions/new'], ['chief-handoffs', '/helm/handoffs'],
  ['chief-review', '/helm/review', async (p) => { await button('Start the review')(p); await p.getByText('What the records show').waitFor(); }], ['chief-reviewed', '/helm/review', async (p) => { await button(/Finished$/)(p); await p.getByText('Next improvement').waitFor(); }],
  ['chief-offline', '/helm/today', null, 'offline'], ['chief-inbox-empty', '/helm/inbox', null, 'fresh'], ['chief-projects-empty', '/helm/projects', null, 'fresh'],
  ['chief-decisions-empty', '/helm/decisions', null, 'fresh'], ['chief-handoffs-empty', '/helm/handoffs', null, 'fresh'], ['chief-review-empty', '/helm/review', null, 'fresh'], ['chief-error', '/helm/today', null, 'errors'],
];
/** For the live app: fixture id to the real id, or undefined when there is no such record. */
export const liveIds = async (get) => {
  const [tasks, projects] = await Promise.all([get('/chief/tasks'), get('/chief/projects')]);
  return { 'task-1': tasks.items.find((t) => t.status === 'open')?.id, 'proj-1': projects.items.find((p) => p.status === 'active')?.id };
};
