import type { Receipt } from '../../packages/contracts/src/index.ts';
import { RECORDED_SET } from '../recorded.ts';
import { test, expect, capture, fit } from '../tests/site.ts';

test('the three production receipts verify for the same source and repair on distinct sites', async ({ page, site }) => {
  // Serve only the published keys. Decode fields with the app engine after the browser checks each signature.
  site.files.delete('/keys.json');
  const fragments = RECORDED_SET.split('~');
  expect(fragments).toHaveLength(3);
  const records: Receipt[] = [];
  for (const fragment of fragments) {
    await page.goto(site.prefix + fragment);
    await expect(page.locator('#word')).toHaveText('SAME ANSWER');
    const record = site.call<Receipt>('short_decode', fragment);
    expect(record.keyName).toBe('bib1');
    await expect(page.locator('figure strong').first()).toHaveText(record.shown.old!.toLocaleString('en-US'));
    records.push(record);
  }
  const [first, ...rest] = records;
  for (const other of rest) {
    expect(other.patchSha256).toBe(first!.patchSha256);
    expect(other.sourceSha256).toBe(first!.sourceSha256);
  }
  expect(new Set(records.map(record => record.siteHash)).size).toBe(3);
  await page.goto(site.prefix + RECORDED_SET);
  await expect(page.locator('h1')).toHaveText('One repair, 3 sites');
  await expect(page.locator('article time')).toHaveText(['16 December 2026', '16 December 2026', '18 December 2026']);
  await expect(page.locator('article dd')).toHaveText(['4,641', '4,641', '4,641', '60', '60', '60', '63', '63', '63']);
  await expect(page.getByText('Atlassian calls the repaired count approximate.')).toHaveCount(1);
  await expect(page.getByText('The one-by-one count settles SAME.')).toHaveCount(1);
  await expect(page.locator('body')).toContainText('Receipts stay on your device.');
  await expect(page.getByText('Your browser checked the signatures.', { exact: true })).toBeVisible();
  for (const fragment of fragments) expect(JSON.stringify(site.log)).not.toContain(fragment);
  await capture(page, 'recorded-set');
});

test('the previous signature claim is gone when a new receipt becomes current', async ({ page, site }) => {
  const message = 'Your browser checked the signatures.';
  await page.goto(site.prefix + RECORDED_SET);
  await expect(page.getByText(message)).toBeVisible();
  // A history change can reach the page before the queued hashchange.
  await page.evaluate(text => {
    window.addEventListener('popstate', () => {
      document.body.dataset.stale = String(document.body.innerText.includes(text));
    }, { once: true });
  }, message);
  await page.goto(site.prefix + RECORDED_SET + '~!');
  await expect(page.locator('h1')).toHaveText('Set not proven');
  await expect(page.locator('body')).toHaveAttribute('data-stale', 'false');
});

const otherSite = 'de'.repeat(31) + 'df';

test('two signed receipts can have different inputs, accounts, dates and counts', async ({ page, site }) => {
  const first = site.signed({ app: 'Private name', madeAt: Date.UTC(2024, 1, 29), cautions: ['count-is-approximate'] });
  const second = site.signed({
    app: '', siteHash: otherSite, inputsSha256: '12'.repeat(32), accountHash: '34'.repeat(32),
    madeAt: Date.UTC(2025, 0, 1), shown: { old: 0, new: 0, counted: null },
  });
  await page.goto(site.prefix + first + '~' + second);
  await expect(page.locator('h1')).toHaveText('One repair, 2 sites');
  const rows = page.getByRole('article');
  await expect(rows.locator('h2')).toHaveText(['Site 1', 'Site 2']);
  await expect(rows.locator('time')).toHaveText(['29 February 2024', '1 January 2025']);
  await expect(rows).toContainText(['SAME ANSWER', 'SAME ANSWER']);
  await expect(rows.first().locator('dt')).toHaveText(['App today', 'Repaired', 'Counted one by one']);
  await expect(rows.first().locator('dd')).toHaveText(['4,641', '4,641', '4,641']);
  await expect(rows.last().locator('dd')).toHaveText(['0', '0', 'No count']);
  await expect(rows.first()).toContainText('approximate');
  await expect(rows.last()).not.toContainText('approximate');
  for (const text of ['Private name', otherSite, site.original.siteHash]) await expect(page.locator('body')).not.toContainText(text);
  for (const fragment of [first, second]) expect(JSON.stringify(site.log)).not.toContain(fragment);
  await capture(page, 'set');
});

test('a different repair or source identifies the receipt and removes the claim', async ({ page, site }) => {
  const first = site.signed({});
  const prefix = site.prefix + first + '~';
  await page.goto(prefix + site.signed({ siteHash: otherSite }));
  await expect(page.locator('h1')).toHaveText('One repair, 2 sites');
  for (const [field, reason] of [['patchSha256', 'different patch'], ['sourceSha256', 'different source']] as const) {
    const hash = site.original[field].slice(0, -2) + 'ff';
    await page.goto(prefix + site.signed({ siteHash: otherSite, [field]: hash }));
    await expect(page.getByRole('article').last()).toContainText('Receipt 2 has a ' + reason);
    await expect(page.locator('body')).not.toContainText('One repair');
    await expect(page.getByRole('button')).toHaveCount(0);
  }
});

test('a repeated site fails even with a fresh signature and a different account', async ({ page, site }) => {
  const first = site.signed({});
  const again = site.signed({ accountHash: otherSite, madeAt: site.now });
  for (const fragments of [[first, first], [first, site.signed({ siteHash: otherSite }), again]]) {
    await page.goto(site.prefix + fragments.join('~'));
    await expect(page.getByRole('article').last()).toContainText('Receipt ' + fragments.length + ' repeats the site in receipt 1');
    await expect(page.locator('body')).not.toContainText('One repair');
  }
});

test('without published keys each receipt stays unverified', async ({ page, site }) => {
  site.files.set('/keys.json', Buffer.from('{}'));
  await page.goto(site.prefix + RECORDED_SET);
  await expect(page.locator('article')).toContainText(['Receipt 1', 'Receipt 2']);
  await expect(page.locator('body')).toContainText('No public keys');
  await expect(page.getByText('Your browser checked the signatures.')).toHaveCount(0);
  await expect(page.locator('body')).not.toContainText('One repair');
  await expect(page.locator('dd, time')).toHaveCount(0);
});

test('forged, unknown and broken receipts show no unverified counts or date', async ({ page, site }) => {
  const good = site.signed({ siteHash: otherSite });
  for (const [fragment, reason] of [
    [site.cases[1][1], 'CHANGED AFTER SIGNING'], [site.cases[2][1], 'NOT SIGNED BY US'],
    ['', 'broken or cut short'], ['a'.repeat(535), 'broken or cut short'],
  ] as const) {
    await page.goto(site.prefix + good + '~' + fragment);
    const rows = page.getByRole('article');
    await expect(rows).toHaveCount(2);
    await expect(rows.last()).toContainText(reason);
    await expect(rows.last()).toContainText('Receipt 2');
    await expect(page.getByText('Your browser checked the signatures.')).toHaveCount(0);
    await expect(rows.last().locator('dd, time')).toHaveCount(0);
    await expect(rows.first().locator('dd')).toHaveCount(3);
    await expect(page.locator('body')).not.toContainText('One repair');
  }
});

test('every signed verdict must be SAME ANSWER', async ({ page, site }) => {
  for (const [, fragment, verdict] of [site.cases[5], site.cases[6]]) {
    await page.goto(site.prefix + fragment + '~' + site.signed({ siteHash: otherSite }));
    const first = page.getByRole('article').first();
    await expect(first).toContainText(verdict);
    await expect(first).toContainText('Receipt 1');
    await expect(first.locator('dd')).toHaveCount(3);
    await expect(page.locator('body')).not.toContainText('One repair');
  }
});

test('five sites fit and a sixth is refused without showing a partial set', async ({ page, site }) => {
  const fragments = ['11', '22', '33', '44', '55', '66'].map(byte => site.signed({
    siteHash: byte.repeat(32), app: site.original.app, shown: { old: 16777214, new: 16777214, counted: null },
  }));
  await page.goto(site.prefix + fragments.slice(0, 5).join('~'));
  await expect(page.locator('h1')).toHaveText('One repair, 5 sites');
  await expect(page.getByRole('article')).toHaveCount(5);
  await page.setViewportSize({ width: 320, height: 844 });
  await fit(page);
  await page.goto(site.prefix + fragments.join('~'));
  await expect(page.locator('body')).toContainText('Up to 5 receipts');
  await expect(page.locator('body')).not.toContainText('One repair');
  await expect(page.getByRole('article')).toHaveCount(0);
});
