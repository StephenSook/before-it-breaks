import { expect, test } from '@playwright/test';

test('a pending field, an active read and a returned answer have distinct shapes', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.clock.install();
  await page.clock.pauseAt(new Date(Date.now() + 2000));
  const delay = 24_000;
  await page.goto('/dev.html?case=film&speed=' + delay);
  const press = (name: string) => page.getByRole('button', { name, exact: true }).evaluate((button: HTMLButtonElement) => button.click());
  const next = () => page.clock.fastForward(delay);
  // One press: the scan, the repair, the board and the start of the check follow by themselves.
  await press('Show me on a sample app');
  const fields = page.locator('.plot');
  for (let step = 0; step < 4; step += 1) {
    await expect(fields).toHaveCount(4);
    expect(await fields.evaluateAll((nodes) => nodes.map((node) => getComputedStyle(node).borderStyle))).toEqual(['dashed', 'dashed', 'dashed', 'dashed']);
    await next();
  }
  await expect(fields).toHaveCount(4);
  await expect(fields.first()).toContainText('Asking your Jira');
  await expect(page.locator('canvas')).toHaveCount(0);
  await page.clock.fastForward(delay / 2);
  await expect(fields.first().locator('.seconds')).toHaveText('12 s');
  await page.clock.fastForward(delay / 2);
  await expect(page.locator('canvas')).toHaveCount(1);
  await expect(fields.nth(1)).toContainText('Asking your Jira');
  await expect(page.locator('.verdict')).toBeEmpty();
  expect(await fields.evaluateAll((nodes) => nodes.slice(1).map((node) => getComputedStyle(node).borderStyle))).toEqual(['solid', 'dashed', 'dashed']);
});
