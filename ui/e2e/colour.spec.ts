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

/** Count the painted pixels for wrong answers, rows read from Jira and the remaining lit squares. */
const drawn = (page: Page, which: string): Promise<{ red: number; gold: number; light: number }> =>
  page.locator(`[data-which="${which}"] .plot > canvas`).evaluate((canvas: HTMLCanvasElement) => {
    const { data } = canvas.getContext('2d')!.getImageData(0, 0, canvas.width, canvas.height);
    let red = 0;
    let gold = 0;
    let light = 0;
    for (let i = 0; i < data.length; i += 4) {
      if (data[i + 3]! < 255) continue;
      if (data[i]! > 150 && data[i + 1]! < 110 && data[i + 2]! < 110) red += 1;
      if (data[i]! > 200 && data[i + 1]! > 150 && data[i + 2]! < 110) gold += 1;
      if (data[i]! > 200 && data[i + 1]! > 200 && data[i + 2]! > 200) light += 1;
    }
    return { red, gold, light };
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
  // The missing total is red. The rows Jira did return are gold on both boards.
  expect(swap.red).toBe(0);
  expect(swap.gold).toBeGreaterThan(0);
  expect(swap.gold).toBe((await drawn(page, 'new')).gold);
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
  // Only the hidden square and the mark can reduce the lit area, even with page gutters.
  const full = await drawn(page, 'old');
  expect(row.light).toBeGreaterThanOrEqual(full.light - row.red - full.light / 4641);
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

/**
 * Every piece of text on the screen that is too faint for what stands behind it: under 4.5 to 1, or under 3 to 1 for
 * large text (24 px, or 18.66 px in a heavy weight). The numbers are the ones the web's own rule for contrast gives.
 */
const faint = (page: Page): Promise<string[]> =>
  page.evaluate(() => {
    const light = (colour: string): number => {
      const [red = 0, green = 0, blue = 0] = (colour.match(/[\d.]+/g) ?? []).slice(0, 3).map((part) => {
        const share = Number(part) / 255;
        return share <= 0.04045 ? share / 12.92 : ((share + 0.055) / 1.055) ** 2.4;
      });
      return 0.2126 * red + 0.7152 * green + 0.0722 * blue;
    };
    const found: string[] = [];
    let read = 0;
    for (const part of document.querySelectorAll<HTMLElement>('#root *')) {
      if (!part.offsetWidth || getComputedStyle(part).visibility !== 'visible') continue;
      if (![...part.childNodes].some((node) => node instanceof Text && node.data.trim() !== '')) continue;
      let behind: HTMLElement = part;
      while (behind.parentElement && getComputedStyle(behind).backgroundColor === 'rgba(0, 0, 0, 0)') behind = behind.parentElement;
      const style = getComputedStyle(part);
      const [ink, paper] = [light(style.color), light(getComputedStyle(behind).backgroundColor)];
      const ratio = (Math.max(ink, paper) + 0.05) / (Math.min(ink, paper) + 0.05);
      const size = Number.parseFloat(style.fontSize);
      const large = size >= 24 || (size >= 18.66 && Number(style.fontWeight) >= 700);
      read += 1;
      if (ratio < (large ? 3 : 4.5)) found.push(`${part.innerText.trim().slice(0, 30)}: ${ratio.toFixed(2)} to 1`);
    }
    // A screen with no text on it would have nothing faint either.
    return read >= 15 ? found : [`only ${read} pieces of text were read`];
  });

test('every text on the proof board stands out enough from the black behind it', async ({ page }) => {
  await toVerdict(page, 'film');
  for (const size of [{ width: 1120, height: 714 }, { width: 1120, height: 844 }, { width: 390, height: 844 }]) {
    await page.setViewportSize(size);
    expect(await faint(page), `same answer at ${size.width}x${size.height}`).toEqual([]);
  }
  await page.setViewportSize({ width: 1120, height: 714 });
  await press(page, 'Test it: hide one item');
  await expect(page.locator('.verdict')).toContainText('Caught.');
  expect(await faint(page), 'caught').toEqual([]);
  // The measure does find faint text: the colour of our quiet lines is too dark to read, and it says so.
  await page.locator('h1').evaluate((heading) => {
    const note = document.createElement('p');
    note.textContent = 'Too dark to read';
    note.style.color = getComputedStyle(heading).getPropertyValue('--line-quiet');
    heading.after(note);
  });
  expect(await faint(page)).toEqual(['Too dark to read: 1.54 to 1']);
});
