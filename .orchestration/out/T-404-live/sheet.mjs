import { createRequire } from 'node:module';
import fs from 'node:fs';
const require = createRequire('/Users/sunny/atlas/apps/web/package.json');
const { chromium } = require('playwright');
const [, , dir, out, cols, w, ...names] = process.argv;
const b = await chromium.launch({ channel: 'chrome' });
const p = await b.newPage({ viewport: { width: cols * w + 10 * cols, height: 100 } });
await p.setContent(`<body style="margin:0;background:#a0f;display:grid;gap:8px;grid-template-columns:repeat(${cols},${w}px)">${names.map((n) => `<img style="width:100%" src="data:image/png;base64,${fs.readFileSync(`${dir}/${n}.png`).toString('base64')}">`).join('')}`);
await p.screenshot({ path: out, fullPage: true }); await b.close();
