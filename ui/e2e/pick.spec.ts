import { expect, test, type Page } from '@playwright/test';
import { layOut, offsetOf, originOf, type Board } from '../src/board.ts';
import { open, press, sample, toVerdict } from './helpers.ts';
import { STILL_SIZES, still } from './stills.ts';

interface Drawn {
  board: Board;
  /** The point on the page that lies in the middle of one square. */
  at: (square: number) => { x: number; y: number };
  /** How light the middle of one square is drawn: the sum of its red, green and blue. */
  shade: (square: number) => Promise<number>;
}

/** The board of the repaired answer as it is drawn now, laid out here by the same arithmetic as the page uses. */
async function boardOf(page: Page): Promise<Drawn> {
  const canvas = page.locator('[data-which="new"] .plot > canvas');
  const drawn = await canvas.evaluate((node: HTMLCanvasElement) => {
    const { left, top, width } = node.getBoundingClientRect();
    return { left, top, shown: width, width: node.width, height: node.height, ratio: window.devicePixelRatio, lit: Number(node.dataset.lit) };
  });
  const board = layOut(drawn.width, drawn.height, Math.max(4641, drawn.lit), drawn.ratio, 50);
  const [left, top] = originOf(board, drawn.width, drawn.height);
  const scale = drawn.shown / drawn.width;
  const inside = (square: number): [number, number] => {
    const [x, y] = offsetOf(board, square);
    return [left + x + board.side / 2, top + y + board.side / 2];
  };
  return {
    board,
    at: (square) => ({ x: drawn.left + inside(square)[0] * scale, y: drawn.top + inside(square)[1] * scale }),
    shade: (square) => canvas.evaluate((node: HTMLCanvasElement, [x, y]) => [...node.getContext('2d')!.getImageData(Math.floor(x!), Math.floor(y!), 1, 1).data].slice(0, 3).reduce((sum, part) => sum + part, 0), inside(square)),
  };
}

test('a small pointer slip while pressing the first square still hides item 1', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 720 });
  await toVerdict(page, 'film');
  const { board } = await boardOf(page);
  expect(board.cells).toBe(4641);
  expect(board.cols).toBeGreaterThan(50);
  // Find the first painted pixel independently of the grid maths used to interpret a click.
  const { x, y } = await page.getByRole('slider').evaluate((canvas: HTMLCanvasElement) => {
    const { width, height } = canvas;
    const pixels = canvas.getContext('2d')!.getImageData(0, 0, width, height).data;
    const first = pixels.findIndex((value, i) => i % 4 === 3 && value > 0);
    if (first < 0) throw new Error('The board is empty');
    const index = Math.floor(first / 4);
    const box = canvas.getBoundingClientRect();
    return { x: box.left + (index % width) * box.width / width, y: box.top + Math.floor(index / width) * box.height / height };
  });
  await page.mouse.move(x, y);
  await expect(page.getByRole('slider')).toHaveAttribute('aria-valuetext', 'Item 1');
  await page.mouse.down();
  await page.mouse.move(x, y + board.step);
  await page.mouse.up();
  await expect(page.locator('.verdict')).toHaveText('We hid DEMO-1. Both totals stayed at 4,641. The item check noticed. Caught.');
  await expect(page.locator('[data-which="new"] .num')).toHaveText('4,641');
});

test('the first 50 squares name the rows read from a backlog of 4,641', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 720 });
  await toVerdict(page, 'film');
  const slider = page.getByRole('slider', { name: 'Item to hide' });
  for (const position of [1, 50, 51]) {
    const drawn = await boardOf(page);
    expect(drawn.board.cells).toBe(4641);
    const { x, y } = drawn.at(position - 1);
    await page.mouse.move(x, y);
    await expect(slider).toHaveAttribute('aria-valuenow', String(position));
    await expect(slider).toHaveAttribute('title', `Item ${position}`);
    await page.mouse.click(x, y);
    const read = position <= 50;
    await expect(page.locator('.verdict')).toHaveText(read ? `We hid DEMO-${position}. Both totals stayed at 4,641. The item check noticed. Caught.` : 'The code only counted this item. Caught.');
    await expect(page.locator('[data-which="new"] .num')).toHaveText(read ? '4,641' : '4,640');
    await page.mouse.move(5, 5);
    expect(await (await boardOf(page)).shade(position - 1)).toBeLessThan(200);
    await press(page, 'Put it back');
  }
});

test('a click picks the item to hide: one that the code read is named, one further down lowers the count', async ({ page }) => {
  await page.setViewportSize(STILL_SIZES[0]);
  await toVerdict(page, 'film');
  await expect(page.locator('.hint')).toHaveText('Click any square.');
  const start = await boardOf(page);
  expect(start.board.each).toBe(1);
  // The pointer on a square sets it apart: its neighbours go dark around it, and it stays lit itself.
  const seventh = start.at(6);
  expect(await start.shade(7)).toBeGreaterThan(500);
  await page.mouse.move(seventh.x, seventh.y);
  await expect.poll(() => start.shade(7)).toBeLessThan(100);
  expect(await start.shade(6)).toBeGreaterThan(600);
  await still(page, 'w3-1-click-any-square');
  await page.mouse.click(seventh.x, seventh.y);
  await expect(page.locator('.verdict')).toHaveText('We hid DEMO-7. Both totals stayed at 4,641. The item check noticed. Caught.');
  await expect(page.locator('[data-which="new"] .num')).toHaveText('4,641');
  await page.mouse.move(5, 5);
  // The square of that item is dark now, and the one before it is still lit.
  expect(await (await boardOf(page)).shade(6)).toBeLessThan(200);
  expect(await (await boardOf(page)).shade(5)).toBeGreaterThan(600);
  await expect(page.getByRole('button', { name: 'Put it back' })).toHaveClass(/act-main/);
  await still(page, 'w3-2-picked-item');
  // Another square can be picked while the first test is shown. This one lies far past the 50 rows that the code read.
  // The still switches to phone size. Wait for the canvas to redraw at the original size before aiming.
  await expect.poll(async () => (await boardOf(page)).board).toEqual(start.board);
  const far = (await boardOf(page)).at(2316);
  await page.mouse.move(far.x, far.y);
  await expect(page.getByRole('slider')).toHaveAttribute('aria-valuenow', '2317');
  await page.mouse.click(far.x, far.y);
  await expect(page.locator('.verdict')).toHaveText('The code only counted this item. Caught.');
  await expect(page.locator('[data-which="new"] .num')).toHaveText('4,640');
  await page.mouse.move(5, 5);
  const after = await boardOf(page);
  const dark = await after.shade(2316);
  expect(dark).toBeLessThan(await after.shade(2315));
  expect(dark).toBeLessThan(await after.shade(4640));
  await still(page, 'w3-3-picked-far');
  await press(page, 'Put it back');
  await expect(page.locator('.verdict .mark')).toHaveText('Same answer');
});

test('the arrow keys move over the squares and Enter picks one', async ({ page }) => {
  await page.setViewportSize(STILL_SIZES[0]);
  await toVerdict(page, 'film');
  const board = page.getByRole('slider', { name: 'Item to hide' });
  for (let tab = 0; tab < 12 && !(await board.evaluate((node) => node === document.activeElement)); tab += 1) await page.keyboard.press('Tab');
  await expect(board).toBeFocused();
  expect(await board.evaluate((node) => [getComputedStyle(node).outlineStyle, Number.parseFloat(getComputedStyle(node).outlineWidth) >= 2])).toEqual(['solid', true]);
  await expect(board).toHaveAttribute('aria-valuetext', 'Item 1');
  for (const key of ['ArrowRight', 'ArrowRight', 'ArrowRight', 'ArrowLeft', 'ArrowUp']) await page.keyboard.press(key);
  await expect(board).toHaveAttribute('aria-valuenow', '3');
  await expect(board).toHaveAttribute('aria-valuetext', 'Item 3');
  // The ring stands on the third square: that one is lit, and the fourth is dark beside it.
  const drawn = await boardOf(page);
  expect([await drawn.shade(2), await drawn.shade(3)].map((shade) => shade > 400)).toEqual([true, false]);
  await still(page, 'w3-4-keys');
  await page.keyboard.press('Enter');
  await expect(page.locator('.verdict')).toHaveText('We hid DEMO-3. Both totals stayed at 4,641. The item check noticed. Caught.');
});

test('the keys go on from the square under the pointer, and Enter hides the one that is marked', async ({ page }) => {
  await page.setViewportSize(STILL_SIZES[0]);
  await toVerdict(page, 'film');
  const board = page.getByRole('slider', { name: 'Item to hide' });
  const drawn = await boardOf(page);
  // The pointer rests on the seventh square. Then the keyboard takes over.
  const seventh = drawn.at(6);
  await page.mouse.move(seventh.x, seventh.y);
  await board.focus();
  await expect(board).toHaveAttribute('aria-valuetext', 'Item 7');
  await page.keyboard.press('ArrowRight');
  await expect(board).toHaveAttribute('aria-valuetext', 'Item 8');
  // The mark went with the keys: the eighth square stands alone and lit, and the seventh is dark beside it.
  await expect.poll(async () => [(await drawn.shade(7)) > 400, (await drawn.shade(6)) > 400]).toEqual([true, false]);
  await page.keyboard.press('Enter');
  await expect(page.locator('.verdict')).toHaveText('We hid DEMO-8. Both totals stayed at 4,641. The item check noticed. Caught.');
});

// Read pixels in screen order, then assemble the 10 by 5 pages without using the layout code.
async function painted(page: Page, which: string) {
  return page.locator(`[data-which="${which}"] canvas`).evaluate((canvas: HTMLCanvasElement) => {
    const { width, height } = canvas;
    const box = canvas.getBoundingClientRect();
    const pixels = canvas.getContext('2d')!.getImageData(0, 0, width, height).data;
    const squares = [];
    const ink = (i: number) => pixels[i * 4 + 3];
    for (let i = 0; i < width * height; i += 1) {
      if (!ink(i) || (i % width && ink(i - 1)) || ink(i - width)) continue;
      let side = 1;
      while (i % width + side < width && ink(i + side)) side += 1;
      squares.push({
        x: box.left + (i % width + side / 2) * box.width / width,
        y: box.top + (Math.floor(i / width) + side / 2) * box.height / height,
        colour: pixels.slice(i * 4, i * 4 + 3).join(','),
      });
    }
    if (squares.length === 4641) {
      const rows = [...new Set(squares.map((s) => s.y))];
      const pageRow = (y: number) => Math.floor(rows.indexOf(y) / 5);
      const columns = [...new Set(squares.map((s) => s.x))].sort((a, b) => a - b);
      const group = (x: number) => Math.floor(columns.indexOf(x) / 10);
      squares.sort((a, b) => pageRow(a.y) - pageRow(b.y) || group(a.x) - group(b.x) || a.y - b.y || a.x - b.x);
    }
    return { squares, lit: Number(canvas.dataset.lit) };
  });
}

for (const [width, height] of [[205, 205], [300, 300], [157, 92], [960, 737]] as const) {
  const inFrame = width === 960;
  test(`painted squares in a ${width}x${height} ${inFrame ? 'Jira frame' : 'board'} pick the matching row and count`, async ({ page }) => {
    const slider = page.getByRole('slider');
    if (inFrame) {
      await page.setViewportSize({ width, height });
      await open(page, 'two-calls');
      await sample(page);
      await expect(slider).toBeVisible();
    } else {
      await toVerdict(page, 'film');
      await page.locator('[data-which="new"] .plot').evaluate((plot, size) => {
        plot.style.cssText = `position:fixed;left:100px;top:100px;padding:0;border:0;width:${size.width}px;height:${size.height}px`;
      }, { width, height });
      await expect(slider).toHaveAttribute('width', String(width));
      await expect(slider).toHaveAttribute('height', String(height));
    }
    const picture = await painted(page, 'new');
    expect(picture.lit).toBe(4641);
    if (width === 205 || inFrame) {
      // The page boundary has a wider gap than the space between two items.
      const first = picture.squares[0]!;
      const step = picture.squares[1]!.x - first.x;
      expect(picture.squares[50]!.x - picture.squares[9]!.x).toBeGreaterThan(step + 1);
      const page = picture.squares.filter((s) => s.colour === first.colour);
      expect(page).toHaveLength(50);
      expect(new Set(page.map((s) => s.x)).size).toBe(10);
      expect(new Set(page.map((s) => s.y)).size).toBe(5);
      await expect(slider.locator('..').locator('.read-page')).toBeVisible();
    }
    const positions = [1, 50, 51, 203];
    for (const position of positions) {
      const { x, y } = picture.squares[position - 1]!;
      await page.mouse.click(x, y);
      await expect(page.locator('.verdict')).toContainText(position <= 50 ? `We hid DEMO-${position}.` : 'The code only counted this item.');
      await page.mouse.move(0, 0);
      await press(page, 'Put it back');
    }
    await slider.focus();
    await page.keyboard.press('End');
    await page.keyboard.press('Home');
    await expect(slider).toHaveAttribute('aria-valuenow', '1');
    await page.keyboard.press('ArrowRight');
    await expect(slider).toHaveAttribute('aria-valuenow', '2');
    await page.keyboard.press('Home');
    await page.keyboard.press('Enter');
    await expect(page.locator('.verdict')).toContainText('We hid DEMO-1.');
    // At 157 by 92 the first 50 keep their own squares, then ten squares make a page.
    const each = width === 157 ? 5 : 1;
    expect(picture.squares).toHaveLength(50 + Math.ceil((4641 - 50) / each));
    expect(await page.evaluate(() => window.pretendSaw.picks)).toEqual([1, 50, 51, 51 + (203 - 51) * each, 1]);
  });
}

test('the rows read stand out in the same places on New address and Repaired', async ({ page }) => {
  await toVerdict(page, 'film');
  const { squares } = await painted(page, 'new');
  const swap = await painted(page, 'swap');
  expect(swap.lit).toBe(50);
  expect(squares).toHaveLength(4641);
  const read = squares[0]!.colour;
  expect(new Set(squares.slice(0, swap.lit).map((square) => square.colour))).toEqual(new Set([read]));
  expect(new Set(squares.slice(swap.lit).map((square) => square.colour))).not.toContain(read);
  expect(swap.squares.filter((square) => square.colour === read)).toHaveLength(swap.lit);
});
