import { expect, test } from '@playwright/test';
import { open, press, sample, toVerdict } from './helpers.ts';

test('the handover loads at Same answer and a failed load keeps the receipt available', async ({ page }) => {
  let requests = 0;
  await page.route('**/steps/Hand.tsx*', (route) => {
    requests++;
    return route.abort();
  });
  await open(page, 'film');
  expect(requests).toBe(0);
  const handover = page.waitForRequest('**/steps/Hand.tsx*');
  await sample(page);
  await expect(page.locator('.verdict .mark')).toHaveText('Same answer');
  await handover;
  await press(page, 'Show the receipt');
  await expect(page.locator('.square path')).toBeVisible();
  await press(page, 'Hand it over');
  await expect(page.getByRole('heading')).toHaveText('The handover did not load.');
  expect(requests).toBeGreaterThan(0);
  await press(page, 'Show the receipt');
  await expect(page.locator('.square path')).toBeVisible();
  await press(page, 'Hand it over');
  await press(page, 'Start again');
  await expect(page.getByRole('button', { name: 'Show me on a sample app' })).toBeVisible();
});

test('a missing calendar still shows the result and the number of days', async ({ page }) => {
  await page.route('**/src/calendar.ts*', (route) => route.abort());
  await toVerdict(page, 'film', '&now=2026-12-15T18:00:00Z');
  await expect(page.getByRole('alert')).toHaveText('Ready 46 days early. Calendar unavailable.');
  await expect(page.locator('.verdict .mark')).toHaveText('Same answer');
  await press(page, 'Test it: hide one item');
  await expect(page.locator('.verdict')).toContainText('Caught.');
});

test('a missing square code leaves the receipt link working', async ({ page }) => {
  await page.route('**/*qrcode*.js*', (route) => route.abort());
  await toVerdict(page, 'film');
  await press(page, 'Show the receipt');
  await expect(page.getByRole('alert')).toHaveText('The square code did not load.');
  await press(page, 'Open the checker page');
  expect(await page.evaluate(() => window.pretendSaw.opened)).toEqual([expect.stringMatching(/^https:\/\/[a-z.]+\/r#pretend-receipt-/)]);
});
