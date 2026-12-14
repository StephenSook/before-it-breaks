import { expect, test, type Page } from '@playwright/test';

// Hold only the font readiness signal. Nothing about the app clock or Jira needs to change.
test.beforeEach(async ({ page }) => {
  await page.addInitScript(() => {
    const load = document.fonts.load.bind(document.fonts);
    const ready = new Promise<void>((resolve) => window.addEventListener('ready', () => resolve(), { once: true }));
    document.fonts.load = async (...args) => {
      const faces = await load(...args);
      await ready;
      return faces;
    };
  });
  await page.clock.install();
  await page.clock.pauseAt(new Date(Date.now() + 2000));
});

const fontsAreReady = (page: Page): Promise<void> => page.evaluate(() => void window.dispatchEvent(new Event('ready')));

/** What the way in shows at this moment. */
const seenOf = (page: Page) =>
  page.evaluate(() => {
    const shown = (selector: string): boolean => {
      const part = document.querySelector<HTMLElement>(selector);
      return part !== null && getComputedStyle(part).visibility === 'visible' && Number(getComputedStyle(part).opacity) > 0.01;
    };
    const frame = document.querySelector('.aperture')?.getBoundingClientRect();
    return {
      loader: document.querySelector('.loader') !== null,
      corners: shown('.corners'),
      bar: shown('.loading-line'),
      percent: document.querySelector('.percent')?.textContent ?? null,
      lit: document.querySelectorAll('.blocks [data-done="true"]').length,
      frame: shown('.aperture') ? Math.round(frame?.width ?? 0) : 0,
      headline: document.querySelector('h1') !== null,
    };
  });

for (const action of ['key', 'button', 'click', 'limit']) {
  test(`the first visit ends on ${action} and does not replay`, async ({ page }) => {
    await page.goto('/dev.html');
    const loader = page.locator('.loader');
    await expect(loader).toBeVisible({ timeout: 2000 });
    // The fonts are held, so the bar runs to 85 and waits there.
    await page.clock.runFor(400);
    await expect(loader).toContainText('85%');
    if (action === 'key') await page.keyboard.press('Escape');
    if (action === 'button') await page.getByRole('button', { name: 'Skip' }).dispatchEvent('click');
    if (action === 'click') await page.mouse.click(10, 10);
    if (action === 'limit') {
      await page.clock.runFor(799);
      await expect(loader).toBeVisible();
      await expect(loader).toContainText('85%');
      await page.clock.runFor(1);
    }
    await expect(loader).toHaveCount(0);
    await expect(page.locator('h1')).toBeVisible();
    await page.reload();
    await expect(page.locator('h1')).toBeVisible();
    await expect(loader).toHaveCount(0);
  });
}

test('the way in keeps its order: corner squares, the bar to 100, the bar goes, the frame opens, the headline arrives', async ({ page }) => {
  await page.goto('/dev.html');
  await expect(page.locator('.loader')).toBeVisible({ timeout: 2000 });
  // The corner squares are there first, alone. The bar is not there yet and the frame is still shut.
  expect(await seenOf(page)).toEqual({ loader: true, corners: true, bar: false, percent: '0%', lit: 0, frame: 0, headline: false });
  await page.clock.runFor(100);
  expect((await seenOf(page)).bar).toBe(true);
  const early = await seenOf(page);
  expect(Number.parseInt(early.percent ?? '', 10)).toBeGreaterThan(10);
  expect(Number.parseInt(early.percent ?? '', 10)).toBeLessThan(70);
  expect(early.lit).toBeGreaterThan(0);
  await page.clock.runFor(300);
  // Not ready yet: it waits at what is really done, and nothing else has started.
  expect(await seenOf(page)).toEqual({ loader: true, corners: true, bar: true, percent: '85%', lit: 20, frame: 0, headline: false });
  await fontsAreReady(page);
  await page.clock.runFor(60);
  expect(await seenOf(page)).toMatchObject({ bar: true, percent: '100%', lit: 24, frame: 0, headline: false });
  // The bar goes first. Only then does the frame open, in two steps, out to the corner squares.
  await page.clock.runFor(80);
  expect(await seenOf(page)).toMatchObject({ loader: true, corners: true, bar: false, headline: false });
  await page.clock.runFor(140);
  const half = (await seenOf(page)).frame;
  expect(half).toBeGreaterThan(300);
  expect(half).toBeLessThan(420);
  await page.clock.runFor(120);
  const wide = (await seenOf(page)).frame;
  expect(wide).toBeGreaterThan(half + 200);
  expect((await seenOf(page)).headline).toBe(false);
  await page.clock.runFor(160);
  // The frame has reached the corner squares and the page takes over with its headline.
  expect(await seenOf(page)).toMatchObject({ loader: false, headline: true });
  await expect(page.locator('h1')).toBeVisible();
});

test('a page that is ready at once is on the screen in under 1.2 seconds, headline and all', async ({ page }) => {
  await page.goto('/dev.html');
  await expect(page.locator('.loader')).toBeVisible({ timeout: 2000 });
  await fontsAreReady(page);
  let passed = 0;
  while ((await seenOf(page)).loader && passed < 3000) {
    await page.clock.runFor(20);
    passed += 20;
  }
  // The bar, its way out and the two steps of the frame: 740 ms. A frame or two of the browser is allowed for.
  expect(passed).toBeGreaterThanOrEqual(700);
  expect(passed).toBeLessThanOrEqual(800);
  await expect(page.locator('h1')).toBeVisible();
  // The headline's own arrival ends inside the limit too.
  const arrival = await page.evaluate(() => Math.max(0, ...document.getAnimations().map((animation) => Number(animation.effect?.getComputedTiming().endTime ?? 0))));
  expect(arrival).toBeGreaterThan(0);
  expect(passed + arrival).toBeLessThanOrEqual(1200);
  // Then the page is still. The headline's arrival runs on the browser's own clock, so this waits for it.
  await expect.poll(() => page.evaluate(() => document.getAnimations().filter((animation) => animation.playState === 'running').length)).toBe(0);
});

test('a request for less motion opens directly on the still page', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.goto('/dev.html');
  await expect(page.locator('h1')).toBeVisible();
  await expect(page.locator('.loader')).toHaveCount(0);
  expect(await page.evaluate(() => document.getAnimations().length)).toBe(0);
});
