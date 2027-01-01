// "Review the request" opens exactly the new request, also when others wait.
import fs from 'node:fs'; import { createRequire } from 'node:module';
const { chromium } = createRequire('/Users/sunny/atlas/apps/web/package.json')('playwright'); const R = process.env.R, ids = JSON.parse(fs.readFileSync(R + '/ids.json'));
const b = await chromium.launch({ channel: 'chrome' }), p = await b.newPage({ viewport: { width: 1440, height: 900 } });
await p.goto('http://127.0.0.1:5403/?token=' + fs.readFileSync(R + '/data/token', 'utf8').trim()); await p.locator('main h1, main h2').first().waitFor();
await p.goto('http://127.0.0.1:5403/prism/library/' + ids.one + '?view=review');
for (const note of ['first request', 'second request']) { await p.getByRole('button', { name: 'Share', exact: true }).click(); const d = p.getByRole('dialog'); await d.getByRole('textbox').last().fill(note); const answer = p.waitForResponse((r) => r.url().endsWith('/share')); await d.getByRole('button', { name: 'Ask for approval' }).click(); const a = await (await answer).json(); await d.getByRole('link', { name: 'Review the request' }).click(); await p.waitForURL((u) => u.searchParams.get('id') === a.approval_id); await p.waitForTimeout(1200); console.log(note, 'url ok', (await p.locator('main').innerText()).includes(note) ? 'note shown' : 'note not in page'); await p.screenshot({ path: `${R}/live/link-${note.split(' ')[0]}.png` }); await p.goto('http://127.0.0.1:5403/prism/library/' + ids.one + '?view=review'); }
await b.close();
