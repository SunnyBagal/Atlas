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
    await page.getByRole('heading', { name: 'Next', exact: true }).waitFor();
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
