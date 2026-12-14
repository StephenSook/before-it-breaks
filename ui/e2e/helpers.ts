import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { expect, type Page } from '@playwright/test';
import type { CaseName } from '../dev/cases.ts';

/** The sizes Jira gives our frame on a laptop with and without browser bars, on a small laptop, and a narrow window. */
/** The tests use the tighter small laptop. SMALL_LAPTOP=749 takes the stills at the height a real Jira page gave. */
const small = Number(process.env.SMALL_LAPTOP ?? 744);

export const SIZES = [
  { name: '1120x714', width: 1120, height: 714 },
  { name: '1120x844', width: 1120, height: 844 },
  { name: `960x${small}`, width: 960, height: small },
  { name: '390x844', width: 390, height: 844 },
] as const;

/** Where the stills go. Set SHOTS_DIR to keep them somewhere else. */
export const SHOTS = process.env.SHOTS_DIR ?? join(import.meta.dirname, '..', 'test-results', 'shots');

export async function open(page: Page, play: CaseName, more = ''): Promise<void> {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.goto(`/dev.html?case=${play}&speed=0${more}`);
  await expect(page.locator('h1')).toBeVisible();
}

export const press = (page: Page, name: string): Promise<void> => page.getByRole('button', { name, exact: true }).click();

export const sample = (page: Page): Promise<void> => press(page, 'Show me on a sample app');

/** A person's own app, by its address. It keeps the two screens before the check, which the sample app goes past. */
export async function own(page: Page): Promise<void> {
  await page.getByLabel('Or check your own app').fill('github.com/you/your-app');
  await press(page, 'Check');
}

export async function toFind(page: Page, play: CaseName, more = ''): Promise<void> {
  await open(page, play, more);
  await own(page);
  await expect(page.locator('main[data-place^="find:found"], main[data-place*=":stop:"]')).toBeVisible();
}

export async function toPick(page: Page, play: CaseName, more = ''): Promise<void> {
  await toFind(page, play, more);
  await press(page, 'Choose the repair');
  await expect(page.locator('main[data-place^="pick:ready"], main[data-place^="pick:refused"], main[data-place*=":stop:"]')).toBeVisible();
}

export async function toVerdict(page: Page, play: CaseName, more = ''): Promise<void> {
  await toPick(page, play, more);
  await press(page, 'Ask my Jira');
  await expect(page.locator('.verdict .mark').first()).toBeVisible();
}

export async function toChange(page: Page, play: CaseName = 'film'): Promise<void> {
  await toVerdict(page, play);
  await press(page, 'See the change');
  await expect(page.locator('main[data-place="change"]')).toBeVisible();
}

export async function toReceipt(page: Page): Promise<void> {
  await toChange(page);
  await press(page, 'Get the patch');
  await press(page, 'Show the receipt');
  await expect(page.locator('main[data-place="receipt"]')).toBeVisible();
}

export async function toHand(page: Page, play: CaseName = 'film', more = ''): Promise<void> {
  if (play === 'film' && more === '') await toReceipt(page);
  else {
    await toVerdict(page, play, more);
    await press(page, 'See the change');
    await press(page, 'Get the patch');
    await press(page, 'Show the receipt');
  }
  await press(page, 'Hand it over');
  await expect(page.locator('main[data-place^="hand"]')).toBeVisible();
}

/** Our own words on the screen as it stands: no file names, code, numbers or other data of the person. */
export function ourWords(page: Page): Promise<string[]> {
  return page.evaluate(() => {
    const copy = document.querySelector('main')!.cloneNode(true) as HTMLElement;
    for (const theirs of copy.querySelectorAll('bdi, code, pre, input, .sr')) theirs.remove();
    const said: string[] = [];
    const walk = document.createTreeWalker(copy, NodeFilter.SHOW_TEXT);
    while (walk.nextNode()) said.push(walk.currentNode.textContent ?? '');
    return said.join(' ').split(/\s+/).filter((part) => /\p{L}/u.test(part));
  });
}

export interface Looked {
  sideways: number;
  small: string[];
  tight: string[];
}

/** Measures the rules a still can't prove: no sideways scroll, no text under 13 px, no target under 44 px. */
export function look(page: Page): Promise<Looked> {
  return page.evaluate(() => {
    const root = document.getElementById('root')!;
    const small: string[] = [];
    const walk = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
    while (walk.nextNode()) {
      const text = walk.currentNode.textContent?.trim() ?? '';
      const parent = walk.currentNode.parentElement;
      if (text === '' || parent === null || parent.closest('.sr')) continue;
      const size = Number.parseFloat(getComputedStyle(parent).fontSize);
      if (size < 13) small.push(`${size}px "${text.slice(0, 30)}"`);
    }
    const tight: string[] = [];
    for (const target of root.querySelectorAll<HTMLElement>('button, label.act, label.option, label.call, input[type="url"]')) {
      const box = target.getBoundingClientRect();
      if (box.width < 44 || box.height < 44) tight.push(`${Math.round(box.width)}x${Math.round(box.height)} "${target.innerText.slice(0, 30)}"`);
    }
    const sideways = Math.max(root.scrollWidth - root.clientWidth, document.documentElement.scrollWidth - document.documentElement.clientWidth);
    return { sideways, small, tight };
  });
}

/** One still for each size, and the measured rules at each. */
export async function shoot(page: Page, name: string): Promise<void> {
  for (const size of SIZES) {
    await page.setViewportSize(size);
    const found = await look(page);
    expect(found, `${name} at ${size.name}`).toEqual({ sideways: 0, small: [], tight: [] });
    mkdirSync(join(SHOTS, size.name), { recursive: true });
    await page.screenshot({ path: join(SHOTS, size.name, `${name}.png`) });
  }
  await page.setViewportSize(SIZES[0]);
}
