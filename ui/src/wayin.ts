/** What the way in of the app and the way in of the public page have in common. Neither needs a library for it. */

export const motion = '(prefers-reduced-motion: no-preference)';

/** True once in a session, and only for a person who has not asked for less motion. */
export function firstVisit() {
  if (!matchMedia(motion).matches) return false;
  try {
    const key = 'bib:opened';
    if (sessionStorage.getItem(key)) return false;
    sessionStorage.setItem(key, 'yes');
    return true;
  } catch {
    // A frame without session storage can't promise to show this only once.
    return false;
  }
}

/** The bar: the number, and a block lit for each full share of it. It shows what it is given and nothing more. */
export function paintBar(number: Element, blocks: readonly HTMLElement[], percent: number) {
  const at = Math.round(percent);
  number.textContent = `${at}%`;
  for (const [i, block] of blocks.entries()) block.dataset.done = String((i + 1) * 100 <= at * blocks.length);
}
