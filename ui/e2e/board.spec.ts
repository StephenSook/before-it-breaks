import { expect, test, type Page } from '@playwright/test';
import { press, toVerdict } from './helpers.ts';

/** The frame a real Jira page gave us, and the laptop sizes of the plan. */
const LAPTOPS = [
  { width: 1120, height: 714 },
  { width: 960, height: 749 },
  { width: 960, height: 744 },
  { width: 1120, height: 844 },
] as const;

interface Drawn {
  /** Pixels of each colour in the picture, most first. A blurred picture has many colours, a sharp one a few. */
  colours: [string, number][];
  lit: string;
  dim: string;
  mark: string;
}

/** What is really drawn in one frame, read from its own pixels. */
const drawn = (page: Page, which: string): Promise<Drawn> =>
  page.locator(`[data-which="${which}"] canvas`).evaluate((canvas: HTMLCanvasElement) => {
    const { data } = canvas.getContext('2d')!.getImageData(0, 0, canvas.width, canvas.height);
    const seen = new Map<string, number>();
    for (let i = 0; i < data.length; i += 4) {
      const key = data[i + 3] === 0 ? 'none' : `rgb(${data[i]}, ${data[i + 1]}, ${data[i + 2]})`;
      seen.set(key, (seen.get(key) ?? 0) + 1);
    }
    // The browser's own reading of each colour name, so the test knows which pixels are lit, dark and the mark.
    const probe = document.createElement('i');
    canvas.parentElement!.append(probe);
    const look = getComputedStyle(canvas);
    const as = (colour: string): string => ((probe.style.color = colour), getComputedStyle(probe).color);
    const names = { lit: look.color, dim: as(look.getPropertyValue('--square-dim')), mark: as(look.getPropertyValue('--square-mark')) };
    probe.remove();
    return { colours: [...seen].sort((a, b) => b[1] - a[1]), ...names };
  });

const count = (picture: Drawn, colour: string): number => picture.colours.find(([key]) => key === colour)?.[1] ?? 0;
const totalOf = async (page: Page): Promise<number> => Number((await page.locator('[data-which="old"] .num').innerText()).replace(/\D/g, ''));

test('one square is one item in all four frames, sharp, at every laptop size', async ({ page }) => {
  await toVerdict(page, 'film');
  const total = await totalOf(page);
  expect(total).toBeGreaterThan(4000);
  for (const size of LAPTOPS) {
    await page.setViewportSize(size);
    const at = `${size.width}x${size.height}`;
    await expect(page.locator('.aside'), at).toHaveText('');
    for (const which of ['old', 'new', 'walk']) {
      const picture = await drawn(page, which);
      // A square of 2 by 2 pixels for each item, in one colour, and nothing else in the frame.
      expect(picture.colours, `${which} at ${at}`).toEqual([['none', expect.any(Number)], [picture.lit, total * 4]]);
    }
    const swap = await drawn(page, 'swap');
    expect(swap.colours.map(([key]) => key).sort(), at).toEqual(['none', swap.lit, swap.dim].sort());
    expect(count(swap, swap.lit), at).toBe(50 * 4);
    expect(count(swap, swap.dim), at).toBe((total - 50) * 4);
  }
});

test('hiding one item puts out exactly one square and marks its place', async ({ page }) => {
  await toVerdict(page, 'film');
  const total = await totalOf(page);
  const before = await drawn(page, 'new');
  expect(count(before, before.dim)).toBe(0);
  expect(count(before, before.mark)).toBe(total * 4);
  await press(page, 'Test it: hide one item');
  await expect(page.locator('.verdict')).toContainText('Caught.');
  const hidden = await drawn(page, 'new');
  // One square is dark. The line around it is drawn over a few of its neighbours and takes none of them away.
  expect(count(hidden, hidden.dim)).toBe(4);
  const line = count(hidden, hidden.mark);
  expect(line).toBeGreaterThanOrEqual(80);
  expect(line).toBeLessThan(160);
  const lit = count(hidden, hidden.lit);
  expect(lit).toBeLessThanOrEqual((total - 1) * 4);
  expect(lit).toBeGreaterThan((total - 1) * 4 - line);
  expect(hidden.colours).toHaveLength(4);
  await press(page, 'Put it back');
  expect((await drawn(page, 'new')).colours).toEqual(before.colours);
});

test('a board too big for one square each says so, from the numbers', async ({ page }) => {
  await toVerdict(page, 'big-board');
  const total = await totalOf(page);
  const said = await page.locator('.aside').innerText();
  const each = Number(/^1 square, ([\d,]+) items$/.exec(said)?.[1]?.replace(/,/g, ''));
  expect(each).toBeGreaterThan(1);
  const picture = await drawn(page, 'old');
  const squares = count(picture, picture.lit) / 4;
  expect(squares).toBe(Math.ceil(total / each));
  // One fewer item for each square would have fitted the same board, so the label is the smallest true one.
  expect(Math.ceil(total / (each - 1))).toBeGreaterThan(squares);
});

test('a small board gets big squares, and the ones that did not come back are outlines', async ({ page }) => {
  await toVerdict(page, 'small-board');
  expect(await totalOf(page)).toBe(60);
  await expect(page.locator('.aside')).toHaveText('');
  const old = await drawn(page, 'old');
  const side = Math.sqrt(count(old, old.lit) / 60);
  expect(Number.isInteger(side)).toBe(true);
  expect(side).toBeGreaterThanOrEqual(12);
  const swap = await drawn(page, 'swap');
  expect(count(swap, swap.lit)).toBe(50 * side * side);
  expect(swap.colours.map(([key]) => key)).toHaveLength(3);
  // Ten outlines of one pixel, each around an empty middle.
  expect(swap.colours.find(([key]) => key !== 'none' && key !== swap.lit)?.[1]).toBe(10 * (side * 4 - 4));
});

test('a phone says how many items one square stands for, and keeps the note in its own room', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await toVerdict(page, 'film');
  await expect(page.locator('.aside')).toHaveText(/^1 square, \d+ items$/);
  const [note, first] = await Promise.all([page.locator('.aside').boundingBox(), page.locator('.answer-box').first().boundingBox()]);
  expect(note!.y + note!.height).toBeLessThanOrEqual(first!.y);
});
