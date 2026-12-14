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
  /** How many items one square stands for. 1 whenever the board fits. */
  each: number;
}

/** The smallest step, in page pixels: a square of 2 and a gap of 1. Below this a square can't be told from its neighbour. */
const STEP_MIN = 3;
/** The biggest step, in page pixels, however few items there are. */
const STEP_MAX = 26;

const NOTHING: Board = { cols: 0, rows: 0, step: 0, side: 0, cells: 0, each: 1 };

const sideOf = (step: number): number => step - Math.max(1, Math.round(step * 0.3));
/** How many squares fit along one edge. The last square needs no gap after it. */
const along = (length: number, step: number): number => Math.max(0, Math.floor((length - sideOf(step)) / step) + 1);

/**
 * The board for `total` items in a box of `width` by `height` screen pixels. `ratio` is how many screen pixels
 * make one page pixel. One square is one item whenever that fits. When it can't, one square stands for `each` items.
 */
export function layOut(width: number, height: number, total: number, ratio: number): Board {
  if (!(width > 0) || !(height > 0) || !(total > 0) || !(ratio > 0)) return NOTHING;
  const least = Math.max(STEP_MIN, Math.floor(STEP_MIN * ratio));
  const most = Math.max(least, Math.round(STEP_MAX * ratio));
  const room = (step: number): number => along(width, step) * along(height, step);

  let step = Math.min(most, Math.max(least, Math.floor(Math.sqrt((width * height) / total))));
  while (step < most && room(step + 1) >= total) step += 1;
  while (step > least && room(step) < total) step -= 1;
  if (room(step) === 0) return NOTHING;
  const each = Math.max(1, Math.ceil(total / room(step)));
  const cells = Math.ceil(total / each);

  // A whole block when one is near: a ragged last row can look like a loss.
  for (let tried = step; tried >= Math.max(least, Math.ceil(step * 0.8)); tried -= 1) {
    const across = along(width, tried);
    const down = along(height, tried);
    for (let cols = across; cols >= 1 && cells / cols <= down; cols -= 1) {
      if (cells % cols === 0 && cols * tried >= width * 0.6) return { cols, rows: cells / cols, step: tried, side: sideOf(tried), cells, each };
    }
  }
  // If not, a block with the shape of the box, so it sits in the middle with the same space on every side.
  const across = along(width, step);
  const down = along(height, step);
  let cols = Math.min(across, cells, Math.max(1, Math.ceil(Math.sqrt((cells * width) / height))));
  while (cols < across && Math.ceil(cells / cols) > down) cols += 1;
  return { cols, rows: Math.ceil(cells / cols), step, side: sideOf(step), cells, each };
}

/**
 * How many squares are lit when `lit` of `total` items came back. One for each item when a square is an item.
 * When a square stands for many, a loss still leaves a dark square, and an answer that brought anything still lights one.
 */
export function litSquares(board: Board, total: number, lit: number): number {
  if (board.cells === 0 || lit <= 0) return 0;
  if (lit >= total) return board.cells;
  if (board.each === 1) return Math.min(board.cells, lit);
  if (board.cells === 1) return 0;
  return Math.min(board.cells - 1, Math.max(1, Math.round(lit / board.each)));
}
