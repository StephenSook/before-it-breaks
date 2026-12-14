import { expect, test, type Page } from '@playwright/test';
import { press, toVerdict } from './helpers.ts';

/** True for a colour that is red: far more red than green or blue. */
const isRed = (colour: string): boolean => {
  const [red = 0, green = 0, blue = 0] = (colour.match(/[\d.]+/g) ?? []).map(Number);
  return red > 150 && green < 110 && blue < 110;
};

/** The colours of one frame: its name, its line, its squares and its number. */
const coloursOf = (page: Page, which: string): Promise<string[]> =>
  page.locator(`[data-which="${which}"]`).evaluate((box) => {
    const of = (selector: string, name: 'color' | 'borderTopColor'): string => getComputedStyle(box.querySelector(selector)!)[name];
    return [of('figcaption', 'color'), of('.plot', 'borderTopColor'), of('.plot', 'color'), of('.num, .word', 'color')];
  });

/** The colours of the squares that are really drawn: how many pixels of each frame's picture are red, and how many are light. */
const drawn = (page: Page, which: string): Promise<{ red: number; light: number }> =>
  page.locator(`[data-which="${which}"] canvas`).evaluate((canvas: HTMLCanvasElement) => {
    const { data } = canvas.getContext('2d')!.getImageData(0, 0, canvas.width, canvas.height);
    let red = 0;
    let light = 0;
    for (let i = 0; i < data.length; i += 4) {
      if (data[i + 3]! < 255) continue;
      if (data[i]! > 150 && data[i + 1]! < 110 && data[i + 2]! < 110) red += 1;
      if (data[i]! > 200 && data[i + 1]! > 200 && data[i + 2]! > 200) light += 1;
    }
    return { red, light };
  });

test('on the proof board red means wrong and nothing else', async ({ page }) => {
  await toVerdict(page, 'film');
  for (const right of ['old', 'new', 'walk']) {
    expect((await coloursOf(page, right)).filter(isRed), right).toEqual([]);
    const { red, light } = await drawn(page, right);
    expect(red, right).toBe(0);
    expect(light, right).toBeGreaterThan(1000);
  }
  expect((await coloursOf(page, 'swap')).filter(isRed)).toHaveLength(4);
  const swap = await drawn(page, 'swap');
  expect(swap.light).toBe(0);
  expect(swap.red).toBeGreaterThan(0);
  for (const part of ['h1', '.mast', '.stamp', '.status', '.verdict .mark', '.act:not(.act-main)', '.act-more']) {
    const colours = await page.locator(part).first().evaluate((node) => [getComputedStyle(node).color, getComputedStyle(node).fill, getComputedStyle(node).borderTopColor]);
    expect(colours.filter(isRed), part).toEqual([]);
  }
  // The main button may stay red, and the check above would see it.
  expect(isRed(await page.locator('.act-main').evaluate((node) => getComputedStyle(node).backgroundColor))).toBe(true);
});

test('a missing row turns only its own place red, and a lower count turns the repaired answer red', async ({ page }) => {
  await toVerdict(page, 'film');
  await press(page, 'Test it: hide one item');
  await expect(page.locator('.verdict')).toContainText('Caught.');
  // The total did not move, so the number and the squares stay light. The name, the frame and the place of the row are red.
  expect((await coloursOf(page, 'new')).map(isRed)).toEqual([true, true, false, false]);
  const row = await drawn(page, 'new');
  expect(row.red).toBeGreaterThanOrEqual(80);
  expect(row.red).toBeLessThan(200);
  expect(row.light).toBeGreaterThan(10_000);
  for (const right of ['old', 'walk']) expect((await drawn(page, right)).red, right).toBe(0);
  await press(page, 'Test it: lower the count');
  await expect(page.locator('.verdict')).toContainText('one lower.');
  expect((await coloursOf(page, 'new')).filter(isRed)).toHaveLength(4);
  expect((await drawn(page, 'new')).red).toBeGreaterThan(1000);
  for (const right of ['old', 'walk']) expect((await coloursOf(page, right)).filter(isRed), right).toEqual([]);
  await press(page, 'Put it back');
  expect((await coloursOf(page, 'new')).filter(isRed)).toEqual([]);
  expect((await drawn(page, 'new')).red).toBe(0);
});
