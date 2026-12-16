import { useLayoutEffect, useRef, useState, type KeyboardEvent, type MouseEvent } from 'react';
import { itemOf, layOut, litSquares, originOf, squareAt, squareOf, stepTo, type Board } from './board.ts';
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

/** What the last drawing laid out: the board, and how many of its squares are lit. Empty when nothing was drawn. */
interface Drawn {
  board: Board;
  on: number;
  width: number;
  height: number;
}

/** Draws the board and says what it laid out. `aim` is the item that a person points at or stands on, counted from 1. */
function paint(canvas: HTMLCanvasElement, total: number, lit: number, marked: boolean, out: number | null, aim: number | null): Drawn | null {
  const paper = canvas.getContext('2d');
  if (!paper) return null;
  const ratio = window.devicePixelRatio || 1;
  const [width, height] = fit(canvas, ratio);
  if (width <= 0 || height <= 0) return null;
  if (canvas.width !== width) canvas.width = width;
  if (canvas.height !== height) canvas.height = height;
  paper.clearRect(0, 0, width, height);
  canvas.dataset.lit = String(lit);
  const board = layOut(width, height, total, ratio);
  const { cols, step, side, cells } = board;
  if (cells === 0) return null;

  const [left, top] = originOf(board, width, height);
  const at = (i: number): [number, number] => [left + (i % cols) * step, top + Math.floor(i / cols) * step];
  const on = litSquares(board, total, lit);
  const look = getComputedStyle(canvas);
  // The square of the one item that is out. It is one of the squares that would be lit.
  const gone = out !== null && out >= 0 && on > 0 ? Math.min(on - 1, squareOf(board, out + 1)) : -1;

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

  /** Keep the mark centred. At an edge the canvas clips the line instead of drawing it over the item. */
  const around = (place: number, colour: string, alone = false): void => {
    const [x, y] = at(place);
    const room = Math.round((hollow ? 3 : 7) * ratio);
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
  if (place >= 0) around(place, '--square-mark');
  // Where a person points. It has the light of the board and not the red of a loss, so it is never taken for one.
  const aimed = aim === null ? -1 : squareOf(board, aim);
  if (aimed >= 0 && aimed < on && aimed !== place) around(aimed, '--square-aim', true);
  return { board, on, width, height };
}

/**
 * The picture of one answer: a square for each item on the board, lit when this answer brought it back.
 * The number beside it says the same thing in text, so the picture is hidden from a screen reader, unless a person
 * can pick an item from it. Then it has a name, and the keys move over its items.
 */
export function DotField({ total, lit, marked = false, out = null, onScale, fill = false, picks }: FieldProps) {
  const ref = useRef<HTMLCanvasElement>(null);
  /** How many items are drawn as lit now. While the squares fill it runs up to `lit`, and it is never above it. */
  const shown = useRef(0);
  const drawn = useRef<Drawn | null>(null);
  // A few pixels of motion before release can cross a whole row. Keep the square where the press began.
  const pressed = useRef<number | null>(null);
  /** Draws the board as it stands now. A press reads the layout right after it, so the two always agree. */
  const again = useRef<(() => void) | null>(null);
  /** The item the keys stand on, the one under the pointer, and whether the keys are on the board at all. Counted from 1. */
  const [stand, setStand] = useState(1);
  const [point, setPoint] = useState<number | null>(null);
  const [keys, setKeys] = useState(false);
  const pickable = picks !== undefined;
  const aim = !pickable ? null : (point ?? (keys ? Math.min(stand, Math.max(1, lit)) : null));
  useLayoutEffect(() => {
    const canvas = ref.current;
    if (!canvas) return undefined;
    const draw = (): void => {
      drawn.current = paint(canvas, total, Math.floor(shown.current), marked, out, aim);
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
  }, [total, lit, marked, out, onScale, fill, aim]);

  if (!picks) return <canvas ref={ref} aria-hidden="true" />;

  /** The board as it is laid out at this moment, also when the window changed size since the last drawing. */
  const now = (): Drawn | null => {
    again.current?.();
    return drawn.current;
  };
  /** The item of the lit square under the pointer, if it is on one. A dark square holds no item of this answer. */
  const under = (event: MouseEvent<HTMLCanvasElement>, last = drawn.current): number | null => {
    const canvas = ref.current;
    if (!canvas || !last) return null;
    const box = canvas.getBoundingClientRect();
    if (box.width <= 0 || box.height <= 0) return null;
    const square = squareAt(last.board, last.width, last.height, ((event.clientX - box.left) * last.width) / box.width, ((event.clientY - box.top) * last.height) / box.height);
    return square !== null && square < last.on ? Math.min(lit, itemOf(last.board, square)) : null;
  };
  const item = Math.max(1, Math.min(lit, stand));
  const onKey = (event: KeyboardEvent<HTMLCanvasElement>): void => {
    if (event.key === 'Enter' || event.key === ' ') {
      event.preventDefault();
      return picks.onPick(item);
    }
    const last = now();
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
        pressed.current = under(event, now());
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
