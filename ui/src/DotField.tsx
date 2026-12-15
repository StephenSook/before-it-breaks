import { useLayoutEffect, useRef } from 'react';
import { layOut, litSquares } from './board.ts';
import { milliseconds } from './wayin.ts';

interface FieldProps {
  /** How many items the board holds. Every frame of one proof gets the same number, so the frames can be compared. */
  total: number;
  /** How many of them this answer brought back. The rest are drawn dark. */
  lit: number;
  /** Marks the place of the first item that is not there. For the test that hides one. */
  marked?: boolean;
  /** One item that is out although the count is whole, counted from 0. Its square goes dark and its place is marked. */
  out?: number | null;
  /** Told how many items one square stands for, each time the board is drawn. 1 when a square is an item. */
  onScale?: ((each: number) => void) | undefined;
  /**
   * For a count that comes in while a person looks. More items light up one after the other, in their own order, in the
   * time of `--time-fill`. It starts when they have come, so no square is ever lit for an item that is not here yet.
   */
  fill?: boolean;
}

/** A square line, drawn as four bars so that every edge lies on whole pixels. */
function ring(paper: CanvasRenderingContext2D, x: number, y: number, size: number, line: number): void {
  paper.fillRect(x, y, size, line);
  paper.fillRect(x, y + size - line, size, line);
  paper.fillRect(x, y + line, line, size - line * 2);
  paper.fillRect(x + size - line, y + line, line, size - line * 2);
}

/**
 * Puts the picture on whole screen pixels inside its frame, and gives its size in them. A frame can start and end
 * between two pixels, and a picture laid there is stretched and goes soft. So the picture takes the whole pixels
 * that lie inside the frame's own room, and no others. Where a page pixel is a whole number of screen pixels,
 * it also starts and ends on whole page pixels, because some browsers place a picture by those.
 */
function fit(canvas: HTMLCanvasElement, ratio: number): [number, number] {
  const frame = canvas.parentElement;
  if (!frame) return [0, 0];
  const outer = frame.getBoundingClientRect();
  const style = getComputedStyle(frame);
  const px = (value: string): number => Number.parseFloat(value) || 0;
  const border = { left: px(style.borderLeftWidth), top: px(style.borderTopWidth) };
  const grid = Number.isInteger(ratio) ? ratio : 1;
  const up = (edge: number): number => Math.ceil((edge * ratio - 0.01) / grid) * grid;
  const down = (edge: number): number => Math.floor((edge * ratio + 0.01) / grid) * grid;
  const left = up(outer.left + border.left + px(style.paddingLeft));
  const right = down(outer.right - px(style.borderRightWidth) - px(style.paddingRight));
  const top = up(outer.top + border.top + px(style.paddingTop));
  const bottom = down(outer.bottom - px(style.borderBottomWidth) - px(style.paddingBottom));
  // Its place is counted from the inside of the frame's line, where the page counts it too.
  canvas.style.left = `${left / ratio - outer.left - border.left}px`;
  canvas.style.top = `${top / ratio - outer.top - border.top}px`;
  canvas.style.width = `${(right - left) / ratio}px`;
  canvas.style.height = `${(bottom - top) / ratio}px`;
  return [right - left, bottom - top];
}

/** Draws the board and says how many items one square stands for. 0 when there was nothing to draw on. */
function paint(canvas: HTMLCanvasElement, total: number, lit: number, marked: boolean, out: number | null): number {
  const paper = canvas.getContext('2d');
  if (!paper) return 0;
  const ratio = window.devicePixelRatio || 1;
  const [width, height] = fit(canvas, ratio);
  if (width <= 0 || height <= 0) return 0;
  if (canvas.width !== width) canvas.width = width;
  if (canvas.height !== height) canvas.height = height;
  paper.clearRect(0, 0, width, height);
  canvas.dataset.lit = String(lit);
  const board = layOut(width, height, total, ratio);
  const { cols, rows, step, side, cells } = board;
  if (cells === 0) return 0;

  // The block sits in the middle of its frame.
  const left = Math.floor((width - (cols - 1) * step - side) / 2);
  const top = Math.floor((height - (rows - 1) * step - side) / 2);
  const at = (i: number): [number, number] => [left + (i % cols) * step, top + Math.floor(i / cols) * step];
  const on = litSquares(board, total, lit);
  const look = getComputedStyle(canvas);
  // The square of the one item that is out. It is one of the squares that would be lit.
  const gone = out !== null && out >= 0 && on > 0 ? Math.min(on - 1, Math.floor(out / board.each)) : -1;

  paper.fillStyle = look.color;
  for (let i = 0; i < on; i += 1) if (i !== gone) paper.fillRect(...at(i), side, side);

  // What did not come back. A big square is drawn as an outline, so it is told apart by shape. A small one is dark.
  const hollow = side >= 6 * ratio;
  const thin = Math.max(1, Math.round(ratio));
  paper.fillStyle = look.getPropertyValue(hollow ? '--square-hollow' : '--square-dim').trim();
  for (const i of [...(gone < 0 ? [] : [gone]), ...Array.from({ length: cells - on }, (_, n) => on + n)]) {
    const [x, y] = at(i);
    if (hollow) ring(paper, x, y, side, thin);
    else paper.fillRect(x, y, side, side);
  }

  const place = gone >= 0 ? gone : marked && on < cells ? on : -1;
  if (place >= 0) {
    const [x, y] = at(place);
    const room = Math.round((hollow ? 3 : 7) * ratio);
    const line = Math.max(2, Math.round(2 * ratio));
    const size = side + (room + line) * 2;
    // Kept inside the picture, also when the place is at its edge.
    const edge = (start: number, most: number): number => Math.max(0, Math.min(most - size, start - room - line));
    // Only the one square is out. The line around it is drawn over its neighbours and puts none of them out.
    paper.fillStyle = look.getPropertyValue('--square-mark').trim();
    ring(paper, edge(x, width), edge(y, height), size, line);
  }
  return board.each;
}

/**
 * The picture of one answer: a square for each item on the board, lit when this answer brought it back.
 * The number beside it says the same thing in text, so the picture is hidden from a screen reader.
 */
export function DotField({ total, lit, marked = false, out = null, onScale, fill = false }: FieldProps) {
  const ref = useRef<HTMLCanvasElement>(null);
  /** How many items are drawn as lit now. While the squares fill it runs up to `lit`, and it is never above it. */
  const shown = useRef(0);
  useLayoutEffect(() => {
    const canvas = ref.current;
    if (!canvas) return undefined;
    const draw = (): void => {
      const each = paint(canvas, total, Math.floor(shown.current), marked, out);
      if (each > 0) onScale?.(each);
    };
    const from = shown.current;
    // A person who asked for less motion, and every picture that is no running count, has it all at once.
    const ms = fill && lit > from && matchMedia('(prefers-reduced-motion: no-preference)').matches ? milliseconds(getComputedStyle(canvas).getPropertyValue('--time-fill')) : 0;
    const start = performance.now();
    let next = 0;
    const step = (): void => {
      // By the clock and not by the number of drawings, so a slow screen is done just as soon.
      const part = ms > 0 ? Math.min(1, (performance.now() - start) / ms) : 1;
      shown.current = from + (lit - from) * (1 - (1 - part) ** 2);
      draw();
      if (part < 1) next = requestAnimationFrame(step);
    };
    step();
    // A frame that changes size is drawn again as it stands.
    const observer = new ResizeObserver(draw);
    if (canvas.parentElement) observer.observe(canvas.parentElement);
    return () => {
      cancelAnimationFrame(next);
      observer.disconnect();
    };
  }, [total, lit, marked, out, onScale, fill]);
  return <canvas ref={ref} aria-hidden="true" />;
}
