// Drives the keyboard path and the main workflows in a real browser, against fixtures.
// Usage: `pnpm flows [part of a name]`. Builds and serves the app itself.
import assert from 'node:assert/strict';
import { chromium } from 'playwright';
import { serveFixtures } from './serve.mjs';

const server = await serveFixtures('flows');
const { base } = server;
const browser = await chromium.launch({ channel: 'chrome' });
const focused = (page) => page.evaluate(() => document.activeElement?.textContent?.trim() || document.activeElement?.getAttribute('aria-label') || document.activeElement?.tagName);
const off = async (button) => assert.equal(await button.getAttribute('aria-disabled'), 'true');
const dialog = (page) => page.getByRole('dialog');

const flows = {
  async 'keyboard only: palette, tabs, filter, cases, focus'(page) {
    await page.goto(`${base}/`);
    await page.getByRole('heading', { name: /^(Your agents|What each agent is for)$/ }).waitFor();
    await page.keyboard.press('ControlOrMeta+k');
    await page.keyboard.type('Lens: Compare');
    await page.getByRole('option', { name: 'Lens: Compare' }).waitFor();
    await page.keyboard.press('Enter');
    await page.waitForURL('**/lens/compare');
    await page.getByRole('button', { name: /^2 Regressed/ }).waitFor();
    await page.keyboard.press(']');
    await page.waitForURL('**/lens/contracts');
    await page.keyboard.press('[');
    await page.waitForURL('**/lens/compare');
    await page.keyboard.press(']');
    await page.keyboard.press(']');
    await page.waitForURL('**/lens/datasets**');
    await page.keyboard.press('[');
    await page.keyboard.press('[');
    await page.waitForURL('**/lens/compare');
    const group = page.getByRole('button', { name: /^2 Regressed/ });
    await group.waitFor();
    for (let i = 0; i < 40 && !(await group.evaluate((n) => n === document.activeElement)); i += 1) await page.keyboard.press('Tab');
    await page.keyboard.press('Space');
    await page.waitForURL('**transition=regressed');
    await page.getByText('2 cases: regressed').waitFor();
    await page.keyboard.press('j');
    assert.equal(await focused(page), 'res-008');
    await page.keyboard.press('Enter');
    await page.getByRole('dialog', { name: 'res-008' }).waitFor();
    await page.keyboard.press('j');
    await page.getByRole('dialog', { name: 'res-029' }).waitFor();
    await page.keyboard.press('Escape');
    await dialog(page).waitFor({ state: 'detached' });
    await page.waitForFunction(() => document.activeElement?.textContent?.trim() === 'res-008', null, { timeout: 2000 }).catch(() => {});
    assert.equal(await focused(page), 'res-008');
    for (const key of ['?', 'ControlOrMeta+k']) {
      await page.keyboard.press(key);
      await dialog(page).waitFor();
      await page.keyboard.press('Escape');
      await dialog(page).waitFor({ state: 'detached' });
      // The dialog gives the focus back just after it is gone.
      await page.waitForFunction(() => document.activeElement?.textContent?.trim() === 'res-008', null, { timeout: 2000 }).catch(() => {});
      assert.equal(await focused(page), 'res-008', `focus after ${key}`);
    }
  },
  async 'code lab: run, fix, submit, explain'(page) {
    await page.goto(`${base}/forge/lab/ex-center`);
    const editor = page.getByRole('textbox', { name: /^Code for/ });
    await editor.click();
    await page.keyboard.press('ControlOrMeta+Enter');
    await page.getByText('Some tests did not pass').waitFor();
    await page.keyboard.press('ControlOrMeta+a');
    await page.keyboard.insertText('import torch\n\ndef center_columns(x):\n    return x - x.mean(dim=0)\n');
    await page.keyboard.press('ControlOrMeta+Shift+Enter');
    await page.getByText('All tests passed').waitFor();
    await page.keyboard.press('Escape');
    await page.keyboard.press('Tab');
    assert.ok(!(await editor.evaluate((n) => n.contains(document.activeElement))), 'Escape then Tab leaves the editor');
    await page.getByRole('button', { name: 'Explain back' }).click();
    await page.getByRole('textbox', { name: 'Your explanation' }).fill('Average over rows.');
    await page.getByRole('button', { name: 'Check my explanation' }).click();
    await page.getByText('Not graded', { exact: true }).waitFor();
    await page.reload();
    await editor.getByText('mean(dim=0)').waitFor();
  },
  async 'code lab: stop, and assisted cycle'(page) {
    await page.goto(`${base}/forge/lab/ex-center`);
    await page.getByRole('button', { name: 'Run', exact: true }).click();
    await page.getByRole('button', { name: 'Stop' }).click();
    await page.getByText('You stopped this attempt').waitFor();
    await page.getByRole('button', { name: /^Show hint 1/ }).click();
    await page.getByText('This cycle counts as assisted').waitFor();
    await page.getByRole('button', { name: 'Start a new cycle' }).click();
    await page.getByText('No help used so far').waitFor();
  },
  async 'lens: import, lock, run, compare, report'(page) {
    await page.goto(`${base}/lens/datasets?import=tutorial`);
    await page.getByRole('button', { name: 'Check rows' }).click();
    await page.getByRole('button', { name: 'Import 5 cases' }).click();
    await page.getByRole('heading', { name: 'Five-case tutorial' }).waitFor();
    await page.getByRole('link', { name: 'Contracts' }).click();
    await page.getByRole('button', { name: 'New' }).click();
    await page.getByRole('heading', { name: 'New contract' }).waitFor();
    await page.getByLabel('Name', { exact: true }).fill('Tutorial rule');
    await page.getByLabel(/^What are you deciding/).fill('Is B safe?');
    await page.getByLabel(/^Matched cases needed/).fill('4');
    await page.getByLabel('The rule in words').fill('Block on any lost case.');
    await page.getByRole('button', { name: 'Save draft' }).click();
    await page.getByRole('heading', { name: 'Tutorial rule' }).waitFor();
    await page.getByRole('button', { name: 'Lock', exact: true }).click();
    await dialog(page).getByRole('button', { name: 'Lock' }).click();
    await page.getByRole('button', { name: 'Run with it' }).click();
    await page.getByLabel(/^Dataset/).selectOption({ label: 'Five-case tutorial, version 1' });
    await page.getByRole('button', { name: 'Start run' }).click();
    const row = page.getByRole('listitem').filter({ hasText: '5 of 5 cases' }).first();
    await row.getByRole('link', { name: 'Open comparison' }).click();
    for (const label of ['Regressed', 'Improved', 'Both passed', 'Both failed', 'Unmatched']) await page.getByRole('button', { name: `1 ${label}` }).waitFor();
    await page.getByText('Blocked').waitFor();
    await page.getByRole('link', { name: 'Reports' }).click();
    await page.getByRole('button', { name: 'Write report' }).click();
    await dialog(page).getByText('Gate: block.').waitFor();
  },
  async 'first day: diagnostic, then the roadmap'(page) {
    await page.addInitScript(() => localStorage.setItem('atlas.scenario', 'fresh'));
    await page.goto(`${base}/forge`);
    for (let i = 0; i < 4; i += 1) {
      const radio = page.getByRole('radio', { name: 'I do not know' });
      await page.getByText(`Question ${i + 1} of 4`).waitFor();
      if (await radio.count()) await radio.check(); else await page.getByRole('textbox').fill('They share a source.');
      await page.getByText('Unsure').click();
      await page.getByRole('button', { name: i < 3 ? 'Next question' : 'Finish' }).click();
    }
    await page.getByRole('button', { name: 'Open the roadmap' }).click();
    await page.getByRole('button', { name: /Autograd mechanics/ }).first().waitFor();
  },
  async 'work leaves Forge only through an approval'(page) {
    await page.goto(`${base}/forge/projects`);
    await page.getByRole('button', { name: 'Save as work' }).first().click();
    await page.getByLabel('Title').fill('Gradient step');
    await page.getByRole('button', { name: 'Save work' }).click();
    const item = page.getByRole('listitem').filter({ hasText: 'Gradient step' });
    await item.getByText('Private to Forge').waitFor();
    await item.getByRole('button', { name: 'Share' }).click();
    await page.getByRole('button', { name: 'Request approval' }).click();
    await item.getByRole('link', { name: /needs your approval/ }).click();
    await page.getByRole('button', { name: /Gradient step/ }).click();
    await page.getByRole('button', { name: 'Reject' }).click();
    await page.getByText('Rejected').first().waitFor();
  },
  async 'Helm first visit: one question at a time by keyboard, back loses nothing, then a first plan'(page) {
    const ten = new Date();
    ten.setHours(10, 0, 0, 0);
    await page.clock.setFixedTime(ten);
    await page.addInitScript(() => localStorage.setItem('atlas.scenario', 'fresh'));
    await page.goto(`${base}/helm/today`);
    const goal = page.getByLabel('Your goal');
    await goal.focus();
    await page.keyboard.type('Publish a small tool');
    await page.getByRole('button', { name: 'Next' }).press('Enter');
    await page.getByRole('button', { name: 'Skip this' }).press('Enter');
    await page.getByRole('button', { name: '2 h on weekdays' }).press('Enter');
    await page.getByRole('slider', { name: 'Friday' }).press('Home');
    await page.goBack();
    await page.goBack();
    assert.equal(await goal.inputValue(), 'Publish a small tool');
    await page.getByRole('button', { name: 'Next' }).press('Enter');
    await page.getByRole('button', { name: 'Skip this' }).press('Enter');
    assert.equal(await page.getByRole('slider', { name: 'Friday' }).getAttribute('aria-valuenow'), '0');
    await page.getByRole('button', { name: '2 h on weekdays' }).press('Enter');
    await page.getByRole('button', { name: 'Next' }).press('Enter');
    await page.getByRole('button', { name: 'Skip this' }).press('Enter');
    await page.getByLabel('The work').fill('Write the description');
    await page.getByLabel(/^Done when/).fill('One page');
    await page.getByRole('button', { name: 'Next' }).press('Enter');
    await page.getByRole('button', { name: 'Save and see my first plan' }).press('Enter');
    await page.getByRole('button', { name: 'Accept this plan' }).press('Enter');
    await page.getByRole('heading', { name: 'Rough order' }).waitFor();
    await page.goto(`${base}/`);
    await page.getByRole('heading', { name: 'What each agent is for' }).waitFor();
  },
  async 'Forge work becomes career evidence, then an application, then a request to Helm'(page) {
    const go = (name) => page.getByRole('navigation').getByRole('link', { name, exact: true }).first().click();
    await page.goto(`${base}/approvals`);
    await page.getByRole('button', { name: /Centre the columns/ }).first().click();
    await page.getByRole('button', { name: 'Approve', exact: true }).click();
    await page.getByText('Approved').first().waitFor();
    await go('Vector');
    await page.getByRole('heading', { name: 'LLM evaluation engineer' }).waitFor();
    const need = page.getByRole('row', { name: /Working knowledge of PyTorch/ });
    await need.getByText('Claimed').waitFor();
    await go('Profile');
    await page.getByRole('combobox', { name: /^Skill that Centre the columns/ }).selectOption({ label: 'PyTorch' });
    await page.getByRole('button', { name: 'Confirm as evidence' }).click();
    await page.getByRole('region', { name: 'Shared with you' }).waitFor({ state: 'detached' });
    await go('Opportunities');
    await page.getByText(/changed after this match was made/).waitFor();
    await page.getByRole('button', { name: 'Update the match' }).click();
    await need.getByText('Evidence').waitFor();
    await go('Pipeline');
    await page.locator('[data-card="app-1"]').focus();
    await page.keyboard.press('Shift+ArrowRight');
    await dialog(page).getByRole('button', { name: 'I applied' }).click();
    await page.getByText(/moved to Applied/).waitFor();
    await page.locator('[data-card="app-1"]').click();
    await dialog(page).getByLabel('Follow up on').fill('2027-01-15');
    await dialog(page).getByRole('button', { name: 'Save', exact: true }).click();
    await page.locator('[data-card="app-1"]').getByText('Follow up 15 Jan 2027').waitFor();
    await dialog(page).getByLabel('What should Helm do?').fill('Plan the follow-up');
    await dialog(page).getByRole('button', { name: 'Ask to share' }).click();
    await dialog(page).getByRole('button', { name: 'Review the request' }).click();
    await page.getByRole('button', { name: /Corvid Labs/ }).first().click();
    await page.getByRole('heading', { name: 'Exactly what will be sent' }).waitFor();
    await page.getByRole('button', { name: 'Approve', exact: true }).click();
    await page.getByText('Approved').first().waitFor();
  },
  async 'shared work becomes a checked post, and its numbers come back'(page) {
    await page.context().grantPermissions(['clipboard-read', 'clipboard-write']);
    const tab = (name) => page.getByRole('navigation').getByRole('link', { name, exact: true }).first().click();
    const copy = page.getByRole('button', { name: 'Copy text' });
    const post = page.getByRole('textbox', { name: 'Text' });
    await page.goto(`${base}/signal`);
    await page.getByRole('button', { name: 'Make it an idea' }).click();
    await page.getByRole('heading', { name: 'The last partial batch is noisy' }).waitFor();
    await page.getByRole('button', { name: 'Suggest a draft' }).click();
    await post.waitFor();
    await post.fill('The last batch had 5 rows, and its gradient was noisy.');
    await page.keyboard.press('ControlOrMeta+s');
    await page.getByRole('combobox', { name: 'May it be public?' }).selectOption({ label: 'May be public' });
    await page.getByRole('button', { name: 'I may use it publicly' }).click();
    await page.getByRole('button', { name: 'I may use it publicly' }).waitFor({ state: 'detached' });
    await page.getByRole('combobox', { name: 'How you know' }).selectOption({ label: 'The last partial batch is noisy' });
    await page.getByText('is not in the source').waitFor(); // the source says 3 rows
    await off(copy);
    await post.fill('The last batch had 3 rows, and its gradient was noisy.');
    await page.keyboard.press('ControlOrMeta+s');
    await page.getByText('is not in the source').waitFor({ state: 'detached' });
    await page.getByRole('button', { name: 'It is true, confirm' }).click();
    await page.getByText('Confirmed by you').waitFor();
    await page.getByRole('button', { name: 'Mark as ready' }).click();
    await page.getByText('Ready to copy').waitFor();
    await post.press('End');
    await page.keyboard.type(' I did not expect that.');
    await page.getByText('Changed, so it must be checked again').waitFor();
    await off(copy);
    await page.keyboard.press('ControlOrMeta+s');
    await page.getByText('Saved', { exact: true }).waitFor();
    await page.getByRole('button', { name: 'Mark as ready' }).click();
    await page.getByText('Ready to copy').waitFor();
    await page.waitForFunction(() => [...document.querySelectorAll('button')].some((b) => b.textContent === 'Copy text' && b.getAttribute('aria-disabled') !== 'true'));
    await copy.click();
    await page.getByText(/^Copied/).waitFor();
    assert.equal(await page.evaluate(() => navigator.clipboard.readText()), 'The last batch had 3 rows, and its gradient was noisy. I did not expect that.');
    await page.getByRole('button', { name: 'I posted it' }).click();
    await dialog(page).getByLabel('Address of the post').fill('https://x.com/example/status/4242');
    await dialog(page).getByRole('button', { name: 'Record it' }).click();
    await page.getByText('You recorded this as posted').waitFor();
    await tab('Analytics');
    await page.getByRole('button', { name: 'Import numbers' }).click();
    const today = new Intl.DateTimeFormat('sv-SE').format(new Date());
    await dialog(page).getByRole('textbox', { name: /^Rows/ }).fill(`url,date,impressions,likes,replies,reposts,clicks\nhttps://x.com/example/status/4242,${today},1000,20,5,5,10`);
    await dialog(page).getByRole('button', { name: 'Read the rows' }).click();
    await dialog(page).getByRole('button', { name: 'Save 1 row' }).click();
    await page.getByRole('row', { name: /^The last partial batch is noisy/ }).getByText('40 of 1,000').waitFor();
  },
  async 'a PDF becomes a review with quoted claims, and a locked plan gets a run'(page) {
    const button = (name) => page.getByRole('button', { name, exact: true });
    const inForm = (name) => dialog(page).getByRole('button', { name, exact: true });
    const gone = () => dialog(page).waitFor({ state: 'detached' });
    await page.goto(`${base}/prism/library?form=new`);
    await dialog(page).getByLabel('Title').fill('Small test sets');
    await inForm('Add paper').click();
    await page.getByRole('heading', { level: 1, name: 'Small test sets' }).waitFor();
    const add = async (text) => {
      await button('Add PDF').first().click();
      await dialog(page).locator('input[type=file]').setInputFiles({ name: 'paper.pdf', mimeType: 'application/pdf', buffer: Buffer.from(`%PDF-1.4\n${text}`) });
      await inForm('Add PDF').click();
      await gone();
    };
    await add('/Encrypt');
    await page.getByText('The PDF is encrypted', { exact: false }).waitFor();
    await add('🎉 We used 40 cases. Accuracy rose from 60% to 70%. <script>alert(1)</script>\nThe effect was gone with other seeds.');
    await page.getByText('The effect was gone with other seeds.').waitFor();
    // A number that is in no quote blocks the review until it is corrected.
    const quote = async (from, use) => { await page.getByRole('button', { name: new RegExp(`^Quote from: ${from}`) }).click(); await dialog(page).getByLabel(/^Use it as/).selectOption(use); };
    await quote('🎉 We used', 'claim');
    await dialog(page).getByRole('button', { name: /^Accuracy rose/ }).click();
    await dialog(page).getByLabel(/^Claim/).fill('Accuracy rose to 75%');
    await inForm('Save').click();
    await gone();
    await page.getByText('"Accuracy rose to 75%" has numbers missing from its evidence: 75%.').waitFor();
    await off(button('Make final'));
    await button('Edit claim: Accuracy rose to 75%').click();
    await dialog(page).getByLabel(/^Claim/).fill('Accuracy rose from 60% to 70%');
    await inForm('Save claim').click();
    await gone();
    await quote('The effect was gone', { label: 'For the claim: Accuracy rose from 60% to 70%' });
    await dialog(page).getByRole('combobox', { name: /^The quote/ }).selectOption('contradicts');
    await inForm('Save').click();
    await gone();
    await button('Inspect evidence').click();
    await page.locator('mark[data-active]', { hasText: 'Accuracy rose' }).waitFor();
    await button('All claims').click();
    await button('Make final').click();
    await page.getByRole('heading', { name: 'Final review' }).waitFor();
    await button('Share').click();
    await inForm('Ask for approval').click();
    await page.getByRole('link', { name: 'Review the request' }).click();
    await page.getByText('Accuracy rose from 60% to 70%', { exact: false }).first().waitFor();
    await page.goto(`${base}/prism/lab/exp-1`);
    await button('Run code in the sandbox').click();
    await inForm('Read before running').click();
    await inForm('Approve and run this code').click();
    await button('Decide the outcome').click();
    await dialog(page).getByLabel(/^Outcome/).selectOption('success');
    await inForm('Save outcome').click();
    await gone();
    await button('Write the finding').click();
    await dialog(page).getByLabel('Finding').fill('The gap is real for these cases.');
    await inForm('Finish experiment').click();
    await page.getByText('The gap is real for these cases.').waitFor();
    assert.equal(await button('Share').count(), 0);
  },
  async 'Foundry and Prism first visits: a brief by guided questions, then a first paper with its PDF'(page) {
    await page.addInitScript(() => localStorage.setItem('atlas.scenario', 'fresh'));
    await page.goto(`${base}/foundry/brief`);
    await page.getByRole('heading', { level: 1, name: 'What should somebody be able to do?' }).waitFor();
    await off(page.getByRole('button', { name: /^Next/ }));
    await page.getByRole('button', { name: 'I find any recipe I saved in ten seconds' }).click();
    await page.getByRole('button', { name: /^Next/ }).click();
    await page.getByRole('heading', { level: 1, name: 'What goes wrong today?' }).waitFor();
    await page.reload(); // an answer is kept until it is saved
    await page.getByText('I find any recipe I saved in ten seconds').first().waitFor();
    for (let i = 0; i < 4; i += 1) await page.getByRole('button', { name: 'Skip this' }).click();
    await page.getByRole('textbox', { name: 'Name' }).fill('Recipe box');
    await page.getByRole('button', { name: 'Save and open the brief' }).click();
    await page.getByRole('heading', { level: 1, name: 'I find any recipe I saved in ten seconds' }).waitFor();
    await page.getByRole('link', { name: 'Prism' }).first().click();
    await page.getByRole('heading', { level: 1, name: 'Read a paper, and keep what it really says' }).waitFor();
    await page.getByLabel('PDF', { exact: true }).setInputFiles({ name: 'walks_at-work.pdf', mimeType: 'application/pdf', buffer: Buffer.from('%PDF-1.4\nPeople who walked found more mistakes.') });
    await page.getByRole('button', { name: 'Add and read it' }).click();
    await page.getByRole('heading', { level: 1, name: 'walks at work' }).waitFor();
    await page.getByText('People who walked found more mistakes.').waitFor();
  },
  async 'shared research becomes a decision, a trial and a request to Foundry'(page) {
    const button = (name) => page.getByRole('button', { name, exact: true });
    const fill = async (pairs, box = dialog(page)) => { for (const [name, text] of pairs) await box.getByRole('textbox', { name, exact: true }).fill(text); };
    const saved = () => dialog(page).waitFor({ state: 'detached' });
    const question = 'Should I build a marker for changed facts?';
    await page.goto(`${base}/radar/decisions`);
    await page.getByRole('heading', { level: 1 }).waitFor();
    await page.keyboard.press('n');
    await fill([['Question', question], [/^What you expect/, 'Marking saves half an hour a week.']]);
    await button('Open the decision').click();
    await page.getByRole('heading', { level: 1, name: question }).waitFor();
    await button(/^Use as evidence: Paper review/).click();
    await dialog(page).getByRole('button', { name: 'Add evidence', exact: true }).click();
    await saved();
    await page.getByText(/^Locked on/).waitFor();
    // Two alternatives, one saved page, and its words marked with the keyboard.
    await page.getByRole('link', { name: 'Alternatives' }).click();
    for (const name of ['Clearline', 'Redraft Studio']) { await button('Add an alternative').click(); await fill([['Name', name]]); await dialog(page).getByRole('button', { name: 'Add', exact: true }).click(); await saved(); }
    await button('Add an alternative').click(); await fill([['Name', 'clearline']]); await dialog(page).getByRole('button', { name: 'Add', exact: true }).click();
    await page.getByText('Another alternative already has this name').waitFor(); await page.keyboard.press('Escape');
    await button('Save a page').click();
    await dialog(page).getByRole('combobox', { name: 'Alternative' }).selectOption({ label: 'Clearline' });
    await fill([['Text of the page', 'Numbers that changed are marked. It runs in the cloud.'], ['Plan', 'Personal'], ['Amount', '96']]);
    await dialog(page).getByRole('combobox', { name: 'Period' }).selectOption('year');
    await dialog(page).getByRole('button', { name: 'Save the page' }).click();
    await dialog(page).getByRole('textbox', { name: /^Task/ }).fill('Mark changed facts');
    await off(button('Save the cell'));
    const words = dialog(page).getByRole('textbox', { name: /^Mark the words/ });
    await words.focus(); await page.keyboard.press('ControlOrMeta+Home'); for (let i = 0; i < 32; i += 1) await page.keyboard.press('Shift+ArrowRight');
    await dialog(page).locator('mark', { hasText: 'Numbers that changed are marked.' }).waitFor();
    await button('Save the cell').click(); await saved();
    await page.getByText('USD 96 a year, that is 8.00 a month when paid yearly').waitFor();
    await button('Save a page').click();
    await dialog(page).getByRole('combobox', { name: 'Alternative' }).selectOption({ label: 'Redraft Studio' });
    await page.getByRole('checkbox', { name: 'I could not read the page' }).check(); await fill([[/^Why not/, 'It asked for a sign-in.']]);
    await button('Save the failed check').click(); await saved();
    await button('Redraft Studio, Mark changed facts: Could not be checked').waitFor();
    await button(/^Clearline, Mark changed facts: Says it does/).click();
    await dialog(page).locator('mark', { hasText: 'Numbers that changed are marked.' }).waitFor(); await page.keyboard.press('Escape');
    // Three copies and one separate report: four records, two origins.
    await page.getByRole('link', { name: 'Feedback' }).click();
    await button('Import feedback').click();
    await page.getByRole('radio', { name: 'CSV' }).check();
    await fill([[/^Rows/, ['text,source,url,date,kind', ...['Forum', 'List', 'News'].map((s) => `A date was wrong.,${s},https://forum.example/t/5,2026-12-01,complaint`), 'A name was wrong. Write to sam@example.com,Interview,,2026-12-02,usage'].join('\n')]]);
    await button('Show the list').click();
    await page.getByText('4 records read. 1 personal detail hidden.').waitFor();
    await button('Import 4 records').click(); await saved();
    await page.getByRole('heading', { level: 1, name: '4 records from 2 origins' }).waitFor();
    // The memo, then a trial whose rules are locked by its start.
    await page.getByRole('link', { name: 'Decisions' }).click();
    await button('Memo').click();
    await fill([['Strongest support', 'Marked changes were found twice as often.'], ['Strongest objection', 'Clearline says that it marks them.'], ['What decides it', 'I have not tried Clearline.'], ['Wrong if', 'Clearline misses a change.']]);
    await button('Save the memo').click(); await saved();
    await page.getByRole('article', { name: 'Memo 1' }).getByText('4 records from 2 origins').waitFor();
    await page.getByRole('link', { name: 'Trials' }).click();
    await button('Write the first trial').click();
    const claim = 'Clearline marks every changed number';
    await fill([['What you want to know', claim]]); await button('Save the trial').click(); await saved();
    await off(button(`Start: ${claim}`));
    await button(`Edit: ${claim}`).click();
    await fill([[/^What one try is/, 'One passage'], ['Most hours', '2'], ['It holds if', '10 of 10 are marked'], ['Stop if', 'Two are missed'], ['Then you will', 'Use Clearline'], ['Otherwise you will', 'Build the marker'], [/^What you expect/, 'It misses one']]);
    await button('Save the trial').click(); await saved();
    await button(`Start: ${claim}`).click();
    await button(`Close with a result: ${claim}`).click();
    await fill([['What happened', 'It missed three of ten.'], [/^What you decide now/, 'Build the marker.']]); await page.getByRole('radio', { name: 'The stop rule was met' }).check();
    await button('Close the trial').click(); await saved();
    await page.getByRole('article', { name: claim }).getByText('It misses one').waitFor();
    // Decided, then shared. Nothing leaves without an approval.
    await page.getByRole('link', { name: 'Decisions' }).click();
    await button('Decide').click(); await page.getByRole('radio', { name: 'Build it' }).check(); await dialog(page).getByRole('button', { name: 'Decide' }).click(); await saved();
    await page.getByRole('heading', { name: 'Build it', exact: true }).waitFor();
    await button('Share memo 1').click(); await button('Ask for approval').click();
    await page.getByRole('link', { name: 'Review the request' }).click();
    await page.getByText('Share "Decision memo 1" with FOUNDRY').first().waitFor();
  },
  async 'assistant: closed after each answer and opened again, no question is lost'(page) {
    const button = (name) => page.getByRole('button', { name });
    await page.goto(`${base}/signal`);
    for (let i = 0; i < 8; i += 1) {
      await button('Assistant').click();
      const box = page.getByRole('textbox', { name: /^Message to/ });
      await box.fill(`Question ${i}`);
      await page.keyboard.press('Enter');
      await button('Stop').waitFor();
      await button('Send').waitFor();
      assert.equal(await box.inputValue(), '', `question ${i} was not sent`);
      await button('Assistant').click();
    }
  },
  async 'loom: a failed run becomes a proposal, a version in use, and goes back'(page) {
    const button = (name) => page.getByRole('button', { name });
    const tab = (name) => page.getByRole('link', { name, exact: true }).click();
    const ask = async (text) => { await button('Assistant').click(); const box = page.getByRole('textbox', { name: /^Message to/ }); await box.fill(text); await page.keyboard.press('Enter'); await button('Stop').waitFor(); await button('Send').waitFor(); /* the answer has ended */ await button('Assistant').click(); };
    await page.goto(`${base}/loom/traces?agent=signal&status=failed`);
    await button(/^Model call .*starts at 800/).click();
    await page.getByText(/Without this, the run takes at most 8.3 s less/).waitFor();
    await page.getByRole('textbox', { name: 'Note' }).fill('It asked for a tool that does not exist');
    await button('Save the label').click();
    await button('Remove it').waitFor();
    await page.getByRole('link', { name: 'Propose a change' }).click();
    await dialog(page).getByRole('textbox', { name: 'What goes wrong' }).fill('It invents a tool');
    await dialog(page).getByRole('textbox', { name: 'What should happen then' }).fill('Ten of ten questions are answered');
    await dialog(page).getByRole('button', { name: 'Save the proposal' }).click();
    await page.getByRole('heading', { level: 1, name: 'It invents a tool' }).waitFor();
    await button('Make a draft for it').click();
    await page.getByRole('link', { name: 'Version 4' }).click();
    await button('Edit the draft').click();
    const prompt = page.getByRole('textbox', { name: /^Prompt/ });
    await prompt.fill(`${await prompt.inputValue()}\nUse only the tools in your list.`);
    await page.getByRole('textbox', { name: /^Note for yourself/ }).fill('No invented tools');
    await button('Save the draft').click();
    await page.getByText('Use only the tools in your list.').first().waitFor();
    await button('Link an evaluation').click();
    await dialog(page).getByRole('button', { name: 'Your own report' }).click();
    await dialog(page).getByRole('combobox', { name: 'Report' }).selectOption('art-1');
    await dialog(page).getByRole('radio', { name: /^Passed/ }).check();
    await dialog(page).getByRole('button', { name: 'Link my report' }).click();
    await page.getByText('your own report', { exact: true }).waitFor();
    await button('Ask to use it').click();
    await dialog(page).getByRole('button', { name: 'Make the request' }).click();
    await page.waitForURL(/\/approvals\?id=/);
    await page.getByRole('heading', { level: 1, name: 'Promote SIGNAL version 4' }).waitFor();
    await page.getByText(/^Your own report, /).waitFor();
    await button('Approve').click();
    await page.getByText('Approved', { exact: true }).first().waitFor();
    await page.getByRole('link', { name: 'Signal', exact: true }).click();
    await ask('What is open?');
    await page.getByRole('link', { name: 'Loom', exact: true }).click();
    await tab('Traces');
    await page.getByRole('link', { name: 'version 4' }).waitFor(); // the newest run
    await page.getByRole('navigation', { name: 'Runs' }).getByText('Failed').click();
    await page.getByRole('link', { name: 'version 2' }).waitFor(); // the old run keeps its version
    await tab('Releases');
    await button('Go back to an earlier version').click();
    await dialog(page).getByText('The earlier prompt. Changes the chat only.').waitFor();
    await dialog(page).getByRole('combobox', { name: 'Version' }).selectOption({ label: 'Version 2' });
    await dialog(page).getByRole('textbox', { name: 'Reason' }).fill('The answers became too short');
    await dialog(page).getByRole('button', { name: 'Use the earlier version' }).click();
    await page.getByRole('heading', { level: 1, name: 'Version 2 is in use' }).waitFor();
    await page.getByRole('link', { name: 'Signal', exact: true }).click();
    await ask('And now?');
    await page.getByRole('link', { name: 'Loom', exact: true }).click();
    await tab('Traces');
    await page.getByRole('link', { name: 'version 2' }).waitFor();
  },
  async 'loom: keyboard only'(page) {
    const reach = async (name) => { for (let i = 0; i < 60; i += 1) { if (name.test((await focused(page)) ?? '')) return; await page.keyboard.press('Tab'); } assert.fail(`the keyboard does not reach ${name}`); };
    await page.goto(`${base}/loom/workflow/wfl-1?agent=signal`);
    const node = page.getByRole('button', { name: /^Write the draft/ });
    await node.waitFor();
    await reach(/^Write the draftModel/);
    const left = await node.evaluate((n) => n.style.left);
    await page.keyboard.press('ArrowRight');
    assert.notEqual(await node.evaluate((n) => n.style.left), left);
    await page.keyboard.press('Enter');
    await page.getByRole('heading', { level: 2, name: 'Write the draft' }).waitFor();
    await page.keyboard.press('Escape');
    await page.keyboard.press('l');
    await page.getByText('Model, then Check numbers and claims').waitFor();
    await page.keyboard.press(']');
    await page.waitForURL('**/loom/traces**');
    await page.getByRole('heading', { level: 1, name: 'Chat answer' }).waitFor();
    await page.keyboard.press('j');
    await page.waitForURL('**/loom/traces/run-s2**');
    await page.keyboard.press(']');
    await page.waitForURL('**/loom/versions**');
    await page.getByRole('heading', { level: 1, name: 'Version 3' }).waitFor();
    await page.keyboard.press('e');
    await page.getByRole('heading', { level: 1, name: 'Edit version 3' }).waitFor();
    await reach(/^Close$/);
    await page.keyboard.press('Enter');
    await page.getByRole('heading', { level: 1, name: 'Version 3' }).waitFor();
  },
  async 'studio: drag a post, suggestion and undo by keyboard'(page) {
    await page.goto(`${base}/signal/studio/drf-s1`);
    const posts = () => page.locator('.sg-write textarea').evaluateAll((all) => all.map((t) => t.value.slice(0, 7)));
    await page.getByRole('button', { name: /^Move post 1 of 3/ }).dragTo(page.getByRole('textbox', { name: 'Post 3' }));
    await page.getByText('Saved', { exact: true }).waitFor();
    assert.deepEqual(await posts(), ['Then I ', 'So the ', 'Version']);
    const second = page.getByRole('textbox', { name: 'Post 2' });
    await second.click({ position: { x: 20, y: 12 } });
    for (let i = 0; i < 3; i += 1) await page.keyboard.press('Tab'); // the three changes follow the text
    assert.equal(await focused(page), 'Shorten');
    await page.keyboard.press('Enter');
    await page.getByRole('button', { name: /^Accept/ }).waitFor();
    await page.keyboard.press('a');
    await page.getByText('Suggestion accepted.').waitFor();
    assert.match(await second.inputValue(), /^The rule is simple\./);
    assert.equal(await page.evaluate(() => document.activeElement?.getAttribute('aria-label')), 'Post 2');
    await page.keyboard.press('ControlOrMeta+z');
    await page.getByText('Suggestion accepted.').waitFor({ state: 'detached' });
    assert.match(await second.inputValue(), /^So the rule is now simple\./);
  },
  async 'assistant: stream, stop'(page) {
    await page.goto(`${base}/forge/review`);
    await page.getByRole('button', { name: 'Assistant' }).click();
    const box = page.getByRole('textbox', { name: 'Message to Forge' });
    await box.fill('One');
    await page.keyboard.press('Enter');
    await page.getByText('with its sources.').waitFor();
    await page.getByRole('button', { name: 'Send' }).waitFor(); // the first run has ended, so the composer accepts another
    await box.fill('Two');
    await page.keyboard.press('Enter');
    await page.getByRole('button', { name: 'Stop' }).click();
    await page.getByText('Stopped.').waitFor();
  },
};
let failed = 0;
await Promise.all(Object.entries(flows).filter(([name]) => name.includes(process.argv[2] ?? '')).map(async ([name, run]) => {
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  const page = await context.newPage();
  page.setDefaultTimeout(12_000);
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  try { await run(page); assert.deepEqual(errors, []); console.log(`ok    ${name}`); } catch (e) { failed += 1; console.log(`FAIL  ${name}\n      ${String(e.message).split('\n').slice(0, 6).join('\n      ')}`); }
  await context.close();
}));
await browser.close();
await server.close();
process.exitCode = failed ? 1 : 0;
