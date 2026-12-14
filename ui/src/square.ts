import type { create } from 'qrcode';

// The part that draws the receipt's square is heavy, and only one screen needs it. It loads while the person reads the
// change, so the first screen never waits for it.

let make: typeof create | undefined;
let loading: Promise<void> | undefined;

export function loadSquare(): Promise<void> {
  loading ??= import('qrcode').then(
    (part) => {
      make = part.create ?? part.default.create;
    },
    () => {
      // Without it the receipt still has its link. The next visit to the screen tries again.
      loading = undefined;
    },
  );
  return loading;
}

/** The square as one path of plain blocks, or null until its part is here. `size` holds the quiet border too. */
export function squareOf(text: string): { size: number; path: string } | null {
  if (!make) return null;
  const { modules } = make(text, { errorCorrectionLevel: 'M' });
  let path = '';
  for (let y = 0; y < modules.size; y += 1) for (let x = 0; x < modules.size; x += 1) if (modules.get(y, x)) path += `M${x + 4} ${y + 4}h1v1h-1z`;
  return { size: modules.size + 8, path };
}
