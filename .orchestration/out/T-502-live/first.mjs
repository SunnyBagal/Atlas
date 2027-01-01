// First visits on the empty live data, for an agent that the chain does not use.
import { open, base, R } from './lib.mjs';
const { browser, page, problems } = await open();
for (const [n, p] of Object.entries({ registry: '/loom/registry?agent=vector', workflow: '/loom/workflow?agent=vector', traces: '/loom/traces?agent=vector', versions: '/loom/versions?agent=vector', experiments: '/loom/experiments?agent=vector', releases: '/loom/releases?agent=vector' })) { await page.goto(base + p); await page.locator('main h1').first().waitFor(); await page.waitForFunction(() => !document.querySelector('.skeleton')); await page.waitForTimeout(300); console.log('ok  ', n, JSON.stringify(await page.locator('main h1').first().innerText())); await page.screenshot({ path: `${R}/shots/first-${n}.png` }); }
console.log(problems.length ? 'PROBLEMS ' + problems.length : 'no problems'); await browser.close();
