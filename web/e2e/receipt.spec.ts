import { test, expect, picture, fit, ready, capture, stacks } from '../tests/site.ts';
import { CHECKER_URL, type Check, type Receipt } from '../../packages/contracts/src/index.ts';
import { RECORDED, RECORDED_SET, SHOWCASE } from '../recorded.ts';

const emptyTitle = 'Scan a printed receipt square, or paste a receipt link';

test('names the showcase and falls back to the signed repository or a neutral label', async ({ page, site }) => {
  await page.goto(site.origin);
  await expect(page.locator('#said')).toHaveText('SAME ANSWER');
  await page.getByRole('link', { name: 'Open the receipt' }).click();
  const name = page.locator('.byline bdi');
  await expect(name).toHaveText('sample app');
  await expect(page.locator('.byline time')).toHaveText('16 December 2026');
  await expect(page.locator('.counts strong')).toHaveText(['4,641', '4,641', '4,641']);
  const pullRequest = { url: 'https://github.com/acme/board/pull/17', headSha: 'abcdef12'.repeat(5) };
  await page.goto(site.prefix + site.signed({ app: '', pullRequest }));
  await expect(name).toHaveText('acme/board');
  await page.goto(site.prefix + site.signed({ pullRequest }));
  await expect(name).toHaveText('Backlog Brief');
  await page.goto(site.prefix + site.signed({ app: '' }));
  await expect(name).toHaveText('Jira check');
});

test('Details reads only the signed fields, including the exact time and optional retirement day', async ({ page, site }) => {
  await page.goto(site.prefix + SHOWCASE);
  const fold = page.locator('details').filter({ has: page.getByText('Details', { exact: true }) });
  await expect(fold.locator('summary')).toBeVisible();
  await expect(fold).not.toHaveAttribute('open');
  const receipt = site.call<Receipt>('short_decode', SHOWCASE);
  await fold.locator('summary').click();
  await expect(fold).toContainText(receipt.sourceSha256.slice(0, 12));
  await expect(fold).toContainText(receipt.patchSha256.slice(0, 12));
  await expect(fold).toContainText(receipt.keyName);
  await expect(fold).toContainText(new Date(receipt.madeAt).toISOString().slice(11, 23) + ' UTC');
  await expect(fold).toContainText('30 January 2027');
  await expect(fold).not.toContainText('/rest/api/');
  await fit(page);

  const pullRequest = { url: 'https://github.com/acme/board/pull/17', headSha: 'abcdef12'.repeat(5) };
  await page.goto(site.prefix + site.signed({ pullRequest, app: 'Résumé', madeAt: Date.UTC(2024, 1, 29) }));
  await fold.locator('summary').click();
  await expect(fold).toContainText('test-1');
  await expect(fold).toContainText('29 February 2024 00:00:00.000 UTC');
  await expect(fold).toContainText(site.original.sourceSha256.slice(0, 12));
  await expect(fold).not.toContainText('Call ends');
  await page.getByRole('button', { name: 'Change one number' }).click();
  await expect(fold).toHaveCount(0);

  await page.goto(site.prefix + site.signed({
    result: 'NOT PROVEN', reason: 'read-failed', control: 'not-run', patchSha256: '00'.repeat(32),
  }));
  await fold.locator('summary').click();
  await expect(fold).toContainText('Code fingerprint');
  await expect(fold).not.toContainText('Patch fingerprint');
  await page.goto(site.prefix + RECORDED_SET);
  await expect(page.getByText('Details', { exact: true })).toHaveCount(3);
  await page.goto(site.prefix + site.cases[1][1]);
  await expect(page.locator('#word')).toHaveText('CHANGED AFTER SIGNING');
  await expect(fold).toHaveCount(0);
});

test('shows the checked pull request and its commit on one site and across sites', async ({ page, site }) => {
  const pullRequest = { url: 'https://github.com/acme/board/pull/17', headSha: 'abcdef12'.repeat(5) };
  const first = site.signed({ pullRequest });
  await page.goto(site.prefix + first);
  await expect(page.locator('#word')).toHaveText('SAME ANSWER');
  await expect(page.locator('figcaption').nth(1)).toHaveText("The pull request's version");
  await page.getByText('Pull request #17 at abcdef12').click();
  await expect(page.getByText(pullRequest.url)).toBeVisible();
  await expect(page.getByText(pullRequest.headSha)).toBeVisible();
  for (const width of [320, 1280]) {
    await page.setViewportSize({ width, height: 844 });
    await fit(page);
    await picture(page, 'pull-request');
  }
  const second = site.signed({ pullRequest, siteHash: '12'.repeat(32) });
  await page.goto(site.prefix + first + '~' + second);
  await expect(page.locator('h1')).toHaveText('One pull request, 2 sites');
  await expect(page.getByText('Pull request #17 at abcdef12')).toBeVisible();
  await page.goto(site.prefix + first + '~' + site.signed({ siteHash: '12'.repeat(32) }));
  await expect(page.locator('h1')).toHaveText('Set not proven');
  await expect(page.locator('body')).toContainText('Receipt 2 has a different pull request.');
  await page.goto(site.prefix + RECORDED);
  await expect(page.locator('#word')).toHaveText('SAME ANSWER');
  await expect(page.locator('figcaption').nth(1)).toHaveText('Repaired');
  await expect(page.getByText('Pull request #17 at abcdef12')).toHaveCount(0);
});

test('privacy and terms open from the checker, including offline', async ({ page, site, context }) => {
  const footer = page.locator('footer');
  const heading = page.getByRole('heading', { level: 1 });
  for (const [url, title] of [
    [site.origin + '/r', emptyTitle],
    [site.prefix + RECORDED_SET, 'One repair, 3 sites'],
    [site.prefix + '!', 'NOT PROVEN'],
    [site.prefix + RECORDED, 'SAME ANSWER'],
  ] as const) {
    await page.goto(url);
    await expect(heading).toHaveText(title);
    await expect(footer.getByRole('link')).toHaveText(['Privacy', 'Terms']);
  }
  await ready(page);
  for (const offline of [true, false]) {
    await context.setOffline(offline);
    for (const [name, title] of [['Privacy', 'What we keep, and for how long.'], ['Terms', 'Read this before you rely on it.']] as const) {
      await footer.getByRole('link', { name }).click();
      await expect(heading).toHaveText(title);
      await page.goBack();
      await expect(heading).toHaveText('SAME ANSWER');
    }
  }
});

for (const mode of ['online', 'worker']) {
  test('the server sees no receipt with ' + mode + ' checks', async ({ page, site }) => {
    if (mode === 'online') await page.addInitScript(() => Reflect.deleteProperty(Navigator.prototype, 'serviceWorker'));
    const { prefix, cases, call, keys, now, log } = site;
    const word = page.locator('#word');
    const body = page.locator('body');
    const good = cases[0][1];
    await page.goto(prefix + good);
    await expect(word).toHaveText('SAME ANSWER');
    await expect(body).toContainText('4,641');
    await expect(body).toContainText('Signed by our app. It shows this receipt was not changed. It does not prove our app is right.');
    await expect(body).toContainText('The receipt stays on your device.');
    await page.evaluate(() => document.fonts.ready);
    if (mode === 'worker') await ready(page);
    const count = log.length;
    for (const [label, receipt, expected] of cases.slice(1)) {
      expect(call<Check>('check', { receipt, keys, now }).word).toBe(expected);
      await page.goto(prefix + receipt);
      await expect(word).toHaveText(expected);
      if (label === 'old') {
        // The day is written the way the app writes it, and a machine can still read it.
        await expect(page.locator('time')).toHaveText('29 February 2024');
        await expect(page.locator('time')).toHaveAttribute('datetime', '2024-02-29');
        await expect(body).not.toContainText('2024-02-29');
        await expect(body).toContainText('days old');
      }
      if (label === 'conflict') await expect(body).toContainText('this receipt does not add up');
      if (label === 'cautions') {
        await expect(body).toContainText('Asked as the app: NOT PROVEN');
        await expect(body).toContainText('approximate');
        await expect(body).toContainText('Your code was not run.');
      }
      if (label === 'edited' || label === 'other') {
        await expect(body).not.toContainText('4,641');
        await expect(body).not.toContainText('Signed by our app.');
      }
      await fit(page);
    }
    for (const bad of [good.slice(0, -1), '!', good + 'a']) {
      await page.goto(prefix + bad);
      await expect(body).toContainText('broken or cut short');
      await expect(body).not.toContainText('SAME');
      await expect(body).not.toContainText('4,641');
    }
    expect(log.slice(count).filter(r => r.url !== '/favicon.ico')).toHaveLength(0);
    for (const url of ['/r', '/check.js', '/check.wasm', '/keys.json']) expect(log.some(r => r.url === url)).toBe(true);
    site.files.set('/keys.json', Buffer.from('{}'));
    await page.goto(prefix + good);
    await expect(word).toHaveText('SAME ANSWER');
    await page.reload();
    await expect(body).toContainText('No public keys');
    await expect(word).toHaveCount(0);
    if (mode === 'worker') await capture(page, 'no-keys');
    await page.goto(prefix + good.slice(0, -1));
    await expect(body).toContainText('broken or cut short');
    await page.goto(prefix + good);
    await expect(body).toContainText('No public keys');
    await page.addInitScript(() => Object.defineProperty(window, 'WebAssembly', { value: undefined }));
    await page.reload();
    await expect(body).toContainText('WebAssembly');
    await expect(word).toHaveCount(0);
    await expect(body).not.toContainText('SAME');
    if (mode === 'worker') await capture(page, 'no-wasm');
  });
}

test('one short entrance when motion is allowed', async ({ page, site }) => {
  await page.emulateMedia({ reducedMotion: 'no-preference' });
  await page.addInitScript(() => {
    const times: number[] = [];
    Reflect.set(window, 'durations', times);
    document.addEventListener('animationend', e => times.push(e.elapsedTime));
  });
  await page.goto(site.prefix + site.signed({}));
  await expect(page.locator('#word')).toHaveText('SAME ANSWER');
  const times = () => page.evaluate(() => Reflect.get(window, 'durations') as number[]);
  await expect.poll(times).toHaveLength(1);
  const [duration] = await times();
  expect(duration).toBeGreaterThan(0);
  expect(duration).toBeLessThan(0.6);
  await page.getByRole('button').click();
  await expect(page.locator('#word')).toHaveText('CHANGED AFTER SIGNING');
  expect(await page.evaluate(() => document.querySelector('#result')!.getAnimations({ subtree: true }).length)).toBe(0);
});

test('edit one count with the keyboard, then restore it in place', async ({ page, site }) => {
  const link = site.prefix + site.signed({});
  await page.goto(link);
  await expect(page.locator('#word')).toHaveText('SAME ANSWER');
  await expect(page.getByText('Backlog Brief')).toBeVisible();
  const button = page.getByRole('button');
  for (const width of [320, 390, 768, 1280]) {
    await page.setViewportSize({ width, height: 844 });
    await expect(page.locator('figure strong')).toHaveText(['4,641', '4,641', '4,641']);
    await fit(page);
    await expect(button).toBeInViewport({ ratio: 1 });
    if (width === 390 || width === 1280) await picture(page, 'same');
    await button.focus();
    await page.keyboard.press('Enter');
    await expect(page.locator('#word')).toHaveText('CHANGED AFTER SIGNING');
    await expect(page.locator('body')).not.toContainText('SAME');
    await expect(page.locator('figure strong')).toHaveText(['4,641', '4,640', '4,641']);
    await expect(page.locator('figure[data-edited]')).toContainText('4,640');
    await expect(button).toBeFocused();
    await expect(button).toBeInViewport({ ratio: 1 });
    await fit(page);
    expect(page.url()).toBe(link);
    if (width === 390 || width === 1280) await picture(page, 'changed');
    await page.keyboard.press('Space');
    await expect(page.locator('#word')).toHaveText('SAME ANSWER');
    await expect(button).toHaveText('Change one number');
    expect(await page.evaluate(() => document.getAnimations().length)).toBe(0);
  }
});

test('the two receipt examples have equal heights and a gap', async ({ page, site }) => {
  await page.goto(site.origin + '/r');
  const links = page.locator('#result a');
  await expect(links).toHaveCount(2);
  for (const width of [320, 390, 768, 1280]) {
    await page.setViewportSize({ width, height: 844 });
    await page.evaluate(() => document.fonts.ready);
    const first = (await links.first().boundingBox())!;
    const last = (await links.last().boundingBox())!;
    expect.soft(first.height).toBe(last.height);
    expect.soft(Math.max(last.x - first.x - first.width, last.y - first.y - first.height)).toBeGreaterThan(0);
  }
});

test('with no receipt the page asks for one, offers a recorded one and says what it is', async ({ page, site }) => {
  const good = site.cases[0][1];
  const body = page.locator('body');
  const title = page.getByRole('heading');
  for (const bare of [site.origin + '/r', site.prefix]) {
    await page.goto(bare);
    await expect(title).toHaveText(emptyTitle);
    // Nothing was checked, so no result is shown. NOT PROVEN is a result.
    await expect(body).not.toContainText('NOT PROVEN');
    await expect(body).not.toContainText('broken or cut short');
    await expect(page.getByRole('button')).toHaveCount(0);
  }
  await expect(page.getByRole('link', { name: 'What is this?' })).toHaveAttribute('href', '/');
  for (const width of [320, 390, 768, 1280, 1440]) {
    await page.setViewportSize({ width, height: width === 1440 ? 900 : 844 });
    await fit(page);
    if (width === 390 || width === 1440) await picture(page, 'empty');
  }
  // A pasted link is read here. The part after the # never leaves the device.
  const field = page.getByRole('textbox', { name: 'Receipt link' });
  await field.evaluate((el, value) => {
    (el as HTMLInputElement).value = value;
    el.dispatchEvent(new InputEvent('input', { inputType: 'insertFromPaste', bubbles: true }));
  }, CHECKER_URL + good);
  await expect(page.locator('#word')).toHaveText('SAME ANSWER');
  await expect(page).toHaveURL(site.prefix + good);
  await expect(page.getByRole('link', { name: 'What is this?' })).toBeVisible();
  await page.goBack();
  await expect(title).toHaveText(emptyTitle);
  // Typed and entered works as well, with the part after the # alone. A letter typed does not start a check.
  await field.pressSequentially(good.slice(0, 3));
  await expect(title).toHaveText(emptyTitle);
  await field.fill(good);
  await page.keyboard.press('Enter');
  await expect(page.locator('#word')).toHaveText('SAME ANSWER');
  await page.goBack();
  await field.fill('not a receipt');
  await page.keyboard.press('Enter');
  await expect(page.locator('#word')).toHaveText('NOT PROVEN');
  await expect(body).toContainText('broken or cut short');
  await page.goBack();
  await page.getByRole('link', { name: 'See a recorded receipt' }).click();
  await expect(page).toHaveURL(site.prefix + SHOWCASE);
  await expect(page.locator('#word')).toHaveText('SAME ANSWER');
  await expect(page.locator('figure strong')).toHaveText(['4,641', '4,641', '4,641']);
  await expect(page.locator('time')).toHaveText('16 December 2026');
  expect(JSON.stringify(site.log)).not.toContain(SHOWCASE.slice(0, 20));
});

test('paste another link and copy the set without sending either receipt', async ({ page, site }) => {
  const first = site.signed({});
  const second = site.signed({ siteHash: '12'.repeat(32) });
  const link = site.prefix + first + '~' + second;
  await page.goto(site.prefix + first);
  await expect(page.locator('#word')).toHaveText('SAME ANSWER');
  await ready(page);
  await page.evaluate(() => {
    Object.defineProperty(navigator, 'clipboard', { configurable: true, value: {
      writeText: async (text: string) => { Reflect.set(window, 'copied', text); },
    } });
  });
  const count = site.log.length;
  await page.getByText('Add a receipt from another site').click();
  const field = page.getByRole('textbox', { name: 'Receipt link' });
  await expect(field).toBeVisible();
  await fit(page);
  await field.evaluate((el, value) => {
    (el as HTMLInputElement).value = value;
    el.dispatchEvent(new InputEvent('input', { inputType: 'insertFromPaste', bubbles: true }));
  }, CHECKER_URL + second);
  await expect(page).toHaveURL(link);
  await expect(page.locator('h1')).toHaveText('One repair, 2 sites');
  await page.getByRole('button', { name: 'Copy set link' }).click();
  expect(await page.evaluate(() => Reflect.get(window, 'copied'))).toBe(link);
  await page.evaluate(() => Object.defineProperty(navigator, 'clipboard', { value: undefined }));
  await page.getByRole('button', { name: 'Copied' }).click();
  await expect(page.getByRole('textbox', { name: 'Set link' })).toHaveValue(link);
  await page.goBack();
  await expect(page.locator('#word')).toHaveText('SAME ANSWER');
  await expect(page.getByRole('button', { name: 'Change one number' })).toBeVisible();
  expect(site.log.slice(count).filter(r => !['/favicon.ico', '/sw.js'].includes(r.url))).toEqual([]);
  for (const fragment of [first, second]) expect(JSON.stringify(site.log)).not.toContain(fragment);
});

test('matching counts stay unmarked when the answers differ', async ({ page, site }) => {
  await page.goto(site.prefix + site.signed({
    result: 'DIFFERENT', reason: 'different-twice', new: 'cc'.repeat(12), shown: { old: 101, new: 101, counted: 101 },
  }));
  await expect(page.locator('#word')).toHaveText('DIFFERENT ANSWER');
  await expect(page.locator('.counts strong')).toHaveText(['101', '101', '101']);
  await expect(page.locator('.counts .wrong')).toHaveCount(0);
  await expect(page.getByText('Different', { exact: true })).toHaveCount(0);
});

test('a wrong count is marked with a cross, not by red alone', async ({ page, site }) => {
  // The page is red on black, so a red number alone does not say "wrong". A cross lies over the picture of that
  // count and stands before its name.
  const marks = () => page.locator('figure').evaluateAll(figures => figures.map(figure => {
    const over = getComputedStyle(figure.querySelector('.field')!, '::after');
    const before = getComputedStyle(figure.querySelector('figcaption')!, '::before');
    return over.content !== 'none' && over.backgroundImage.includes('gradient') && before.content !== 'none' && before.clipPath !== 'none';
  }));
  await page.goto(site.prefix + site.signed({ result: 'DIFFERENT', reason: 'different-twice', new: 'cc'.repeat(12), shown: { old: 4641, new: 50, counted: 4641 } }));
  await expect(page.locator('#word')).toHaveText('DIFFERENT ANSWER');
  expect(await marks()).toEqual([false, true, false]);
  for (const width of [320, 390, 1280]) {
    await page.setViewportSize({ width, height: 844 });
    await fit(page);
    if (width !== 320) await picture(page, 'crossed');
  }
  await page.goto(site.prefix + site.signed({}));
  await expect(page.locator('#word')).toHaveText('SAME ANSWER');
  expect(await marks()).toEqual([false, false, false]);
  await page.getByRole('button').click();
  await expect(page.locator('#word')).toHaveText('CHANGED AFTER SIGNING');
  expect(await marks()).toEqual([false, true, false]);
  await fit(page);
});

test('on a wide page each number stands over its picture, as on the board in the app', async ({ page, site }) => {
  await page.goto(site.prefix + site.signed({}));
  await expect(page.locator('#word')).toHaveText('SAME ANSWER');
  const over = 'number over picture';
  for (const width of [1440, 768]) {
    await page.setViewportSize({ width, height: 900 });
    expect(await stacks(page, 'figure'), 'at ' + width).toEqual([over, over, over]);
  }
  // The word for a changed count stands beside its number, so the board is no taller with it.
  await page.setViewportSize({ width: 1440, height: 900 });
  const tall = () => page.locator('.counts').evaluate(board => board.getBoundingClientRect().height);
  const before = await tall();
  await page.getByRole('button').click();
  await expect(page.locator('#word')).toHaveText('CHANGED AFTER SIGNING');
  expect(await stacks(page, 'figure')).toEqual([over, over + ', line beside number', over]);
  expect(await tall()).toBe(before);
  await fit(page);
  // On a phone the picture stays beside the number.
  await page.setViewportSize({ width: 390, height: 844 });
  expect((await stacks(page, 'figure')).map(words => words.split(',')[0])).toEqual(['beside', 'beside', 'beside']);
});

test('missing counts, zero and the largest count', async ({ page, site }) => {
  const shown = { old: null, new: null, counted: null };
  await page.goto(site.prefix + site.signed({ shown: { ...shown, counted: 0 }, result: 'NOT PROVEN', reason: 'read-failed' }));
  await expect(page.locator('figure strong').last()).toHaveText('0');
  await capture(page, 'zero');
  await page.getByRole('button').click();
  await expect(page.locator('figure[data-edited]')).toContainText('1');
  await page.goto(site.prefix + site.signed({ shown }));
  await expect(page.locator('#word')).toHaveText('SAME ANSWER');
  await expect(page.getByRole('button')).toHaveCount(0);
  await capture(page, 'missing');
  await page.setViewportSize({ width: 320, height: 844 });
  await page.goto(site.prefix + site.signed({ shown: { old: 16777214, new: 16777214, counted: null } }));
  await expect(page.locator('figure strong').first()).toHaveText('16,777,214');
  await fit(page);
  const squares = page.locator('.field > *').first();
  await expect(squares).toHaveCSS('mask-size', '4px 4px', { timeout: 1000 });
  await expect(squares).toHaveCSS('background-image', /100%/);
  await expect(page.locator('.field > *').last()).toHaveCSS('background-image', / 0%/);
  await capture(page, 'largest');
});

test('show each outcome at phone and desktop widths', async ({ page, site }) => {
  const states = [
    ['different', site.signed({ result: 'DIFFERENT', reason: 'different-twice', new: 'cc'.repeat(12), shown: { old: 4641, new: 50, counted: 4641 } }), 'DIFFERENT ANSWER'],
    ['partial', site.signed({ result: 'NOT PROVEN', reason: 'read-failed', shown: { old: 4641, new: null, counted: null } }), 'NOT PROVEN'],
    ['call', site.signed({ scope: 'call', cautions: ['asked-as-you-not-as-the-app', 'count-is-approximate', 'call-only'] }), 'SAME ANSWER'],
    site.cases[1], site.cases[2], site.cases[3], site.cases[4], ['broken', '!', 'NOT PROVEN'],
  ] as const;
  for (const width of [390, 1280]) {
    await page.setViewportSize({ width, height: 844 });
    for (const [name, receipt, word] of states) {
      await page.goto(site.prefix + receipt);
      await expect(page.locator('#word')).toHaveText(word);
      await fit(page);
      await picture(page, name);
    }
  }
});
