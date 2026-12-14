import { expect, test } from '@playwright/test';

// Hold only the font readiness signal. Nothing about the app clock or Jira needs to change.
test.beforeEach(async ({ page }) => {
  await page.addInitScript(() => {
    const load = document.fonts.load.bind(document.fonts);
    const ready = new Promise<void>((resolve) => window.addEventListener('ready', () => resolve(), { once: true }));
    document.fonts.load = async (...args) => {
      const faces = await load(...args);
      await ready;
      return faces;
    };
  });
  await page.clock.install();
  await page.clock.pauseAt(new Date(Date.now() + 2000));
});

for (const action of ['key', 'button', 'click', 'ready', 'limit']) {
  test(`the first visit ends on ${action} and does not replay`, async ({ page }) => {
    await page.goto('/dev.html');
    const loader = page.locator('.loader');
    await expect(loader).toBeVisible({ timeout: 2000 });
    await expect(loader).toContainText('85%');
    if (action === 'key') await page.keyboard.press('Escape');
    if (action === 'button') await page.getByRole('button', { name: 'Skip' }).dispatchEvent('click');
    if (action === 'click') await page.mouse.click(10, 10);
    if (action === 'ready') await page.evaluate(() => window.dispatchEvent(new Event('ready')));
    if (action === 'limit') {
      await page.clock.runFor(1199);
      await expect(loader).toBeVisible();
      await page.clock.runFor(1);
    }
    await expect(loader).toHaveCount(0);
    await expect(page.locator('h1')).toBeVisible();
    await page.reload();
    await expect(page.locator('h1')).toBeVisible();
    await expect(loader).toHaveCount(0);
  });
}

test('a request for less motion opens directly on the still page', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.goto('/dev.html');
  await expect(page.locator('h1')).toBeVisible();
  await expect(page.locator('.loader')).toHaveCount(0);
  expect(await page.evaluate(() => document.getAnimations().length)).toBe(0);
});
