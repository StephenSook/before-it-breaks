import { expect, test } from '@playwright/test';
import { open, press, sample, toHand, toVerdict } from './helpers.ts';

test('one press checks the first call, then the next press checks the other one', async ({ page }) => {
  await open(page, 'two-calls');
  await sample(page);
  await expect(page.locator('.verdict .mark')).toHaveText('Same answer');
  const file = page.locator('.status bdi').nth(1);
  const first = await file.innerText();
  await expect(page.locator('[data-which="old"] .num')).toHaveText('4,641');
  await page.setViewportSize({ width: 390, height: 844 });
  const verdict = (await page.locator('.verdict').boundingBox())!;
  const actions = page.locator('.acts');
  expect(verdict.y + verdict.height).toBeLessThanOrEqual((await actions.boundingBox())!.y);
  await actions.scrollIntoViewIfNeeded();
  await expect(page.getByRole('button', { name: 'Check the next call' })).toBeInViewport({ ratio: 1 });
  await press(page, 'Check the next call');
  await expect(file).not.toHaveText(first);
  await expect(page.locator('.verdict .mark')).toHaveText('Same answer');
  await expect(page.getByRole('button', { name: 'Check the next call' })).toHaveCount(0);
  await press(page, 'Details');
  await press(page, 'All calls');
  await expect(page.locator('.call-result')).toHaveText(['Same answer', 'Same answer']);
});

test('the next call waits for the board on a personal app, also after handover', async ({ page }) => {
  for (const start of [toVerdict, toHand]) {
    await start(page, 'two-calls');
    if (start === toHand) {
      await press(page, 'Make a Jira work item');
      await press(page, 'Approve');
      await expect(page.locator('h1')).toHaveText('Made');
    }
    await press(page, 'Check the next call');
    await expect(page.getByRole('button', { name: 'Ask my Jira' })).toBeVisible();
    await expect(page.locator('.verdict')).toHaveCount(0);
    await press(page, 'Ask my Jira');
    await expect(page.locator('.verdict .mark')).toHaveText('Same answer');
    await expect(page.getByRole('button', { name: 'Check the next call' })).toHaveCount(0);
  }
});
