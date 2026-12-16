import { expect, test } from '@playwright/test';
import { press, toPick, toVerdict } from './helpers.ts';

test('Details shows the full proof id only after the check finishes', async ({ page }) => {
  await toPick(page, 'not-finished');
  await press(page, 'Ask my Jira');
  await expect(page.locator('[data-which="new"]')).toContainText('Asking your Jira');
  await press(page, 'Details');
  const details = page.getByRole('region', { name: 'Details' });
  await expect(details).toBeVisible();
  await expect(details.getByText('Proof id')).toHaveCount(0);
  await expect(details.getByRole('button', { name: 'Copy' })).toHaveCount(0);

  await toVerdict(page, 'film', '&now=2026-12-15T18:00:00Z');
  await expect(page.getByText('Proof id')).toHaveCount(0);
  await page.locator('.early').click();
  const file = await page.evaluate(() => window.pretendSaw.downloads[0]!.text);
  const id = file.match(/^UID:([a-f0-9-]{36})@beforeitbreaks/m)![1]!;
  await press(page, 'Details');
  await expect(details.getByText('Proof id', { exact: true })).toBeVisible();
  await expect(details.getByText(id, { exact: true })).toBeVisible();
  await page.evaluate(() => {
    Object.defineProperty(navigator, 'clipboard', { value: {
      writeText: async (text: string) => { document.body.dataset.copied = text; },
    } });
  });
  await press(page, 'Copy');
  await expect(page.locator('body')).toHaveAttribute('data-copied', id);
});

test('Copy selects the id for manual copying when the frame blocks the clipboard', async ({ page }) => {
  await toVerdict(page, 'not-pinned');
  await page.evaluate(() => {
    Object.defineProperty(navigator, 'clipboard', { value: {
      writeText: async () => { throw new DOMException('Denied', 'NotAllowedError'); },
    } });
  });
  await press(page, 'Details');
  const id = page.getByRole('region', { name: 'Details' }).getByText(/^[a-f0-9-]{36}$/);
  await expect(id).toBeVisible();
  await press(page, 'Copy');
  expect(await page.evaluate(() => window.getSelection()?.toString())).toBe(await id.innerText());
});
