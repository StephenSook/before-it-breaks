import { useLayoutEffect, useRef } from 'react';
import { layOut, litSquares } from './board.ts';

interface FieldProps {
  /** How many items the board holds. Every frame of one proof gets the same number, so the frames can be compared. */
  total: number;
  /** How many of them this answer brought back. The rest are drawn dark. */
  lit: number;
  /** Marks the place of the first item that is not there. For the test that hides one. */
  marked?: boolean;
  /** Told how many items one square stands for, each time the board is drawn. 1 when a square is an item. */
  onScale?: ((each: number) => void) | undefined;
}

/** A square line, drawn as four bars so that every edge lies on whole pixels. */
function ring(paper: CanvasRenderingContext2D, x: number, y: number, size: number, line: number): void {
  paper.fillRect(x, y, size, line);
  paper.fillRect(x, y + size - line, size, line);
  paper.fillRect(x, y + line, line, size - line * 2);
  paper.fillRect(x + size - line, y + line, line, size - line * 2);
}

/** Draws the board and says how many items one square stands for. 0 when there was nothing to draw on. */
function paint(canvas: HTMLCanvasElement, total: number, lit: number, marked: boolean): number {
  const paper = canvas.getContext('2d');
  if (!paper) return 0;
  const ratio = window.devicePixelRatio || 1;
  // The browser puts a picture on whole screen pixels. The board uses the very same ones, so no square is stretched.
  const box = canvas.getBoundingClientRect();
  const width = Math.round(box.right * ratio) - Math.round(box.left * ratio);
  const height = Math.round(box.bottom * ratio) - Math.round(box.top * ratio);
  if (width <= 0 || height <= 0) return 0;
  if (canvas.width !== width) canvas.width = width;
  if (canvas.height !== height) canvas.height = height;
  paper.clearRect(0, 0, width, height);
  const board = layOut(width, height, total, ratio);
  const { cols, rows, step, side, cells } = board;
  if (cells === 0) return 0;

  // The block sits in the middle of its frame.
  const left = Math.floor((width - (cols - 1) * step - side) / 2);
  const top = Math.floor((height - (rows - 1) * step - side) / 2);
  const at = (i: number): [number, number] => [left + (i % cols) * step, top + Math.floor(i / cols) * step];
  const on = litSquares(board, total, lit);
  const look = getComputedStyle(canvas);

  paper.fillStyle = look.color;
  for (let i = 0; i < on; i += 1) paper.fillRect(...at(i), side, side);

  // What did not come back. A big square is drawn as an outline, so it is told apart by shape. A small one is dark.
  const hollow = side >= 6 * ratio;
  const thin = Math.max(1, Math.round(ratio));
  paper.fillStyle = look.getPropertyValue(hollow ? '--square-hollow' : '--square-dim').trim();
  for (let i = on; i < cells; i += 1) {
    const [x, y] = at(i);
    if (hollow) ring(paper, x, y, side, thin);
    else paper.fillRect(x, y, side, side);
  }

  if (marked && on < cells) {
    const [x, y] = at(on);
    const room = Math.round((hollow ? 3 : 5) * ratio);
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
export function DotField({ total, lit, marked = false, onScale }: FieldProps) {
  const ref = useRef<HTMLCanvasElement>(null);
  useLayoutEffect(() => {
    const canvas = ref.current;
    if (!canvas) return undefined;
    const draw = (): void => {
      const each = paint(canvas, total, lit, marked);
      if (each > 0) onScale?.(each);
    };
    draw();
    // A frame that changes size is drawn again as it stands.
    const observer = new ResizeObserver(draw);
    observer.observe(canvas);
    return () => observer.disconnect();
  }, [total, lit, marked, onScale]);
  return <canvas ref={ref} aria-hidden="true" />;
}
