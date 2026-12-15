import { expect, test, type Page } from '@playwright/test';
import { open, sample, toVerdict } from './helpers.ts';
import { STILL_SIZES, still } from './stills.ts';

const ASK = 'Atlassian says: change the address. What will your app say?';

/** Where each frame, each number and the room for the verdict are. */
const placesOf = (page: Page): Promise<string[]> =>
  page.evaluate(() =>
    [...document.querySelectorAll('.answer-box, .plot, .value, .verdict')].map((part) => {
      const { left, top, width, height } = part.getBoundingClientRect();
      return `${part.className.split(' ').at(-1)} ${[left, top, width, height].map((n) => n.toFixed(2)).join(' ')}`;
    }),
  );

/** The sample on a backend that takes `delay` ms for each answer, with a clock that only the test moves. */
async function slowSample(page: Page, delay: number): Promise<() => Promise<void>> {
  await page.setViewportSize(STILL_SIZES[0]);
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.clock.install();
  await page.clock.pauseAt(new Date(Date.now() + 2000));
  await page.goto(`/dev.html?case=film&speed=${delay}`);
  await page.getByRole('button', { name: 'Show me on a sample app', exact: true }).evaluate((button: HTMLButtonElement) => button.click());
  const next = (): Promise<void> => page.clock.fastForward(delay);
  // The app is read, the repair is written, a board is found, and the check starts: four answers of the backend.
  for (let step = 0; step < 4; step += 1) await next();
  await expect(page.locator('.plot').first()).toContainText('Asking your Jira');
  return next;
}

test('the sample asks for a guess before its second answer, and shows that answer after the pick', async ({ page }) => {
  const next = await slowSample(page, 20_000);
  const places = await placesOf(page);
  await expect(page.locator('h1')).toHaveText('How many items are in this backlog?');
  // The first answer is in. Now the question stands, with two answers to pick from, and the check goes on behind it.
  await next();
  await expect(page.locator('[data-which="old"] .num')).toHaveText('4,641');
  await expect(page.locator('h1')).toHaveText(ASK);
  await expect(page.getByRole('button', { name: '4,641', exact: true })).toBeVisible();
  await expect(page.getByRole('button', { name: 'No total', exact: true })).toBeVisible();
  expect(await placesOf(page), 'the question').toEqual(places);
  // Jira answers the read that the question is about. The page keeps that answer covered.
  await next();
  await expect(page.locator('[data-which="swap"]')).toHaveAttribute('data-state', 'waiting');
  await expect(page.locator('[data-which="swap"] .value')).not.toContainText('No total');
  await expect(page.locator('[data-which="new"] .plot')).toContainText('Asking your Jira');
  await still(page, 'w8-1-guess-first');
  await page.getByRole('button', { name: '4,641', exact: true }).click();
  await expect(page.locator('h1')).toHaveText('How many items are in this backlog?');
  await expect(page.locator('[data-which="swap"] .word')).toHaveText('No total');
  await expect(page.locator('[data-which="swap"] .guess s')).toHaveText('4,641');
  await expect(page.locator('[data-which="swap"] .guess')).toHaveAttribute('data-right', 'false');
  await expect(page.getByRole('button', { name: 'No total', exact: true })).toHaveCount(0);
  expect(await placesOf(page), 'the real answer').toEqual(places);
  await still(page, 'w8-2-real-answer');
  // The check ends as it always does, and the guess stays under the answer it was about.
  for (let step = 0; step < 8; step += 1) await next();
  await expect(page.locator('.verdict .mark')).toHaveText('Same answer');
  await expect(page.locator('[data-which="swap"] .guess s')).toHaveText('4,641');
  expect(await placesOf(page), 'the result').toEqual(places);
});

test('a right guess gets a tick, and a guess that never comes changes nothing', async ({ page }) => {
  const next = await slowSample(page, 20_000);
  await next();
  await page.getByRole('button', { name: 'No total', exact: true }).click();
  await next();
  await expect(page.locator('[data-which="swap"] .guess')).toHaveAttribute('data-right', 'true');
  await expect(page.locator('[data-which="swap"] .guess s')).toHaveCount(0);
  // A tick is drawn, not written: the mark has a size and no letters of ours that a person sees.
  expect(await page.locator('[data-which="swap"] .guess').evaluate((mark) => Number.parseFloat(getComputedStyle(mark, '::after').width))).toBeGreaterThan(8);

  // Without a pick the sample goes to its result by itself, and then the question is gone.
  await open(page, 'film');
  await sample(page);
  await expect(page.locator('.verdict .mark')).toHaveText('Same answer');
  await expect(page.locator('h1')).toHaveText('How many items are in this backlog?');
  await expect(page.locator('.guess')).toHaveCount(0);
  await expect(page.locator('[data-which="swap"] .word')).toHaveText('No total');
});

test('a person\'s own app is never asked to guess', async ({ page }) => {
  await toVerdict(page, 'film');
  await expect(page.locator('h1')).toHaveText('How many items are in this backlog?');
  await expect(page.locator('.guess')).toHaveCount(0);
  await expect(page.locator('main')).not.toContainText('Atlassian says');
});
