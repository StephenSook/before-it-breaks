import { describe, expect, it } from 'vitest';
import { itemOf, layOut, litSquares, offsetOf, originOf, squareAt, squareOf, stepTo } from '../src/board.ts';

/** The film's board. Typed here once, so that no source file holds it. */
const FILM = 4641;

/** The space a board takes, in the same pixels as the box it was laid out in. */
const sizeOf = ({ cols, rows, step, side }: ReturnType<typeof layOut>): [number, number] => [(cols - 1) * step + side, (rows - 1) * step + side];

describe('Jira pages', () => {
  it.each([[205, 205, FILM], [161, 53, FILM], [243, 174, 40_000]])('groups the counted rows in %i by %i, total %i', (width, height, total) => {
    const board = layOut(width, height, total, 1, 50);
    const page = board.page!;
    expect(page).toBeDefined();
    expect(page.wide * page.high * board.each).toBe(50);
    expect(page.dx - page.wide * board.step).toBeGreaterThanOrEqual(2);
    expect(page.dy - page.high * board.step).toBeGreaterThanOrEqual(2);
    expect(board.singles).toBe(50);
    const [left, top] = originOf(board, width, height);
    for (let i = 0; i < board.cells; i++) {
      const [x, y] = offsetOf(board, i);
      if (left + x + board.side > width || top + y + board.side > height ||
          squareAt(board, width, height, left + x, top + y) !== i) throw new Error('Missed square ' + i);
    }
    expect(stepTo(board, 49, 'ArrowRight', board.cells)).toBe(50);
    const below = stepTo(board, 49, 'ArrowDown', board.cells);
    expect(offsetOf(board, below)[0]).toBe(offsetOf(board, 49)[0]);
    expect(offsetOf(board, below)[1]).toBeGreaterThan(offsetOf(board, 49)[1]);
    expect(stepTo(board, below, 'ArrowUp', board.cells)).toBe(49);
  });
});

describe('one square is one item', () => {
  it.each([
    [243, 174],
    [204, 207],
    [230, 186],
  ])('the film board fits a frame of %i by %i with squares of 2 on a step of 3', (width, height) => {
    const board = layOut(width, height, FILM, 1);
    expect(board).toMatchObject({ each: 1, cells: FILM, step: 3, side: 2 });
    expect(board.cols * board.rows).toBeGreaterThanOrEqual(FILM);
    expect(board.cols * (board.rows - 1)).toBeLessThan(FILM);
    const [wide, high] = sizeOf(board);
    expect(wide).toBeLessThanOrEqual(width);
    expect(high).toBeLessThanOrEqual(height);
  });

  it.each([1.25, 1.5, 2, 3])('stays one to one on a screen with %f pixels to the point', (ratio) => {
    const board = layOut(Math.round(243 * ratio), Math.round(174 * ratio), FILM, ratio);
    expect(board.each).toBe(1);
    expect(board.cells).toBe(FILM);
    expect(Number.isInteger(board.step) && Number.isInteger(board.side)).toBe(true);
    expect(board.side).toBeLessThan(board.step);
    const [wide, high] = sizeOf(board);
    expect(wide).toBeLessThanOrEqual(Math.round(243 * ratio));
    expect(high).toBeLessThanOrEqual(Math.round(174 * ratio));
  });

  it('gives a small board big squares in a whole block', () => {
    const board = layOut(236, 186, 60, 1);
    expect(board.each).toBe(1);
    expect(board.cells).toBe(60);
    expect(board.cols * board.rows).toBe(60);
    expect(board.side).toBeGreaterThanOrEqual(12);
    const [wide, high] = sizeOf(board);
    expect(wide).toBeLessThanOrEqual(236);
    expect(high).toBeLessThanOrEqual(186);
  });

  it('never makes a square bigger than its limit, however few items there are', () => {
    expect(layOut(236, 186, 1, 1)).toMatchObject({ cells: 1, cols: 1, rows: 1, step: 26 });
    expect(layOut(472, 372, 2, 2).step).toBe(52);
  });
});

describe('a board too big for one square each', () => {
  it.each([50, 17])('keeps the %i rows read separate and groups only the rest', (read) => {
    const board = layOut(157, 92, FILM, 1, read);
    expect(board.each).toBeGreaterThan(1);
    expect(litSquares(board, FILM, read)).toBe(read);
    expect(itemOf(board, read)).toBe(read + 1);
    expect(itemOf(board, read + 1)).toBe(read + 1 + board.each);
    for (let i = 0; i < board.cells; i += 1) {
      const item = itemOf(board, i);
      if (i < read) expect(item).toBe(i + 1);
      expect(squareOf(board, item)).toBe(i);
    }
    expect(squareOf(board, FILM)).toBe(board.cells - 1);
  });

  it('says how many items one square stands for, from the numbers', () => {
    const fits = layOut(243, 174, FILM, 1);
    const room = fits.cols * Math.floor((174 - fits.side) / fits.step + 1);
    const big = layOut(243, 174, 40_000, 1);
    expect(big.each).toBe(Math.ceil(40_000 / room));
    expect(big.each).toBeGreaterThan(1);
    expect(big.cells).toBe(Math.ceil(40_000 / big.each));
    expect(big.cells * big.each).toBeGreaterThanOrEqual(40_000);
    expect(big.step).toBe(3);
  });

  it('is what a phone frame gets for the film board', () => {
    const phone = layOut(157, 92, FILM, 1);
    expect(phone.each).toBeGreaterThan(1);
    expect(phone.cells).toBeLessThanOrEqual(phone.cols * phone.rows);
  });
});

describe('the squares that are lit', () => {
  const board = layOut(243, 174, FILM, 1);

  it('are one for each item that came back', () => {
    expect(litSquares(board, FILM, FILM)).toBe(FILM);
    expect(litSquares(board, FILM, 50)).toBe(50);
    expect(litSquares(board, FILM, 0)).toBe(0);
  });

  it('are exactly one fewer when one item is hidden', () => {
    expect(litSquares(board, FILM, FILM - 1)).toBe(FILM - 1);
  });

  it('never show a loss as full or a small answer as nothing, when a square stands for many', () => {
    const big = layOut(243, 174, 40_000, 1);
    expect(litSquares(big, 40_000, 40_000)).toBe(big.cells);
    expect(litSquares(big, 40_000, 39_999)).toBe(big.cells - 1);
    expect(litSquares(big, 40_000, 1)).toBe(1);
    expect(litSquares(big, 40_000, 0)).toBe(0);
    expect(Math.abs(litSquares(big, 40_000, 20_000) - big.cells / 2)).toBeLessThanOrEqual(1);
  });

  it.each([50, 51, 60, FILM, 10_000])('show the 50 that came back of %i items', (total) => {
    const drawn = layOut(243, 174, total, 1);
    const lit = litSquares(drawn, total, 50);
    expect(Math.abs(lit / drawn.cells - 50 / total)).toBeLessThan(1 / drawn.cells);
    expect(litSquares(drawn, total, total)).toBe(drawn.cells);
    if (total > 1) expect(litSquares(drawn, total, total - 1)).toBe(drawn.cells - 1);
    if (total === 60) expect(drawn.cells - lit).toBe(10);
  });

  it('are never more than the board holds', () => {
    expect(litSquares(board, FILM, FILM + 9)).toBe(FILM);
  });
});

describe('a frame with no room, or nothing to draw', () => {
  it.each([
    [0, 100, 10],
    [100, 0, 10],
    [100, 100, 0],
    [Number.NaN, 100, 10],
  ])('draws nothing for %d by %d and %d items', (width, height, total) => {
    expect(layOut(width, height, total, 1)).toMatchObject({ cells: 0, cols: 0, rows: 0 });
  });
});
