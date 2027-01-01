/** Screens for scripts/shots.mjs: [name, address, action?, fixture situation?]. */
const button = (name) => async (p) => { await p.getByRole('button', { name }).first().click(); };
const code = async (p) => { await button('Run code in the sandbox')(p); await button('Read before running')(p); await p.getByText('Checksum:').last().waitFor(); };
const found = async (p) => { await button('Switch on arXiv')(p); await p.getByLabel('Search words').fill('paired test'); await p.locator('main').getByRole('button', { name: 'Search', exact: true }).click(); await p.getByText('A paired test for prompt changes').waitFor(); };
export const screens = [
  ['research-first', '/prism/discover', null, 'fresh'], ['research-compare-empty', '/prism/compare', null, 'fresh'], ['research-lab-empty', '/prism/lab', null, 'fresh'], ['research-notes-empty', '/prism/notes', null, 'fresh'],
  ['research-discover', '/prism/discover'], ['research-results', '/prism/discover', found], ['research-library', '/prism/library'], ['research-library-empty', '/prism/library', null, 'fresh'], ['research-add', '/prism/library?form=new'],
  ['research-reader', '/prism/library/pap-1'], ['research-evidence', '/prism/library/pap-1?view=review', button('Inspect evidence')], ['research-light', '/prism/library/pap-1', button('Light page')], ['research-quote', '/prism/library/pap-1?view=text', button(/^Quote from/)], ['research-marks', '/prism/library/pap-1?view=marks'], ['research-paper', '/prism/library/pap-1?view=paper'],
  ['research-rate', '/prism/library/pap-1?view=paper', button('Change')], ['research-failed', '/prism/library/pap-5?view=text'], ['research-final', '/prism/library/pap-2?view=review'],
  ['research-compare', '/prism/compare?reviews=rev-1,rev-2'], ['research-choose', '/prism/compare'], ['research-lab', '/prism/lab/exp-1'], ['research-lab-design', '/prism/lab/exp-2'], ['research-code', '/prism/lab/exp-1', code], ['research-record', '/prism/lab/exp-1', button('Record a run')],
  ['research-notes', '/prism/notes'], ['research-highlights', '/prism/notes?show=highlights'], ['research-offline', '/prism/library', null, 'offline'],
];
/** For the live app: fixture id to the real id, or undefined when there is no such record. */
export const liveIds = async (get) => {
  const [papers, reviews, experiments] = await Promise.all([get('/research/papers'), get('/research/reviews'), get('/research/experiments')]);
  const final = reviews.items.find((r) => r.status === 'final'); const draft = reviews.items.find((r) => r.id !== final?.id);
  return {
    'pap-1': draft?.paper_id ?? papers.items[0]?.id, 'pap-2': final?.paper_id, 'pap-5': papers.items.find((p) => p.versions.some((v) => v.extraction?.status === 'failed'))?.id, 'rev-1': draft?.id, 'rev-2': final?.id,
    'exp-1': experiments.items.find((e) => e.status === 'locked')?.id, 'exp-2': experiments.items.find((e) => e.status === 'design')?.id,
  };
};
