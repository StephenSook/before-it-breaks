import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { expect, type Page } from '@playwright/test';
import { look, ourWords } from './helpers.ts';

/** The two sizes of these stills: a laptop and a phone. STILLS_DIR says where they go. Without it none is taken. */
export const STILL_SIZES = [
  { name: '1440x900', width: 1440, height: 900 },
  { name: '390x844', width: 390, height: 844 },
] as const;
const STILLS = process.env.STILLS_DIR;

/** Measures the screen rules at both sizes, and keeps a still of each when asked to. It ends at the size it began with. */
export async function still(page: Page, name: string): Promise<void> {
  const before = page.viewportSize() ?? STILL_SIZES[0];
  for (const size of STILL_SIZES) {
    await page.setViewportSize(size);
    expect(await look(page), `${name} at ${size.name}`).toEqual({ sideways: 0, small: [], tight: [] });
    expect((await ourWords(page)).length, `${name} at ${size.name}`).toBeLessThanOrEqual(40);
    if (STILLS === undefined) continue;
    mkdirSync(STILLS, { recursive: true });
    await page.screenshot({ path: join(STILLS, `${name}-${size.name}.png`) });
  }
  await page.setViewportSize(before);
}

/** How far apart two colours are, the way the contrast rule counts it: 1 is the same colour, 21 is black on white. */
export function contrast(one: string, other: string): number {
  const light = (colour: string): number => {
    const [red = 0, green = 0, blue = 0] = (colour.match(/[\d.]+/g) ?? []).map((part) => {
      const share = Number(part) / 255;
      return share <= 0.04045 ? share / 12.92 : ((share + 0.055) / 1.055) ** 2.4;
    });
    return 0.2126 * red + 0.7152 * green + 0.0722 * blue;
  };
  const [high, low] = [light(one), light(other)].sort((a, b) => b - a) as [number, number];
  return (high + 0.05) / (low + 0.05);
}

/** The letters of a control against its own ground. */
export const lettersOn = (page: Page, selector: string): Promise<[string, string]> =>
  page.locator(selector).first().evaluate((node) => [getComputedStyle(node).color, getComputedStyle(node).backgroundColor] as [string, string]);
