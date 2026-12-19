import { expect, test } from '@playwright/test';
import { look, open, press, sample, toHand, toVerdict } from './helpers.ts';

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

test('Start again keeps the space that took the work item and disables the one that refused', async ({ page }) => {
  const shot = async (name: string) => {
    for (const [width, height] of [[700, 744], [390, 844]] as const) {
      await page.setViewportSize({ width, height });
      expect(await look(page)).toEqual({ sideways: 0, small: [], tight: [] });
      const line = page.locator(name === 'refused' ? '.lead' : '.goes');
      if (name === 'refused') await page.getByText('Patch saved.', { exact: true }).evaluate(el => el.scrollIntoView({ block: 'start' }));
      else await page.locator('#root').evaluate(root => { root.scrollTop = root.scrollHeight; });
      await expect(line).toBeInViewport({ ratio: 1 });
      if (process.env.STILLS_DIR) await page.screenshot({ path: `${process.env.STILLS_DIR}/${name}-${width}x${height}.png` });
    }
  };
  await page.setViewportSize({ width: 700, height: 744 });
  await toHand(page, 'space-refused', '&no-space');
  await press(page, 'Make a Jira work item');
  const refused = page.getByRole('radio', { name: 'Platform Tools PT' });
  await expect(refused).toBeDisabled();
  await expect(page.getByRole('searchbox')).toBeFocused();
  await expect(page.locator('.lead')).toBeInViewport({ ratio: 1 });
  await shot('refused');
  await page.getByRole('radio', { name: 'Marketing MAR' }).click();
  await press(page, 'Make a Jira work item');
  await expect(page.locator('.item-goes')).toContainText('Marketing (MAR)');
  await press(page, 'Approve');
  await expect(page.locator('h1')).toHaveText('Made');
  await press(page, 'Start again');
  await sample(page);
  await press(page, 'Show the receipt');
  await press(page, 'Hand it over');
  await expect(page.locator('.goes')).toHaveText('In Marketing. Change');
  await shot('second');
  await press(page, 'Change');
  await expect(refused).toBeDisabled();
  await expect(page.getByRole('radio', { name: 'Marketing MAR' })).toBeChecked();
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
