import { expect, test, type Page } from '@playwright/test';
import { SIZES, look, open, ourWords, own, press, toFind, toHand, toPick, toReceipt, toVerdict } from './helpers.ts';

test('the offset search stays selectable without the old removal notice', async ({ page }) => {
  await toFind(page, 'offset-search', '&now=2026-12-18T12:00:00Z');
  await expect(page.locator('h1')).toHaveText('1 of 3 Jira calls stops working on 30 January 2027.');
  const offset = page.locator('label.call').filter({ hasText: 'GET /rest/api/3/search/jql' });
  await expect(offset).not.toContainText('1 May 2025');
  await expect(offset.getByRole('radio')).toBeChecked();
  await press(page, 'Details');
  await expect(page.locator('.more')).not.toContainText('2025');
  await press(page, 'Details');
  await press(page, 'Choose the repair');
  await press(page, 'Details');
  await expect(page.locator('.more')).not.toContainText('Old address');
  await expect(page.locator('.more code')).toHaveText('GET /rest/api/3/search/jql');
  await press(page, 'Ask my Jira');
  await expect(page.locator('.verdict .mark')).toHaveText('Same answer');
  await expect(page.locator('.mast')).not.toContainText('1 May 2025');
  await page.setViewportSize({ width: 960, height: 681 });
  const mark = (await page.locator('.verdict .mark').boundingBox())!;
  const buttons = (await page.locator('.acts').boundingBox())!;
  expect(mark.y + mark.height).toBeLessThanOrEqual(buttons.y);
});

test('the watch date ends with a period and no visible gap', async ({ page }) => {
  await open(page, 'watch-dated', '&now=2026-12-19T12:00:00Z');
  await press(page, 'What changed at Atlassian');
  const line = page.locator('.lists-read');
  await expect(line).toHaveText("8 of Atlassian's lists, read 18 December.");
  // Text alone misses the space a flex gap can put before the period.
  const gap = await line.locator('bdi').evaluate((date) => {
    const period = document.createRange();
    period.selectNodeContents(date.nextSibling!);
    return period.getBoundingClientRect().left - date.getBoundingClientRect().right;
  });
  expect(Math.abs(gap)).toBeLessThan(1);
});

/** Tabs until the control with this name has the focus, checks that the focus can be seen, then presses Enter. */
async function tabTo(page: Page, name: string, enter = true): Promise<void> {
  for (let i = 0; i < 12; i += 1) {
    await page.keyboard.press('Tab');
    const focused = await page.evaluate(() => {
      const at = document.activeElement as HTMLElement | null;
      const shown = at?.closest('label') ?? at;
      // A control that carries its own name, such as a picture that is one button, is known by that name.
      return at ? { name: (at.getAttribute('aria-label') || at.innerText || at.closest('label')?.innerText || (at as HTMLInputElement).labels?.[0]?.innerText || '').trim(), outline: getComputedStyle(shown as HTMLElement).outlineStyle, width: getComputedStyle(shown as HTMLElement).outlineWidth } : null;
    });
    if (focused?.name !== name) continue;
    expect(focused.outline, `the focus on "${name}" can be seen`).toBe('solid');
    expect(Number.parseFloat(focused.width)).toBeGreaterThanOrEqual(2);
    if (enter) await page.keyboard.press('Enter');
    return;
  }
  throw new Error(`Tab never reached "${name}"`);
}

test('one press on the sample app goes to its three answers, with the keyboard only', async ({ page }) => {
  await open(page, 'film');
  await expect(page.locator('h1')).toBeFocused();
  await tabTo(page, 'Show me on a sample app');
  await expect(page.locator('.verdict .mark')).toHaveText('Same answer');
  await expect(page.locator('main')).toHaveAttribute('data-place', 'prove');
  await expect(page.locator('h1')).toBeFocused();
  // The status line carries the file, the line and the day the call stops.
  await expect(page.locator('.status')).toContainText('src/backlog.ts:21');
  await expect(page.locator('.status')).toContainText('stops 30 January 2027');
  await tabTo(page, 'See the change');
  await expect(page.locator('h1')).toHaveText('What changes in your code?');
});

test('the whole path of a person\'s own app with the keyboard only', async ({ page }) => {
  await open(page, 'film');
  await expect(page.locator('h1')).toBeFocused();
  await tabTo(page, 'Public repository', false);
  await page.keyboard.type('github.com/you/your-app');
  await page.keyboard.press('Enter');
  await expect(page.locator('h1')).toHaveText('1 of 3 Jira calls stops working on 30 January 2027.');
  await expect(page.locator('h1')).toBeFocused();
  await tabTo(page, 'Choose the repair');
  await expect(page.locator('h1')).toHaveText('How should the repair count?');
  await tabTo(page, 'Fast. Atlassian calls this count approximate, and it can lag after an edit', false);
  await page.keyboard.press('ArrowRight');
  await expect(page.getByRole('radio', { name: 'Counts every item. Slower' })).toBeChecked();
  await page.keyboard.press('ArrowLeft');
  await tabTo(page, 'Ask my Jira');
  await expect(page.locator('.verdict .mark')).toHaveText('Same answer');
  await tabTo(page, 'Test it: hide one item');
  await expect(page.locator('.verdict')).toHaveText('We hid DEMO-1. Both totals stayed at 4,641. The item check noticed. Caught.');
  await expect(page.locator('[data-which="new"] .num')).toHaveText('4,641');
  await page.keyboard.press('Shift+Tab');
  await page.keyboard.press('Shift+Tab');
  await tabTo(page, 'Test it: lower the count');
  await expect(page.locator('.verdict')).toHaveText('We played the count back one lower. Caught.');
  await expect(page.locator('[data-which="new"] .num')).toHaveText('4,640');
  await page.keyboard.press('Shift+Tab');
  await tabTo(page, 'Put it back');
  await expect(page.locator('[data-which="new"] .num')).toHaveText('4,641');
  await page.keyboard.press('Shift+Tab');
  await tabTo(page, 'See the change');
  await expect(page.locator('h1')).toHaveText('What changes in your code?');
  await tabTo(page, 'Get the patch');
  expect(await page.evaluate(() => window.pretendSaw.downloads.map(({ name, text }) => [name, text.startsWith('--- a/')]))).toEqual([['before-it-breaks.patch', true]]);
  await expect(page.getByRole('button', { name: 'Show the receipt' })).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(page.locator('h1')).toHaveText('Who can check this?');
  await tabTo(page, 'Hand it over');
  await tabTo(page, 'Make a Jira work item');
  await tabTo(page, 'Approve');
  // The end of the story: the key of the new item, what Jira confirmed, and what happens next.
  await expect(page.locator('h1')).toHaveText('Made');
  await expect(page.locator('h1')).toBeFocused();
  await expect(page.locator('.made-key')).toHaveText('DEMO-4642');
  await expect(page.locator('.made-says')).toContainText('Saved as approved.');
  await expect(page.locator('.made-says')).toContainText('Close it after a new check.');
});

test('each result is read out once, in order', async ({ page }) => {
  await open(page, 'film');
  await page.evaluate(() => {
    const heard: string[] = [];
    Object.assign(window, { heard });
    const live = document.querySelector('[role="status"]') as HTMLElement;
    new MutationObserver(() => live.textContent && heard.at(-1) !== live.textContent && heard.push(live.textContent)).observe(live, { childList: true, subtree: true, characterData: true });
  });
  await own(page);
  await press(page, 'Choose the repair');
  await press(page, 'Ask my Jira');
  await expect(page.locator('.verdict .mark')).toBeVisible();
  await press(page, 'Test it: hide one item');
  await expect(page.locator('.verdict')).toContainText('We hid DEMO-1.');
  await press(page, 'Test it: lower the count');
  await expect(page.locator('.verdict')).toContainText('one lower.');
  expect(await page.evaluate(() => (window as unknown as { heard: string[] }).heard)).toEqual([
    '1 of 3 Jira calls stops working on 30 January 2027. 2 files read.',
    'App today: 4,641.',
    'New address, no repair: no total, 50 rows.',
    'Repaired: 4,641.',
    'Counted one by one: 4,641.',
    'Same answer.',
    'We hid DEMO-1. Both totals stayed at 4,641. The item check noticed. Caught.',
    'We played the count back one lower. Caught.',
  ]);
  await expect(page.locator('[aria-live]')).toHaveCount(1);
});

test('the three answers, the verdict and the next step fit the tightest frame without scrolling', async ({ page }) => {
  await toVerdict(page, 'asks-as-app');
  for (const size of SIZES.slice(0, 3)) {
    await page.setViewportSize(size);
    for (const part of ['[data-which="old"]', '[data-which="swap"]', '[data-which="new"]', '[data-which="walk"]', '.verdict', '.act-main', 'button:has-text("Test it: hide one item")']) {
      await expect(page.locator(part).first(), `${part} at ${size.name}`).toBeInViewport({ ratio: 1 });
    }
    expect(await page.evaluate(() => document.getElementById('root')!.scrollTop)).toBe(0);
  }
});

test('a repair that we broke on purpose fits the laptop frames with its label, its verdict and the lost row', async ({ page }) => {
  await open(page, 'film');
  await press(page, 'Show me on a sample app');
  await expect(page.locator('.verdict .mark')).toHaveText('Same answer');
  await press(page, 'Details');
  await press(page, 'Lose one row');
  await expect(page.locator('.where')).toHaveText('First item: DEMO-1 is missing');
  // The new check opens as a new screen: Details are shut and the board is in sight.
  await expect(page.locator('.more')).toHaveCount(0);
  for (const size of [...SIZES.slice(0, 3), { name: '960x749', width: 960, height: 749 }]) {
    await page.setViewportSize(size);
    for (const part of ['.label', '[data-which="old"]', '[data-which="new"]', '.verdict .mark', '.difference', '.act-main']) {
      await expect(page.locator(part).first(), `${part} at ${size.name}`).toBeInViewport({ ratio: 1 });
    }
    expect(await page.evaluate(() => document.getElementById('root')!.scrollHeight - document.getElementById('root')!.clientHeight), `no scroll at ${size.name}`).toBe(0);
  }
  // The band is a band: light, across the whole width, with dark letters.
  const band = await page.locator('.label').evaluate((node) => ({ width: node.getBoundingClientRect().width, all: document.getElementById('root')!.clientWidth, back: getComputedStyle(node).backgroundColor, ink: getComputedStyle(node).color }));
  expect(band.width).toBe(band.all);
  expect(band.back).toBe('rgb(245, 236, 232)');
  expect(band.ink).toBe('rgb(0, 0, 0)');
});

test('the main action stays in sight when the answer is longer than the frame', async ({ page }) => {
  await toFind(page, 'many-calls');
  for (const size of SIZES) {
    await page.setViewportSize(size);
    await expect(page.locator('.act-main')).toBeInViewport({ ratio: 1 });
  }
  expect(await page.evaluate(() => document.getElementById('root')!.scrollHeight > document.getElementById('root')!.clientHeight)).toBe(true);
});

test('the square is big enough to read at every laptop size', async ({ page }) => {
  await toHand(page);
  await page.goBack().catch(() => {});
  await toVerdict(page, 'film');
  await press(page, 'See the change');
  await press(page, 'Get the patch');
  await press(page, 'Show the receipt');
  for (const size of SIZES.slice(0, 3)) {
    await page.setViewportSize(size);
    const box = await page.locator('.square').boundingBox();
    expect(box?.width, size.name).toBeGreaterThanOrEqual(420);
    await expect(page.locator('.square')).toBeInViewport({ ratio: 1 });
  }
  await press(page, 'Open the checker page');
  expect(await page.evaluate(() => window.pretendSaw.opened)).toEqual([expect.stringMatching(/^https:\/\/[a-z.]+\/r#pretend-receipt-/)]);
});

test('the receipt prints an 8 cm square and a note only on paper', async ({ page }) => {
  await toReceipt(page);
  const square = page.locator('.receipt svg.square');
  const copy = page.locator('.receipt > div');
  const note = () => copy.evaluate((node) => getComputedStyle(node, '::before').content);
  await expect(square.locator('path')).toBeVisible();
  await page.evaluate(() => document.fonts.ready);

  // A letter sheet with one-inch margins has 624 CSS pixels across the printable area.
  for (const [width, screenWidth] of [[1120, 420], [624, 592], [320, 288]] as const) {
    await page.setViewportSize({ width, height: 844 });
    expect(await note()).toBe('none');
    const screen = await square.boundingBox();
    const words = await copy.boundingBox();
    expect(screen?.width).toBe(screenWidth);
    expect(screen?.height).toBe(screen?.width);
    if (width === 1120) expect(words!.x).toBeGreaterThan(screen!.x + screen!.width);
    else expect(words!.y).toBeGreaterThan(screen!.y + screen!.height);

    await page.emulateMedia({ media: 'print' });
    const paper = await square.boundingBox();
    const eightCm = 8 * 96 / 2.54;
    expect(paper?.width).toBeCloseTo(eightCm, 1);
    expect(paper?.height).toBeCloseTo(eightCm, 1);
    await expect(square).toBeInViewport({ ratio: 1 });
    await expect(square).toHaveCSS('border-width', '0px');
    await expect(square.locator('rect')).toHaveCSS('fill', 'rgb(255, 255, 255)');
    await expect(square.locator('path')).toHaveCSS('fill', 'rgb(0, 0, 0)');
    const margins = await square.evaluate((svg: SVGSVGElement) => {
      const ink = svg.querySelector('path')!.getBBox();
      const tile = svg.viewBox.baseVal;
      return [ink.x, ink.y, tile.width - ink.x - ink.width, tile.height - ink.y - ink.height];
    });
    expect(margins).toEqual([4, 4, 4, 4]);
    expect(await note()).toBe('"Keep it flat. 8 cm or larger."');
    const printedWords = await copy.boundingBox();
    expect(printedWords!.y).toBeLessThan((await copy.locator('.lead').boundingBox())!.y);
    if (width >= 624) expect(printedWords!.x).toBeGreaterThan(paper!.x + paper!.width);

    await page.emulateMedia({ media: 'screen' });
    expect(await note()).toBe('none');
    expect(await square.boundingBox()).toEqual(screen);
    expect(await copy.boundingBox()).toEqual(words);
  }
});

test('a new app that fails to load leaves nothing of the last one on the page', async ({ page }) => {
  await toVerdict(page, 'film');
  await expect(page.locator('main')).toContainText('4,641');
  await press(page, 'Details');
  await press(page, 'Start again');
  await page.getByLabel('Public repository').fill('github.com/someone/missing');
  await press(page, 'Check');
  await expect(page.locator('h1')).toContainText('We could not read that repository.');
  await expect(page.locator('main')).not.toContainText('4,641');
  await expect(page.locator('main')).not.toContainText('Same answer');
  await expect(page.locator('.mark, .square, .change')).toHaveCount(0);
});

test('check again reads Jira again as a new attempt', async ({ page }) => {
  await toVerdict(page, 'data-moved');
  await expect(page.locator('.verdict')).toContainText('The data moved while we were checking.');
  await press(page, 'Check again');
  await expect(page.locator('.verdict .mark')).toHaveText('Not proven');
  await press(page, 'Details');
  await expect(page.locator('.more')).toContainText('old3');
});

test('Details opens with one press, closes with Escape, and gives the focus back', async ({ page }) => {
  await toVerdict(page, 'film');
  const before = (await ourWords(page)).length;
  await page.getByRole('button', { name: 'Details' }).focus();
  await page.keyboard.press('Enter');
  await expect(page.locator('.more')).toContainText('We read Jira again. Only the replay hides an item.');
  await expect(page.locator('.more p').filter({ hasText: 'Jira calls this count approximate.' }).locator('+ p')).toHaveText('The one-by-one count must match for SAME.');
  await expect(page.locator('.more')).toContainText('GET /rest/software/1.0/board/{boardId}/backlog');
  expect((await ourWords(page)).length).toBeGreaterThan(before);
  await page.locator('.more button').last().focus();
  await page.keyboard.press('Escape');
  await expect(page.locator('.more')).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Details' })).toBeFocused();
});

test('a person who has not allowed the app sees no failure, and goes on after allowing', async ({ page }) => {
  await toFind(page, 'allow-access');
  await expect(page.locator('h1')).toHaveText('Jira is asking for your yes. Press Allow access.');
  await expect(page.locator('main')).not.toContainText('Not proven');
  await press(page, 'Try again');
  await expect(page.locator('h1')).toHaveText('1 of 3 Jira calls stops working on 30 January 2027.');
});

test("text from a stranger's repo is shown as plain letters, in every script", async ({ page }) => {
  let dialogs = 0;
  page.on('dialog', (dialog) => ((dialogs += 1), void dialog.dismiss()));
  await toPick(page, 'odd-names');
  await expect(page.locator('.status')).toContainText('<img src=x onerror=alert(1)>');
  await expect(page.locator('main img')).toHaveCount(0);
  expect(dialogs).toBe(0);
  expect(await look(page)).toEqual({ sideways: 0, small: [], tight: [] });
});

test('the page is still once it has settled, with and without reduced motion', async ({ page }) => {
  for (const reducedMotion of ['reduce', 'no-preference'] as const) {
    await toVerdict(page, 'film');
    await page.emulateMedia({ reducedMotion });
    const moving = () => page.evaluate(() => document.getAnimations().filter((animation) => animation.playState === 'running').length);
    // A slow machine needs longer for the last movement. After that nothing may move again.
    await expect.poll(moving, { message: reducedMotion, timeout: 5_000 }).toBe(0);
    for (let look = 0; look < 5; look++) {
      await page.waitForTimeout(150);
      expect(await moving(), reducedMotion).toBe(0);
    }
  }
});

test('the page works at twice the text size', async ({ page }) => {
  await toVerdict(page, 'film');
  await page.evaluate(() => (document.documentElement.style.fontSize = '200%'));
  expect((await look(page)).sideways).toBe(0);
  await expect(page.locator('.act-main')).toBeVisible();
});

test('a picked folder: keys stay on the computer and the page says so', async ({ page }, info) => {
  const { mkdirSync, writeFileSync } = await import('node:fs');
  const { join } = await import('node:path');
  const folder = info.outputPath('my-app');
  mkdirSync(join(folder, 'src'), { recursive: true });
  mkdirSync(join(folder, 'node_modules', 'x'), { recursive: true });
  // Put together here, so that no text shaped like a real key is written in this repo.
  const block = `${'-'.repeat(5)}BEGIN PRIVATE ${'KEY'}${'-'.repeat(5)}`;
  writeFileSync(join(folder, 'src', 'index.ts'), 'export const one = 1;\n');
  writeFileSync(join(folder, 'src', 'config.ts'), `export const key = \`${block}\`;\n`);
  writeFileSync(join(folder, 'src', 'credentials.ts'), 'export const user = "me";\n');
  writeFileSync(join(folder, '.env'), 'PASSWORD=not-a-real-one\n');
  writeFileSync(join(folder, 'node_modules', 'x', 'index.js'), 'module.exports = 1;\n');

  await open(page, 'nothing-found');
  await press(page, 'Pick a folder');
  await expect(page.locator('input[type="file"]')).toBeFocused();
  await page.keyboard.press('Tab');
  await page.keyboard.press('Enter');
  await expect(page.locator('#repo')).toBeFocused();
  await press(page, 'Pick a folder');
  await expect(page.locator('.own')).toContainText('The files go to our app inside Atlassian. Our copy is gone within 3 days.');
  await page.locator('input[type="file"]').setInputFiles(folder);
  await expect(page.locator('h1')).toHaveText('We did not send 2 files that may hold a key.');
  await expect(page.locator('main')).toContainText("So we can't say this app is fine.");
  await expect(page.locator('main')).not.toContainText('Nothing in this app stops working.');
  await press(page, 'Details');
  const listed = page.locator('.more');
  await expect(listed).toContainText("src/config.ts: May hold a key, so we didn't send it");
  await expect(listed).toContainText("src/credentials.ts: May hold a key, so we didn't send it");
  await expect(listed).toContainText('.env: Not code we read');
  await expect(listed).toContainText('node_modules/x/index.js: A tool folder');
  await expect(listed).not.toContainText('BEGIN');
  await expect(listed).not.toContainText('not-a-real-one');

  // A false alarm never blocks a scan: the person reads the reason, ticks the file, and it goes after all.
  await expect(page.getByRole('button', { name: 'Send the ticked files' })).toBeDisabled();
  await expect(listed.getByRole('checkbox')).toHaveCount(2);
  await listed.getByRole('checkbox', { name: /credentials\.ts/ }).check();
  await press(page, 'Send the ticked files');
  await expect(page.locator('h1')).toHaveText('We did not send 1 file that may hold a key.');
  await press(page, 'Details');
  await expect(page.locator('.more')).not.toContainText('credentials.ts');
  await expect(page.locator('.more').getByRole('checkbox')).toHaveCount(1);
});
