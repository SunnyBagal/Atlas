// What the live parts share. R is the work folder of stack.sh.
import { createRequire } from 'node:module'; import { readFileSync } from 'node:fs';
const { chromium } = createRequire('/Users/sunny/atlas/apps/web/')('playwright');
export const R = process.env.R, base = 'http://127.0.0.1:5502', token = readFileSync(R + '/data/token', 'utf8').trim();
export const api = async (method, path, body) => { const r = await fetch('http://127.0.0.1:8502/api' + path, { method, headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json', 'Idempotency-Key': crypto.randomUUID() }, body: body && JSON.stringify(body) }); const x = await r.text(); if (!r.ok) throw new Error(`${r.status} ${method} ${path} ${x.slice(0, 300)}`); return x && JSON.parse(x); };
export const until = async (read, ok, s = 30) => { for (let i = 0; i < s * 2; i += 1) { const x = await read(); if (ok(x)) return x; await new Promise((r) => setTimeout(r, 500)); } throw new Error('waited too long'); };
export async function open() {
  const browser = await chromium.launch({ channel: 'chrome' }); const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 }, colorScheme: 'dark' }); const page = await ctx.newPage(); page.setDefaultTimeout(20000);
  const problems = []; const note = (x) => { problems.push(x); console.log('   ' + x); };
  page.on('pageerror', (e) => note('PAGE ERROR ' + e.message)); page.on('response', async (r) => { if (r.status() >= 400) note(`HTTP ${r.status()} ${r.request().method()} ${new URL(r.url()).pathname} ${(await r.text().catch(() => '')).slice(0, 260)} << ${(r.request().postData() ?? '').slice(0, 200)}`); });
  await page.goto(`${base}/?token=${token}`); await page.waitForFunction(() => !location.search.includes('token') && document.querySelector('main h1, main h2'));
  return { browser, page, problems };
}
