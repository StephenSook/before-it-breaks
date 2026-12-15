import { milliseconds, motion, paintBar } from '../ui/src/wayin.ts';

/** The curves the app's way in asks its motion library for, under the same names. Here they are two lines of maths. */
const eases = {
  'power1.in': (t: number) => t * t,
  'power3.out': (t: number) => 1 - (1 - t) ** 4,
};

/** How far a step is, from 0 to 1, when it began at `from` and lasts `length`. */
const part = (now: number, from: number, length: number) => Math.min(1, Math.max(0, (now - from) / length));

/** How far in from the edge a side of the frame begins at this size, in whole pixels. `full` is its room. */
const inset = (full: number, size: number) => Math.min(full / 2, Math.round((full * (100 - size)) / 200));

/**
 * The way in of the public page, once in a session. It is the way in of the app (ui/src/start.tsx), made again for a
 * plain page, without a library. The corner squares are in the page from its first paint. The bar runs up to what is
 * really here and waits there. At 100, or at the time limit with the number it truly has, the bar goes, the frame
 * opens out to the corner squares in two steps, and `done` hands over to the page, whose headline then arrives.
 * A key or a click ends it at once. Every time comes from tokens.css.
 *
 * `weights` names what the page is waiting for. The function that comes back is told how much of each is here, 0 to 1.
 */
export function wayIn(root: HTMLElement, weights: Record<string, number>, done: () => void) {
  const style = getComputedStyle(root);
  const ms = (name: string) => milliseconds(style.getPropertyValue(name));
  const time = {
    first: ms('--time-first'), run: ms('--time-run'), out: ms('--time-out'), open: ms('--time-open'),
    pause: ms('--time-pause'), grow: ms('--time-grow'), limit: ms('--time-limit'),
  };
  const line = root.querySelector<HTMLElement>('.loading-line')!;
  const aperture = root.querySelector<HTMLElement>('.aperture')!;
  const number = root.querySelector('.percent')!;
  const blocks = [...root.querySelectorAll<HTMLElement>('.blocks i')];
  const preference = matchMedia(motion);
  const here = new Map<string, number>();
  const born = performance.now();
  let ready = 0;
  let shown = 0;
  let before = born + time.first;
  let left: number | undefined;
  let room: DOMRect | undefined;
  let frame = requestAnimationFrame(step);

  function step() {
    frame = requestAnimationFrame(step);
    const now = performance.now();
    if (left === undefined) {
      // The corner squares have the screen to themselves for a moment. Then the bar comes and starts to run.
      if (now < before) return;
      line.style.visibility = 'visible';
      shown = Math.min(ready, shown + ((now - before) * 100) / time.run);
      before = now;
      paintBar(number, blocks, shown);
      if (shown < 100 && now - born < time.limit) return;
      left = now;
    }
    const opens = left + time.out;
    line.style.opacity = String(1 - eases['power1.in'](part(now, left, time.out)));
    // The frame stays shut and out of sight until the bar has gone.
    if (now < opens) return;
    line.style.visibility = 'hidden';
    const grows = opens + time.open + time.pause;
    const size = 35 * eases['power3.out'](part(now, opens, time.open)) + 65 * eases['power3.out'](part(now, grows, time.grow));
    // The frame is only drawn. The style sheet draws it from these four numbers, so nothing in the page is laid out
    // again while it opens, and nothing moves.
    room ??= aperture.parentElement!.getBoundingClientRect();
    const x = inset(room.width, size);
    const y = inset(room.height, size);
    for (const [name, px] of [['--x', x], ['--y', y], ['--w', room.width - 2 * x], ['--h', room.height - 2 * y]] as const) {
      aperture.style.setProperty(name, px + 'px');
    }
    aperture.style.visibility = 'visible';
    if (now >= grows + time.grow) end();
  }

  function end() {
    cancelAnimationFrame(frame);
    window.removeEventListener('keydown', end);
    window.removeEventListener('click', end);
    preference.removeEventListener('change', end);
    root.remove();
    done();
  }

  window.addEventListener('keydown', end);
  window.addEventListener('click', end);
  preference.addEventListener('change', end);

  return (name: string, share: number) => {
    here.set(name, Math.max(here.get(name) ?? 0, Math.min(1, share)));
    let all = 0;
    let got = 0;
    for (const [each, weight] of Object.entries(weights)) {
      all += weight;
      got += weight * (here.get(each) ?? 0);
    }
    // 100 only when every part is whole.
    ready = Math.floor((got * 100) / all);
    root.dataset.ready = String(ready);
  };
}
