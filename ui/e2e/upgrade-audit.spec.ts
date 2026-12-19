import { expect, test } from '@playwright/test';
import { look, open, press, sample, toVerdict } from './helpers.ts';

test('the read page fits a narrower frame before the board redraws', async ({ page }) => {
  for (const play of ['small-board', 'big-board'] as const) {
    await page.setViewportSize({ width: 960, height: 744 });
    await toVerdict(page, play);
    const fits = await page.locator('[data-which="new"] .read-page').evaluate((box) => {
      const frame = box.parentElement!;
      frame.style.width = '170px';
      return box.getBoundingClientRect().right <= frame.getBoundingClientRect().right;
    });
    expect.soft(fits, play).toBe(true);
  }
});

test('sample proof, picked row and patch in the Jira frame and on a phone', async ({ page }) => {
  for (const [width, height] of [[960, 737], [1440, 780], [1280, 720], [1366, 700], [390, 844]] as const) {
    await page.setViewportSize({ width, height });
    await open(page, 'film', '&now=2026-12-16T12:00:00Z');
    await sample(page);
    const shot = async (state: string) => {
      await page.evaluate(() => document.fonts.ready);
      if (process.env.UI12) await page.screenshot({ path: process.env.UI12 + '/' + width + 'x' + height + '-' + state + '.png' });
      expect(await look(page)).toEqual({ sideways: 0, small: [], tight: [] });
    };
    await expect(page.locator('.verdict .mark')).toHaveText('Same answer');
    await shot('same');
    const missing = page.locator('[data-which="swap"]').getByText('Your app would show 50 of 4,641.');
    await expect(missing).toBeVisible();
    await expect(page.locator('.mast')).not.toContainText('Jira points');
    await press(page, 'Details');
    await expect(page.locator('.fact').filter({ hasText: 'Jira points, estimated' }).locator('dd')).toHaveText(/^[\d,]+$/);
    await press(page, 'Details');
    expect(await page.locator('.mast').innerText()).toContain('45 days left');
    const slider = page.getByRole('slider');
    await slider.focus();
    await slider.press('Home');
    for (let n = 1; n < 7; n++) await slider.press('ArrowRight');
    await slider.press('Enter');
    await expect(page.locator('.verdict')).toContainText('We hid DEMO-7. Both totals stayed at 4,641. The item check noticed. Caught.');
    await shot('caught');
    const lens = page.locator('[data-which="new"] .plot').getByText('DEMO-7');
    await expect(lens).toBeVisible();
    const zoom = page.locator('.loupe canvas');
    expect(await zoom.evaluate((node: HTMLCanvasElement) => {
      const pixels = node.getContext('2d')!.getImageData(0, 0, node.width, node.height).data;
      return node.clientWidth > node.width && pixels.some((v) => v > 0);
    })).toBe(true);
    expect(await page.locator('.loupe').evaluate((node) => {
      const box = node.getBoundingClientRect();
      const frame = node.parentElement!.getBoundingClientRect();
      return box.left >= frame.left && box.right <= frame.right && box.top >= frame.top &&
        box.bottom <= frame.bottom && node.getAnimations().length === 0;
    })).toBe(true);
    await press(page, 'Put it back');
    await expect(lens).toHaveCount(0);
    await press(page, 'See the change');
    await expect(page.locator('main')).toHaveAttribute('data-place', 'change');
    await shot('change');
    await expect(page.locator('.side-name').filter({ hasText: 'Added' })).toHaveCount(1);
    if (width === 390) {
      await page.locator('#root').evaluate((root) => { root.scrollTop = root.scrollHeight; });
      const last = await page.locator('.change .line').last().boundingBox();
      const actions = await page.locator('.acts').boundingBox();
      expect(last!.y + last!.height).toBeLessThanOrEqual(actions!.y);
      await shot('change-end');
    }
  }
});
