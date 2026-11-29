// tests/contact-sheet.mjs — combine screenshots of one width into a single review image
import { createRequire } from 'node:module';
import fs from 'node:fs';
import path from 'node:path';
const { chromium } = createRequire(import.meta.url)('playwright');
const dir = path.join(path.dirname(new URL(import.meta.url).pathname), 'output', 'shots');
const width = process.argv[2] || '320';
const filter = process.argv[3] ? new RegExp(process.argv[3]) : null;
const files = fs.readdirSync(dir).filter((f) => f.endsWith(`-${width}.png`) && (!filter || filter.test(f))).sort();
const cols = Number(process.argv[4] || (Number(width) < 500 ? 6 : 3));
const html = `<body style="margin:0;background:#222;font:12px sans-serif;color:#fff"><div style="display:grid;grid-template-columns:repeat(${cols},1fr);gap:6px;padding:6px">${files.map((f) => `<div><div>${f}</div><img style="width:100%;border:1px solid #555" src="data:image/png;base64,${fs.readFileSync(path.join(dir, f)).toString('base64')}"></div>`).join('')}</div></body>`;
const b = await chromium.launch(); const p = await b.newPage({ viewport: { width: 1800, height: 900 } });
await p.setContent(html); await p.waitForTimeout(300);
const out = path.join(dir, '..', `sheet-${width}${process.argv[3] ? '-' + process.argv[3].replace(/\W/g, '') : ''}.png`);
await p.screenshot({ path: out, fullPage: true }); await b.close(); console.log(out, files.length);
