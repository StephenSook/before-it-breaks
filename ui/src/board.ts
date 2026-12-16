// How a board of squares is laid out. Plain arithmetic in the screen's own whole pixels,
// so every square has sharp edges and a test can check the layout without a browser.

export interface Board {
  cols: number;
  rows: number;
  /** From one square to the next, in screen pixels. */
  step: number;
  /** One square's width and height, in screen pixels. */
  side: number;
  /** How many squares are drawn. */
  cells: number;
  /** Rows at the start with a square each, even when the remaining items have to share. */
  singles: number;
  /** How many items a square after those rows stands for, at most. */
  each: number;
}

/** The biggest step, in page pixels, however few items there are. */
const STEP_MAX = 26;

const NOTHING: Board = { cols: 0, rows: 0, step: 0, side: 0, cells: 0, singles: 0, each: 1 };

const sideOf = (step: number): number => step - Math.max(1, Math.round(step * 0.3));
/** How many squares fit along one edge. The last square needs no gap after it. */
const along = (length: number, step: number): number => Math.max(0, Math.floor((length - sideOf(step)) / step) + 1);

/**
 * The board for `total` items in a box of `width` by `height` screen pixels. `ratio` is how many screen pixels
 * make one page pixel. Reserve a square per row read before grouping the items known only by count.
 */
export function layOut(width: number, height: number, total: number, ratio: number, read = 0): Board {
  if (!(width > 0) || !(height > 0) || !(total > 0) || !(ratio > 0)) return NOTHING;
  const room = (step: number): number => along(width, step) * along(height, step);
  // Use a finer grid when it lets every item fit. Keep a gap of at least one screen pixel.
  const normal = Math.max(3, Math.floor(3 * ratio));
  const fine = Math.max(2, Math.floor(2 * ratio));
  const least = room(normal) < total && room(fine) >= total ? fine : normal;
  let step = Math.max(least, Math.round(STEP_MAX * ratio));
  while (step > least && room(step) < total) step -= 1;
  const capacity = room(step);
  if (!capacity) return NOTHING;
  const singles = Math.min(read, total <= capacity ? total : capacity - 1);
  const each = total <= capacity ? 1 : Math.ceil((total - singles) / (capacity - singles));
  const cells = singles + Math.ceil((total - singles) / each);

  // A whole block when one is near: a ragged last row can look like a loss.
  for (let tried = step; tried >= Math.max(least, Math.ceil(step * 0.8)); tried -= 1) {
    const across = along(width, tried);
    const down = along(height, tried);
    for (let cols = across; cols >= 1 && cells / cols <= down; cols -= 1) {
      if (cells % cols === 0 && cols * tried >= width * 0.6) return { cols, rows: cells / cols, step: tried, side: sideOf(tried), cells, singles, each };
    }
  }
  // If not, a block with the shape of the box, so it sits in the middle with the same space on every side.
  const across = along(width, step);
  const down = along(height, step);
  let cols = Math.min(across, cells, Math.max(1, Math.ceil(Math.sqrt((cells * width) / height))));
  while (cols < across && Math.ceil(cells / cols) > down) cols += 1;
  return { cols, rows: Math.ceil(cells / cols), step, side: sideOf(step), cells, singles, each };
}

/** Where the first square stands in a picture of this size. The block sits in the middle of its frame. */
export function originOf({ cols, rows, step, side }: Board, width: number, height: number): [number, number] {
  return [Math.floor((width - (cols - 1) * step - side) / 2), Math.floor((height - (rows - 1) * step - side) / 2)];
}

/**
 * The square under a point of the picture, counted from 0, or null where there is none. The gap after a square
 * belongs to that square, so a pointer that is anywhere in the block is on one of them.
 */
export function squareAt(board: Board, width: number, height: number, x: number, y: number): number | null {
  if (board.cells === 0) return null;
  const [left, top] = originOf(board, width, height);
  const col = Math.floor((x - left) / board.step);
  const row = Math.floor((y - top) / board.step);
  if (col < 0 || row < 0 || col >= board.cols || row >= board.rows) return null;
  const square = row * board.cols + col;
  return square < board.cells ? square : null;
}

/** The first item that a square stands for, counted from 1. */
export const itemOf = ({ singles, each }: Board, square: number): number =>
  1 + (square < singles ? square : singles + (square - singles) * each);

/** The square that holds an item, when items are counted from 1. */
export const squareOf = ({ singles, each }: Board, item: number): number =>
  item <= singles ? item - 1 : singles + Math.floor((item - singles - 1) / each);

/**
 * Where a key moves to from one square: the arrows go one square or one row, Home and End go to the ends. It stays
 * among the first `most` squares, which are the ones that can be picked, and any other key moves nothing.
 */
export function stepTo(board: Board, from: number, key: string, most: number): number {
  const last = Math.min(most, board.cells) - 1;
  const moves: Record<string, number> = { ArrowLeft: from - 1, ArrowRight: from + 1, ArrowUp: from - board.cols, ArrowDown: from + board.cols, Home: 0, End: last };
  const to = moves[key];
  return to === undefined || to < 0 || to > last ? from : to;
}

/**
 * How many squares are lit when `lit` of `total` items came back. One for each item when a square is an item.
 * When a square stands for many, a loss still leaves a dark square, and an answer that brought anything still lights one.
 */
export function litSquares(board: Board, total: number, lit: number): number {
  if (board.cells === 0 || lit <= 0) return 0;
  if (lit >= total) return board.cells;
  return Math.min(board.cells - 1, squareOf(board, lit) + 1);
}
