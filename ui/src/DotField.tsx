import { useLayoutEffect, useRef } from 'react';

/** Only the walk is an inventory. The other panels are pictures on a common scale.
 * Preserve a single missing square even if the gap is smaller than a picture cell. */
export function fieldSize(value: number, reference: number, walk: boolean) {
  const total = Math.max(value, reference);
  if (walk || total <= 600) return { filled: value, slots: total };
  const fraction = Math.round(600 * value / total);
  const filled = value === total ? 600 : value === 0 ? 0 : Math.max(1, Math.min(599, fraction));
  return { filled, slots: 600 };
}

function paint(canvas: HTMLCanvasElement, filled: number, slots: number, complete: boolean) {
  const ctx = canvas.getContext('2d');
  if (!ctx) return;
  const { clientWidth: width, clientHeight: height } = canvas;
  if (!width || !height) return;
  const ratio = Math.max(2, window.devicePixelRatio);
  canvas.width = Math.round(width * ratio);
  canvas.height = Math.round(height * ratio);
  if (slots === 0) return;
  // A reported total can be far larger than the number we will ever read.
  // Unread space in an unfinished walk is blank, so only visit the items we have.
  const ideal = Math.sqrt(slots * width / height);
  // Prefer a complete rectangle when a nearby factor exists. A ragged edge can look like a loss.
  let columns = Math.max(1, Math.round(ideal));
  const range = Math.min(16, ideal * 0.2);
  for (let n = Math.ceil(ideal - range); n <= ideal + range; n++) {
    if (slots % n === 0 && (slots % columns !== 0 || Math.abs(n - ideal) < Math.abs(columns - ideal))) columns = n;
  }
  const rows = Math.ceil(slots / columns);
  const dx = canvas.width / columns;
  const dy = canvas.height / rows;
  const pitch = Math.min(dx, dy);
  const style = getComputedStyle(canvas);
  ctx.fillStyle = style.color;
  ctx.strokeStyle = style.getPropertyValue(slots - filled <= 10 ? '--stop' : '--missing');
  ctx.lineWidth = Math.max(1, pitch * 0.1);
  const side = pitch * 0.66;
  const end = complete ? slots : filled;
  for (let i = 0; i < end; i++) {
    const x = (i % columns + 0.5) * dx;
    const y = (Math.floor(i / columns) + 0.5) * dy;
    if (i >= filled) {
      ctx.strokeRect(x - side / 2, y - side / 2, side, side);
    } else if (slots <= 100 || pitch < 8) {
      ctx.fillRect(x - side / 2, y - side / 2, side, side);
    } else {
      ctx.beginPath();
      ctx.arc(x, y, side / 2, 0, Math.PI * 2);
      ctx.fill();
    }
  }
}

/** The figure already contains its exact text. Do not announce the picture a second time. */
export function DotField({ value, reference, walk = false, complete = true }: {
  value: number;
  reference: number;
  walk?: boolean;
  complete?: boolean;
}) {
  const ref = useRef<HTMLCanvasElement>(null);
  const { filled, slots } = fieldSize(value, reference, walk);
  useLayoutEffect(() => {
    const canvas = ref.current;
    if (!canvas) return;
    const observer = new ResizeObserver(() => paint(canvas, filled, slots, complete));
    observer.observe(canvas);
    return () => observer.disconnect();
  }, [filled, slots, complete]);
  return <canvas ref={ref} aria-hidden="true" />;
}
