import { expect, test, type Page } from '@playwright/test';
import { press, toVerdict } from './helpers.ts';

/** Light pixels of the still inside a box, as a share of the box. The line is light and the page behind it is black. */
async function lightIn(page: Page, box: { x: number; y: number; width: number; height: number }): Promise<number> {
  const clip = { x: Math.round(box.x), y: Math.round(box.y), width: Math.max(1, Math.round(box.width)), height: Math.max(1, Math.round(box.height)) };
  const still = (await page.screenshot({ clip })).toString('base64');
  return page.evaluate(async (data) => {
    const image = new Image();
    image.src = `data:image/png;base64,${data}`;
    await image.decode();
    const canvas = document.createElement('canvas');
    canvas.width = image.width;
    canvas.height = image.height;
    const paper = canvas.getContext('2d')!;
    paper.drawImage(image, 0, 0);
    const pixels = paper.getImageData(0, 0, image.width, image.height).data;
    let light = 0;
    for (let i = 0; i < pixels.length; i += 4) if (pixels[i]! > 200 && pixels[i + 1]! > 200 && pixels[i + 2]! > 200) light += 1;
    return light / (image.width * image.height);
  }, still);
}

const boxOf = async (page: Page, selector: string) => (await page.locator(selector).boundingBox())!;

test('one light line runs under the three answers that agree and into the verdict', async ({ page }) => {
  await toVerdict(page, 'film');
  const join = await boxOf(page, '.join');
  const old = await boxOf(page, '[data-which="old"]');
  const swap = await boxOf(page, '[data-which="swap"]');
  const fresh = await boxOf(page, '[data-which="new"]');
  const walk = await boxOf(page, '[data-which="walk"]');
  const mark = await boxOf(page, '.verdict .mark');
  // Under the numbers and above the verdict.
  expect(join.y).toBeGreaterThanOrEqual(old.y + old.height);
  expect(join.y + join.height).toBeLessThanOrEqual(mark.y);
  // A pin under each answer that agrees, and none under the wrong one.
  const pin = (box: { x: number }) => ({ x: box.x - 4, y: join.y, width: 10, height: 8 });
  for (const box of [old, fresh, walk]) expect(await lightIn(page, pin(box))).toBeGreaterThan(0.5);
  expect(await lightIn(page, pin(swap))).toBe(0);
  // The line itself: unbroken from the first answer to our own count, and nothing after it.
  const rail = { x: old.x, y: join.y + join.height - 2, width: walk.x - old.x, height: 2 };
  expect(await lightIn(page, rail)).toBeGreaterThan(0.99);
  expect(await lightIn(page, { ...rail, x: walk.x + 8, width: walk.width - 16 })).toBe(0);
  // Down into the verdict: light all the way from the line to just above the word.
  const drop = { x: old.x, y: join.y + join.height, width: 2, height: mark.y - (join.y + join.height) - 10 };
  expect(drop.height).toBeGreaterThan(0);
  expect(await lightIn(page, drop)).toBeGreaterThan(0.99);

  // With one item hidden the answers do not agree, so there is no line at all, and nothing has moved.
  await press(page, 'Test it: hide one item');
  await expect(page.locator('.verdict')).toContainText('Caught.');
  expect(await boxOf(page, '.join')).toEqual(join);
  expect(await lightIn(page, join)).toBe(0);
  expect(await lightIn(page, drop)).toBe(0);
});

test('there is no line for another answer or for a result that is not proven', async ({ page }) => {
  for (const play of ['different', 'data-moved'] as const) {
    await toVerdict(page, play);
    expect(await lightIn(page, await boxOf(page, '.join')), play).toBe(0);
  }
});

test('on a phone the line still joins all three: beside the board and under the second row', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await toVerdict(page, 'film');
  const join = await boxOf(page, '.join');
  const old = await boxOf(page, '[data-which="old"]');
  const value = await boxOf(page, '[data-which="old"] .value');
  const fresh = await boxOf(page, '[data-which="new"]');
  const walk = await boxOf(page, '[data-which="walk"]');
  // Beside the board, from the first number down to the line.
  const side = { x: old.x - 9, y: value.y + value.height / 2 + 6, width: 2, height: join.y + join.height - (value.y + value.height / 2 + 6) };
  expect(await lightIn(page, side)).toBeGreaterThan(0.99);
  // Under the second row, from the side line to our own count.
  const rail = { x: old.x - 9, y: join.y + join.height - 2, width: walk.x - old.x + 9, height: 2 };
  expect(await lightIn(page, rail)).toBeGreaterThan(0.99);
  for (const box of [fresh, walk]) expect(await lightIn(page, { x: box.x - 4, y: join.y, width: 10, height: 8 })).toBeGreaterThan(0.5);
  expect((await page.evaluate(() => document.getElementById('root')!.scrollWidth - document.getElementById('root')!.clientWidth))).toBe(0);
});
