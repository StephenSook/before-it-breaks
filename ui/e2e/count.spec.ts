import { expect, test, type Page } from '@playwright/test';
import type { CaseName } from '../dev/cases.ts';

/** How long each call of the pretend backend takes. The clock only moves when a test says so. */
const CALL = 2_000;
/** The scan, the repair, the board and the start of the check come before the first read. */
const BEFORE_READS = 4;

async function begin(page: Page, play: CaseName, motion: boolean): Promise<void> {
  // The way in is skipped. The motion that this test is about starts after it.
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.clock.install();
  await page.clock.pauseAt(new Date(Date.now() + 2000));
  await page.goto(`/dev.html?case=${play}&speed=${CALL}`);
  await expect(page.locator('h1')).toBeVisible();
  if (motion) await page.emulateMedia({ reducedMotion: 'no-preference' });
  await page.getByRole('button', { name: 'Show me on a sample app', exact: true }).evaluate((button: HTMLButtonElement) => button.click());
}

const calls = async (page: Page, n: number): Promise<void> => {
  for (let i = 0; i < n; i += 1) await page.clock.runFor(CALL);
};

const frame = (page: Page, which: string) => page.locator(`[data-which="${which}"]`);
/** What each frame shows now: its state and the words under it. */
const board = (page: Page): Promise<string[]> =>
  page.locator('.answer-box').evaluateAll((boxes) => boxes.map((box) => `${(box as HTMLElement).dataset.state} ${(box.querySelector('.value') as HTMLElement).innerText.replace(/\s+/g, ' ').trim()}`));

/** How many items the picture of our own count shows as lit. It says so itself, and its pixels are checked below. */
const lit = async (page: Page): Promise<number> => Number(await frame(page, 'walk').locator('canvas').getAttribute('data-lit'));

interface Picture {
  /** Lit and dark pixels of the whole picture. */
  lit: number;
  dark: number;
  /** True when every lit square stands before every dark one, read like a page: row by row, from the left. */
  inOrder: boolean;
}

/** The picture of our own count, read from its own pixels. */
const picture = (page: Page): Promise<Picture> =>
  frame(page, 'walk').locator('canvas').evaluate((canvas: HTMLCanvasElement) => {
    const { data, width, height } = canvas.getContext('2d')!.getImageData(0, 0, canvas.width, canvas.height);
    const probe = document.createElement('i');
    canvas.parentElement!.append(probe);
    probe.style.color = getComputedStyle(canvas).color;
    const [r, g, b] = getComputedStyle(probe).color.match(/\d+/g)!.map(Number);
    probe.remove();
    // Read the top-left pixel of each square in screen order. On the sample, group
    // those into 10 by 5 pages before checking the order in which the ids lit up.
    const squares: { x: number; y: number; on: boolean }[] = [];
    const columns = new Set<number>();
    const rows = new Set<number>();
    let lit = 0;
    let dark = 0;
    for (let y = 0; y < height; y += 1) {
      for (let x = 0; x < width; x += 1) {
        const i = (y * width + x) * 4;
        if (data[i + 3] === 0) continue;
        const on = data[i] === r && data[i + 1] === g && data[i + 2] === b;
        if (on) lit++;
        else dark++;
        if ((x && data[i - 1]) || (y && data[i - width * 4 + 3])) continue;
        columns.add(x);
        rows.add(y);
        squares.push({ x, y, on });
      }
    }
    if (squares.length === 4641) {
      const xs = [...columns], ys = [...rows];
      const rank = ({ x, y }: { x: number; y: number }) =>
        Math.floor(ys.indexOf(y) / 5) * width + Math.floor(xs.indexOf(x) / 10);
      squares.sort((a, b) => rank(a) - rank(b));
    }
    const firstDark = squares.findIndex((s) => !s.on);
    const inOrder = squares.length > 0 && (firstDark < 0 || squares.slice(firstDark).every((s) => !s.on));
    return { lit, dark, inOrder };
  });

test('each answer is on the screen the moment its read ends, in the order of the story', async ({ page }) => {
  await begin(page, 'film', false);
  await calls(page, BEFORE_READS);
  await expect.poll(() => board(page)).toEqual(['asking -', 'waiting -', 'waiting -', 'waiting -']);
  await calls(page, 1);
  await expect.poll(() => board(page)).toEqual(['back 4,641', 'asking -', 'waiting -', 'waiting -']);
  // The sample asks for a guess here, before its second answer. That answer stays covered until the person picks,
  // also when its read has ended. After the pick it is on the screen like every other.
  await calls(page, 1);
  await expect.poll(() => board(page)).toEqual(['back 4,641', 'waiting -', 'asking -', 'waiting -']);
  await page.getByRole('button', { name: 'No total', exact: true }).click();
  await expect.poll(() => board(page)).toEqual(['back 4,641', 'back NO TOTAL 50 rows 4,591 out of sight', 'asking -', 'waiting -']);
  await calls(page, 1);
  // The repaired answer is there while a quiet read of the old code runs. Our own count has not been asked yet.
  await expect.poll(() => board(page)).toEqual(['back 4,641', 'back NO TOTAL 50 rows 4,591 out of sight', 'back 4,641', 'waiting -']);
  await expect(page.locator('.verdict')).toContainText('Asking your Jira');
  await calls(page, 1);
  await expect.poll(() => board(page)).toEqual(['back 4,641', 'back NO TOTAL 50 rows 4,591 out of sight', 'back 4,641', 'asking -']);
  await calls(page, 1);
  await expect.poll(() => board(page)).toEqual(['back 4,641', 'back NO TOTAL 50 rows 4,591 out of sight', 'back 4,641', 'back 4,641']);
  await expect(page.locator('.verdict .mark')).toHaveCount(0);
});

test('the squares of our own count fill in the order of the ids, in under 600 ms after the answer and never before it', async ({ page }) => {
  await begin(page, 'film', true);
  await calls(page, BEFORE_READS + 4);
  const walk = frame(page, 'walk');
  await expect(walk).toHaveAttribute('data-state', 'asking');
  // The whole wait for the one answer: no square is drawn for an id that has not come.
  await page.clock.runFor(CALL - 20);
  await expect(walk).toHaveAttribute('data-state', 'asking');
  await expect(walk.locator('canvas')).toHaveCount(0);
  await page.clock.runFor(20);
  // The answer is in. Its number is there at once, and the squares start from none.
  await expect(walk.locator('.num')).toHaveText('4,641');
  await expect(walk.locator('canvas')).toHaveAttribute('data-lit', '0');
  expect(await picture(page)).toMatchObject({ lit: 0, inOrder: true });
  const seen: number[] = [];
  for (let passed = 0; passed < 560; passed += 80) {
    await page.clock.runFor(80);
    const now = await picture(page);
    expect(now.inOrder, `in order after ${passed + 80} ms`).toBe(true);
    expect(await lit(page)).toBeLessThanOrEqual(4641);
    seen.push(now.lit);
  }
  // It did fill step by step, and it never went back.
  expect(new Set(seen).size).toBeGreaterThan(3);
  expect(seen).toEqual([...seen].sort((a, b) => a - b));
  // 560 ms after the answer every square is lit.
  expect(await lit(page)).toBe(4641);
  expect((await picture(page)).dark).toBe(0);
  // The same look does see a square that is out of its order: one dark spot at the start of a full board.
  await frame(page, 'walk').locator('canvas').evaluate((canvas: HTMLCanvasElement) => {
    const paper = canvas.getContext('2d')!;
    const { data, width } = paper.getImageData(0, 0, canvas.width, canvas.height);
    const first = data.findIndex((value, i) => i % 4 === 3 && value > 0);
    paper.fillStyle = 'rgb(1, 2, 3)';
    paper.fillRect(((first - 3) / 4) % width, Math.floor((first - 3) / 4 / width), 1, 1);
  });
  expect(await picture(page)).toMatchObject({ dark: 1, inOrder: false });
});

test('with less motion asked for, the squares of our own count are all there at once', async ({ page }) => {
  await begin(page, 'film', false);
  await calls(page, BEFORE_READS + 4);
  await expect(frame(page, 'walk').locator('canvas')).toHaveCount(0);
  await calls(page, 1);
  await expect(frame(page, 'walk').locator('canvas')).toHaveAttribute('data-lit', '4641');
  expect(await picture(page)).toMatchObject({ dark: 0, inOrder: true });
});

test('on a board of many pages each page of ids fills in when it has come, and nothing of the next one before', async ({ page }) => {
  await begin(page, 'big-board', true);
  await calls(page, BEFORE_READS + 4);
  const walk = frame(page, 'walk');
  await expect(walk.locator('canvas')).toHaveCount(0);
  await page.clock.runFor(CALL - 20);
  for (let pages = 1; pages <= 8; pages += 1) {
    await expect(walk.locator('.num')).toHaveCount(pages === 1 ? 0 : 1);
    await page.clock.runFor(20);
    const arrived = pages * 5_000;
    await expect(walk.locator('.num')).toHaveText(arrived.toLocaleString('en-US'));
    // At the moment of the answer the picture still shows the pages before it, and no more.
    await expect(walk.locator('canvas')).toHaveAttribute('data-lit', String(arrived - 5_000));
    await page.clock.runFor(560);
    expect(await lit(page)).toBe(arrived);
    const now = await picture(page);
    expect(now.inOrder).toBe(true);
    expect(now.dark > 0).toBe(pages < 8);
    if (pages === 8) break;
    // The rest of the wait for the next page: the picture stays as it is.
    await page.clock.runFor(CALL - 560 - 20);
    expect(await lit(page)).toBe(arrived);
    expect((await picture(page)).lit).toBe(now.lit);
  }
});
