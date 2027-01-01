/** Screens for scripts/shots.mjs: [name, address, action?, fixture situation?]. */
const text = (p, n) => p.getByRole('textbox', { name: `Post ${n}` });
const suggest = (n, name) => async (p) => { await text(p, n).click({ position: { x: 20, y: 12 } }); await p.getByRole('button', { name }).nth(n - 1).click(); await p.getByRole('button', { name: /^Accept/ }).waitFor(); };
const view = (name) => async (p) => { await p.getByRole('button', { name, exact: true }).click(); };
export const screens = [
  ['content-ideas', '/signal/ideas/ide-1'], ['content-ideas-private', '/signal/ideas/ide-2'], ['content-ideas-empty', '/signal/ideas', null, 'fresh'],
  ['content-idea-similar', '/signal/ideas?add=1', async (p) => { await p.getByRole('textbox', { name: 'Idea', exact: true }).fill('A test that could not fail!'); await p.getByRole('dialog').getByRole('button', { name: 'Add idea' }).click(); await p.getByText(/almost the same title/).waitFor(); }],
  ['content-drafts', '/signal/studio'], ['content-studio', '/signal/studio/drf-s1'], ['content-suggestion', '/signal/studio/drf-s1', suggest(2, 'Make more precise')],
  ['content-mismatch', '/signal/studio/drf-s1', async (p) => { await p.getByRole('button', { name: /12 got better/ }).click(); const claim = p.locator('.sg-claims > li').filter({ hasText: '12 got better' }); await claim.getByRole('combobox', { name: 'How you know' }).selectOption({ label: 'Saved-output replay, 48 cases' }); await p.getByText(/not in the source/).waitFor(); }],
  ['content-flags', '/signal/studio/drf-s1', async (p) => { await text(p, 3).fill('A real breakthrough, and a game changer. Write to me at sam@example.com. 日本語 and example.org make the count uncertain. '.repeat(3)); await p.keyboard.press('ControlOrMeta+s'); await p.getByRole('heading', { name: 'Look at this again' }).waitFor(); }],
  ['content-unlisted', '/signal/studio/drf-s1', async (p) => { await p.getByRole('button', { name: 'Then I looked at the cases one by one.', exact: true }).click(); await p.getByRole('heading', { name: 'Not checked by Atlas' }).scrollIntoViewIfNeeded(); }],
  ['content-openings', '/signal/studio/drf-s1', view('Openings')], ['content-preview', '/signal/studio/drf-s1', view('Preview')], ['content-versions', '/signal/studio/drf-s1', view('Versions')],
  ['content-ready', '/signal/studio/drf-s2'], ['content-ready-changed', '/signal/studio/drf-s2', async (p) => { await p.getByRole('textbox', { name: 'Text' }).press('End'); await p.keyboard.type(' Or so I think.'); }],
  ['content-posted', '/signal/studio/drf-s2?posted=drf-s2'], ['content-linkedin', '/signal/studio/drf-s3'],
  ['content-calendar', '/signal/calendar'], ['content-plan', '/signal/calendar?plan=slt-2'], ['content-archive', '/signal/archive'],
  ['content-analytics', '/signal/analytics', async (p) => { await p.getByRole('button', { name: /^What a holdout set is for/ }).click(); }], ['content-analytics-empty', '/signal/analytics', null, 'fresh'],
  ['content-import', '/signal/analytics?import=1', async (p) => { await p.getByRole('textbox', { name: /^Rows/ }).fill('url,date,impressions,likes,replies,reposts,clicks\nhttps://x.com/example/status/1900000000000000008,2026-12-31,900,12,,3,4\nhttps://x.com/example/status/12,2026-12-31,5,1,0,0,0'); await p.getByRole('button', { name: 'Read the rows' }).click(); await p.getByText('Not matched').waitFor(); }],
  ['content-forget', '/signal/archive', async (p) => { await p.getByRole('button', { name: /^Delete the record of My test passed/ }).click(); await p.getByText(/does not delete the post/).waitFor(); }],
  ['content-forget-numbers', '/signal/analytics', async (p) => { await p.getByRole('button', { name: /numbers of What a holdout/ }).click(); await p.getByRole('button', { name: 'Delete these numbers' }).click(); await p.getByText(/does not delete the post/).waitFor(); }],
  ['content-voice', '/signal/voice'], ...['studio', 'calendar', 'archive', 'voice'].map((x) => [`content-${x}-first`, `/signal/${x}`, null, 'fresh']), ['content-error', '/signal/calendar', null, 'errors'],
];
/** For the live app: fixture id to the real id, or undefined when there is no such record. */
export const liveIds = async (get) => {
  const list = async (path) => (await get(path)).items;
  const [ideas, drafts] = await Promise.all(['/content/ideas', '/content/drafts'].map(list));
  return { 'ide-1': ideas[0]?.id, 'ide-2': ideas.find((i) => i.sources.some((s) => s.private))?.id, 'drf-s1': drafts.find((d) => d.format === 'thread' && d.status === 'editing')?.id, 'drf-s2': drafts.find((d) => d.status === 'ready')?.id, 'drf-s3': drafts.find((d) => d.format === 'linkedin')?.id, 'slt-2': undefined };
};
