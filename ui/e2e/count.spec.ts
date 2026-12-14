import { expect, test, type Page } from '@playwright/test';
import type { CaseName } from '../dev/cases.ts';

/** How long each call of the pretend backend takes. The clock only moves when a test says so. */
const CALL = 2_000;
/** The scan, the repair, the board and the start of the check come before the first read. */
const BEFORE_READS = 4;

async function begin(page: Page, play: CaseName, motion: boolean): Promise<void> {
  // The way in is skipped. The motion that this test is about starts after it.
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.clock.install();
  await page.clock.pauseAt(new Date(Date.now() + 2000));
  await page.goto(`/dev.html?case=${play}&speed=${CALL}`);
  await expect(page.locator('h1')).toBeVisible();
  if (motion) await page.emulateMedia({ reducedMotion: 'no-preference' });
  await page.getByRole('button', { name: 'Show me on a sample app', exact: true }).evaluate((button: HTMLButtonElement) => button.click());
}

const calls = async (page: Page, n: number): Promise<void> => {
  for (let i = 0; i < n; i += 1) await page.clock.runFor(CALL);
};

/** What each frame shows now: its state and the words under it. */
const board = (page: Page): Promise<string[]> =>
  page.locator('.answer-box').evaluateAll((boxes) => boxes.map((box) => `${(box as HTMLElement).dataset.state} ${(box.querySelector('.value') as HTMLElement).innerText.replace(/\s+/g, ' ').trim()}`));

test('each answer is on the screen the moment its read ends, in the order of the story', async ({ page }) => {
  await begin(page, 'film', false);
  await calls(page, BEFORE_READS);
  await expect.poll(() => board(page)).toEqual(['asking -', 'waiting -', 'waiting -', 'waiting -']);
  await calls(page, 1);
  await expect.poll(() => board(page)).toEqual(['back 4,641', 'asking -', 'waiting -', 'waiting -']);
  await calls(page, 1);
  await expect.poll(() => board(page)).toEqual(['back 4,641', 'back NO TOTAL 50 rows', 'asking -', 'waiting -']);
  await calls(page, 1);
  // The repaired answer is there while a quiet read of the old code runs. Our own count has not been asked yet.
  await expect.poll(() => board(page)).toEqual(['back 4,641', 'back NO TOTAL 50 rows', 'back 4,641', 'waiting -']);
  await expect(page.locator('.verdict')).toContainText('Asking your Jira');
  await calls(page, 1);
  await expect.poll(() => board(page)).toEqual(['back 4,641', 'back NO TOTAL 50 rows', 'back 4,641', 'asking -']);
  await calls(page, 1);
  await expect.poll(() => board(page)).toEqual(['back 4,641', 'back NO TOTAL 50 rows', 'back 4,641', 'back 4,641']);
  await expect(page.locator('.verdict .mark')).toHaveCount(0);
});
