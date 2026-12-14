// Run against the static build. Only the test server knows the temporary public key.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { chromium, webkit, expect } from '@playwright/test';
import { CHECKER_URL, type Check } from '../../packages/contracts/src/index.ts';
import { samples } from './samples.ts';

const { keys, cases, call, now } = samples();
const read = (file: string) => readFileSync(new URL('../dist/' + file, import.meta.url));
const config = JSON.parse(read('vercel.json').toString());
const path = new URL(CHECKER_URL).pathname;
assert.deepEqual(config.rewrites, [{ source: path, destination: '/index.html' }]);
const headers = Object.fromEntries(config.headers[0].headers.map(({ key, value }: { key: string, value: string }) => [key, value]));
assert.equal(headers['Referrer-Policy'], 'no-referrer');
assert.equal(headers['X-Frame-Options'], 'DENY');
assert.equal(headers['X-Content-Type-Options'], 'nosniff');
const policy = headers['Content-Security-Policy'];
for (const rule of ["default-src 'none'", "script-src 'self' 'wasm-unsafe-eval'", "connect-src 'self'", "frame-ancestors 'none'", "form-action 'none'", "base-uri 'none'"]) {
  assert.ok(policy.split(';').map((s: string) => s.trim()).includes(rule), rule);
}
const files = new Map([
  [path, ['text/html', read('index.html')]],
  ['/check.js', ['text/javascript', read('check.js')]],
  ['/check.wasm', ['application/wasm', read('check.wasm')]],
  ['/keys.json', ['application/json', Buffer.from(JSON.stringify(keys))]],
] as const);
const log: { url: string, method: string, headers: string[], body: string }[] = [];
const server = createServer(async (req, res) => {
  const url = req.url ?? '';
  const record = { url, method: req.method ?? '', headers: req.rawHeaders, body: '' };
  log.push(record);
  for await (const chunk of req) record.body += chunk;
  const file = files.get(url);
  if (!file) {
    res.writeHead(url === '/favicon.ico' ? 204 : 404).end();
    return;
  }
  res.writeHead(200, { ...headers, 'Content-Type': file[0] }).end(file[1]);
});
await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
try {
  const address = server.address();
  assert.ok(address && typeof address !== 'string');
  const origin = 'http://127.0.0.1:' + address.port;
  const prefix = origin + path + '#';
  for (const browserType of [chromium, webkit]) {
    const browser = await browserType.launch();
    try {
      const context = await browser.newContext({ viewport: { width: 375, height: 724 } });
      const errors: string[] = [];
      await context.route('**/*', route => {
        if (new URL(route.request().url()).origin === origin) return route.continue();
        errors.push('Outside request');
        return route.abort();
      });
      const page = await context.newPage();
      page.on('pageerror', e => errors.push(e.message));
      page.on('console', e => { if (e.type() === 'error') errors.push(e.text()); });
      const word = page.locator('#word');
      const body = page.locator('body');
      const good = cases[0][1];
      await page.goto(prefix + good);
      await expect(word).toHaveText('SAME ANSWER');
      await expect(body).toContainText('4,641');
      await expect(body).toContainText('does not prove');
      await expect(body).toContainText('on your device');
      await page.getByRole('button', { name: 'Change one number' }).click();
      await expect(word).toHaveText('CHANGED AFTER SIGNING');
      await expect(body).not.toContainText('SAME');
      await expect(body).not.toContainText('4,641');
      await page.getByRole('button', { name: 'Show original' }).click();
      await expect(word).toHaveText('SAME ANSWER');
      const count = log.length;
      for (const [label, receipt, expected] of cases.slice(1)) {
        assert.equal(call<Check>('check', { receipt, keys, now }).word, expected);
        await page.goto(prefix + receipt);
        await expect(word).toHaveText(expected);
        if (label === 'old') {
          await expect(body).toContainText('2024-02-29');
          await expect(body).toContainText('days old');
        }
        if (label === 'conflict') await expect(body).toContainText('this receipt does not add up');
        if (label === 'cautions') {
          await expect(body).toContainText('Asked as the app: NOT PROVEN');
          await expect(body).toContainText('approximate');
          await expect(body).toContainText('One call only');
        }
        assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth), false);
      }
      for (const bad of [good.slice(0, -1), '!', '', good + 'a']) {
        await page.goto(prefix + bad);
        await expect(body).toContainText('broken or cut short');
        await expect(body).not.toContainText('SAME');
        await expect(body).not.toContainText('4,641');
      }
      assert.equal(log.slice(count).filter(r => r.url !== '/favicon.ico').length, 0);
      await page.route('**/keys.json', route => route.fulfill({ json: {} }));
      await page.goto(prefix + good);
      await expect(word).toHaveText('SAME ANSWER');
      await page.reload();
      await expect(body).toContainText('No public keys');
      await expect(word).toHaveCount(0);
      await page.goto(prefix + good.slice(0, -1));
      await expect(body).toContainText('broken or cut short');
      await page.goto(prefix + good);
      await expect(body).toContainText('No public keys');
      await page.unroute('**/keys.json');
      await page.addInitScript(() => Object.defineProperty(window, 'WebAssembly', { value: undefined }));
      await page.reload();
      await expect(body).toContainText('WebAssembly');
      await expect(word).toHaveCount(0);
      await expect(body).not.toContainText('SAME');
      assert.deepEqual(await context.cookies(), []);
      assert.deepEqual(errors, []);
      await context.close();
      console.log(browserType.name(), '8 cases, edit, restore, 4 malformed links, no keys, no WebAssembly');
    } finally {
      await browser.close();
    }
  }
  for (const url of files.keys()) assert.ok(log.some(r => r.url === url), 'Missing request for ' + url);
  for (const request of log) {
    assert.ok(files.has(request.url) || request.url === '/favicon.ico');
    assert.equal(request.method, 'GET');
    assert.equal(request.body, '');
    assert.ok(!request.headers.some(h => /^(cookie|referer)$/i.test(h)));
    for (const [, receipt] of cases) assert.ok(!JSON.stringify(request).includes(receipt.slice(0, 20)));
  }
  console.log('Only local requests, no fragments or cookies:', log.map(r => r.url).join(' '));
} finally {
  server.closeAllConnections();
  await new Promise<void>(resolve => server.close(() => resolve()));
}
