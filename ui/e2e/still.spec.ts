import { expect, test, type Page } from '@playwright/test';
import { press, toVerdict } from './helpers.ts';

/** Where each frame, each number and the room for the verdict are, to the hundredth of a pixel. */
const placesOf = (page: Page): Promise<string[]> =>
  page.evaluate(() =>
    [...document.querySelectorAll('.answer-box, .plot, .value, .verdict')].map((part) => {
      const { left, top, width, height } = part.getBoundingClientRect();
      return `${part.className.split(' ').at(-1)} ${[left, top, width, height].map((n) => n.toFixed(2)).join(' ')}`;
    }),
  );

test('the frames keep their size and place while the answers come in, one after the other', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.clock.install();
  await page.clock.pauseAt(new Date(Date.now() + 2000));
  const delay = 24_000;
  await page.goto('/dev.html?case=film&speed=' + delay);
  const click = (name: string) => page.getByRole('button', { name, exact: true }).evaluate((button: HTMLButtonElement) => button.click());
  const next = () => page.clock.fastForward(delay);
  await click('Show me on a sample app');
  // The board is there from the press on. It keeps its place while the app is read, repaired and given a board.
  await expect(page.locator('.plot')).toHaveCount(4);
  const first = await placesOf(page);
  expect(first).toHaveLength(13);
  for (const waits of ['Reading the app.', 'Writing the repair.', 'Looking for a board with enough work.', 'Looking for a board with enough work.']) {
    await expect(page.locator('main')).toContainText(waits);
    expect(await placesOf(page), waits).toEqual(first);
    await next();
  }
  await expect(page.locator('.plot').first()).toContainText('Asking your Jira');
  expect(await placesOf(page), 'the first read').toEqual(first);
  const seen: string[] = [];
  const look = async (): Promise<number> => seen.push(await page.locator('.answers, .verdict').evaluateAll((parts) => parts.map((part) => (part as HTMLElement).innerText).join('|')));
  // Every step of the proof: three reads, a quiet read, our count in one page, two quiet reads, then the verdict.
  for (let step = 0; step < 10; step += 1) {
    await page.clock.fastForward(delay / 2);
    expect(await placesOf(page), `half way through step ${step}`).toEqual(first);
    await look();
    await page.clock.fastForward(delay / 2);
    expect(await placesOf(page), `after step ${step}`).toEqual(first);
    await look();
  }
  await expect(page.locator('.verdict .mark')).toHaveText('Same answer');
  // The walk through the proof did pass through different pictures, so the check above compared real changes.
  expect(new Set(seen).size).toBeGreaterThanOrEqual(6);
  expect(seen.some((text) => text.includes('Still asking'))).toBe(true);
  await click('Test it: hide one item');
  await next();
  await expect(page.locator('.verdict')).toContainText('Caught.');
  expect(await placesOf(page)).toEqual(first);
  await click('Put it back');
  expect(await placesOf(page)).toEqual(first);
});

test('the frames are in the same place for every kind of result', async ({ page }) => {
  await toVerdict(page, 'film');
  const same = await placesOf(page);
  expect(same).toHaveLength(13);
  await press(page, 'Test it: hide one item');
  await expect(page.locator('.verdict')).toContainText('Caught.');
  expect(await placesOf(page), 'hidden').toEqual(same);
  // After the old call stops, the verdict box holds one more line: what the same run still proved. It may grow down.
  // Every frame and the verdict's top, left and width stay where they are.
  const top = (places: string[]) => places.map((place) => place.startsWith('verdict ') ? place.split(' ').slice(0, 4).join(' ') : place);
  for (const play of ['different', 'data-moved', 'our-count-disagrees', 'asks-as-app', 'old-call-gone'] as const) {
    await toVerdict(page, play);
    await expect(page.locator('.answer-box')).toHaveCount(4);
    const places = await placesOf(page);
    if (play === 'old-call-gone') expect(top(places), play).toEqual(top(same));
    else expect(places, play).toEqual(same);
  }
});
