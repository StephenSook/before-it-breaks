import { expect, test } from '@playwright/test';
import { open } from './helpers.ts';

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
