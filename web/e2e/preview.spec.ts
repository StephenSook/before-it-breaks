import { test, expect, read } from '../tests/site.ts';

// What a chat, a search engine or a social site shows for a link to us: a title, one sentence and one picture.
const SITE = 'https://beforeitbreaks.vercel.app';
const pages = [
  ['/', 'Before It Breaks', 'Will your Jira app still give the right answer?'],
  ['/r', 'Before It Breaks: check a receipt', 'Check a signed receipt'],
] as const;

for (const [path, title, headline] of pages) {
  test(`${path} tells a link preview what it is`, async ({ page, site }) => {
    await page.goto(site.origin + path);
    // The daily monitor looks for this title, so it stays as it was.
    await expect(page).toHaveTitle(title);
    const meta = (name: string) => page.locator(`meta[name="${name}"], meta[property="${name}"]`);
    const words = (await meta('description').getAttribute('content'))!;
    expect(words.length).toBeGreaterThan(50);
    expect(words.length).toBeLessThan(160);
    // No count is typed into a page, and only plain letters and marks stand in it: no long dash, no curly quote.
    expect(words).toMatch(/^[A-Za-z ,.']+$/);
    await expect(meta('og:title')).toHaveAttribute('content', headline);
    await expect(meta('og:description')).toHaveAttribute('content', words);
    await expect(meta('og:type')).toHaveAttribute('content', 'website');
    await expect(meta('og:site_name')).toHaveAttribute('content', 'Before It Breaks');
    await expect(meta('og:url')).toHaveAttribute('content', SITE + path);
    await expect(meta('og:image')).toHaveAttribute('content', SITE + '/preview.png');
    await expect(meta('og:image:type')).toHaveAttribute('content', 'image/png');
    await expect(meta('og:image:width')).toHaveAttribute('content', '1200');
    await expect(meta('og:image:height')).toHaveAttribute('content', '630');
    const alt = (await meta('og:image:alt').getAttribute('content'))!;
    expect(alt.length).toBeGreaterThan(20);
    expect(alt).not.toMatch(/\d/);
    await expect(meta('twitter:card')).toHaveAttribute('content', 'summary_large_image');
    await expect(meta('twitter:title')).toHaveAttribute('content', headline);
    await expect(meta('twitter:description')).toHaveAttribute('content', words);
    await expect(meta('twitter:image')).toHaveAttribute('content', SITE + '/preview.png');
    await expect(meta('twitter:image:alt')).toHaveAttribute('content', alt);
    // Each of these tags is in the page once.
    for (const name of ['description', 'og:title', 'og:image', 'twitter:card']) await expect(meta(name)).toHaveCount(1);
  });
}

test('the site serves its stamp as a favicon and allows crawlers', async ({ page, site }) => {
  const robots = await page.request.get(site.origin + '/robots.txt');
  expect.soft(robots.status()).toBe(200);
  expect.soft((await robots.text()).trim()).toMatch(/^User-agent: \*\r?\nAllow: \/$/);
  const icon = await page.request.get(site.origin + '/favicon.ico');
  expect(icon.status()).toBe(200);
  const bytes = await icon.body();
  expect(bytes.subarray(0, 6).toString('hex')).toBe('000001000100');
  const offset = bytes.readUInt32LE(18);
  expect(bytes.subarray(offset, offset + 8).toString('hex')).toBe('89504e470d0a1a0a');
  expect(bytes.length - offset).toBe(bytes.readUInt32LE(14));
});

test('the build carries the preview picture at the size the tags give, and the site serves it', async ({ page, site }) => {
  const picture = read('preview.png');
  expect(picture.subarray(0, 8).toString('hex')).toBe('89504e470d0a1a0a');
  expect(picture.subarray(12, 16).toString('latin1')).toBe('IHDR');
  expect([picture.readUInt32BE(16), picture.readUInt32BE(20)]).toEqual([1200, 630]);
  expect(picture.length).toBeGreaterThan(10_000);
  expect(picture.length).toBeLessThan(300_000);
  await page.goto(site.origin + '/privacy');
  const answer = await page.evaluate(async () => {
    const reply = await fetch('/preview.png');
    return { status: reply.status, type: reply.headers.get('content-type'), size: (await reply.arrayBuffer()).byteLength };
  });
  expect(answer).toEqual({ status: 200, type: 'image/png', size: picture.length });
  // A phone that keeps the site for offline use does not download a picture made for link previews.
  expect(read('sw.js').toString()).not.toContain('preview.png');
});
