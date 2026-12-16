import { useLayoutEffect, useRef, useState, type KeyboardEvent, type MouseEvent } from 'react';
import { itemOf, layOut, litSquares, offsetOf, originOf, squareAt, squareOf, stepTo, type Board } from './board.ts';
import { milliseconds } from './wayin.ts';

/** What a board says and does when a person can pick one of its items. */
export interface Picks {
  /** Called with the place of the item, counted from 1. For a square that stands for many, it is the first of them. */
  onPick: (item: number) => void;
  /** The name of the board for a person who can't see it. */
  label: string;
  /** The words for one place, such as `Item 7`. Read out as the keys move. */
  place: (item: number) => string;
  /** One short line that says a square can be picked. Shown when the pointer rests on the board. */
  hint: string;
}

interface FieldProps {
  /** How many items the board holds. Every frame of one proof gets the same number, so the frames can be compared. */
  total: number;
  /** How many of them this answer brought back. The rest are drawn dark. */
  lit: number;
  /** How many rows the code read individually, before the items known only by count. */
  read?: number;
  /** Empty spaces for the items beyond the rows returned. */
  outline?: boolean;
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
  /** When given, a person can pick one lit square with the pointer, or with the arrow keys and Enter. */
  picks?: Picks | undefined;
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
  // All four edges of .frame.plot use the same border and mat.
  const border = Number.parseFloat(style.borderLeftWidth);
  const inset = border + Number.parseFloat(style.paddingLeft);
  const grid = Number.isInteger(ratio) ? ratio : 1;
  const up = (edge: number): number => Math.ceil((edge * ratio - 0.01) / grid) * grid;
  const down = (edge: number): number => Math.floor((edge * ratio + 0.01) / grid) * grid;
  const left = up(outer.left + inset);
  const right = down(outer.right - inset);
  const top = up(outer.top + inset);
  const bottom = down(outer.bottom - inset);
  // Its place is counted from the inside of the frame's line, where the page counts it too.
  canvas.style.left = `${left / ratio - outer.left - border}px`;
  canvas.style.top = `${top / ratio - outer.top - border}px`;
  canvas.style.width = `${(right - left) / ratio}px`;
  canvas.style.height = `${(bottom - top) / ratio}px`;
  return [right - left, bottom - top];
}

/** What the last drawing laid out: the board, and how many of its squares are lit. Empty when nothing was drawn. */
interface Drawn {
  board: Board;
  on: number;
}

/** Draws the board and says what it laid out. `aim` is the item that a person points at or stands on, counted from 1. */
function paint(canvas: HTMLCanvasElement, total: number, lit: number, read: number, outline: boolean, marked: boolean, out: number | null, aim: number | null): Drawn | null {
  const paper = canvas.getContext('2d');
  if (!paper) return null;
  const ratio = window.devicePixelRatio || 1;
  const [width, height] = fit(canvas, ratio);
  if (width <= 0 || height <= 0) return null;
  if (canvas.width !== width) canvas.width = width;
  if (canvas.height !== height) canvas.height = height;
  paper.clearRect(0, 0, width, height);
  canvas.dataset.lit = String(lit);
  const board = layOut(width, height, total, ratio, read);
  const { side, cells } = board;
  if (cells === 0) return null;

  const [left, top] = originOf(board, width, height);
  const at = (i: number): [number, number] => {
    const [x, y] = offsetOf(board, i);
    return [left + x, top + y];
  };
  const on = litSquares(board, total, lit);
  const look = getComputedStyle(canvas);
  // The square of the one item that is out. It is one of the squares that would be lit.
  const gone = out !== null && out >= 0 && on > 0 ? Math.min(on - 1, squareOf(board, out + 1)) : -1;

  const gold = look.getPropertyValue('--square-read').trim();
  const frame = canvas.parentElement!;
  const highlight = board.page && gold && read === 50 && on >= read;
  frame.toggleAttribute('data-page', !!highlight);
  if (highlight) {
    const [x, y] = offsetOf(board, read - 1);
    frame.style.setProperty('--page-x', `calc(${canvas.style.left} + ${left / ratio}px)`);
    frame.style.setProperty('--page-y', `calc(${canvas.style.top} + ${top / ratio}px)`);
    frame.style.setProperty('--page-w', `${(x + side) / ratio}px`);
    frame.style.setProperty('--page-h', `${(y + side) / ratio}px`);
  }
  paper.fillStyle = gold || look.color;
  for (let i = 0; i < on; i += 1) {
    if (i === board.singles) paper.fillStyle = look.color;
    if (i !== gone) paper.fillRect(...at(i), side, side);
  }

  // For tiny missing rows, share edges in the gaps. Keep the centre empty even at one pixel.
  const hollow = side >= 6 * ratio;
  const thin = Math.max(1, Math.round(ratio));
  paper.fillStyle = look.getPropertyValue(hollow ? '--square-hollow' : '--square-dim').trim();
  const dark = (i: number): void => {
    const [x, y] = at(i);
    if (hollow) ring(paper, x, y, side, thin);
    else if (outline) ring(paper, x - 1, y - 1, side + 2, 1);
    else paper.fillRect(x, y, side, side);
  };
  if (gone >= 0) dark(gone);
  for (let i = on; i < cells; i += 1) dark(i);

  /** Keep the mark centred. At an edge the canvas clips the line instead of drawing it over the item. */
  const around = (place: number, colour: string, alone = false): void => {
    const [x, y] = at(place);
    const room = Math.round((hollow ? 3 : 8) * ratio);
    const line = Math.max(2, Math.round(2 * ratio));
    const size = side + (room + line) * 2;
    const boxX = x - room - line;
    const boxY = y - room - line;
    if (alone) {
      // The square a person points at stands alone in its line, so it is seen among thousands of the same colour.
      paper.clearRect(boxX, boxY, size, size);
      paper.fillStyle = look.color;
      paper.fillRect(x, y, side, side);
    }
    // Only the one square is out. The line around it is drawn over its neighbours and puts none of them out.
    paper.fillStyle = look.getPropertyValue(colour).trim();
    ring(paper, boxX, boxY, size, line);
  };
  const place = gone >= 0 ? gone : marked && on < cells ? on : -1;
  if (place >= 0) {
    const lens = frame.querySelector<HTMLCanvasElement>('.loupe canvas');
    if (lens) {
      // Copy the picked square and its neighbours before either pointer or mark covers them.
      const [x, y] = at(place);
      const step = board.step;
      lens.width = lens.height = 2 * step + side;
      lens.getContext('2d')?.drawImage(canvas, step - x, step - y);
      frame.style.setProperty('--pick-x', `calc(${canvas.style.left} + ${(x + side / 2) / ratio}px)`);
      frame.style.setProperty('--pick-y', `calc(${canvas.style.top} + ${(y + side / 2) / ratio}px)`);
    }
    around(place, '--square-mark');
  }
  // Where a person points. It has the light of the board and not the red of a loss, so it is never taken for one.
  const aimed = aim === null ? -1 : squareOf(board, aim);
  if (aimed >= 0 && aimed < on && aimed !== place) around(aimed, '--square-aim', true);
  return { board, on };
}

/**
 * The picture of one answer: a square for each item on the board, lit when this answer brought it back.
 * The number beside it says the same thing in text, so the picture is hidden from a screen reader, unless a person
 * can pick an item from it. Then it has a name, and the keys move over its items.
 */
export function DotField({ total, lit, read = 0, outline = false, marked = false, out = null, onScale, fill = false, picks }: FieldProps) {
  const ref = useRef<HTMLCanvasElement>(null);
  /** How many items are drawn as lit now. While the squares fill it runs up to `lit`, and it is never above it. */
  const shown = useRef(0);
  const drawn = useRef<Drawn | null>(null);
  // A few pixels of motion before release can cross a whole row. Keep the square where the press began.
  const pressed = useRef<number | null>(null);
  // A press can arrive before the resize observer has redrawn the board for the frame it is in.
  const again = useRef<(() => void) | null>(null);
  /** The item the keys stand on, the one under the pointer, and whether the keys are on the board at all. Counted from 1. */
  const [stand, setStand] = useState(1);
  const [point, setPoint] = useState<number | null>(null);
  const [keys, setKeys] = useState(false);
  const item = Math.max(1, Math.min(lit, stand));
  const aim = picks && (keys || point !== null) ? item : null;
  useLayoutEffect(() => {
    const canvas = ref.current;
    if (!canvas) return undefined;
    const draw = (): void => {
      drawn.current = paint(canvas, total, Math.floor(shown.current), read, outline, marked, out, aim);
      if (drawn.current) onScale?.(drawn.current.board.each);
    };
    again.current = draw;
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
      again.current = null;
      cancelAnimationFrame(next);
      observer.disconnect();
    };
  }, [total, lit, read, outline, marked, out, onScale, fill, aim]);

  if (!picks) return <canvas ref={ref} aria-hidden="true" />;

  /** Map the pointer into the canvas pixels used for the last drawing. */
  const under = (event: MouseEvent<HTMLCanvasElement>): number | null => {
    const last = drawn.current;
    if (!last) return null;
    const { width, height } = event.currentTarget;
    const box = event.currentTarget.getBoundingClientRect();
    if (box.width <= 0 || box.height <= 0) return null;
    const square = squareAt(last.board, width, height, ((event.clientX - box.left) * width) / box.width, ((event.clientY - box.top) * height) / box.height);
    return square !== null && square < last.on ? Math.min(lit, itemOf(last.board, square)) : null;
  };
  const onKey = (event: KeyboardEvent<HTMLCanvasElement>): void => {
    if (event.key === 'Enter' || event.key === ' ') {
      event.preventDefault();
      return picks.onPick(item);
    }
    again.current?.();
    const last = drawn.current;
    if (!last) return;
    // The keys move from square to square. Where a square is many items, they stand on the first item of each.
    const from = squareOf(last.board, item);
    const to = stepTo(last.board, from, event.key, last.on);
    if (to === from) return;
    event.preventDefault();
    setStand(Math.min(lit, itemOf(last.board, to)));
    // From here the keys say where the mark is, also when the pointer still rests on the board.
    setPoint(null);
    setKeys(true);
  };
  /** The pointer marks a square, and the keys go on from there. So one square is marked, and Enter hides that one. */
  const onPoint = (at: number | null): void => {
    setPoint(at);
    if (at !== null) setStand(at);
  };
  return (
    <canvas
      ref={ref}
      tabIndex={0}
      role="slider"
      aria-label={picks.label}
      aria-valuemin={1}
      aria-valuemax={lit}
      aria-valuenow={item}
      aria-valuetext={picks.place(item)}
      title={point === null ? picks.hint : picks.place(point)}
      onPointerMove={(event) => { if (!event.buttons) onPoint(under(event)); }}
      onPointerDown={(event) => {
        again.current?.();
        pressed.current = under(event);
        onPoint(pressed.current);
      }}
      onPointerCancel={() => { pressed.current = null; }}
      onPointerLeave={() => setPoint(null)}
      onClick={() => {
        const picked = pressed.current;
        pressed.current = null;
        if (picked !== null) picks.onPick(picked);
      }}
      onKeyDown={onKey}
      onFocus={(event) => setKeys(event.currentTarget.matches(':focus-visible'))}
      onBlur={() => setKeys(false)}
    />
  );
}
