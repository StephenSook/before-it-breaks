import { expect, read, ready, test } from '../tests/site.ts';

test('check offline, then drop a removed key even on the next offline visit', async ({ page, context, site }) => {
  const good = site.cases[0][1];
  const link = site.prefix + good;
  const word = page.locator('#word');
  await page.goto(link);
  await expect(word).toHaveText('SAME ANSWER');
  await ready(page);
  await context.setOffline(true);
  await page.reload();
  await expect(word).toHaveText('SAME ANSWER');
  await page.getByRole('button').click();
  await expect(word).toHaveText('CHANGED AFTER SIGNING');
  await page.getByRole('button').click();
  await expect(word).toHaveText('SAME ANSWER');
  const cache = await page.evaluate(async () => {
    const urls: string[] = [];
    for (const key of await caches.keys()) {
      for (const request of await (await caches.open(key)).keys()) urls.push(request.url);
    }
    return { urls, local: localStorage.length, session: sessionStorage.length };
  });
  expect(cache.local + cache.session).toBe(0);
  expect(cache.urls.every(url => !url.includes('#') && !url.includes('?') && !url.includes(good))).toBe(true);
  expect(cache.urls.map(url => new URL(url).pathname)).toEqual(expect.arrayContaining([
    '/r', '/check.js', '/check.wasm', '/keys.json', '/archivo-62-800.woff2', '/geist-mono-var.woff2',
  ]));
  site.files.set('/keys.json', Buffer.from(JSON.stringify({ next: site.keys['test-1'] })));
  await context.setOffline(false);
  await page.reload();
  await expect(word).toHaveText('NOT SIGNED BY US');
  await context.setOffline(true);
  await page.reload();
  await expect(word).toHaveText('NOT SIGNED BY US');
  await context.setOffline(false);
  site.files.set('/keys.json', Buffer.from(JSON.stringify(site.keys)));
  await page.reload();
  await expect(word).toHaveText('SAME ANSWER');
});

test('the next release replaces the page and keeps the checker offline', async ({ page, site, context }) => {
  await page.goto(site.prefix + site.cases[0][1]);
  await expect(page.locator('#word')).toHaveText('SAME ANSWER');
  await ready(page);
  const prior = await page.title();
  const html = await (await page.request.get(site.origin + '/r')).text();
  site.files.set('/r', Buffer.from(html.replace(prior, 'New page')));
  const next = read('sw.js').toString().replace(/[a-f0-9]{64}/, 'new-build');
  expect(next).toContain('new-build');
  site.files.set('/sw.js', Buffer.from(next));
  await page.reload();
  await expect(page).toHaveTitle('New page');
  await expect(page.locator('#word')).toHaveText('SAME ANSWER');
  await page.evaluate(async () => (await navigator.serviceWorker.ready).update().then(() => true));
  await expect.poll(() => page.evaluate(() => caches.keys())).toEqual(['bib-site-new-build']);
  await context.setOffline(true);
  await page.reload();
  await expect(page).toHaveTitle('New page');
  await expect(page.locator('#word')).toHaveText('SAME ANSWER');
});
