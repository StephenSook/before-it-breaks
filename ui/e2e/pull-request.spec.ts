import { expect, test } from '@playwright/test';
import { open, ourWords, press, shoot } from './helpers.ts';

test('the repository field accepts a pull request but keeps repository paths with the same word', async ({ page }) => {
  const field = page.getByLabel('Public repository');
  await open(page, 'pull');
  await field.fill('https://github.com/example/list/tree/main/pull/12');
  await press(page, 'Check');
  await expect(page.getByRole('button', { name: 'Choose the repair' })).toBeVisible();
  await open(page, 'pull');
  await field.fill('https://github.com/example/list/pull/12');
  await press(page, 'Check');
  await expect(page.getByRole('button', { name: 'Check this fix' })).toBeVisible();
});

test('paste a pull request and follow its version to the receipt', async ({ page }) => {
  await open(page, 'pull');
  await press(page, 'Check a fix');
  await expect(page.getByRole('heading')).toHaveText('Check a fix you already have');
  const field = page.getByLabel('Public GitHub pull request', { exact: true });
  await expect(field).toBeFocused();
  await shoot(page, 'pull-request-open');
  await field.fill('https://github.com/example/list');
  await press(page, 'Check');
  await expect(page.getByRole('heading')).toContainText('pull request');
  await press(page, 'Check another app');
  await press(page, 'Check a fix');
  await field.fill('https://github.com/example/list/pull/12');
  await press(page, 'Check');
  await press(page, 'Check this fix');
  await press(page, 'Ask my Jira');
  await expect(page.locator('.verdict .mark')).toHaveText('Same answer');
  await expect(page.locator('.status')).toContainText('#12');
  await expect(page.locator('.status')).toContainText('9d2e4f6a');
  await expect(page.locator('figcaption').nth(2)).toContainText("The pull request's version");
  await shoot(page, 'pull-request-verdict');
  expect((await ourWords(page)).length).toBeLessThanOrEqual(40);
  await press(page, 'Test it: hide one item');
  await expect(page.locator('.caught')).toHaveText('Caught.');
  expect((await ourWords(page)).length).toBeLessThanOrEqual(40);
  await press(page, 'Put it back');
  await press(page, 'Show the receipt');
  await expect(page.locator('.status')).toContainText('9d2e4f6a');
  await press(page, 'Hand it over');
  await expect(page.getByRole('button', { name: 'Make a Jira work item' })).toBeVisible();
  await expect(page.getByText('Get the patch')).toHaveCount(0);
});
