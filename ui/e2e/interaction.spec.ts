import { expect, test } from '@playwright/test';
import { open, toVerdict } from './helpers.ts';

test('moving across the main action never flashes its fill', async ({ page }) => {
  await open(page, 'film');
  const action = page.locator('.act-main');
  const fill = () => action.evaluate((button) => getComputedStyle(button).backgroundColor);
  const resting = await fill();
  for (let pass = 0; pass < 10; pass++) {
    await action.hover();
    expect(await fill()).toBe(resting);
    await page.mouse.move(1, 1);
    expect(await fill()).toBe(resting);
  }
});

test('a short zoomed frame can scroll to every answer without the buttons covering it', async ({ page }) => {
  await toVerdict(page, 'film');
  for (const [width, height] of [[560, 357], [280, 179]] as const) {
    await page.setViewportSize({ width, height });
    const answers = page.locator('.num, .word, .verdict .mark');
    await expect(answers).toHaveCount(5);
    for (const answer of await answers.all()) {
      expect(await answer.evaluate((element) => {
        element.scrollIntoView({ block: 'center' });
        const rect = element.getBoundingClientRect();
        const top = document.querySelector('.acts')!.getBoundingClientRect().top;
        return rect.top >= 0 && rect.bottom <= Math.min(top, innerHeight);
      })).toBe(true);
    }
  }
});
