import { expect, test } from '@playwright/test';
import { SIZES, look, press, toVerdict } from './helpers.ts';

test('what Jira sent is in Details, closed, and opens to the old and the new answer side by side', async ({ page }) => {
  await toVerdict(page, 'film');
  await press(page, 'Details');
  const part = page.locator('details.both-sent');
  await expect(part.locator('summary')).toHaveText('What Jira sent');
  // Closed until a person opens it: its name is there and nothing of its facts.
  await expect(part).not.toHaveAttribute('open');
  await expect(part.locator('dl').first()).toBeHidden();
  await part.locator('summary').click();
  const sides = part.locator('dl');
  await expect(sides).toHaveCount(2);
  await expect(sides.first()).toContainText('expand, startAt, maxResults, total, issues');
  await expect(sides.first()).toContainText('sunset: Sat, 30 Jan 2027 00:00:00 GMT');
  await expect(sides.last()).toContainText('Not in the new answer');
  await expect(sides.last()).toContainText('startAt, maxResults, total');
  // The two answers are the same, so both sides show the same letters of the hash.
  const hash = await sides.first().locator('.fact').last().locator('bdi').innerText();
  expect(hash).toMatch(/^[0-9a-f]{12}$/);
  await expect(sides.last().locator('.fact').last().locator('bdi')).toHaveText(hash);
  for (const size of SIZES) {
    await page.setViewportSize(size);
    expect(await look(page), size.name).toEqual({ sideways: 0, small: [], tight: [] });
    const [old, fresh] = await sides.evaluateAll((lists) => lists.map((list) => list.getBoundingClientRect()));
    // Side by side where there is room, one under the other in a narrow window.
    if (size.width > 640) expect([Math.round(old!.top), old!.right <= fresh!.left]).toEqual([Math.round(fresh!.top), true]);
    else expect(fresh!.top).toBeGreaterThanOrEqual(old!.bottom);
    // Open, it pushes the fact after it down and never lies over it.
    const [end, next] = await part.evaluate((open) => [open.getBoundingClientRect().bottom, open.nextElementSibling!.getBoundingClientRect().top]);
    expect(next).toBeGreaterThanOrEqual(end!);
    expect(end).toBeGreaterThan(fresh!.bottom - 1);
  }
});

test('a Jira that sent no shutdown header has none to show, and one in an unknown form is held back', async ({ page }) => {
  await toVerdict(page, 'no-day-sent');
  await press(page, 'Details');
  await page.locator('details.both-sent summary').click();
  await expect(page.locator('details.both-sent dl').first()).toContainText('Shutdown headersnone');
  await toVerdict(page, 'odd-day-sent');
  await press(page, 'Details');
  await page.locator('details.both-sent summary').click();
  await expect(page.locator('details.both-sent dl').first()).toContainText('sunset: not shown');
  await expect(page.locator('main')).not.toContainText('soon');
});
