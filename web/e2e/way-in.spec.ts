import type { Page } from '@playwright/test';
import { test, expect, read } from '../tests/site.ts';

// The other tests of this folder ask for less motion, so they never see the way in. These ask for it.
test.use({ reducedMotion: 'no-preference' });

/** Hold only the signal that our typefaces are here, the way the app's own tests of the way in do. */
async function holdFonts(page: Page) {
  await page.addInitScript(() => {
    const load = document.fonts.load.bind(document.fonts);
    const ready = new Promise<void>(resolve => window.addEventListener('ready', () => resolve(), { once: true }));
    document.fonts.load = async (...args) => {
      const faces = await load(...args);
      await ready;
      return faces;
    };
  });
}
const fontsAreReady = (page: Page): Promise<void> => page.evaluate(() => void window.dispatchEvent(new Event('ready')));

/**
 * Count how far a new layout moved things that are in sight. Chromium measures this. Other browsers do not, and
 * for them the count stays at nothing.
 */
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

const faces = ['archivo-62-800.woff2', 'geist-mono-var.woff2'];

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

/** Is the page under the way in drawn, and are our typefaces here? */
const pageOf = (page: Page) =>
  page.evaluate(() => {
    const main = document.querySelector('main');
    return {
      waits: document.documentElement.dataset.fonts === 'wait',
      drawn: main !== null && getComputedStyle(main).visibility === 'visible',
      faces: document.fonts.check('800 1em Archivo') && document.fonts.check('450 1em "Geist Mono"'),
    };
  });

/** Stop the page's clock, so each step of the way in can be looked at. */
async function holdClock(page: Page) {
  await page.clock.install();
  await page.clock.pauseAt(new Date(Date.now() + 2000));
}

/** What the way in shows at this moment. */
const seenOf = (page: Page) =>
  page.evaluate(() => {
    const shown = (selector: string): boolean => {
      const part = document.querySelector<HTMLElement>(selector);
      return part !== null && part.getClientRects().length > 0 &&
        getComputedStyle(part).visibility === 'visible' && Number(getComputedStyle(part).opacity) > 0.01;
    };
    const box = document.querySelector('.aperture');
    const frame = box ? parseFloat(getComputedStyle(box).getPropertyValue('--w')) : 0;
    const track = document.querySelector('.aperture-track')?.getBoundingClientRect();
    const top = document.elementFromPoint(innerWidth / 2, innerHeight / 2);
    return {
      loader: shown('.way-in'),
      covers: top?.closest('.way-in') != null,
      corners: shown('.corners'),
      bar: shown('.loading-line'),
      percent: document.querySelector('.percent')?.textContent ?? null,
      lit: document.querySelectorAll('.blocks [data-done="true"]').length,
      frame: shown('.aperture') && frame && track?.width ? Math.round((frame * 100) / track.width) : 0,
    };
  });

const gone = { loader: false, covers: false };
const ready = (page: Page) => page.locator('.way-in');

test('the first visit shows the way in, loads the engine under it and does not replay', async ({ page, site, browserName }) => {
  await countMoves(page);
  await page.goto(site.origin);
  await expect(ready(page)).toBeVisible();
  expect(await seenOf(page)).toMatchObject({ loader: true, covers: true, corners: true });
  // The whole page is in the document under it from the start.
  await expect(page.getByRole('heading')).toHaveText('Will your Jira app still give the right answer?');
  await expect(ready(page)).toHaveCount(0);
  expect(await seenOf(page)).toMatchObject(gone);
  // The frame opened over the whole screen and nothing in the page was moved by it.
  const measures = await page.evaluate(() => PerformanceObserver.supportedEntryTypes.includes('layout-shift'));
  expect(measures).toBe(browserName === 'chromium');
  expect(await movedOf(page)).toBeLessThan(0.01);
  // The bar counted a real download: the reader and the engine are here before anyone asks.
  await expect.poll(() => ['/scan.js', '/engine.bin'].every(url => site.log.some(r => r.url === url))).toBe(true);
  const before = site.log.length;
  await page.getByRole('button', { name: 'Show me on a sample app' }).click();
  await expect(page.getByRole('button', { name: 'Copy patch' })).toBeVisible();
  expect(site.log.slice(before).filter(r => r.url !== '/favicon.ico')).toEqual([]);
  await page.reload();
  await expect(page.getByRole('heading')).toBeVisible();
  expect(await seenOf(page)).toMatchObject(gone);
  expect(await page.evaluate(() => document.documentElement.hasAttribute('data-way-in'))).toBe(false);
});

test('the way in keeps its order: corner squares, the bar up to what is here, the bar goes, the frame opens, the headline arrives', async ({ page, site }) => {
  let finish!: (data: Buffer) => void;
  site.files.set('/engine.bin', new Promise(resolve => { finish = resolve; }));
  await holdFonts(page);
  await holdClock(page);
  await page.goto(site.origin);
  // The corner squares are there first, alone. The bar is not there yet and the frame is still shut.
  expect(await seenOf(page)).toEqual({ loader: true, covers: true, corners: true, bar: false, percent: '0%', lit: 0, frame: 0 });
  await page.clock.runFor(100);
  // Nothing is here yet, so the bar is at nothing.
  expect(await seenOf(page)).toMatchObject({ bar: true, percent: '0%', lit: 0, frame: 0 });
  await fontsAreReady(page);
  await expect(ready(page)).toHaveAttribute('data-ready', '15');
  await page.clock.runFor(100);
  // Our typefaces are 15 of the 100. It waits there, and nothing else has started.
  expect(await seenOf(page)).toMatchObject({ loader: true, corners: true, bar: true, percent: '15%', lit: 3, frame: 0 });
  await expect.poll(() => site.log.some(r => r.url === '/engine.bin')).toBe(true);
  finish(read('engine.bin'));
  await expect(ready(page)).toHaveAttribute('data-ready', '100');
  // The bar runs on. It does not jump.
  await page.clock.runFor(100);
  const running = Number.parseInt((await seenOf(page)).percent ?? '', 10);
  expect(running).toBeGreaterThan(30);
  expect(running).toBeLessThan(80);
  await page.clock.runFor(140);
  expect(await seenOf(page)).toMatchObject({ bar: true, percent: '100%', lit: 24, frame: 0 });
  // The bar goes first. Only then does the frame open, in two steps, out to the corner squares.
  await page.clock.runFor(80);
  expect(await seenOf(page)).toMatchObject({ loader: true, corners: true, bar: false });
  await page.clock.runFor(100);
  const half = (await seenOf(page)).frame;
  expect(half).toBeGreaterThan(28);
  expect(half).toBeLessThanOrEqual(35);
  await page.clock.runFor(120);
  const wide = (await seenOf(page)).frame;
  expect(wide).toBeGreaterThan(half + 30);
  expect((await seenOf(page)).covers).toBe(true);
  await page.clock.runFor(160);
  // The frame has reached the corner squares and the page takes over with its headline.
  await expect(ready(page)).toHaveCount(0);
  expect(await seenOf(page)).toMatchObject(gone);
  const arriving = await page.evaluate(() => document.querySelector('h1')!.getAnimations().length);
  expect(arriving).toBe(1);
});

test('at the time limit the bar stops at what is really here and the page opens all the same', async ({ page, site }) => {
  let finish!: (data: Buffer) => void;
  site.files.set('/engine.bin', new Promise(resolve => { finish = resolve; }));
  await holdClock(page);
  await page.goto(site.origin);
  await expect(ready(page)).toHaveAttribute('data-ready', '15');
  await page.clock.runFor(1180);
  // The engine never came. The bar says so for as long as the way in may take.
  expect(await seenOf(page)).toMatchObject({ loader: true, bar: true, percent: '15%', lit: 3, frame: 0 });
  await page.clock.runFor(120);
  expect(await seenOf(page)).toMatchObject({ loader: true, bar: false, percent: '15%' });
  await page.clock.runFor(420);
  await expect(ready(page)).toHaveCount(0);
  expect(await seenOf(page)).toMatchObject(gone);
  // The engine still comes, late, and the page works.
  finish(read('engine.bin'));
  await page.getByRole('button', { name: 'Show me on a sample app' }).click();
  await expect(page.getByRole('button', { name: 'Copy patch' })).toBeVisible();
});

for (const action of ['key', 'button', 'click'] as const) {
  test(`the way in ends at once on ${action}`, async ({ page, site }) => {
    site.files.set('/engine.bin', new Promise(() => {}));
    await holdClock(page);
    await page.goto(site.origin);
    await page.clock.runFor(200);
    expect(await seenOf(page)).toMatchObject({ loader: true, covers: true, bar: true });
    const point = await page.getByRole('button', { name: 'Skip' }).evaluate((skip, onButton) => {
      const box = skip.getBoundingClientRect();
      const link = document.createElement('a');
      link.id = 'under';
      link.href = '#pressed';
      Object.assign(link.style, { position: 'fixed', inset: '0', zIndex: 'var(--depth-control)' });
      link.addEventListener('click', () => { link.dataset.pressed = 'yes'; });
      document.body.append(link);
      return onButton ? { x: box.x + box.width / 2, y: box.y + box.height / 2 } : { x: 10, y: 10 };
    }, action === 'button');
    if (action === 'button') {
      expect(await page.evaluate(({ x, y }) => document.elementFromPoint(x, y)?.closest('button')?.textContent, point)).toBe('Skip');
    }
    if (action === 'key') await page.keyboard.press('Escape');
    else await page.mouse.click(point.x, point.y);
    // No time has passed on the page's clock.
    await expect(ready(page)).toHaveCount(0);
    expect(await seenOf(page)).toMatchObject(gone);
    await expect(page.getByRole('heading')).toBeVisible();
    const under = page.locator('#under');
    await expect(under).toHaveCount(1);
    expect(await under.getAttribute('data-pressed')).toBeNull();
    await expect(page).toHaveURL(site.origin + '/');
    // A second press at exactly the same spot must reach the link and follow it.
    if (action !== 'key') {
      await page.mouse.click(point.x, point.y);
      await expect(under).toHaveAttribute('data-pressed', 'yes');
      await expect(page).toHaveURL(site.origin + '/#pressed');
    }
  });
}

test('a request for less motion gets the still page, keeps nothing and loads no engine', async ({ page, site }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.goto(site.origin);
  await expect(page.getByRole('heading')).toBeVisible();
  expect(await seenOf(page)).toMatchObject(gone);
  await expect.poll(() => page.evaluate(() => Boolean(navigator.serviceWorker?.controller))).toBe(true);
  expect(await page.evaluate(() => document.getAnimations().length)).toBe(0);
  expect(await page.evaluate(() => sessionStorage.length)).toBe(0);
  expect(site.log.some(r => /scan\.js|engine\.bin/.test(r.url))).toBe(false);
});

test('a person who saves data gets the way in without the download', async ({ page, site }) => {
  await page.addInitScript(() => Object.defineProperty(navigator, 'connection', { value: { saveData: true } }));
  await page.goto(site.origin);
  await expect(ready(page)).toHaveAttribute('data-ready', '100');
  await expect(ready(page)).toHaveCount(0);
  await expect.poll(() => page.evaluate(() => Boolean(navigator.serviceWorker?.controller))).toBe(true);
  expect(site.log.some(r => /scan\.js|engine\.bin/.test(r.url))).toBe(false);
});

test('when the page script never comes the way in steps aside by itself', async ({ page, site }) => {
  site.files.set('/home.js', new Promise(() => {}));
  await page.goto(site.origin, { waitUntil: 'commit' });
  await expect.poll(() => seenOf(page)).toMatchObject({ loader: true, covers: true, corners: true });
  await expect.poll(async () => (await seenOf(page)).covers, { timeout: 8000 }).toBe(false);
  await expect(page.getByRole('heading')).toBeVisible();
});

for (const motion of ['no-preference', 'reduce'] as const) {
  const name = motion === 'reduce' ? 'without the way in' : 'under the way in';
  test(`late typefaces move nothing in sight on a machine without our stand-in faces, ${name}`, async ({ page, site, browserName }) => {
    await page.emulateMedia({ reducedMotion: motion });
    site.files.set('/style.css', sheetWithoutStandIns());
    for (const face of faces) {
      site.files.set('/' + face, new Promise(resolve => setTimeout(() => resolve(read(face)), 300)));
    }
    await countMoves(page);
    await page.goto(site.origin, { waitUntil: 'commit' });
    // The page is laid out from the start. It is not drawn while it could only be drawn in a face of the system.
    await expect.poll(() => pageOf(page)).toEqual({ waits: true, drawn: false, faces: false });
    expect((await seenOf(page)).covers).toBe(motion === 'no-preference');
    // Our typefaces come, and only then is the page drawn.
    await expect(page.getByRole('heading')).toBeVisible();
    expect(await pageOf(page)).toEqual({ waits: false, drawn: true, faces: true });
    await expect(ready(page)).toBeHidden();
    expect(await movedOf(page)).toBeLessThan(0.01);
    if (browserName !== 'chromium') return;
    // The count is live: it sees a real move.
    await page.evaluate(() => { document.querySelector('main')!.style.marginTop = '200px'; });
    await expect.poll(() => movedOf(page)).toBeGreaterThan(0.01);
  });
}

test('when our typefaces never come the page is drawn at the time limit, in the faces it has', async ({ page, site }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  for (const face of faces) site.files.set('/' + face, new Promise(() => {}));
  await holdClock(page);
  await page.goto(site.origin, { waitUntil: 'commit' });
  await expect.poll(() => pageOf(page)).toEqual({ waits: true, drawn: false, faces: false });
  await page.clock.runFor(1180);
  expect(await pageOf(page)).toEqual({ waits: true, drawn: false, faces: false });
  await page.clock.runFor(40);
  expect(await pageOf(page)).toEqual({ waits: false, drawn: true, faces: false });
  await expect(page.getByRole('heading')).toBeVisible();
});

test('a person who ends the way in sees the page at once, before our typefaces are here', async ({ page, site }) => {
  for (const face of faces) site.files.set('/' + face, new Promise(() => {}));
  await holdClock(page);
  await page.goto(site.origin, { waitUntil: 'commit' });
  await expect.poll(() => page.evaluate(() => document.documentElement.dataset.wayIn)).toBe('run');
  expect(await seenOf(page)).toMatchObject({ loader: true, covers: true });
  expect(await pageOf(page)).toEqual({ waits: true, drawn: false, faces: false });
  await page.keyboard.press('Escape');
  await expect(ready(page)).toHaveCount(0);
  expect(await pageOf(page)).toEqual({ waits: false, drawn: true, faces: false });
  await expect(page.getByRole('heading')).toBeVisible();
});

test.describe('without JavaScript', () => {
  test.use({ javaScriptEnabled: false });
  test('the page is there and no way in covers it', async ({ page, site }) => {
    await page.goto(site.origin);
    await expect(page.getByRole('heading')).toBeVisible();
    await expect(ready(page)).toBeHidden();
    expect(await page.locator('html').getAttribute('data-way-in')).toBeNull();
    // The line for a person without JavaScript is still in the page.
    expect(await page.locator('noscript').count()).toBe(1);
  });
});
