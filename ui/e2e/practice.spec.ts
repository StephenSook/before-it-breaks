import { expect, test, type Page } from '@playwright/test';
import { CHECKER_URL } from '@bib/contracts';
import { SHOWCASE } from '../../web/recorded.ts';
import { PRACTICE } from '../src/words.ts';
import { SIZES, look, open, ourWords, press, sample, shoot } from './helpers.ts';

// Count actual painted squares, including the hollow ones. The text alone can't tell us if they filled.
async function boxes(page: Page, lit: number) {
  const pixels = await page.locator('canvas').evaluate((canvas: HTMLCanvasElement) => {
    const { width, height } = canvas;
    const data = canvas.getContext('2d')!.getImageData(0, 0, width, height).data;
    const ink = (x: number, y: number) => x >= 0 && y >= 0 && (data[4 * (y * width + x) + 3] ?? 0) > 0;
    let total = 0;
    let filled = 0;
    for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
      if (!ink(x, y) || ink(x - 1, y) || ink(x, y - 1)) continue;
      total++;
      if (ink(x + 2, y + 2)) filled++;
    }
    return { total, filled };
  });
  expect(pixels).toEqual({ total: 60, filled: lit });
}

async function aboveActions(page: Page, selector: string) {
  for (const size of SIZES) {
    await page.setViewportSize(size);
    const edge = await page.locator(selector).last().evaluate(el => el.getBoundingClientRect().bottom);
    const actions = await page.locator('.acts').evaluate(el => el.getBoundingClientRect().top);
    expect(edge, selector + ' at ' + size.name).toBeLessThanOrEqual(Math.min(actions, size.height));
  }
  await page.setViewportSize(SIZES[0]);
}

test('one press takes an empty site to the sample answer and cleanup', async ({ page }) => {
  const errors: string[] = [];
  page.on('pageerror', error => errors.push(error.message));
  page.on('console', message => message.type() === 'error' && errors.push(message.text()));
  await open(page, 'pick-a-space', '&no-space');
  await sample(page);
  await expect(page.locator('main')).toContainText('We add 60 labelled items to Demo.');
  await boxes(page, 0);
  await shoot(page, 'practice-offer');
  await press(page, 'Add 60 practice items');
  await expect(page.locator('.mark-solid').first()).toHaveText(/Same answer/i);
  await expect(page.locator('.num')).toHaveText(['60', '60', '60']);
  await expect(page.locator('[data-which="swap"]')).toContainText('No total');
  expect((await ourWords(page)).length).toBeLessThanOrEqual(40);
  await shoot(page, 'practice-verdict');
  await aboveActions(page, '.verdict .mark-solid');
  await press(page, 'Remove the practice items');
  await expect(page.locator('main')).toContainText('Removed 58. We left 2');
  await expect(page.locator('.kept')).toContainText('DEMO-7');
  await expect(page.locator('.kept')).toContainText('DEMO-9');
  await expect(page.locator('.kept')).toContainText('changed');
  await shoot(page, 'practice-removed');
  await aboveActions(page, '.kept .call');
  expect(errors).toEqual([]);
});

test('shows confirmed progress while Jira works', async ({ page }) => {
  await page.clock.install();
  await open(page, 'practice-adding');
  await sample(page);
  await press(page, 'Add 60 practice items');
  await expect(page.locator('h1')).toHaveText('Made 30 of 60.');
  await page.clock.fastForward(8_001);
  await expect(page.locator('main')).toContainText('Waiting for Jira to confirm');
  await boxes(page, 30);
  await shoot(page, 'practice-progress');
});

test('names the space that needs delete permission and explains boards without backlogs', async ({ page }) => {
  const errors: string[] = [];
  page.on('pageerror', error => errors.push(error.message));
  page.on('console', message => message.type() === 'error' && errors.push(message.text()));
  for (const play of ['no-delete', 'no-backlog'] as const) {
    await open(page, play, '&no-space');
    await sample(page);
    const denied = play === 'no-delete';
    await expect(page.locator('h1')).toHaveText(denied ? 'To clean up, you need permission to delete work items in Demo.' : 'Your boards here have no backlog.');
    await expect(page.locator('.lead')).toContainText(denied ? 'Space settings > People' : 'create a Scrum space');
    await expect(page.getByRole('button', { name: 'Add 60 practice items' })).toHaveCount(0);
    expect((await ourWords(page)).length).toBeLessThanOrEqual(40);
    await page.evaluate(() => document.fonts.ready);
    for (const [width, height] of [[700, 744], [390, 844]] as const) {
      await page.setViewportSize({ width, height });
      expect(await look(page)).toEqual({ sideways: 0, small: [], tight: [] });
      await expect(page.locator('.lead')).toBeInViewport({ ratio: 1 });
      if (process.env.STILLS_DIR) await page.screenshot({ path: `${process.env.STILLS_DIR}/${play}-${width}x${height}.png` });
    }
  }
  expect(errors).toEqual([]);
});

test('offers the recorded sample when no space can take items', async ({ page }) => {
  await open(page, 'empty-site', '&no-space');
  await sample(page);
  await press(page, 'See a recorded check');
  await press(page, 'Sample pull request');
  const links = await page.evaluate(() => window.pretendSaw.opened);
  expect(links).toEqual([CHECKER_URL + SHOWCASE, expect.stringMatching(/\/backlog-brief\/pull\/1$/)]);
  await expect(page.locator('main')).toContainText(PRACTICE.earlier);
  await expect(page.getByRole('button', { name: 'Add 60 practice items' })).toHaveCount(0);
  await shoot(page, 'practice-no-space');
});

test('the field of 60 squares is drawn once and stays while the steps and the counts come in', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.clock.install();
  await page.goto('/dev.html?case=practice-lags&speed=1000');
  await expect(page.locator('h1')).toBeVisible();
  await page.emulateMedia({ reducedMotion: 'no-preference' });
  const click = (name: string) => page.getByRole('button', { name, exact: true }).evaluate((button: HTMLButtonElement) => button.click());
  await click('Show me on a sample app');
  await expect(page.getByRole('button', { name: 'Add 60 practice items', exact: true })).toBeVisible();
  await click('Add 60 practice items');
  await page.clock.runFor(1000);
  await expect(page.locator('h1')).toHaveText('Made 30 of 60.');
  // The picture as it stands after the first step. A picture that is built again would be another one.
  const field = page.locator('.practice-grid canvas');
  await field.evaluate((canvas) => canvas.setAttribute('data-first', 'yes'));
  await page.clock.runFor(1000);
  // The next step came: all 60 are made and the four counts are on the screen.
  await expect(page.locator('.ways')).toBeVisible();
  await expect(field).toHaveAttribute('data-lit', '60');
  await expect(field).toHaveAttribute('data-first', 'yes');
});

test('the way to remove the practice items is quiet and in view at every size, also beside every other action', async ({ page }) => {
  await open(page, 'practice-two-calls', '&no-space');
  await sample(page);
  await press(page, 'Add 60 practice items');
  await expect(page.locator('.mark-solid').first()).toHaveText(/Same answer/i);
  const remove = page.getByRole('button', { name: 'Remove the practice items', exact: true });
  // Every action of a verdict is there at once: the change, the receipt, the whole proof in one press, the test,
  // the next call and Details.
  await expect(page.locator('.acts > .act')).toHaveCount(6);
  await expect(page.getByRole('button', { name: 'Check the next call', exact: true })).toBeVisible();
  for (const size of [...SIZES, { name: '1280x749', width: 1280, height: 749 }]) {
    await page.setViewportSize(size);
    const verdict = (await page.locator('.verdict').boundingBox())!;
    expect(verdict.y + verdict.height, `verdict at ${size.name}`).toBeLessThanOrEqual((await page.locator('.acts').boundingBox())!.y);
    if (size.width <= 768) await remove.scrollIntoViewIfNeeded();
    const box = (await remove.boundingBox())!;
    expect(box.y + box.height, `in view at ${size.name}`).toBeLessThanOrEqual(size.height);
    expect(box.y, `in view at ${size.name}`).toBeGreaterThanOrEqual(0);
    // Plain text under the buttons: no frame around it, and it is not one of them.
    expect(await remove.evaluate((button) => [getComputedStyle(button).borderTopColor, button.parentElement!.className]), size.name).toEqual(['rgba(0, 0, 0, 0)', 'acts-under']);
  }
  await page.setViewportSize(SIZES[0]);
  await remove.click();
  await expect(page.locator('main')).toContainText('Removed 58. We left 2');
});
