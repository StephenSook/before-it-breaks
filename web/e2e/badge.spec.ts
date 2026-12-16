import type { Check } from '../../packages/contracts/src/index.ts';
import { badgeText } from '../badge.ts';
import { RECORDED_SET } from '../recorded.ts';
import { expect, fit, picture, ready, test } from '../tests/site.ts';

test('make and copy both links locally for one verified receipt', async ({ page, site }) => {
  site.files.delete('/keys.json');
  const [first, second] = RECORDED_SET.split('~');
  const host = 'https://beforeitbreaks.vercel.app';
  const markdown = '[![before it breaks](' + host + '/badge.svg?r=' + first + ')](' + host + '/r#' + first + ')';
  const preview = host + '/p?r=' + first;
  const make = page.getByText('Make a badge', { exact: true });
  const field = page.getByRole('textbox', { name: 'Markdown' });
  const link = page.getByRole('textbox', { name: 'Preview link' });
  await page.goto(site.prefix + first);
  await expect(page.locator('#word')).toHaveText('SAME ANSWER');
  await ready(page);
  await expect(make).toBeVisible();
  await expect(page.locator('#privacy')).toHaveText('The receipt stays on your device.');
  await expect(field).toHaveCount(0);
  expect(await page.content()).not.toContain('?r=' + first);
  expect(JSON.stringify(site.log)).not.toContain(first);
  const before = site.log.length;
  await make.click();
  await expect(field).toHaveValue(markdown);
  await expect(link).toHaveValue(preview);
  await expect(page.getByText('Opening this badge or preview link sends the receipt to our server.')).toBeVisible();
  for (const width of [320, 390, 1280]) {
    await page.setViewportSize({ width, height: 844 });
    await fit(page);
    await picture(page, 'badge');
  }
  await page.evaluate(() => Object.defineProperty(navigator, 'clipboard', { configurable: true, value: {
    writeText: async (text: string) => { Reflect.set(window, 'copied', text); },
  } }));
  for (const [name, value] of [['Copy Markdown', markdown], ['Copy preview link', preview]] as const) {
    await page.getByRole('button', { name }).click();
    expect(await page.evaluate(() => Reflect.get(window, 'copied'))).toBe(value);
  }
  expect(site.log.slice(before).filter(r => !['/favicon.ico', '/sw.js'].includes(r.url))).toEqual([]);
  await page.getByRole('button', { name: 'Change one number' }).click();
  await expect(make).toHaveCount(0);
  await expect(field).toHaveCount(0);
  await page.goto(site.prefix + second);
  await make.click();
  await expect(link).toHaveValue(host + '/p?r=' + second);
  expect(await page.content()).not.toContain(first);
  for (const fragment of [RECORDED_SET, '!', '']) {
    await page.goto(site.prefix + fragment);
    await expect(make).toHaveCount(0);
  }
  for (const fragment of [first, second]) expect(JSON.stringify(site.log)).not.toContain(fragment);
});

test('no badge claims SAME ANSWER when the page says the app result is unproven', async ({ page, site }) => {
  const { cases, call, keys, now } = site;
  const unproven = page.getByText('Asked as the app: NOT PROVEN', { exact: true });
  for (const [label, receipt, word] of cases) {
    await page.goto(site.prefix + receipt);
    await expect(page.locator('#word')).toHaveText(word);
    const text = badgeText(call<Check>('check', { receipt, keys, now }));
    if (label === 'cautions') await expect(unproven).toBeVisible();
    if (await unproven.isVisible()) expect(text, label).not.toContain('SAME ANSWER');
  }
});

test('only verified single receipts can make a badge, including a signed NOT PROVEN', async ({ page, site }) => {
  const make = page.getByText('Make a badge', { exact: true });
  for (const [label, receipt, word] of site.cases) {
    await page.goto(site.prefix + receipt);
    await expect(page.locator('#word')).toHaveText(word);
    await expect(make).toHaveCount(['edited', 'other', 'conflict'].includes(label) ? 0 : 1);
  }
});
