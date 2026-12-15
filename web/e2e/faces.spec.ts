import type { Page } from '@playwright/test';
import { test, expect, read } from '../tests/site.ts';

// The home page waits for our typefaces before it is drawn, and its own tests show that beside the way in.
// The receipt page, the privacy page and the terms page wait the same way. They have no way in.

/** Is the page drawn, and are our typefaces here? */
const pageOf = (page: Page) =>
  page.evaluate(() => {
    const main = document.querySelector('main');
    return {
      waits: document.documentElement.dataset.fonts === 'wait',
      drawn: main !== null && getComputedStyle(main).visibility === 'visible',
      faces: document.fonts.check('800 1em Archivo') && document.fonts.check('450 1em "Geist Mono"'),
    };
  });
const faces = ['archivo-62-800.woff2', 'geist-mono-var.woff2'];

/** Count how far a new layout moved things that are in sight. Chromium measures this. Other browsers do not. */
async function countMoves(page: Page) {
  await page.addInitScript(() => {
    let moved = 0;
    Object.assign(window, { moved: () => moved });
    if (!PerformanceObserver.supportedEntryTypes.includes('layout-shift')) return;
    new PerformanceObserver(list => {
      for (const entry of list.getEntries()) moved += (entry as PerformanceEntry & { value: number }).value;
    }).observe({ type: 'layout-shift', buffered: true });
  });
}
const movedOf = (page: Page) => page.evaluate(() => (window as unknown as { moved: () => number }).moved());

/**
 * The style sheet as a machine reads it that has none of the system faces we size our stand-ins from. A Linux
 * machine is one, and so are most phones. There the page falls back on a face with other widths.
 */
function sheetWithoutStandIns() {
  const sheet = read('style.css').toString();
  const names = /"?(?:Cascadia Mono|Consolas|Courier New|Impact)"?/g;
  expect(sheet.match(names)).toHaveLength(7);
  return Buffer.from(sheet.replace(names, '"No such face"'));
}

for (const path of ['/r', '/privacy', '/terms']) {
  const address = (site: { origin: string, prefix: string, cases: readonly (readonly [string, string, string])[] }) =>
    path === '/r' ? site.prefix + site.cases[0]![1] : site.origin + path;

  test(`${path} waits for late typefaces and nothing in sight moves when they come`, async ({ page, site, browserName }) => {
    site.files.set('/style.css', sheetWithoutStandIns());
    for (const face of faces) site.files.set('/' + face, new Promise(resolve => setTimeout(() => resolve(read(face)), 300)));
    await countMoves(page);
    await page.goto(address(site), { waitUntil: 'commit' });
    // The page is laid out from the start. It is not drawn while it could only be drawn in a face of the system.
    await expect.poll(() => pageOf(page)).toEqual({ waits: true, drawn: false, faces: false });
    await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
    expect(await pageOf(page)).toEqual({ waits: false, drawn: true, faces: true });
    expect(await movedOf(page)).toBeLessThan(0.01);
    if (browserName !== 'chromium') return;
    // The count is live: it sees a real move.
    await page.evaluate(() => { document.querySelector('main')!.style.marginTop = '200px'; });
    await expect.poll(() => movedOf(page)).toBeGreaterThan(0.01);
  });

  test(`${path} is drawn at the time limit when our typefaces never come`, async ({ page, site }) => {
    for (const face of faces) site.files.set('/' + face, new Promise(() => {}));
    await page.clock.install();
    await page.clock.pauseAt(new Date(Date.now() + 2000));
    await page.goto(address(site), { waitUntil: 'commit' });
    await expect.poll(() => pageOf(page)).toEqual({ waits: true, drawn: false, faces: false });
    await page.clock.runFor(1180);
    expect(await pageOf(page)).toEqual({ waits: true, drawn: false, faces: false });
    await page.clock.runFor(40);
    expect(await pageOf(page)).toEqual({ waits: false, drawn: true, faces: false });
    // The receipt page gives the offline copy four seconds, and that copy holds the typefaces that never come.
    await page.clock.runFor(4000);
    await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
  });
}

test('without JavaScript the three pages are drawn at once', async ({ browser, site }) => {
  const context = await browser.newContext({ javaScriptEnabled: false });
  const page = await context.newPage();
  for (const path of ['/privacy', '/terms']) {
    await page.goto(site.origin + path);
    await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
  }
  await page.goto(site.origin + '/r');
  await expect(page.locator('noscript')).toHaveCount(1);
  await expect(page.locator('main')).toBeVisible();
  await context.close();
});
