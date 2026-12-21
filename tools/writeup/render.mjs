/* global document */
// Renders every board in tools/writeup/boards to docs/images/writeup at twice the CSS size.
// usage: node tools/writeup/render.mjs [name-filter]
import { chromium } from '@playwright/test';
import { readdirSync, readFileSync, mkdirSync, writeFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const kit = dirname(fileURLToPath(import.meta.url));
const boards = join(kit, 'boards');
const out = join(kit, '..', '..', 'docs', 'images', 'writeup');
const filter = process.argv[2] ?? '';
const files = readdirSync(boards).filter((f) => f.endsWith('.html') && f.includes(filter)).sort();
if (files.length === 0) throw new Error('no boards matched');

const inputs = files.map((f) => {
  const html = readFileSync(join(boards, f), 'utf8');
  const size = /name="size" content="(\d+)x(\d+)"/.exec(html);
  if (!size || !Number(size[1]) || !Number(size[2])) throw new Error(`Missing board size in ${f}.`);
  return { f, w: Number(size[1]), h: Number(size[2]) };
});

async function render(browser, { f, w, h }) {
  const page = await browser.newPage({ viewport: { width: w, height: h }, deviceScaleFactor: 2 });
  const broken = [];
  page.on('requestfailed', (r) => broken.push(r.url()));
  await page.goto(pathToFileURL(join(boards, f)).href, { waitUntil: 'load' });
  await page.evaluate(async () => { await document.fonts.ready; });
  const missing = await page.evaluate(() => [...document.images].filter((i) => !i.complete || i.naturalWidth === 0).map((i) => i.src));
  const fonts = await page.evaluate(() => [...document.fonts].filter((x) => x.status === 'loaded').map((x) => x.family));
  const needsDisplay = await page.evaluate(() => !!document.querySelector('h1, .box b, .big'));
  const ok = broken.length === 0 && missing.length === 0 && fonts.includes('Geist Mono') && (!needsDisplay || fonts.includes('Archivo'));
  console.log(`${ok ? 'ok  ' : 'FAIL'} ${f} ${w * 2}x${h * 2} fonts=${fonts.join('|')} missing=${missing.length} failed=${broken.length}`);
  if (!ok) throw new Error(`Could not load all inputs for ${f}.`);
  const png = await page.screenshot({ clip: { x: 0, y: 0, width: w, height: h } });
  await page.close();
  return png;
}

// Hold the images until every board has its fonts and pictures.
const images = new Map();
const browser = await chromium.launch();
try {
  for (const input of inputs) {
    images.set(input.f.replace(/\.html$/, '.png'), await render(browser, input));
  }
} finally {
  await browser.close();
}
mkdirSync(out, { recursive: true });
for (const [name, png] of images) writeFileSync(join(out, name), png);
