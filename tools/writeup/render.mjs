/* global document */
// Renders every board in tools/writeup/boards to docs/images/writeup at twice the CSS size.
// usage: node tools/writeup/render.mjs [name-filter]
import { chromium } from '@playwright/test';
import { readdirSync, readFileSync, mkdirSync, rmSync, existsSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const kit = dirname(fileURLToPath(import.meta.url));
const boards = join(kit, 'boards');
const out = join(kit, '..', '..', 'docs', 'images', 'writeup');
mkdirSync(out, { recursive: true });
const filter = process.argv[2] ?? '';
const files = readdirSync(boards).filter((f) => f.endsWith('.html') && f.includes(filter)).sort();
if (files.length === 0) throw new Error('no boards matched');

const browser = await chromium.launch();
let failed = 0;
for (const f of files) {
  const html = readFileSync(join(boards, f), 'utf8');
  const [w, h] = /name="size" content="(\d+)x(\d+)"/.exec(html).slice(1).map(Number);
  const page = await browser.newPage({ viewport: { width: w, height: h }, deviceScaleFactor: 2 });
  const broken = [];
  page.on('requestfailed', (r) => broken.push(r.url()));
  await page.goto(pathToFileURL(join(boards, f)).href, { waitUntil: 'load' });
  await page.evaluate(async () => { await document.fonts.ready; });
  const missing = await page.evaluate(() => [...document.images].filter((i) => !i.complete || i.naturalWidth === 0).map((i) => i.src));
  const fonts = await page.evaluate(() => [...document.fonts].filter((x) => x.status === 'loaded').map((x) => x.family));
  const target = join(out, f.replace('.html', '.png'));
  if (existsSync(target)) rmSync(target);
  await page.screenshot({ path: target, clip: { x: 0, y: 0, width: w, height: h } });
  const needsDisplay = await page.evaluate(() => !!document.querySelector('h1, .box b, .big'));
  const ok = broken.length === 0 && missing.length === 0 && fonts.includes('Geist Mono') && (!needsDisplay || fonts.includes('Archivo'));
  if (!ok) failed++;
  console.log(`${ok ? 'ok  ' : 'FAIL'} ${f} ${w * 2}x${h * 2} fonts=${fonts.join('|')} missing=${missing.length} failed=${broken.length}`);
  await page.close();
}
await browser.close();
if (failed) { console.error(`${failed} board(s) failed`); process.exit(1); }
