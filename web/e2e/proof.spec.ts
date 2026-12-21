import { readFileSync } from 'node:fs';
import type { Page } from '@playwright/test';
import { test, expect, fit, picture, read, stacks } from '../tests/site.ts';
import { PULL_REQUEST, RECORDED_SET, RUN_RECORD, SHOWCASE } from '../recorded.ts';

// The home page shows one check that our app made on a real Jira, as its signed receipt. These tests hold it to
// that: the browser checks the signature itself, and every number on the page comes out of the checker.

const readme = readFileSync(new URL('../../README.md', import.meta.url), 'utf8');
/** The install link as the README gives it. The page must carry the same one. */
const install = /\[Install Before It Breaks\]\((https:\/\/developer\.atlassian\.com\/console\/install\/[^)\s]+)\)/.exec(readme)?.[1];

const proof = (page: Page) => page.locator('#proof');
const signed = (page: Page) => page.locator('#proof figure[data-field] strong');
const said = (page: Page) => page.locator('#said');
const sizes = [[320, 844], [390, 844], [768, 844], [1280, 844], [1440, 900]] as const;

/** Count how far a new layout moved things that are in sight. Chromium measures this. Other browsers do not. */
async function countMoves(page: Page) {
  await page.addInitScript(() => {
    let moved = 0;
    Object.assign(window, { moved: () => moved });
    if (!PerformanceObserver.supportedEntryTypes.includes('layout-shift')) return;
    new PerformanceObserver(list => {
      for (const entry of list.getEntries()) moved += (entry as PerformanceEntry & { value: number }).value;
    }).observe({ type: 'layout-shift', buffered: true });
  });
}
const movedOf = (page: Page) => page.evaluate(() => (window as unknown as { moved: () => number }).moved());

test('the retirement notice takes its space before the page script loads', async ({ page, site }) => {
  site.files.set('/home.js', new Promise(() => {}));
  await page.goto(site.origin, { waitUntil: 'commit' });
  await expect(page.locator('#retirement')).toHaveText('Atlassian switches off 8 Jira calls on 30 January 2027. The new call answers 200 OK and leaves the total out.');
});

test('the home page checks the recorded receipt in the browser and shows what it signed', async ({ page, site }) => {
  await page.goto(site.origin);
  await expect(said(page)).toHaveText('SAME ANSWER');
  await expect(page.locator('#retirement')).toHaveText('Atlassian switches off 8 Jira calls on 30 January 2027. The new call answers 200 OK and leaves the total out.');
  // The three signed counts come from the checker.
  await expect(signed(page)).toHaveText(['4,641', '4,641', '4,641']);
  await expect(page.locator('#proof figcaption')).toHaveText(['App today', 'New address, no repair', 'Repaired', 'Counted one by one']);
  await expect(proof(page)).toContainText('Recorded');
  await expect(proof(page).locator('time')).toHaveText('16 December 2026');
  await expect(proof(page).locator('time')).toHaveAttribute('datetime', '2026-12-16');
  await expect(proof(page)).toContainText("A real Jira Cloud site. The items are Atlassian's demo data.");
  await expect(proof(page)).toContainText('Your browser checked the signature.');
  // The second picture compares the recorded page with the signed total.
  const outside = page.locator('#proof figure.unsigned');
  await expect(outside).toHaveCount(1);
  await expect(outside.locator('strong')).toHaveText('No total');
  await expect(outside.locator('span')).toHaveText('Your app would show 50 of 4,641. Not in the receipt');
  // The page's own text holds no count. Without the checker there is none to see.
  expect(read('index.html').toString()).not.toMatch(/4,?641/);
  expect(read('home.js').toString()).not.toMatch(/4,?641/);
  // The checker and the keys are the ones the receipt page loads. The receipt itself is never sent.
  for (const url of ['/check.wasm', '/keys.json']) expect(site.log.some(r => r.url === url), url).toBe(true);
  expect(JSON.stringify(site.log)).not.toContain(SHOWCASE.slice(0, 20));
  expect(page.url()).not.toContain(SHOWCASE.slice(0, 20));
  // One question on the page, and the result is not a second headline.
  await expect(page.getByRole('heading')).toHaveText('Will your Jira app still give the right answer?');
  for (const [width, height] of sizes) {
    await page.setViewportSize({ width, height });
    await fit(page);
    if (width === 390 || width === 1440) await picture(page, 'home-proof');
  }
  // In a browser window on a laptop the question, the four pictures, the word and both ways on are in sight at once.
  for (const [width, height] of [[1440, 780], [1536, 730], [1280, 720]] as const) {
    await page.setViewportSize({ width, height });
    for (const part of ['#intro h1', '#proof .counts', '#said', '.sources', '.ways']) {
      await expect(page.locator(part), `${part} at ${width} by ${height}`).toBeInViewport({ ratio: 1 });
    }
  }
  // On a phone the question, the four pictures and the word are.
  await page.setViewportSize({ width: 390, height: 844 });
  for (const part of ['#intro h1', '#proof .counts', '#said']) await expect(page.locator(part)).toBeInViewport({ ratio: 1 });
});

test('the home page gives the caution of the recorded receipt under its repaired count, in the words of the receipt page', async ({ page, site }) => {
  const lines = page.locator('#proof figure span');
  const caution = 'Atlassian calls the repaired count approximate.';
  const counted = 'The one-by-one count settles SAME.';
  await page.goto(site.origin);
  await expect(said(page)).toHaveText('SAME ANSWER');
  await expect(lines).toHaveText(['', 'Your app would show 50 of 4,641. Not in the receipt', caution, counted]);
  // The page's own text does not hold it. It is there only after the receipt was checked.
  expect(read('index.html').toString()).not.toContain('approximate');
  for (const [width, height] of sizes) {
    await page.setViewportSize({ width, height });
    await fit(page);
  }
  // A changed copy says that it was changed, and gives no caution for a number that nobody signed.
  await proof(page).getByRole('button').click();
  await expect(lines).toHaveText(['', 'Your app would show 50 of 4,641. Not in the receipt', 'Changed', '']);
  await proof(page).getByRole('button').click();
  await expect(lines).toHaveText(['', 'Your app would show 50 of 4,641. Not in the receipt', caution, counted]);
  // The receipt page says the same sentence for the same receipt.
  await page.getByRole('link', { name: 'Open the receipt' }).click();
  await expect(page.locator('#word')).toHaveText('SAME ANSWER');
  await expect(page.locator('#notes p').filter({ hasText: 'approximate' })).toHaveText(caution);
  await expect(page.locator('#notes p').filter({ hasText: counted })).toBeVisible();
  await page.goto(site.prefix + site.signed({ cautions: ['count-is-approximate'], shown: { old: 0, new: 0, counted: null } }));
  await expect(page.locator('#notes')).toContainText(caution);
  await expect(page.locator('#notes')).not.toContainText(counted);
});

test('a receipt without that caution gets no such line on the home page', async ({ page, site }) => {
  // The page script is served with another signed receipt in the place of the recorded one. It carries no caution.
  const script = read('home.js').toString();
  expect(script).toContain(SHOWCASE);
  site.files.set('/home.js', Buffer.from(script.replace(SHOWCASE, site.signed({ cautions: [], shown: { old: 12, new: 12, counted: 12 } }))));
  await page.goto(site.origin);
  await expect(said(page)).toHaveText('SAME ANSWER');
  await expect(signed(page)).toHaveText(['12', '12', '12']);
  await expect(page.locator('#proof figure span')).toHaveText(['', 'Not in the receipt', '', '']);
  await expect(proof(page)).not.toContainText('approximate');
});

test('on a wide home page each number stands over its picture, and its line is under the picture, as on the board in the app', async ({ page, site }) => {
  await page.goto(site.origin);
  await expect(said(page)).toHaveText('SAME ANSWER');
  const over = 'number over picture';
  const lined = over + ', line under picture';
  for (const width of [1440, 1280, 768]) {
    await page.setViewportSize({ width, height: 900 });
    expect(await stacks(page, '#proof figure'), 'at ' + width).toEqual([over, lined, lined, lined]);
    // The four pictures stay level, whatever stands over each one.
    const tops = await page.locator('#proof .field').evaluateAll(fields => fields.map(field => Math.round(field.getBoundingClientRect().top)));
    expect(new Set(tops).size, 'at ' + width).toBe(1);
  }
  await proof(page).getByRole('button').click();
  await expect(said(page)).toHaveText('CHANGED AFTER SIGNING');
  expect(await stacks(page, '#proof figure')).toEqual([over, lined, lined, over]);
  // On a phone the picture stays beside the number.
  await page.setViewportSize({ width: 390, height: 844 });
  expect((await stacks(page, '#proof figure')).map(words => words.split(',')[0])).toEqual(['beside', 'beside', 'beside', 'beside']);
});

test('change one number on the home page with the keyboard, then restore it in place', async ({ page, site }) => {
  await page.goto(site.origin);
  await expect(said(page)).toHaveText('SAME ANSWER');
  const button = proof(page).getByRole('button');
  await expect(button).toHaveText('Change one number');
  for (const [width, height] of [[390, 844], [1440, 900]] as const) {
    await page.setViewportSize({ width, height });
    await button.focus();
    await page.keyboard.press('Enter');
    await expect(said(page)).toHaveText('CHANGED AFTER SIGNING');
    await expect(proof(page)).not.toContainText('SAME');
    await expect(signed(page)).toHaveText(['4,641', '4,640', '4,641']);
    const edited = page.locator('#proof figure[data-edited]');
    await expect(edited).toContainText('4,640');
    await expect(edited).toContainText('Changed');
    await expect(proof(page)).toContainText('The signature no longer matches.');
    await expect(button).toHaveText('Show original');
    await expect(button).toBeFocused();
    await fit(page);
    await picture(page, 'home-changed');
    await page.keyboard.press('Space');
    await expect(said(page)).toHaveText('SAME ANSWER');
    await expect(signed(page)).toHaveText(['4,641', '4,641', '4,641']);
    await expect(page.locator('#proof figure[data-edited]')).toHaveCount(0);
    await expect(button).toHaveText('Change one number');
    await expect(button).toBeFocused();
    expect(await page.evaluate(() => document.getAnimations().length)).toBe(0);
  }
});

test('a wrong picture on the home page has a cross, and a right one has none', async ({ page, site }) => {
  const marks = () => page.locator('#proof figure').evaluateAll(figures => figures.map(figure => {
    const over = getComputedStyle(figure.querySelector('.field')!, '::after');
    const before = getComputedStyle(figure.querySelector('figcaption')!, '::before');
    return over.content !== 'none' && over.backgroundImage.includes('gradient') && before.content !== 'none' && before.clipPath !== 'none';
  }));
  site.files.set('/check.wasm', new Promise(() => {}));
  await page.goto(site.origin);
  await expect(proof(page)).toContainText('Checking the receipt...');
  // Before the check nothing is called wrong.
  expect(await marks()).toEqual([false, false, false, false]);
  site.files.delete('/check.wasm');
  await page.reload();
  await expect(said(page)).toHaveText('SAME ANSWER');
  expect(await marks()).toEqual([false, true, false, false]);
  await proof(page).getByRole('button').click();
  await expect(said(page)).toHaveText('CHANGED AFTER SIGNING');
  expect(await marks()).toEqual([false, true, true, false]);
});

test('the receipt, the pull request, the run record and the install link open from the home page', async ({ page, site }) => {
  await page.goto(site.origin);
  await expect(said(page)).toHaveText('SAME ANSWER');
  expect(install, 'the README has an install link').toBeTruthy();
  const link = page.getByRole('link', { name: 'Install on your Jira' });
  await expect(link).toHaveAttribute('href', install!);
  for (const name of ['Install on your Jira', 'Pull request', 'Run record']) {
    await expect(page.getByRole('link', { name })).toHaveAttribute('rel', 'noreferrer noopener');
    await expect(page.getByRole('link', { name })).toHaveAttribute('target', '_blank');
  }
  await expect(page.getByRole('link', { name: 'Pull request' })).toHaveAttribute('href', PULL_REQUEST);
  await expect(page.getByRole('link', { name: 'Run record' })).toHaveAttribute('href', RUN_RECORD);
  await page.getByRole('link', { name: 'Open the receipt' }).click();
  await expect(page).toHaveURL(site.prefix + SHOWCASE);
  await expect(page.locator('#word')).toHaveText('SAME ANSWER');
  await expect(page.locator('figure strong')).toHaveText(['4,641', '4,641', '4,641']);
  await expect(page.locator('time')).toHaveText('16 December 2026');
  await page.getByRole('link', { name: 'What is this?' }).click();
  await expect(said(page)).toHaveText('SAME ANSWER');
});

test('the sample offers the README install link as its main action', async ({ page, site }) => {
  await page.goto(site.origin);
  await page.getByRole('button', { name: 'Show me on a sample app' }).click();
  await expect(page.getByRole('button', { name: 'Copy patch' })).toBeVisible();
  const link = page.getByRole('link', { name: 'Prove it on your Jira' });
  expect(install).toBeTruthy();
  await expect(link).toHaveAttribute('href', install!);
  await expect(link).toHaveAttribute('rel', 'noreferrer noopener');
  await expect(link).toHaveAttribute('target', '_blank');
  await expect(page.locator('#findings .act-main')).toHaveText('Prove it on your Jira');
  await page.getByRole('button', { name: 'Start again' }).click();
  await expect(link).toHaveCount(0);
});

test('the empty checker opens the recorded pair', async ({ page, site }) => {
  await page.goto(site.prefix);
  const pair = page.getByRole('link', { name: 'Same repair on three sites' });
  await expect(pair).toHaveAttribute('href', '#' + RECORDED_SET);
  await pair.click();
  await expect(page).toHaveURL(site.prefix + RECORDED_SET);
  await expect(page.locator('h1')).toHaveText('One repair, 3 sites');
  await expect(page.locator('article')).toContainText(['4,641', '60', '63']);
  for (const fragment of RECORDED_SET.split('~')) expect(JSON.stringify(site.log)).not.toContain(fragment);
});

test('a receipt that this browser cannot confirm shows no number', async ({ page, site }) => {
  // Only the key of this test is served, so the recorded receipt is signed by a key the page does not know.
  site.files.set('/keys.json', Buffer.from(JSON.stringify(site.keys)));
  await page.goto(site.origin);
  await expect(proof(page)).toContainText('Your browser could not check this receipt.');
  for (const words of ['4,641', 'SAME', 'No total', 'Not in the receipt', '2026']) await expect(proof(page)).not.toContainText(words);
  await expect(proof(page).getByRole('button')).toHaveCount(0);
  await expect(page.getByRole('link', { name: 'Open the receipt' })).toBeVisible();
  await fit(page);
  await picture(page, 'home-unconfirmed');
  // The same when the checker does not come.
  site.files.delete('/keys.json');
  site.files.set('/check.wasm', Buffer.from('not a module'));
  await page.reload();
  await expect(proof(page)).toContainText('Your browser could not check this receipt.');
  await expect(proof(page)).not.toContainText('4,641');
  // The rest of the page works without it.
  await page.getByRole('button', { name: 'Show me on a sample app' }).click();
  await expect(page.getByRole('button', { name: 'Copy patch' })).toBeVisible();
});

test('a person who saves data downloads the checker only when they ask', async ({ page, site }) => {
  await page.addInitScript(() => Object.defineProperty(navigator, 'connection', { value: { saveData: true } }));
  await page.goto(site.origin);
  const ask = page.getByRole('button', { name: 'Check the recorded receipt' });
  await expect(ask).toBeVisible();
  await expect(proof(page)).toContainText('Your browser has not checked this receipt yet.');
  await expect.poll(() => page.evaluate(() => Boolean(navigator.serviceWorker?.controller))).toBe(true);
  expect(site.log.some(r => /check\.wasm|keys\.json/.test(r.url))).toBe(false);
  await expect(proof(page)).not.toContainText('4,641');
  await fit(page);
  await ask.press('Enter');
  await expect(said(page)).toHaveText('SAME ANSWER');
  await expect(signed(page)).toHaveText(['4,641', '4,641', '4,641']);
  await expect(proof(page).getByRole('button', { name: 'Change one number' })).toBeFocused();
});

test('the proof moves nothing on the page when it arrives or when a number is changed', async ({ page, site, browserName }) => {
  await countMoves(page);
  for (const [width, height] of [[1440, 900], [768, 844], [390, 844], [320, 844]] as const) {
    let finish!: (data: Buffer) => void;
    site.files.set('/check.wasm', new Promise(resolve => { finish = resolve; }));
    await page.setViewportSize({ width, height });
    await page.goto(site.origin);
    await expect(proof(page)).toContainText('Checking the receipt...');
    await page.evaluate(() => document.fonts.ready);
    const places = () => page.evaluate(() => ['h1', '.byline', '.counts', '.said', '.ways', '.paste', 'footer']
      .map(part => Math.round(document.querySelector(part)!.getBoundingClientRect().top + scrollY)).concat(document.documentElement.scrollHeight));
    const before = await places();
    finish(read('check.wasm'));
    await expect(said(page)).toHaveText('SAME ANSWER');
    expect(await places()).toEqual(before);
    await proof(page).getByRole('button').click();
    await expect(said(page)).toHaveText('CHANGED AFTER SIGNING');
    expect(await places()).toEqual(before);
    if (browserName === 'chromium') expect(await movedOf(page)).toBeLessThan(0.01);
  }
});

test('the proof arrives with motion only when motion is allowed, after the way in, and briefly', async ({ page, site }) => {
  await page.goto(site.origin);
  await expect(said(page)).toHaveText('SAME ANSWER');
  expect(await page.evaluate(() => document.getAnimations().length)).toBe(0);
  await page.emulateMedia({ reducedMotion: 'no-preference' });
  await page.addInitScript(() => {
    const times: number[] = [];
    Reflect.set(window, 'ends', times);
    document.addEventListener('animationend', event => {
      if ((event.target as Element).closest('#proof')) times.push(performance.now());
    });
  });
  const moving = () => page.evaluate(() => document.querySelector('#proof')!.getAnimations({ subtree: true }).length);
  // This is the first visit with motion, so the way in runs. The proof holds its arrival until the way in is over.
  let finish!: (data: Buffer) => void;
  site.files.set('/engine.bin', new Promise(resolve => { finish = resolve; }));
  await page.goto(site.origin);
  await expect(page.locator('.way-in')).toBeVisible();
  await expect(said(page)).toHaveText('SAME ANSWER');
  const under = await page.evaluate(() => ({
    covered: document.documentElement.hasAttribute('data-way-in'),
    moving: document.querySelector('#proof')!.getAnimations({ subtree: true }).length,
  }));
  if (under.covered) expect(under.moving).toBe(0);
  finish(read('engine.bin'));
  await expect(page.locator('.way-in')).toHaveCount(0);
  await expect.poll(moving).toBeGreaterThan(0);
  await expect.poll(moving).toBe(0);
  const ends = await page.evaluate(() => Reflect.get(window, 'ends') as number[]);
  expect(ends.length).toBeGreaterThan(3);
  expect(Math.max(...ends) - Math.min(...ends)).toBeLessThan(1200);
  // A press on the button replays nothing.
  await proof(page).getByRole('button').click();
  await proof(page).getByRole('button').click();
  await expect(said(page)).toHaveText('SAME ANSWER');
  expect(await moving()).toBe(0);
});
