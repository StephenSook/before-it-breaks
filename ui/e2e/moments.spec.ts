import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { expect, test, type Page } from '@playwright/test';
import { look, ourWords, press, toVerdict } from './helpers.ts';

/** The two sizes of the stills: a laptop and a phone. STILLS_DIR says where they go. Without it none is taken. */
const STILL_SIZES = [
  { name: '1440x900', width: 1440, height: 900 },
  { name: '390x844', width: 390, height: 844 },
] as const;
const STILLS = process.env.STILLS_DIR;

/** Measures the screen rules at both sizes, and keeps a still of each when asked to. */
async function still(page: Page, name: string): Promise<void> {
  for (const size of STILL_SIZES) {
    await page.setViewportSize(size);
    expect(await look(page), `${name} at ${size.name}`).toEqual({ sideways: 0, small: [], tight: [] });
    expect((await ourWords(page)).length, `${name} at ${size.name}`).toBeLessThanOrEqual(40);
    if (STILLS === undefined) continue;
    mkdirSync(STILLS, { recursive: true });
    await page.screenshot({ path: join(STILLS, `${name}-${size.name}.png`) });
  }
  await page.setViewportSize(STILL_SIZES[0]);
}

/** Where each frame, each number and the room for the verdict are. */
const placesOf = (page: Page): Promise<string[]> =>
  page.evaluate(() =>
    [...document.querySelectorAll('.answer-box, .plot, .value, .verdict')].map((part) => {
      const { left, top, width, height } = part.getBoundingClientRect();
      return `${part.className.split(' ').at(-1)} ${[left, top, width, height].map((n) => n.toFixed(2)).join(' ')}`;
    }),
  );

/** How far apart two colours are, the way the contrast rule counts it: 1 is the same colour, 21 is black on white. */
function contrast(one: string, other: string): number {
  const light = (colour: string): number => {
    const [red = 0, green = 0, blue = 0] = (colour.match(/[\d.]+/g) ?? []).map((part) => {
      const share = Number(part) / 255;
      return share <= 0.04045 ? share / 12.92 : ((share + 0.055) / 1.055) ** 2.4;
    });
    return 0.2126 * red + 0.7152 * green + 0.0722 * blue;
  };
  const [high, low] = [light(one), light(other)].sort((a, b) => b - a) as [number, number];
  return (high + 0.05) / (low + 0.05);
}

/** The letters of a control against its own ground. */
const lettersOn = (page: Page, selector: string): Promise<[string, string]> =>
  page.locator(selector).first().evaluate((node) => [getComputedStyle(node).color, getComputedStyle(node).backgroundColor] as [string, string]);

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
