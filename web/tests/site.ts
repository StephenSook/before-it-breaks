import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { fileURLToPath } from 'node:url';
import { test as base, expect, type Page } from '@playwright/test';
import { CHECKER_URL } from '../../packages/contracts/src/index.ts';
import { samples } from './samples.ts';

export { expect };
export const read = (file: string) => readFileSync(new URL('../dist/' + file, import.meta.url));
const types: Record<string, string> = {
  ico: 'image/x-icon', txt: 'text/plain',
  html: 'text/html', js: 'text/javascript', css: 'text/css', wasm: 'application/wasm', bin: 'application/octet-stream',
  json: 'application/json', woff2: 'font/woff2', png: 'image/png', svg: 'image/svg+xml', webmanifest: 'application/manifest+json',
};

// Exercise the published rewrite and policy. Test keys never go in the build.
async function serve() {
  const config = JSON.parse(read('vercel.json').toString());
  const path = new URL(CHECKER_URL).pathname;
  assert.equal(config.rewrites[0].source, path);
  const headers = Object.fromEntries(config.headers[0].headers.map(({ key, value }: { key: string, value: string }) => [key, value]));
  assert.equal(headers['Referrer-Policy'], 'no-referrer');
  assert.equal(headers['X-Frame-Options'], 'DENY');
  assert.equal(headers['X-Content-Type-Options'], 'nosniff');
  for (const rule of ["default-src 'none'", "script-src 'self' 'wasm-unsafe-eval'", "connect-src 'self'", "frame-ancestors 'none'", "form-action 'none'", "base-uri 'none'"]) {
    assert.ok(headers['Content-Security-Policy'].split(';').map((s: string) => s.trim()).includes(rule), rule);
  }
  const data = samples();
  // The pages show one recorded receipt of our own app, so the keys we publish are served beside the key of this test.
  const published: Record<string, string> = JSON.parse(read('keys.json').toString());
  const files = new Map<string, Buffer | Promise<Buffer>>([['/keys.json', Buffer.from(JSON.stringify({ ...published, ...data.keys }))]]);
  files.set('/old-call', Buffer.from(JSON.stringify({ state: 'unknown', status: null, checkedAt: new Date().toISOString() })));
  const log: { url: string, method: string, headers: string[], body: string }[] = [];
  const server = createServer(async (req, res) => {
    const url = req.url ?? '';
    const record = { url, method: req.method ?? '', headers: req.rawHeaders, body: '' };
    log.push(record);
    for await (const chunk of req) record.body += chunk;
    if (url === '/old-call') {
      res.writeHead(200, { ...headers, 'Content-Type': 'application/json' }).end(await files.get(url));
      return;
    }
    const file = config.rewrites.find((rule: { source: string }) => rule.source === url)?.destination ?? (url === '/' ? '/index.html' : url);
    const type = types[file.split('.').pop()];
    try {
      assert.ok(type && /^\/[\w.-]+$/.test(file));
      const body = await (files.get(url) ?? read(file.slice(1)));
      res.writeHead(200, { ...headers, 'Content-Type': type }).end(body);
    } catch {
      res.writeHead(404).end();
    }
  });
  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve));
  const address = server.address();
  assert.ok(address && typeof address !== 'string');
  const origin = 'http://127.0.0.1:' + address.port;
  return { ...data, origin, prefix: origin + path + '#', files, log, server };
}

export const test = base.extend<{ site: Awaited<ReturnType<typeof serve>> }>({
  site: async ({ page, context }, use) => {
    const site = await serve();
    const errors: string[] = [];
    page.on('pageerror', e => errors.push(e.message));
    page.on('console', e => { if (e.type() === 'error') errors.push(e.text()); });
    context.on('request', req => {
      if (new URL(req.url()).origin !== site.origin) errors.push('Outside request');
    });
    try {
      await use(site);
      expect(await context.cookies()).toEqual([]);
      expect(errors).toEqual([]);
      expect(site.log.length).toBeGreaterThan(0);
      for (const request of site.log) {
        expect(request.method).toBe('GET');
        expect(request.body).toBe('');
        // A failure names the request and what it carried.
        const carried = request.url + ' ' + request.headers.join(' ');
        expect(request.headers.some(h => /^cookie$/i.test(h)), carried).toBe(false);
        // No request says where it comes from, with one exception. About a second after a page has loaded, the
        // browser asks for the offline worker again by itself. Chromium then named the worker's own address. WebKit
        // named the top of the site, seen on the home page. Only these two pass. Neither holds anything of a receipt.
        const from = request.headers.findIndex(h => /^referer$/i.test(h));
        const own = request.url === '/sw.js' && [site.origin + '/sw.js', site.origin + '/'].includes(request.headers[from + 1] ?? '');
        expect(from >= 0 && !own, carried).toBe(false);
        expect(request.url).toMatch(/^\/(?:r|old-call|privacy(?:\.html)?|terms(?:\.html)?|robots\.txt|favicon\.ico|check\.js|check\.wasm|keys\.json|style\.css|[\w-]+\.woff2|sw\.js|app\.webmanifest|icon\.svg|icon-\d+\.png|preview\.png|first\.js|fonts\.js|home\.js|scan\.js|engine\.bin)?$/);
      }
      const sent = JSON.stringify(site.log);
      for (const [, receipt] of site.cases) expect(sent).not.toContain(receipt.slice(0, 20));
    } finally {
      site.server.closeAllConnections();
      await new Promise<void>(resolve => site.server.close(() => resolve()));
    }
  },
});

export async function ready(page: Page) {
  await expect.poll(() => page.evaluate(() => Boolean(navigator.serviceWorker?.controller))).toBe(true);
}

export async function capture(page: Page, state: string) {
  for (const width of [390, 1280]) {
    await page.setViewportSize({ width, height: 844 });
    await fit(page);
    await picture(page, state);
  }
}

/**
 * How each count of a board is laid out: "number over picture" with the name on top, as on the board in the app,
 * "beside" when the picture stands to the right of the number, or "picture over number". A count that has a line
 * of words names its place too: "line under picture", "line beside number" above the picture, or "line elsewhere".
 */
export function stacks(page: Page, figures: string) {
  return page.locator(figures).evaluateAll(all => all.map(figure => {
    const box = (part: string) => figure.querySelector(part)?.getBoundingClientRect();
    const [name, number, drawn, line] = [box('figcaption')!, box('strong')!, box('.field')!, box('span')];
    const order = drawn.left >= number.right - 1 ? 'beside'
      : name.bottom <= number.top + 1 && number.bottom <= drawn.top + 1 ? 'number over picture' : 'picture over number';
    if (!line || !figure.querySelector('span')!.textContent) return order;
    const where = line.top >= drawn.bottom - 1 ? 'line under picture'
      : line.left >= number.right - 1 && line.top < number.bottom && line.bottom <= drawn.top + 1 ? 'line beside number' : 'line elsewhere';
    return order + ', ' + where;
  }));
}

export async function picture(page: Page, state: string) {
  // WebKit injects an inline stylesheet for screenshots, blocked by our policy.
  if (process.env.LOOK !== '1' || page.context().browser()?.browserType().name() !== 'chromium') return;
  await page.evaluate(() => document.fonts.ready);
  const name = [page.context().browser()?.browserType().name(), page.viewportSize()?.width, state].join('-');
  await page.screenshot({ path: fileURLToPath(new URL('../../.private/look/' + name + '.png', import.meta.url)), fullPage: true, caret: 'initial' });
}

export async function fit(page: Page) {
  expect(await page.evaluate(async () => {
    await document.fonts.ready;
    const light = (color: string) => {
      const rgb = color.match(/\d+/g)!.map(n => Number(n) / 255)
        .map(v => v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4);
      return 0.2126 * rgb[0]! + 0.7152 * rgb[1]! + 0.0722 * rgb[2]!;
    };
    for (const element of document.querySelectorAll('main *')) {
      if (!(element instanceof HTMLElement) || !element.offsetWidth ||
          !Array.from(element.childNodes).some(n => n instanceof Text && n.data.trim())) continue;
      let bg = element;
      while (bg.parentElement && getComputedStyle(bg).backgroundColor === 'rgba(0, 0, 0, 0)') bg = bg.parentElement;
      const a = light(getComputedStyle(element).color);
      const b = light(getComputedStyle(bg).backgroundColor);
      if ((Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05) < 4.5) return ['contrast', element.className];
    }
    const title = document.querySelector('h1')?.firstChild;
    if (title instanceof Text) {
      for (const word of title.data.matchAll(/\S+/g)) {
        const range = document.createRange();
        range.setStart(title, word.index);
        range.setEnd(title, word.index + word[0].length);
        if (range.getClientRects().length > 1) return [word[0]];
      }
    }
    return Array.from(document.querySelectorAll('body, body *')).filter(e => {
      if (!(e instanceof HTMLElement) || !e.offsetWidth || e.classList.contains('sr')) return false;
      const box = e.getBoundingClientRect();
      return box.right > innerWidth + 1 || box.left < -1 || parseFloat(getComputedStyle(e).fontSize) < 13 ||
        (e.matches('.field') && box.width < 100) ||
        (e.matches('button,textarea,a,summary') && (box.height < 44 || box.width < 44));
    }).map(e => e.tagName + '.' + e.className);
  })).toEqual([]);
}
