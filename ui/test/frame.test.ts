import { describe, expect, it } from 'vitest';
import { frameHasSize } from '../src/frame.ts';

function fakeFrame(innerWidth: number, innerHeight: number) {
  const listeners = new Set<() => void>();
  return {
    innerWidth,
    innerHeight,
    listeners,
    addEventListener: ((_: string, f: () => void) => listeners.add(f)) as unknown as Window['addEventListener'],
    removeEventListener: ((_: string, f: () => void) => listeners.delete(f)) as unknown as Window['removeEventListener'],
    resize(width: number, height: number) {
      this.innerWidth = width;
      this.innerHeight = height;
      for (const f of [...listeners]) f();
    },
  };
}

async function settled(promise: Promise<void>): Promise<boolean> {
  let done = false;
  void promise.then(() => (done = true));
  await new Promise((resolve) => setTimeout(resolve, 0));
  return done;
}

describe('waiting for the frame', () => {
  it('waits while the frame has no height, then goes on once', async () => {
    const frame = fakeFrame(1120, 0);
    const ready = frameHasSize(frame);
    expect(await settled(ready)).toBe(false);
    frame.resize(1120, 0);
    expect(await settled(ready)).toBe(false);
    frame.resize(1120, 714);
    expect(await settled(ready)).toBe(true);
    expect(frame.listeners.size).toBe(0);
  });

  it('goes on at once when the frame already has a size', async () => {
    const frame = fakeFrame(960, 744);
    expect(await settled(frameHasSize(frame))).toBe(true);
    expect(frame.listeners.size).toBe(0);
  });
});
