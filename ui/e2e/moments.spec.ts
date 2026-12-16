import { expect, test, type Page } from '@playwright/test';
import { press, toVerdict } from './helpers.ts';
import { STILL_SIZES, contrast, lettersOn, still } from './stills.ts';

/** Where each frame, each number and the room for the verdict are. */
const placesOf = (page: Page): Promise<string[]> =>
  page.evaluate(() =>
    [...document.querySelectorAll('.answer-box, .plot, .value, .verdict')].map((part) => {
      const { left, top, width, height } = part.getBoundingClientRect();
      return `${part.className.split(' ').at(-1)} ${[left, top, width, height].map((n) => n.toFixed(2)).join(' ')}`;
    }),
  );

test('one press plays the answers, both tests and the receipt, and no frame moves on the way', async ({ page }) => {
  await page.setViewportSize(STILL_SIZES[0]);
  await page.clock.install();
  await toVerdict(page, 'film');
  // The button is light with dark letters. The same colour for both would be a blank block, and the rule would see it.
  expect(contrast(...(await lettersOn(page, '.act-play')))).toBeGreaterThanOrEqual(4.5);
  expect(contrast('rgb(245, 236, 232)', 'rgb(245, 236, 232)')).toBe(1);
  await still(page, 'w2-1-same-answer');
  const places = await placesOf(page);
  await press(page, 'Play the proof');
  // Each answer stands alone in the light for its time, in the order a person reads them.
  for (const which of ['old', 'swap', 'new', 'walk']) {
    await expect(page.locator('.answer-box[data-now="true"]')).toHaveAttribute('data-which', which);
    await expect(page.getByRole('button')).toHaveText(['Stop']);
    expect(await placesOf(page), which).toEqual(places);
    if (which === 'swap') await still(page, 'w2-2-answers');
    await page.clock.fastForward(1100);
  }
  await expect(page.locator('.verdict')).toHaveText('Both totals still match. One item is gone. Caught.');
  await expect(page.locator('.beats i[data-on]')).toHaveCount(2);
  expect(await placesOf(page), 'the hidden item').toEqual(places);
  await still(page, 'w2-3-hidden-item');
  await page.clock.fastForward(3200);
  await expect(page.locator('.verdict')).toHaveText('We played the count back one lower. Caught.');
  await expect(page.locator('[data-which="new"] .num')).toHaveText('4,640');
  await still(page, 'w2-4-lower-count');
  await page.clock.fastForward(3200);
  await expect(page.locator('main')).toHaveAttribute('data-place', 'receipt');
  await expect(page.locator('h1')).toBeFocused();
  await expect(page.locator('.square path')).toBeVisible();
  await still(page, 'w2-5-receipt');
});

test('Stop ends the one press on the result, and the single steps are still there', async ({ page }) => {
  await page.clock.install();
  await toVerdict(page, 'film');
  await press(page, 'Play the proof');
  await page.clock.fastForward(1100);
  await press(page, 'Stop');
  await expect(page.locator('.verdict .mark')).toHaveText('Same answer');
  await expect(page.locator('.answer-box[data-now]')).toHaveCount(0);
  await page.clock.fastForward(20_000);
  await expect(page.locator('main')).toHaveAttribute('data-place', 'prove');
  await press(page, 'Test it: hide one item');
  await expect(page.locator('.verdict')).toContainText('Caught.');
});

test('short windows keep the full verdict and the calendar clear of the buttons', async ({ page }) => {
  const mark = page.locator('.verdict .mark');
  const size = () => mark.evaluate((node) => getComputedStyle(node).fontSize);
  for (const [width, height] of [[1280, 720], [1366, 768], [1280, 650], [1366, 650], [1120, 799], [1120, 800], [390, 799], [390, 800]] as const) {
    await page.setViewportSize({ width, height });
    // The stop day has no calendar. It gives the normal verdict size at this width and height.
    await toVerdict(page, 'film', '&now=2027-01-30T00:00:00Z');
    const full = await size();
    await toVerdict(page, 'film', '&now=2026-12-15T18:00:00Z');
    const early = page.getByRole('button', { name: 'Ready 46 days early. Add 30 January to my calendar' });
    await expect(early).toBeVisible();
    await expect(mark).toHaveText('Same answer');
    expect(await size()).toBe(full);
    const screen = `${width}x${height}`;
    const verdict = (await mark.boundingBox())!;
    const calendar = (await early.boundingBox())!;
    const actions = (await page.locator('.acts').boundingBox())!;
    expect(verdict.x + verdict.width <= calendar.x || verdict.y + verdict.height <= calendar.y, screen).toBe(true);
    expect(Math.max(verdict.y + verdict.height, calendar.y + calendar.height), screen).toBeLessThanOrEqual(actions.y);
    expect(calendar.x + calendar.width, screen).toBeLessThanOrEqual(width);
    expect(actions.y + actions.height, screen).toBeLessThanOrEqual(height);
    if (process.env.STILLS_DIR) await page.screenshot({ path: `${process.env.STILLS_DIR}/w7-ready-${screen}.png` });
    await early.click();
    expect(await page.evaluate(() => window.pretendSaw.downloads[0]?.name)).toBe('before-it-breaks.ics');
  }
});

test('a repair that is ready early says by how many days, and one press saves the day as a calendar file', async ({ page }) => {
  await page.setViewportSize(STILL_SIZES[0]);
  // The calendar of this page stands at 15 December 2026. The call stops on 30 January 2027.
  await toVerdict(page, 'film', '&now=2026-12-15T18:00:00Z');
  const early = page.getByRole('button', { name: 'Ready 46 days early. Add 30 January to my calendar' });
  await expect(early).toHaveText('30Ready 46 days early');
  expect(contrast(...(await lettersOn(page, '.early')).map((colour, n) => (n === 1 ? 'rgb(0, 0, 0)' : colour)) as [string, string])).toBeGreaterThanOrEqual(4.5);
  await still(page, 'w7-1-ready-early');
  await early.click();
  const [file] = await page.evaluate(() => window.pretendSaw.downloads);
  expect(file?.name).toBe('before-it-breaks.ics');
  const lines = (file?.text ?? '').split('\r\n');
  expect(lines).toContain('DTSTART;VALUE=DATE:20270130');
  expect(lines).toContain('DTEND;VALUE=DATE:20270131');
  expect(lines).toContain('SUMMARY:Jira stops GET /rest/agile/1.0/board/{boardId}/backlog');
  // Nothing was asked of the backend for it, and nothing was opened.
  expect(await page.evaluate(() => window.pretendSaw.opened)).toEqual([]);
  // On the day itself, and for a result that is no plain SAME ANSWER, the line is not there.
  await toVerdict(page, 'film', '&now=2027-01-30T00:00:00Z');
  await expect(page.locator('.early')).toHaveCount(0);
  await toVerdict(page, 'different', '&now=2026-12-15T18:00:00Z');
  await expect(page.locator('.early')).toHaveCount(0);
});
