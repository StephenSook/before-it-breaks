// Draws web/preview.png, the picture that a chat or a social site shows for a link to us: 1200 by 630.
//
//   node web/build.mjs
//   node --experimental-strip-types web/preview.ts
//
// It is our own page in small: our style sheet, our two typefaces and the recorded receipt. The built checker reads
// the receipt with the published keys, and the totals and the day in the picture are what it gives back. Nobody
// types them. A receipt that does not read SAME ANSWER stops the script. Run it again when the recorded receipt or
// the look of the page changes, look at the picture, and commit it.
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { chromium } from '@playwright/test';
import { SHOWCASE, unsignedCaption } from './recorded.ts';
import { approximate, checker, countedNote, longDay, type Field } from './verify.ts';

const dist = new URL('./dist/', import.meta.url);
const built = (file: string) => readFileSync(new URL(file, dist));
const { instance } = await WebAssembly.instantiate(built('check.wasm'));
const record = checker(instance, JSON.parse(built('keys.json').toString()))(SHOWCASE, false);
const { shown, madeAt } = record;
if (record.word !== 'SAME ANSWER' || !shown || madeAt === undefined) throw Error('The recorded receipt reads ' + record.word);

const safe = (text: string) => text.replace(/[&<>"]/g, sign => '&#' + sign.charCodeAt(0) + ';');
const names: Record<Field, string> = { old: 'App today', new: 'Repaired', counted: 'Counted one by one' };
const picture = (name: string, value: string, more = '', line = '') => `
  <figure${more}>
    <figcaption>${safe(name)}</figcaption>
    <div class="frame field"><div class="squares"></div></div>
    <strong class="num">${safe(value)}</strong>
    <span>${safe(line)}</span>
  </figure>`;
// Use the same signed counts and notes as the home page.
const count = (field: Field) => picture(
  names[field], shown[field]?.toLocaleString('en-US') ?? 'No count',
  shown[field] === null ? '' : ' class="full"',
  field === 'new' ? approximate(record) : field === 'counted' ? countedNote(record) : '',
);

// The sizes are in pixels, because this page is only ever drawn at one size. Colours and typefaces are the site's own.
const page = `<!doctype html>
<html lang="en">
<meta charset="utf-8">
<link rel="stylesheet" href="${pathToFileURL(fileURLToPath(new URL('style.css', dist))).href}">
<style>
  html, body { width: 1200px; height: 630px; max-width: none; margin: 0; padding: 0; overflow: hidden; }
  main { box-sizing: border-box; display: grid; grid-template-rows: auto auto 1fr auto; gap: 18px; height: 630px; padding: 40px 56px 36px; }
  .mast { margin: 0; }
  .ask { font-size: 76px; }
  .counts { grid-template-columns: repeat(4, minmax(0, 1fr)); gap: 24px; align-self: end; }
  .counts figure { gap: 6px; }
  .counts figcaption { font-size: 17px; }
  /* The order of the home page on a wide screen: the name, the number, its picture, then the line of that count. */
  .counts span { order: 0; grid-column: 1 / -1; min-height: 44px; color: var(--ink-quiet); font-size: 15px; line-height: 22px; }
  .wrong span { color: inherit; }
  .squares { --filled: 0%; height: 84px; }
  .full .squares { --filled: 100%; }
  .counts .num { display: flex; align-items: flex-end; height: 64px; font-size: 64px; line-height: 1; white-space: nowrap; }
  .unsigned .num { font-size: 42px; word-spacing: var(--word-gap); text-transform: uppercase; }
  .unsigned .field { border-style: dashed; }
  .end { display: flex; align-items: flex-end; justify-content: space-between; }
  .mark { display: flex; align-items: center; gap: .28em; font-size: 78px; line-height: 1; }
  .mark::after { content: ''; height: var(--bars-height); width: var(--bars-width); border-block: var(--bar) solid; }
  .when { color: var(--ink-quiet); font-size: 17px; text-align: right; }
  .when b { color: var(--ink); font-weight: var(--weight-text); }
</style>
<main>
  <header class="mast">
    <svg class="stamp" viewBox="0 0 24 20"><path d="M0 0H15L12 8H0ZM0 12H10L7 20H0ZM19 0H24V8H16ZM14 12H24V20H11Z" /></svg>
    <p class="status">before it breaks</p>
  </header>
  <h1 class="ask">Will your Jira app still give the right answer?</h1>
  <div class="counts">${count('old')}${picture('New address, no repair', 'No total', ' class="unsigned wrong"', unsignedCaption(shown.old))}${count('new')}${count('counted')}
  </div>
  <div class="end">
    <p class="mark">${safe(record.word)}</p>
    <p class="when">Recorded <b>${safe(longDay(madeAt))}</b><br>on a real Jira Cloud site</p>
  </div>
</main>
</html>`;

const folder = mkdtempSync(join(tmpdir(), 'bib-preview-'));
const browser = await chromium.launch();
try {
  writeFileSync(join(folder, 'preview.html'), page);
  const tab = await browser.newPage({ viewport: { width: 1200, height: 630 }, deviceScaleFactor: 1, reducedMotion: 'reduce' });
  await tab.goto(pathToFileURL(join(folder, 'preview.html')).href);
  await tab.evaluate(async () => {
    await Promise.all([document.fonts.load('800 1em Archivo'), document.fonts.load('450 1em "Geist Mono"')]);
    if (!document.fonts.check('800 1em Archivo') || !document.fonts.check('450 1em "Geist Mono"')) throw Error('Our typefaces did not load');
  });
  const file = fileURLToPath(new URL('./preview.png', import.meta.url));
  await tab.screenshot({ path: file, type: 'png' });
  console.log('preview.png', readFileSync(file).length, 'bytes', record.word, JSON.stringify(shown), longDay(madeAt));
} finally {
  await browser.close();
  rmSync(folder, { recursive: true, force: true });
}
