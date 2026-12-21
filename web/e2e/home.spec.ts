import { readFileSync } from 'node:fs';
import { test, expect, picture, fit, ready, read, capture } from '../tests/site.ts';
import type { Page } from '@playwright/test';
import type { RepairOutcome, ScanReport } from '@bib/contracts';
import { catalogue } from '@bib/catalogue';
import { noticeDay } from '../verify.ts';

const sample = ['manifest.yml', 'src/backlog.js'].map(path => ({
  path, text: readFileSync(new URL('../../sample/' + path, import.meta.url), 'utf8'),
}));
const source = sample[1]!.text;
/** A search without a filter. The new call refuses it, so we never write a repair that hides that. */
const everything = `
export async function second() {
  const answer = await api.asUser().requestJira(route\`/rest/api/3/search?jql=ORDER BY created\`);
  return (await answer.json()).issues;
}
`;
const NO_LIMIT = 'This search has no limit';

async function paste(page: Page, text: string) {
  await page.getByRole('textbox', { name: /paste/i }).evaluate((el, value) => {
    (el as HTMLTextAreaElement).value = value;
    el.dispatchEvent(new InputEvent('input', { inputType: 'insertFromPaste', bubbles: true }));
  }, text);
}

test('only counts retiring calls when a moved call loses the total or still uses startAt', async ({ page, site }) => {
  const moved = readFileSync(new URL('../../tests/fixtures/moved/src/index.js', import.meta.url), 'utf8');
  const paging = source.replace('/agile/', '/software/').replace('fields=summary', 'startAt=10')
    .replace('waiting: page.total,', '');
  await page.goto(site.origin);
  await paste(page, moved);
  const title = page.getByRole('heading', { level: 1 });
  await expect(title).toHaveText('Already moved, and the total is gone');
  await expect(page.locator('.address')).not.toContainText(/Plan for|No date given/);
  await expect(page.getByRole('button', { name: 'Copy patch' })).toBeVisible();

  await page.getByRole('button', { name: 'Start again' }).click();
  await paste(page, paging);
  await expect(title).toHaveText('Already moved, still paging with startAt');
  await expect(page.locator('.address')).not.toContainText(/January|November|Plan for|No date given/);

  await page.getByRole('button', { name: 'Start again' }).click();
  await paste(page, moved + '\n' + paging.slice(paging.indexOf('export')) + '\n' + everything);
  await expect(title).toHaveText('1 retiring call');
  await expect(page.locator('.address')).toHaveCount(3);
  await expect(page.locator('.address').filter({ hasText: 'Already moved' })).toHaveCount(2);
  await expect(page.locator('.address').filter({ hasText: 'Plan for' })).toHaveCount(1);

  await page.getByRole('button', { name: 'Start again' }).click();
  await paste(page, moved.replace('count: batch.issues.length,', ''));
  await expect(title).toHaveText('No retiring call found');
  await expect(page.locator('.address')).toHaveCount(0);
});

test('the old call line shows the UTC check time and stays empty for an unknown result', async ({ page, site }) => {
  const line = page.locator('#old-call');
  const date = catalogue.entries.find(entry => entry.id === 'GET /rest/agile/1.0/board/{boardId}/backlog')?.planFor;
  const stop = date ? ' The planned stop date is ' + noticeDay(date) + '.' : '';
  const checkedAt = '2027-01-29T13:05:31.000Z';
  for (const [state, status, words] of [
    ['still-there', 401, 'The Jira site asked for a login (401).' + stop],
    ['gone', 410, 'The old call is gone on this Jira site (410).'],
    ['unknown', 401, ''],
  ] as const) {
    site.files.set('/old-call', Buffer.from(JSON.stringify({ state, status, checkedAt })));
    const response = page.waitForResponse(site.origin + '/old-call');
    await page.goto(site.origin);
    await (await response).finished();
    await expect(line).toHaveText(words ? `Checked 29 Jan 2027, 13:05 UTC. ${words}` : '');
    if (!words) await expect(line).toBeHidden();
    for (const [width, height] of [[390, 844], [1280, 720]] as const) {
      await page.setViewportSize({ width, height });
      await fit(page);
      if (words && width === 1280) {
        await expect(line).toBeInViewport({ ratio: 1 });
        await expect(page.locator('.ways p')).toBeInViewport({ ratio: 1 });
      }
    }
  }
  expect(site.log.filter(r => r.url === '/old-call')).toHaveLength(3);
});

test('the sample uses the shipped patch and works again offline', async ({ page, site, context }) => {
  const { calls } = site.call<ScanReport>('scan', { files: sample, catalogue });
  expect(calls).toHaveLength(1);
  const repair = site.call<RepairOutcome>('repair', { files: sample, catalogue, callId: calls[0]!.id });
  if (repair.kind !== 'patched') throw Error(repair.message);
  await page.goto(site.origin);
  await expect(page.getByRole('heading')).toHaveText('Will your Jira app still give the right answer?');
  await expect(page.getByText('This page reads code. The proof runs inside your own Jira.')).toHaveCount(1);
  await expect(page.getByRole('link', { name: 'View repository' })).toHaveAttribute('href', 'https://github.com/StephenSook/before-it-breaks');
  await expect(page.locator('.ways p')).toHaveText('You must be a Jira site admin to install. No site? Make a free one.');
  await expect(page.getByRole('link', { name: 'Make a free one' })).toHaveAttribute('href',
    'https://www.atlassian.com/try/cloud/signup?bundle=jira-software&edition=free&skipBundles=true');
  await expect(page.getByRole('link')).toHaveText([
    'Open the receipt', 'Pull request', 'Run record',
    'Install on your Jira', 'Make a free one', 'View repository', 'Privacy', 'Terms',
  ]);
  await ready(page);
  // The small receipt checker is here for the recorded check. The reader and the engine wait until someone asks.
  expect(site.log.some(r => /scan\.js|engine\.bin/.test(r.url))).toBe(false);
  for (const width of [320, 390, 768, 1280]) {
    await page.setViewportSize({ width, height: 844 });
    await fit(page);
    if (width === 390 || width === 1280) await picture(page, 'home');
  }
  await page.getByRole('button', { name: 'Show me on a sample app' }).click();
  await expect(page.locator('#loading')).toContainText(read('engine.bin').length.toLocaleString('en-US'));
  const patch = page.getByRole('button', { name: 'Copy patch' });
  await expect(patch).toBeVisible();
  await expect(page.getByRole('heading')).toHaveText('1 retiring call');
  await expect(page.locator('body')).toContainText('src/backlog.js:' + calls[0]!.line);
  await expect(page.locator('.address .quiet')).toHaveText([
    "Atlassian's changelog: 1 November 2026",
    'Their API description: 30 January 2027',
    'The reply header: 30 January 2027',
  ]);
  await expect(page.locator('#calls > .quiet')).toHaveText("This page's copy of Atlassian's dates was read on 13 December 2026.");
  await expect(page.locator('#calls')).not.toContainText(/\d{4}-\d{2}-\d{2}/);
  await expect(page.locator('.sides').first()).toContainText('/rest/agile/');
  await expect(page.locator('.sides').first()).toContainText('/rest/software/');
  const added = page.locator('.sides').filter({ hasText: '/approximate-count' });
  await expect(added.locator('.side-name')).toHaveText(['Added']);
  await expect(added.locator('pre')).toHaveCount(1);
  expect(await added.evaluate(el => el.firstElementChild!.clientWidth >= el.clientWidth - 2)).toBe(true);
  for (const width of [1280, 768, 390, 320]) {
    await page.setViewportSize({ width, height: 844 });
    await fit(page);
    if (width === 390 || width === 1280) await picture(page, 'patch');
  }
  await page.evaluate(() => {
    Object.defineProperty(navigator, 'clipboard', { configurable: true, value: {
      writeText: async (text: string) => { Reflect.set(window, 'copied', text); },
    } });
  });
  await patch.click();
  expect(await page.evaluate(() => Reflect.get(window, 'copied'))).toBe(repair.diff);
  await page.evaluate(() => Object.defineProperty(navigator, 'clipboard', { value: undefined }));
  await page.getByRole('button', { name: 'Copied' }).click();
  await expect(page.getByRole('textbox', { name: 'Patch to copy' })).toHaveValue(repair.diff);
  await capture(page, 'manual-copy');
  expect(site.log.some(r => r.url === '/engine.bin')).toBe(true);
  await context.setOffline(true);
  await page.reload();
  // The recorded receipt is checked again offline, with the checker and the keys that the device kept.
  await expect(page.locator('#said')).toHaveText('SAME ANSWER');
  await expect(page.locator('#proof figure[data-field] strong')).toHaveText(['4,641', '4,641', '4,641']);
  await page.getByRole('button', { name: 'Show me on a sample app' }).click();
  await expect(patch).toBeVisible();
});

test('show the size during download and recover from a cut off file', async ({ page, site }) => {
  let finish!: (data: Buffer) => void;
  site.files.set('/engine.bin', new Promise(resolve => { finish = resolve; }));
  await page.goto(site.origin);
  const sampleButton = page.getByRole('button', { name: 'Show me on a sample app' });
  await sampleButton.click();
  const loading = page.getByRole('status');
  await expect(loading).toBeVisible();
  for (const file of ['engine.bin', 'scan.js']) {
    await expect(loading).toContainText(read(file).length.toLocaleString('en-US'));
  }
  await capture(page, 'loading');
  finish(read('engine.bin').subarray(0, 24));
  await expect(page.getByRole('heading')).toHaveText('Could not check');
  await expect(page.getByText('Copy patch')).toHaveCount(0);
  await capture(page, 'download-error');
  site.files.delete('/engine.bin');
  await page.getByRole('button', { name: 'Start again' }).click();
  await sampleButton.click();
  await expect(page.getByText('Copy patch')).toBeVisible();
});

test('select the call to repair with the keyboard', async ({ page, site }) => {
  await page.goto(site.origin);
  const input = source + everything;
  await page.getByRole('textbox').fill(input);
  await page.getByRole('button', { name: 'Check my code' }).press('Enter');
  await expect(page.getByRole('heading')).toHaveText('2 retiring calls');
  const calls = page.locator('button.address');
  await expect(calls).toHaveCount(2);
  const copy = page.getByRole('button', { name: 'Copy patch' });
  await expect(copy).toBeVisible();
  await calls.last().press('Enter');
  await expect(page.locator('#repair')).toContainText(NO_LIMIT);
  await expect(copy).toHaveCount(0);
  for (const width of [320, 390, 768, 1280]) {
    await page.setViewportSize({ width, height: 844 });
    await fit(page);
    if (width === 390 || width === 1280) await picture(page, 'multiple');
  }
  await calls.first().press('Space');
  await expect(copy).toBeVisible();
});

test('a retiring call with no repair stays visible beside a repair and on its own', async ({ page, site }) => {
  const workflow = "requestJira('/rest/api/3/workflow');";
  await page.goto(site.origin);
  await paste(page, workflow + '\n' + source);
  const copy = page.getByRole('button', { name: 'Copy patch' });
  await expect(copy).toBeVisible();
  await expect(page.getByRole('heading')).toHaveText('2 retiring calls');
  const call = page.locator('.address').filter({ hasText: 'GET /rest/api/3/workflow' });
  await expect(call).toContainText('pasted.ts:1');
  await expect(call).toContainText('2 February 2026');
  await expect(call).toContainText('No repair yet.');
  await expect(page.locator('.address').first()).toContainText('pasted.ts:1');
  await expect(page.locator('.address').last()).toContainText('pasted.ts:6');
  await capture(page, 'mixed');
  await page.getByRole('button', { name: 'Start again' }).click();
  await paste(page, workflow);
  await expect(page.getByRole('heading')).toHaveText('1 retiring call');
  await expect(call).toContainText('No repair yet.');
  await expect(copy).toHaveCount(0);
  await expect(page.locator('#repair')).toBeEmpty();
  for (const width of [320, 390, 768, 1280]) {
    await page.setViewportSize({ width, height: 844 });
    await fit(page);
    if (width === 390 || width === 1280) await picture(page, 'no-repair');
  }
});

test('a call through another client is named with the reason why we only name it', async ({ page, site }) => {
  await page.goto(site.origin);
  await paste(page, 'export const left = async (id) => (await fetch(`https://example.atlassian.net/rest/agile/1.0/board/${id}/backlog`)).json();');
  await expect(page.getByRole('heading')).toHaveText('1 retiring call');
  await expect(page.locator('.address')).toContainText("This call doesn't go through Forge, so we can't check it on your Jira.");
  await expect(page.getByRole('button', { name: 'Copy patch' })).toHaveCount(0);
});

test('pasted code stays here, including on the first scan and refusals', async ({ page, site }) => {
  await page.goto(site.origin);
  const privateText = 'OnlyOnThisDevice';
  const input = source + '\n// ' + privateText + '\nthrow new Error("never run this");';
  await paste(page, input);
  const copy = page.getByRole('button', { name: 'Copy patch' });
  await expect(copy).toBeVisible();
  await expect(page.locator('body')).toContainText('pasted.ts:5');
  await ready(page);
  const before = site.log.length;
  for (const [name, text, why] of [
    ['refused', "import api, { route } from '@forge/api';\n" + everything, NO_LIMIT],
    ['unreadable', 'const x = requestJira(foo);', 'We could not read the address'],
    ['invalid', 'this is not code!', 'pasted.ts: The code is broken at line 1.'],
    ['none', 'const x = 1;', 'No retiring call found'],
  ] as const) {
    await page.getByRole('button', { name: 'Start again' }).click();
    await paste(page, text);
    await expect(page.locator('body')).toContainText(why);
    await expect(copy).toHaveCount(0);
    await capture(page, name);
  }
  expect(site.log.slice(before).filter(r => r.url !== '/favicon.ico')).toEqual([]);
  expect(JSON.stringify(site.log)).not.toContain(privateText);
  expect(await page.evaluate(() => localStorage.length + sessionStorage.length)).toBe(0);
});

test('privacy and terms open from the home page, fit a phone and work offline', async ({ page, site, context }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto(site.origin + '/');
  await page.evaluate(() => navigator.serviceWorker.ready);
  for (const [name, title] of [['Privacy', 'What we keep, and for how long.'], ['Terms', 'Read this before you rely on it.']] as const) {
    await page.goto(site.origin + '/');
    await page.getByRole('link', { name }).click();
    await expect(page.getByRole('heading', { level: 1 })).toHaveText(title);
    expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBe(0);
  }
  await context.setOffline(true);
  await page.goto(site.origin + '/privacy');
  await expect(page.locator('footer')).toContainText('Last changed on 20 December 2026.');
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('What we keep, and for how long.');
});

test('untraced text alone gets a manual check and no repair', async ({ page, site }) => {
  await page.goto(site.origin);
  await paste(page, "// one\n" + "mystery('/rest/api/3/search');\n".repeat(53));
  await expect(page.locator('body')).toContainText('GET /rest/api/3/search');
  await expect(page.locator('body')).toContainText('/rest/api/3/search/jql');
  await expect(page.locator('body')).toContainText('1 May 2025');
  await expect(page.locator('body')).toContainText('and 3 more');
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Addresses to check');
  await expect(page.locator('body')).toContainText('pasted.ts:2');
  await expect(page.locator('body')).toContainText('/rest/api/3/search');
  await expect(page.locator('body')).toContainText('could not trace');
  await expect(page.locator('body')).toContainText('by hand');
  await expect(page.getByRole('button', { name: 'Copy patch' })).toHaveCount(0);
});

test('untraced workflow shows every candidate and preserves month precision', async ({ page, site }) => {
  await page.goto(site.origin);
  await paste(page, "mystery('/rest/api/3/workflow');\nmystery('/rest/api/3/fieldconfiguration');");
  await expect(page.getByText('/rest/api/3/workflow', { exact: true })).toBeVisible();
  await expect(page.locator('body')).toContainText('GET /rest/api/3/workflows/search');
  await expect(page.locator('body')).toContainText('POST /rest/api/3/workflows/create');
  await expect(page.locator('body')).toContainText('July 2026');
  await expect(page.locator('body')).not.toContainText('1 July 2026');
});
