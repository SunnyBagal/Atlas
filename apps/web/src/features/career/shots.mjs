/** Screens for scripts/shots.mjs: [name, address, action?, fixture situation?]. */
const draft = async (p) => { await p.getByRole('button', { name: 'Write a draft' }).click(); await p.getByRole('heading', { name: 'Changes' }).waitFor(); };
export const screens = [
  ['career-opportunities', '/vector/opportunities/job-1'], ['career-opportunities-empty', '/vector/opportunities', null, 'fresh'], ['career-opportunity-unknown', '/vector/opportunities/job-3'],
  ['career-why', '/vector/opportunities/job-2?why=1', async (p) => { await p.getByRole('spinbutton', { name: 'Skills and evidence, weight' }).fill('20'); await p.getByRole('spinbutton', { name: 'Learning direction, weight' }).fill('35'); }],
  ['career-compare', '/vector/opportunities/job-1', async (p) => { await p.getByRole('combobox', { name: 'Compare with another job' }).selectOption({ index: 1 }); await p.getByRole('dialog').getByText('Confidence').waitFor(); }],
  ['career-add', '/vector/opportunities?add=1'],
  ['career-add-check', '/vector/opportunities?add=1', async (p) => { await p.getByRole('textbox', { name: /^Listing text/ }).fill('Title: LLM evaluation engineer\nCompany: Corvid Labs\nLocation: Pune, hybrid\n- Python for data work, 3 years\n- Kubernetes is a bonus'); await p.getByRole('button', { name: 'Read it' }).click(); await p.getByText(/Some things were not found/).waitFor(); }],
  ['career-pipeline', '/vector/pipeline'], ['career-pipeline-table', '/vector/pipeline', async (p) => { await p.getByRole('button', { name: 'Table' }).click(); }], ['career-application', '/vector/pipeline/app-2'],
  ['career-applied', '/vector/pipeline', async (p) => { await p.locator('[data-card="app-1"]').focus(); await p.keyboard.press('Shift+ArrowRight'); await p.getByRole('dialog').waitFor(); }],
  ['career-resume', '/vector/documents/res-1'], ['career-draft', '/vector/pipeline/app-1', draft],
  ['career-draft-claim', '/vector/pipeline/app-1', async (p) => { await draft(p); await p.getByRole('button', { name: 'Accept' }).nth(1).click(); await p.getByRole('dialog').waitFor(); }],
  ['career-interview', '/vector/interview'], ['career-interview-answer', '/vector/interview', async (p) => { await p.getByRole('button', { name: 'Start', exact: true }).click(); await p.getByRole('textbox', { name: 'Your answer' }).fill('The same cases are scored twice, so I can count what changed per case.'); await p.getByRole('button', { name: /^Submit answer/ }).click(); await p.getByText('What a good answer covers').waitFor(); }],
  ['career-gaps', '/vector/gaps'], ['career-profile', '/vector/profile'], ...['pipeline', 'documents', 'interview', 'gaps', 'profile'].map((x) => [`career-${x}-first`, `/vector/${x}`, null, 'fresh']), ['career-error', '/vector/pipeline', null, 'errors'],
];
/** For the live app: fixture id to the real id, or undefined when there is no such record. */
export const liveIds = async (get) => {
  const list = async (path) => (await get(path)).items;
  const [jobs, apps, resumes] = await Promise.all(['/career/jobs', '/career/applications', '/career/resumes'].map(list));
  const matched = jobs.filter((j) => j.match);
  return { 'job-1': matched[0]?.id, 'job-2': matched[1]?.id, 'job-3': jobs.find((j) => j.availability === 'unknown')?.id, 'app-1': apps.find((a) => a.status === 'preparing' || a.status === 'saved')?.id, 'app-2': apps.find((a) => a.follow_up_on)?.id, 'res-1': resumes[0]?.id };
};
