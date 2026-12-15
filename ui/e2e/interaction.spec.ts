import { expect, test } from '@playwright/test';
import { open, toChange, toFind, toVerdict } from './helpers.ts';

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

test('a long screen has one thin dark scroll bar of its own, and the screens of the film path have none', async ({ page }) => {
  await toFind(page, 'many-calls');
  const bar = await page.locator('#root').evaluate((root: HTMLElement) => ({ width: getComputedStyle(root).scrollbarWidth, colour: getComputedStyle(root).scrollbarColor, scrolls: root.scrollHeight > root.clientHeight, taken: root.offsetWidth - root.clientWidth }));
  expect(bar.scrolls).toBe(true);
  expect(bar.width).toBe('thin');
  expect(bar.colour).toBe('rgb(90, 20, 16) rgb(0, 0, 0)');
  expect(bar.taken).toBeLessThan(12);
  // Nothing inside the page scrolls on its own, so there is never a second bar.
  await toChange(page);
  for (const size of [{ width: 1120, height: 714 }, { width: 960, height: 749 }, { width: 1120, height: 844 }]) {
    await page.setViewportSize(size);
    expect(await page.locator('#root').evaluate((root) => root.scrollHeight - root.clientHeight), `${size.width}x${size.height}`).toBe(0);
  }
  expect(await page.locator('main *').evaluateAll((parts) => parts.filter((part) => /auto|scroll/.test(getComputedStyle(part).overflowY)).length)).toBe(0);
});

test('the files that were read light up before the result takes their place', async ({ page }) => {
  await page.clock.install();
  await page.goto('/dev.html?case=files-skipped&speed=2000');
  // Motion is allowed here, so the way in plays first. Any key ends it.
  await page.keyboard.press('Shift');
  await page.getByLabel('Or check your own app').fill('github.com/you/your-app');
  await page.getByRole('button', { name: 'Check', exact: true }).click();
  const frame = page.locator('.reading');
  await expect(frame).toHaveAttribute('data-state', 'waiting');
  const lit = (): Promise<number> =>
    page.locator('.reading canvas').evaluate((canvas: HTMLCanvasElement) => {
      const { data } = canvas.getContext('2d')!.getImageData(0, 0, canvas.width, canvas.height);
      let light = 0;
      for (let i = 0; i < data.length; i += 4) if (data[i + 3] === 255 && (data[i] ?? 0) > 200) light += 1;
      return light;
    });
  // The answer comes: the files that were read are light, and the screen still says that it reads.
  await page.clock.fastForward(2000);
  await expect(frame).toHaveAttribute('data-state', 'read');
  await expect(page.locator('main')).toHaveAttribute('data-place', 'find:reading');
  await expect(page.locator('.reading-says')).toHaveText('2 files read, 2 skipped.'); // docs/notes.md is not code, so it is not counted.
  expect(await lit()).toBeGreaterThan(100);
  // A moment later the result is there.
  await page.clock.fastForward(700);
  await expect(page.locator('main')).toHaveAttribute('data-place', 'find:found');
});
