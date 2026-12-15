import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, test, type Page } from '@playwright/test';
import type { CaseName } from '../dev/cases.ts';
import { SIZES, open, ourWords, own, press, sample, shoot, toChange, toFind, toHand, toPick, toReceipt, toVerdict } from './helpers.ts';

type Reach = (page: Page) => Promise<void>;

const REASONS = [
  'not-pinned', 'read-missing', 'read-failed', 'tried-to-change-jira', 'reads-saved-settings', 'old-call-gone', 'wrong-question',
  'not-comparable', 'data-moved', 'our-count-failed', 'our-count-disagrees', 'need-not-tested', 'control-not-caught', 'difference-not-repeated',
] as const satisfies CaseName[];
const REFUSALS = ['X1', 'X2', 'X3', 'X4', 'X5', 'X6', 'X7', 'X8', 'X9', 'X10', 'X11', 'X12'] as const;

/** Makes the page wait on a clock the test moves, so "slow" and "no reply" need no real waiting. */
const withClock = (reach: Reach, ms: number): Reach => async (page) => {
  await page.clock.install();
  await reach(page);
  await page.clock.fastForward(ms);
};

/** The day of the stills of the daily read, so that "today" is the same day whenever they are taken. */
const NOW = '&now=2026-12-14T15:00:00Z';

/** The screen of the saved filters, by the one line on the first screen that leads to it. */
async function toFilters(page: Page, play: CaseName, more = NOW): Promise<void> {
  await open(page, play, more);
  await page.locator('.filters-line').click();
  await expect(page.locator('main[data-place="filters"] .filters-say')).toBeVisible();
}

/** Every state in the plan, by the name of its still. */
const STATES: Record<string, Reach> = {
  'open': (page) => open(page, 'film'),
  'open-after-the-date': (page) => open(page, 'film', '&now=2027-01-31T00:00:00Z'),
  'open-with-the-daily-read': async (page) => {
    await open(page, 'watch');
    await expect(page.getByRole('button', { name: 'What changed at Atlassian' })).toBeVisible();
  },
  'watch': async (page) => {
    await open(page, 'watch', NOW);
    await press(page, 'What changed at Atlassian');
    await expect(page.locator('.shift')).toHaveCount(3);
    // The answer is the changes themselves. The list that was not read is named under them.
    await expect(page.locator('.none-new')).toHaveCount(0);
    await expect(page.locator('.unread')).toHaveText('Service Management, last read 11 December.');
    // The link is the whole address, and the button holds its word on one line.
    await page.locator('.shift .link').first().click();
    expect(await page.evaluate(() => window.pretendSaw.opened)).toEqual(['https://developer.atlassian.com/cloud/jira/software/changelog/']);
    for (const size of SIZES) {
      await page.setViewportSize(size);
      const heights = await page.locator('.shift-act .act').evaluateAll((buttons) => buttons.map((button) => button.getBoundingClientRect().height));
      expect(heights.every((height) => height < 60), `Seen on one line at ${size.name}`).toBe(true);
      const days = await page.locator('.shift-days ins').first().evaluate((ins) => ins.getClientRects().length);
      expect(days, `the new day on one line at ${size.name}`).toBe(1);
    }
    await page.setViewportSize(SIZES[0]);
  },
  'watch-many': async (page) => {
    await open(page, 'watch-many', NOW);
    await press(page, 'What changed at Atlassian');
    await expect(page.locator('.shift')).toHaveCount(4);
    await expect(page.locator('.answer > .quiet').first()).toHaveText('+5');
    await expect(page.locator('.lists i')).toHaveCount(8);
  },
  'watch-one-seen': async (page) => {
    await open(page, 'watch', NOW);
    await press(page, 'What changed at Atlassian');
    await page.getByRole('button', { name: 'Seen' }).first().click();
    await expect(page.getByRole('button', { name: 'Seen' })).toHaveCount(1);
    await expect(page.locator('.shift')).toHaveCount(3);
    await expect(page.locator('.shift[data-status="seen"]')).toHaveCount(2);
  },
  'watch-nothing-new': async (page) => {
    await open(page, 'watch-nothing-new', NOW);
    await press(page, 'What changed at Atlassian');
    await expect(page.locator('.shift')).toHaveCount(0);
    // The answer first, then how many lists we read. The one that was not read is named, and is not counted as read.
    await expect(page.locator('.none-new')).toHaveText('Nothing new since 13 December.');
    await expect(page.locator('.lists-read')).toHaveText("3 of Atlassian's 4 lists, read today.");
    await expect(page.locator('.lists [data-read="false"]')).toHaveCount(1);
    await expect(page.locator('.unread')).toHaveText('Service Management, last read 11 December.');
    await expect(page.locator('table')).toHaveCount(0);
  },
  'watch-all-read': async (page) => {
    await open(page, 'watch-all-read', NOW);
    await press(page, 'What changed at Atlassian');
    await expect(page.locator('.none-new')).toHaveText('Nothing new since 13 December.');
    await expect(page.locator('.lists-read')).toHaveText("8 of Atlassian's lists, read today.");
    await expect(page.locator('.unread')).toHaveCount(0);
    // The answer takes two lines at most, and its day is never cut in two.
    for (const size of SIZES) {
      await page.setViewportSize(size);
      const lines = await page.locator('.none-new').evaluate((line) => Math.round(line.getBoundingClientRect().height / Number.parseFloat(getComputedStyle(line).lineHeight)));
      expect(lines, `lines at ${size.name}`).toBeLessThanOrEqual(2);
      expect(await page.locator('.none-new bdi').evaluate((day) => day.getClientRects().length), `the day at ${size.name}`).toBe(1);
    }
    await page.setViewportSize(SIZES[0]);
  },
  'watch-details': async (page) => {
    await open(page, 'watch-all-read', NOW);
    await press(page, 'What changed at Atlassian');
    await press(page, 'Details');
    await expect(page.locator('.pages tbody tr')).toHaveCount(8);
    await expect(page.locator('.pages tbody th')).toHaveText(['Jira', 'Jira Software', 'Service Management', 'Service Management Operations', 'Confluence (old)', 'Confluence (new)', 'Bitbucket', 'Changelog']);
    await expect(page.locator('.pages tbody tr').first()).toContainText('14 December 2026, 04:10 UTC');
    // In a narrow window the head of the table is gone, so each time says what it is.
    await page.setViewportSize(SIZES[3]);
    expect(await page.locator('.pages tbody td').first().evaluate((cell) => [cell.getAttribute('data-label'), getComputedStyle(cell, '::before').content !== 'none'])).toEqual(['Last read', true]);
    await page.setViewportSize(SIZES[0]);
    expect(await page.locator('.pages tbody td').first().evaluate((cell) => getComputedStyle(cell, '::before').content)).toBe('none');
  },
  'open-with-saved-filters': async (page) => {
    await open(page, 'filters-some', NOW);
    await expect(page.locator('.filters-line')).toHaveText('4 saved filters, from 11 January 2027.');
  },
  'watch-with-saved-filters': async (page) => {
    await open(page, 'filters-watch', NOW);
    await press(page, 'What changed at Atlassian');
    await expect(page.locator('.shift')).toHaveCount(4);
    await expect(page.locator('.filters-line')).toHaveText('4 saved filters, from 11 January 2027.');
  },
  'filters-none': async (page) => {
    await open(page, 'filters-none', NOW);
    await press(page, 'What changed at Atlassian');
    await expect(page.locator('.answer > .quiet').last()).toHaveText('None of your 12 filters is hit.');
    await expect(page.locator('.filters-line')).toHaveCount(0);
  },
  'filters-one': (page) => toFilters(page, 'filters-one'),
  'filters-some': async (page) => {
    await toFilters(page, 'filters-some');
    await expect(page.locator('.filters-say')).toHaveText('3 of your 12 filters look at history. 1 searches links or worklogs.');
    await expect(page.locator('.filter')).toHaveCount(4);
    // A name is the link to the filter in Jira, by Jira's own number.
    await page.locator('.filter .link').first().click();
    expect(await page.evaluate(() => window.pretendSaw.opened)).toEqual(['/issues/?filter=10001']);
    await page.locator('h1').focus();
  },
  'filters-many': async (page) => {
    await toFilters(page, 'filters-many');
    await expect(page.locator('.filter')).toHaveCount(10);
    await expect(page.locator('.answer > .quiet')).toHaveText('+4');
  },
  'filters-many-details': async (page) => {
    await toFilters(page, 'filters-many');
    await press(page, 'Details');
    await expect(page.locator('.more .filter')).toHaveCount(4);
  },
  'filters-odd-names': async (page) => {
    await toFilters(page, 'filters-odd-names');
    await expect(page.locator('.filter')).toHaveCount(5);
    // A name is text and nothing else: no part of it becomes a part of the page.
    await expect(page.locator('.filter b, .filter script')).toHaveCount(0);
    await expect(page.locator('.filter').nth(3)).toContainText('<script>alert(1)</script> & "quotes" <b>bold</b>');
  },
  'filters-limit': async (page) => {
    await toFilters(page, 'filters-limit');
    await expect(page.locator('.filters-say')).toHaveText('3 of the first 1,000 filters look at history. 1 searches links or worklogs.');
    await expect(page.locator('.unread')).toHaveText('204 more were not read.');
  },
  'filters-counting': withClock(async (page) => {
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await page.goto('/dev.html?case=filters-some&speed=1000&now=2026-12-14T15:00:00Z');
    await page.clock.fastForward(1000);
    await page.locator('.filters-line').click();
    await press(page, 'Count now');
    await page.clock.fastForward(1500);
    await expect(page.locator('.tallies[data-state="asking"]')).toHaveCount(1);
    await expect(page.locator('.tally')).toHaveCount(1);
  }, 0),
  'filters-counted': async (page) => {
    await toFilters(page, 'filters-some');
    const before = await page.locator('.filter .link').evaluateAll((names) => names.map((name) => name.getBoundingClientRect().left + ':' + name.getBoundingClientRect().top));
    await press(page, 'Count now');
    await expect(page.locator('.tally')).toHaveCount(4);
    await expect(page.locator('.tally').first()).toHaveText('2,10414 December');
    // No name moved when the numbers came.
    expect(await page.locator('.filter .link').evaluateAll((names) => names.map((name) => name.getBoundingClientRect().left + ':' + name.getBoundingClientRect().top))).toEqual(before);
    await expect(page.locator('.fewer')).toHaveCount(0);
  },
  'filters-counted-before': (page) => toFilters(page, 'filters-lower', '&now=2027-01-12T10:00:00Z'),
  'filters-counted-again-lower': async (page) => {
    await toFilters(page, 'filters-lower', '&now=2027-01-12T10:00:00Z');
    await press(page, 'Count now');
    await expect(page.locator('.tally')).toHaveCount(8);
    await expect(page.locator('.tally[data-lower="true"]')).toHaveCount(2);
    await expect(page.locator('.fewer')).toHaveText("Fewer items. Atlassian's new limit started on 11 January.");
    await expect(page.locator('.notice-day').first()).toHaveText('Since 11 January 2027');
  },
  'filters-hour-full': async (page) => {
    await toFilters(page, 'filters-hour-full');
    await press(page, 'Count now');
    await expect(page.locator('.tally')).toHaveCount(2);
    await expect(page.locator('.unread')).toHaveText('You have asked Jira enough for this hour, so try again in 12 minutes.');
  },
  'filters-allow-access': async (page) => {
    await open(page, 'filters-allow', NOW);
    await press(page, 'What changed at Atlassian');
    await press(page, 'Your saved filters');
    await expect(page.locator('h1')).toHaveText('Jira is asking for your yes. Press Allow access.');
  },
  'open-folder': async (page) => {
    await open(page, 'film');
    await press(page, 'Pick a folder');
  },
  'open-address-not-read': async (page) => {
    await open(page, 'film');
    await page.getByLabel('Or check your own app').fill('hello');
    await press(page, 'Check');
    await expect(page.getByRole('alert')).toHaveText('Type the address of a public repository.');
  },
  'find-loading': async (page) => {
    await open(page, 'loading');
    await own(page);
    await expect(page.locator('h1')).toHaveText('Reading the app.');
    // The page knows no number of files for an address, so the frame waits and counts real seconds.
    await expect(page.locator('.reading')).toHaveAttribute('data-state', 'waiting');
    await expect(page.locator('.reading .seconds')).toHaveText(/^\d+ s$/);
    await expect(page.locator('main')).not.toContainText('%');
  },
  'find-loading-folder': async (page) => {
    const folder = mkdtempSync(join(tmpdir(), 'bib-app-'));
    mkdirSync(join(folder, 'src'));
    for (let n = 0; n < 23; n += 1) writeFileSync(join(folder, 'src', `part-${n}.ts`), `export const part${n} = ${n};\n`);
    await open(page, 'loading');
    await press(page, 'Pick a folder');
    await page.locator('input[type="file"]').setInputFiles(folder);
    // One square for each file that went, and the number under them.
    await expect(page.locator('.reading')).toHaveAttribute('data-state', 'sent');
    await expect(page.locator('.reading-says')).toHaveText(/^23 files sent\. \d+ s$/);
    const drawn = await page.locator('.reading canvas').evaluate((canvas: HTMLCanvasElement) => {
      const { data } = canvas.getContext('2d')!.getImageData(0, 0, canvas.width, canvas.height);
      let inked = 0;
      for (let i = 3; i < data.length; i += 4) if (data[i] !== 0) inked += 1;
      return inked;
    });
    expect(drawn).toBeGreaterThan(100);
  },
  'sample-reading': async (page) => {
    await open(page, 'loading');
    await sample(page);
    await expect(page.locator('h1')).toHaveText('Reading the app.');
    await expect(page.locator('.plot')).toHaveCount(4);
  },
  'sample-finding-a-board': async (page) => {
    await open(page, 'board-slow');
    await sample(page);
    await expect(page.locator('.verdict')).toHaveText('Looking for a board with enough work.');
    await expect(page.locator('.status')).toContainText('stops 30 January 2027');
  },
  'sample-running': withClock(async (page) => {
    await open(page, 'slow');
    await sample(page);
    await expect(page.locator('[data-which="swap"]')).toContainText('Asking your Jira');
    await expect(page.locator('.cost')).toHaveText(/^about [\d,]+ Jira points$/);
    await expect(page.getByRole('button', { name: 'Stop', exact: true })).toBeVisible();
  }, 4_000),
  'sample-stopped': async (page) => {
    await page.clock.install();
    await open(page, 'slow');
    await sample(page);
    await expect(page.locator('[data-which="swap"]')).toContainText('Asking your Jira');
    await press(page, 'Stop');
    await expect(page.locator('main[data-place="pick:ready"]')).toBeVisible();
    // The answer that comes late changes nothing.
    await page.clock.fastForward(40_000);
    await expect(page.locator('main[data-place="pick:ready"]')).toBeVisible();
  },
  'find-slow': withClock(async (page) => {
    await open(page, 'loading');
    await own(page);
  }, 11_000),
  'find-no-reply': withClock(async (page) => {
    await open(page, 'loading');
    await own(page);
  }, 31_000),
  'find-allow-access': (page) => toFind(page, 'allow-access'),
  'find-one-of-three': (page) => toFind(page, 'film'),
  'find-after-the-date': (page) => toFind(page, 'film', '&now=2027-02-03T00:00:00Z'),
  'find-two-calls': (page) => toFind(page, 'two-calls'),
  'find-twelve-calls': (page) => toFind(page, 'many-calls'),
  'find-nothing': (page) => toFind(page, 'nothing-found'),
  'find-stops-no-repair': async (page) => {
    await toFind(page, 'stops-no-repair');
    await expect(page.locator('.named .call')).toHaveCount(2);
    await expect(page.locator('.named .to').last()).toHaveText('GET /rest/api/3/field/{fieldId}/context/defaultValues');
  },
  'find-one-of-each': (page) => toFind(page, 'one-of-each'),
  ...Object.fromEntries(
    ([['named-1', 1, 1], ['named-12', 12, 2], ['named-40', 40, 3]] as const).map(([play, calls, groups]): [string, Reach] => [
      `find-${play}`,
      async (page) => {
        await toFind(page, play);
        await expect(page.locator('.named .call')).toHaveCount(calls);
        await expect(page.locator('.named-group')).toHaveCount(groups);
        // Each reason is said once, above its calls.
        await expect(page.getByText("This call doesn't go through Forge, so we can't check it on your Jira.")).toHaveCount(1);
        for (const size of SIZES) {
          await page.setViewportSize(size);
          // The call we can repair stands first, and its button stays in sight however long the list is.
          const [first, list] = await Promise.all([page.locator('.lines-lit').boundingBox(), page.locator('.named-group').first().boundingBox()]);
          expect(first!.y + first!.height, `${play} at ${size.name}`).toBeLessThanOrEqual(list!.y);
          await expect(page.getByRole('button', { name: 'Choose the repair', exact: true })).toBeInViewport({ ratio: 1 });
          expect(await page.locator('.lines-lit').evaluate((line) => line.getBoundingClientRect().height)).toBeGreaterThan(20);
        }
        await page.setViewportSize(SIZES[0]);
      },
    ]),
  ),
  'find-no-code': (page) => toFind(page, 'no-code'),
  'find-files-skipped': (page) => toFind(page, 'files-skipped'),
  'find-calls-not-read': (page) => toFind(page, 'calls-not-read'),
  'find-only-calls-not-read': (page) => toFind(page, 'only-calls-not-read'),
  'find-odd-names': (page) => toFind(page, 'odd-names'),
  'find-details': async (page) => {
    await toFind(page, 'calls-not-read');
    await press(page, 'Details');
  },
  'find-repository-not-read': async (page) => {
    await open(page, 'film');
    await page.getByLabel('Or check your own app').fill('github.com/someone/missing');
    await press(page, 'Check');
    await expect(page.locator('h1')).toContainText('We could not read that repository.');
  },
  'find-repository-busy': async (page) => {
    await open(page, 'film');
    await page.getByLabel('Or check your own app').fill('github.com/someone/busy');
    await press(page, 'Check');
    await expect(page.locator('h1')).toHaveText('GitHub is busy, so try again later or upload the folder.');
  },
  'pick': (page) => toPick(page, 'film'),
  'pick-other-uses-details': async (page) => {
    await toPick(page, 'other-uses');
    await expect(page.locator('main')).not.toContainText('saved settings');
    await press(page, 'Details');
    // Behind Details it is said with what it means for the result.
    await expect(page.locator('.more')).toContainText("Our checker can't run" + 'saved settings, changes to Jira.' + 'If this code needs one, the result is not proven.');
  },
  'pick-backend-failed': (page) => toPick(page, 'backend-failed'),
  'pick-empty-site': (page) => toPick(page, 'empty-site'),
  'pick-empty-site-no-space': (page) => toPick(page, 'empty-site', '&no-space'),
  'pick-a-space': async (page) => {
    await toPick(page, 'pick-a-space', '&no-space');
    await expect(page.locator('main')).toContainText('We add 60 labelled items to Demo. One press removes them.');
    await page.getByText('Change', { exact: true }).click();
    await expect(page.getByRole('radio')).toHaveCount(2);
    await page.getByRole('radio').last().check();
    await expect(page.locator('main')).toContainText('We add 60 labelled items to Za\u017c\u00f3\u0142\u0107 \u958b\u767a.');
    await expect(page.locator('.acts')).toContainText('People in this space may get notices.');
  },
  'pick-practice-not-counted': async (page) => {
    await toPick(page, 'practice-not-counted');
    await press(page, 'Add 60 practice items');
    await expect(page.locator('h1')).toHaveText('Jira has not counted all 60 yet. Wait a minute.');
    await expect(page.getByRole('button', { name: 'Wait again' })).toBeVisible();
  },
  'pick-one-page': (page) => toPick(page, 'one-page'),
  'pick-too-big': (page) => toPick(page, 'too-big'),
  'pick-practice-adding': async (page) => {
    await toPick(page, 'practice-adding');
    await press(page, 'Add 60 practice items');
    await expect(page.locator('h1')).toHaveText('Made 30 of 60.');
  },
  'pick-practice-lags': async (page) => {
    await toPick(page, 'practice-lags');
    await press(page, 'Add 60 practice items');
    await expect(page.locator('h1')).toHaveText('Waiting until Jira counts them all.');
    await expect(page.locator('.way')).toHaveCount(5);
  },
  'pick-practice-ready': async (page) => {
    await toPick(page, 'one-page');
    await press(page, 'Add 60 practice items');
    await expect(page.locator('main[data-place="pick:ready"]')).toBeVisible();
  },
  'pick-too-many-points': async (page) => {
    await toPick(page, 'too-many-points');
    await press(page, 'Ask my Jira');
    await expect(page.locator('h1')).toContainText('The limit is 10,000.');
  },
  ...Object.fromEntries(REFUSALS.map((code): [string, Reach] => [`refused-${code}`, (page) => toPick(page, `refused-${code}`)])),
  'calls-only-typed-first': async (page) => {
    await toPick(page, 'refused-typed');
    await page.getByLabel('Type the query that your code sends.').fill('project = DEMO ORDER BY created');
    await expect(page.getByRole('button', { name: 'Compare the calls only' })).toBeVisible();
  },
  'calls-only-after-a-refusal': async (page) => {
    await toPick(page, 'refused-X4');
    await press(page, 'Compare the calls only');
    await expect(page.locator('.verdict .mark').first()).toBeVisible();
    // The label stands above the board, because the code itself was not run.
    await expect(page.locator('main')).toHaveAttribute('data-place', 'prove');
  },
  'prove-asking': withClock(async (page) => {
    await toPick(page, 'slow');
    await press(page, 'Ask my Jira');
    await expect(page.locator('[data-which="swap"]')).toContainText('Asking your Jira');
  }, 4_000),
  'prove-slow': withClock(async (page) => {
    await toPick(page, 'slow');
    await press(page, 'Ask my Jira');
    await expect(page.locator('[data-which="swap"]')).toContainText('Asking your Jira');
  }, 11_000),
  'prove-not-finished': withClock(async (page) => {
    await toPick(page, 'not-finished');
    await press(page, 'Ask my Jira');
    await expect(page.locator('[data-which="new"]')).toContainText('Asking your Jira');
  }, 31_000),
  'prove-allow-access': async (page) => {
    await toPick(page, 'allow-access-in-proof');
    await press(page, 'Ask my Jira');
    await expect(page.locator('h1')).toContainText('Press Allow access.');
  },
  'verdict-same': async (page) => {
    await toVerdict(page, 'film');
    await expect(page.locator('[data-which="old"] .sent')).toHaveText('Jira sent: stops 30 January 2027');
  },
  'verdict-no-day-sent': async (page) => {
    await toVerdict(page, 'no-day-sent');
    await expect(page.locator('.sent')).toHaveCount(0);
  },
  'verdict-same-details': async (page) => {
    await toVerdict(page, 'film');
    await press(page, 'Details');
  },
  'verdict-hidden-item': async (page) => {
    await toVerdict(page, 'film');
    await press(page, 'Test it: hide one item');
    await expect(page.locator('.verdict')).toContainText('Caught.');
  },
  'verdict-tests-used-up': async (page) => {
    await toVerdict(page, 'tests-used-up');
    await press(page, 'Test it: hide one item');
    // The backend's own sentence stands where the button was, and the result with its main action is as it was.
    await expect(page.locator('.acts .cost')).toHaveText('This check has shown its test 3 times. Run a new check to see it again.');
    await expect(page.getByRole('button', { name: 'Test it: hide one item' })).toHaveCount(0);
    await expect(page.locator('.verdict .mark')).toHaveText('Same answer');
    await expect(page.locator('.act-main')).toHaveText('See the change');
  },
  'pick-limit-reached': async (page) => {
    await toPick(page, 'limit-reached');
    await press(page, 'Ask my Jira');
    await expect(page.locator('h1')).toHaveText("You have used this hour's checks. Try again in 12 minutes.");
    await expect(page.locator('.act-main')).toHaveText('Try again');
  },
  'verdict-lower-count': async (page) => {
    await toVerdict(page, 'film');
    await press(page, 'Test it: hide one item');
    await press(page, 'Test it: lower the count');
    await expect(page.locator('.verdict')).toContainText('We played the count back one lower.');
  },
  'broken-choices-details': async (page) => {
    await open(page, 'film');
    await sample(page);
    await press(page, 'Details');
    await expect(page.locator('.more')).toContainText('Can it catch a bad repair?');
  },
  'broken-lost-row': async (page) => {
    await open(page, 'film');
    await sample(page);
    await press(page, 'Details');
    await press(page, 'Lose one row');
    await expect(page.locator('.verdict .mark')).toHaveText('Different answer');
    await expect(page.locator('.where')).toHaveText('First item: DEMO-1 is missing');
    await expect(page.getByRole('note')).toHaveText('We broke this repair on purpose.');
  },
  'broken-page-length': async (page) => {
    await open(page, 'film');
    await sample(page);
    await press(page, 'Details');
    await press(page, 'Show the page length as the total');
    await expect(page.locator('.verdict .mark')).toHaveText('Different answer');
    await expect(page.getByRole('note')).toHaveText('We broke this repair on purpose.');
  },
  'broken-other-board': async (page) => {
    await open(page, 'film');
    await sample(page);
    await press(page, 'Details');
    await press(page, 'Ask another board');
    await expect(page.locator('.verdict .mark')).toHaveText('Not proven');
    await expect(page.getByRole('note')).toHaveText('We broke this repair on purpose.');
  },
  'verdict-small-board': (page) => toVerdict(page, 'small-board'),
  'verdict-big-board': (page) => toVerdict(page, 'big-board'),
  'verdict-asks-as-app': (page) => toVerdict(page, 'asks-as-app'),
  'verdict-asks-as-app-hidden-item': async (page) => {
    await toVerdict(page, 'asks-as-app');
    await press(page, 'Test it: hide one item');
    await expect(page.locator('.verdict')).toContainText('Caught.');
  },
  'verdict-call-only': (page) => toVerdict(page, 'call-only'),
  'verdict-different': (page) => toVerdict(page, 'different'),
  'verdict-different-item': async (page) => {
    await toVerdict(page, 'different-item');
    await expect(page.locator('.where')).toHaveText('First item');
  },
  'verdict-different-item-details': async (page) => {
    await toVerdict(page, 'different-item');
    await press(page, 'Details');
    // The place as the engine names it, with both values word for word.
    await expect(page.locator('.more')).toContainText('keys[0] "DEMO-1", "DEMO-2"');
  },
  ...Object.fromEntries(REASONS.map((reason): [string, Reach] => [`not-proven-${reason}`, (page) => toVerdict(page, reason)])),
  'not-proven-board-not-open': (page) => toVerdict(page, 'no-access-to-board'),
  'not-proven-slow-down': (page) => toVerdict(page, 'slow-down'),
  'not-proven-signed-before': async (page) => {
    await toVerdict(page, 'signed-before');
    await expect(page.locator('.earlier')).toHaveText('Signed on 11 December 2026: same answer.');
  },
  'played-the-day-it-stops': async (page) => {
    await toVerdict(page, 'film');
    await press(page, 'Details');
    await press(page, 'Play the day it stops');
    await expect(page.getByRole('note')).toHaveText('Simulated. No live request.');
    await expect(page.locator('.verdict')).toContainText('On that day the old call answers 410.');
    await expect(page.locator('[data-which="old"] .word')).toHaveText('Off');
  },
  'change': (page) => toChange(page),
  'change-patch-saved': async (page) => {
    await toChange(page);
    await press(page, 'Get the patch');
  },
  'change-after-the-date': async (page) => {
    await toVerdict(page, 'old-call-gone');
    await press(page, 'See the change');
  },
  'receipt': (page) => toReceipt(page),
  'receipt-from-the-verdict': async (page) => {
    await toVerdict(page, 'film');
    await press(page, 'Show the receipt');
    await expect(page.locator('main[data-place="receipt"]')).toBeVisible();
    await expect(page.locator('.square')).toBeVisible();
    expect(await page.evaluate(() => window.pretendSaw.downloads)).toEqual([]);
  },
  'hand': (page) => toHand(page),
  'hand-no-space': async (page) => {
    await toHand(page, 'many-spaces', '&no-space');
    // The page was not opened from a space, so it takes the space of the board that was checked, in one quiet line.
    await expect(page.locator('.goes')).toHaveText('In Platform Tools. Change');
    await expect(page.getByRole('radio')).toHaveCount(0);
    await expect(page.getByRole('button', { name: 'Make a Jira work item' })).toBeEnabled();
  },
  'hand-space-list': async (page) => {
    await toHand(page, 'many-spaces', '&no-space');
    await press(page, 'Change');
    // The list opens with the search field in focus. No service desk comes first, and the board's space stays chosen.
    await expect(page.getByRole('searchbox', { name: 'Search for a space' })).toBeFocused();
    await expect(page.getByRole('radio')).toHaveCount(15);
    await expect(page.locator('.spaces .call').first()).toContainText('Design System');
    await expect(page.locator('.spaces .call').last()).toContainText('Customer Support');
    await expect(page.getByRole('radio', { name: 'Platform Tools PT' })).toBeChecked();
  },
  'hand-space-searched': async (page) => {
    await toHand(page, 'many-spaces', '&no-space');
    await press(page, 'Change');
    await page.getByRole('searchbox').fill('ti');
    await expect(page.getByRole('radio')).toHaveCount(2);
    // One press on a space picks it and closes the list.
    await page.getByRole('radio', { name: 'Finance Operations FO' }).click();
    await expect(page.locator('.goes')).toHaveText('In Finance Operations. Change');
    await press(page, 'Change');
    await page.getByRole('searchbox').fill('ti');
    await expect(page.getByRole('radio')).toHaveCount(2);
  },
  'hand-space-none-fits': async (page) => {
    await toHand(page, 'many-spaces', '&no-space');
    await press(page, 'Change');
    await page.getByRole('searchbox').fill('zzz');
    // A search that finds none says only that, and never that no space can take a work item.
    await expect(page.locator('.spaces')).toContainText('No space has that name.');
    await expect(page.locator('main')).not.toContainText('You can make work items in no space here.');
    // The space that was chosen before stays chosen, so the way on is still open.
    await expect(page.getByRole('button', { name: 'Make a Jira work item' })).toBeEnabled();
  },
  'hand-pull-asking': async (page) => {
    await toHand(page, 'pull-asking');
    // Two ways on, and the place of the third is kept while our backend has not answered.
    await expect(page.locator('.pick')).toHaveCount(2);
    await expect(page.locator('.pick-wait')).toHaveCount(1);
  },
  'hand-pull': async (page) => {
    await toHand(page, 'pull');
    await expect(page.locator('.pick')).toHaveCount(3);
    await expect(page.getByRole('button', { name: 'Open a pull request', exact: true })).toContainText('example/backlog-brief');
    // Every frame stands on one line and ends on one line, at each size where they stand side by side.
    for (const size of SIZES.filter(({ width }) => width > 768)) {
      await page.setViewportSize(size);
      const boxes = await page.locator('.pick-art').evaluateAll((arts) => arts.map((art) => { const { top, bottom } = art.getBoundingClientRect(); return `${top.toFixed(1)} ${bottom.toFixed(1)}`; }));
      expect(new Set(boxes).size, `${size.name}: ${boxes.join(' | ')}`).toBe(1);
    }
    await page.setViewportSize(SIZES[0]);
  },
  'hand-pull-review': async (page) => {
    await toHand(page, 'pull');
    await press(page, 'Open a pull request');
    await expect(page.locator('main')).toHaveAttribute('data-place', 'hand:pull');
    await expect(page.locator('.pull-text .draft')).toContainText('A person must review the change before merging.');
    await expect(page.getByRole('button', { name: 'Approve', exact: true })).toBeVisible();
  },
  'hand-pull-opened': async (page) => {
    await toHand(page, 'pull');
    await press(page, 'Open a pull request');
    await press(page, 'Approve');
    await expect(page.locator('h1')).toHaveText('Pull request');
    await expect(page.locator('.answer')).toContainText('A person reviews it. We never merge.');
    await press(page, '#12');
    expect(await page.evaluate(() => window.pretendSaw.opened)).toEqual(['https://github.com/example/backlog-brief/pull/12']);
  },
  'hand-pull-already-open': async (page) => {
    await toHand(page, 'pull-open');
    await expect(page.locator('.pick')).toHaveCount(3);
    await press(page, 'See the pull request');
    expect(await page.evaluate(() => window.pretendSaw.opened)).toEqual(['https://github.com/example/backlog-brief/pull/12']);
    await expect(page.locator('main')).toHaveAttribute('data-place', 'hand:start');
  },
  'hand-pull-mine-open': async (page) => {
    // The same person opened it from an earlier check: its number is there, and a press goes to it.
    await toHand(page, 'pull-mine-open');
    await expect(page.locator('.pick')).toHaveCount(3);
    await expect(page.locator('.pick').last()).toContainText('#12');
    await expect(page.locator('.pick').last()).toContainText('open');
    await expect(page.locator('.pick-no')).toHaveCount(0);
    await press(page, 'See the pull request');
    expect(await page.evaluate(() => window.pretendSaw.opened)).toEqual(['https://github.com/example/backlog-brief/pull/12']);
  },
  'hand-pull-other-open': async (page) => {
    await toHand(page, 'pull-other-open');
    await expect(page.locator('.pick-no')).toHaveText('This site already has an open pull request for this patch. Your patch file is ready.');
  },
  'hand-pull-refused': async (page) => {
    await toHand(page, 'pull-refused');
    await expect(page.locator('.pick')).toHaveCount(2);
    await expect(page.locator('.pick-no')).toHaveText('Scan a GitHub branch or open the sample first.');
  },
  'hand-from-agent': async (page) => {
    await toHand(page, 'work-from-agent');
    await expect(page.locator('.waits')).toContainText('From your agent. Not approved.');
  },
  'hand-from-agent-reviewed': async (page) => {
    await toHand(page, 'work-from-agent');
    await press(page, 'Review');
    await expect(page.locator('.preview[data-by="agent"]')).toContainText('Proposed through Before It Breaks MCP');
    await expect(page.getByRole('button', { name: 'Approve' })).toBeVisible();
  },
  'hand-made-but-different': async (page) => {
    await toHand(page, 'work-differs');
    await press(page, 'Make a Jira work item');
    await press(page, 'Approve');
    await expect(page.locator('.outcome')).toHaveAttribute('data-tone', 'look');
    await expect(page.locator('.outcome')).toContainText('Saved but different: title, due date.');
  },
  'hand-made-not-checked': async (page) => {
    await toHand(page, 'work-not-checked');
    await press(page, 'Make a Jira work item');
    await press(page, 'Approve');
    await expect(page.locator('.outcome')).toContainText('Could not check. Look in Jira before you try again.');
  },
  'hand-proposed': async (page) => {
    await toHand(page);
    await press(page, 'Make a Jira work item');
    await expect(page.getByRole('button', { name: 'Approve' })).toBeVisible();
    // The item is drawn as the document that goes to Jira: four answers, three steps, and two parts that are closed.
    await expect(page.locator('.item-numbers > div')).toHaveCount(4);
    await expect(page.locator('.item-steps li')).toHaveCount(3);
    await expect(page.locator('.item-fold')).toHaveCount(2);
    await expect(page.locator('.item-fold[open]')).toHaveCount(0);
    await expect(page.getByText('We did not run a type check.')).toBeHidden();
    for (const size of SIZES) {
      await page.setViewportSize(size);
      // The receipt stays one line at every size, and each answer is set large.
      const receipt = await page.locator('.item p[data-ends="address"] .item-card bdi').evaluate((address) => address.getBoundingClientRect().height / Number.parseFloat(getComputedStyle(address).lineHeight));
      expect(Math.round(receipt), `lines of the receipt at ${size.name}`).toBe(1);
      const sizes = await page.locator('.item-numbers .num').evaluateAll((all) => all.map((one) => Number.parseFloat(getComputedStyle(one).fontSize)));
      expect(sizes.every((px) => px >= 32), `the answers at ${size.name}`).toBe(true);
    }
    await page.setViewportSize(SIZES[0]);
  },
  'hand-proposed-opened': async (page) => {
    await toHand(page);
    await press(page, 'Make a Jira work item');
    // One press opens a folded part, by pointer or by keyboard, and then every word of it is there to read.
    await page.getByText('What we did not check').click();
    await expect(page.getByText('We did not run a type check.')).toBeVisible();
    await page.locator('.item-fold summary').first().focus();
    await page.keyboard.press('Enter');
    await expect(page.locator('.item-fold[open]')).toHaveCount(2);
    await page.getByRole('button', { name: 'Atlassian changelog' }).click();
    expect(await page.evaluate(() => window.pretendSaw.opened)).toEqual(['https://developer.atlassian.com/changelog/#CHANGE-3193']);
    await page.locator('h1').focus();
    await page.locator('.item-fold').last().evaluate((fold) => fold.scrollIntoView({ block: 'center' }));
  },
  'hand-proposed-odd-words': async (page) => {
    await toHand(page, 'work-odd-words');
    await press(page, 'Make a Jira work item');
    await expect(page.locator('.item-title')).toContainText('<b>src</b>/[click|https://outside.invalid] <a href="javascript:alert(1)">x</a>.ts:21');
    await expect(page.locator('.item b, .item a, .item script')).toHaveCount(0);
  },
  'hand-proposed-plain-text': async (page) => {
    await toHand(page, 'work-no-form');
    await press(page, 'Make a Jira work item');
    await expect(page.locator('.preview[data-form="false"] .draft')).toContainText('Ship this to each version your customers still use.');
  },
  'hand-made': async (page) => {
    await toHand(page);
    await press(page, 'Make a Jira work item');
    await press(page, 'Approve');
    await expect(page.locator('h1')).toHaveText('Made');
    await expect(page.locator('.answer')).toContainText('Close it after a new check.');
    // The key is the biggest thing on the screen, on one line, and the link to the item in Jira.
    const key = page.getByRole('button', { name: 'DEMO-4642', exact: true });
    for (const size of SIZES) {
      await page.setViewportSize(size);
      expect(await key.evaluate((button) => [Number.parseFloat(getComputedStyle(button).fontSize) >= 40, button.getClientRects().length]), size.name).toEqual([true, 1]);
    }
    await page.setViewportSize(SIZES[0]);
    await press(page, 'DEMO-4642');
    expect(await page.evaluate(() => window.pretendSaw.opened)).toEqual(['/browse/DEMO-4642']);
  },
  'hand-rejected': async (page) => {
    await toHand(page);
    await press(page, 'Make a Jira work item');
    await press(page, 'Cancel');
    await expect(page.locator('.answer')).toContainText('Cancelled. Nothing was made.');
  },
  'hand-work-refused': async (page) => {
    await toHand(page, 'work-refused');
    await press(page, 'Make a Jira work item');
    await press(page, 'Approve');
    await expect(page.locator('.answer')).toContainText('already approved');
  },
  'hand-refused-repair': async (page) => {
    await toPick(page, 'refused-X11');
    await press(page, 'Make a work item');
    await expect(page.locator('main[data-place^="hand"]')).toBeVisible();
  },
};

test.describe('every state, at every size', () => {
  for (const [name, reach] of Object.entries(STATES)) {
    test(name, async ({ page }) => {
      const problems: string[] = [];
      page.on('console', (message) => message.type() === 'error' && problems.push(message.text()));
      page.on('pageerror', (error) => problems.push(String(error)));
      await reach(page);
      // The limit is for the screen as it opens. Details are behind one press, and a still with them open says so in its name.
      const words = name.endsWith('-details') ? [] : await ourWords(page);
      expect(words.length, `${name} has ${words.length} of our words: ${words.join(' ')}`).toBeLessThanOrEqual(40);
      await expect(page.locator('h1')).toHaveCount(1);
      expect(await page.locator('.act-main').count(), 'main actions').toBeLessThanOrEqual(1);
      await shoot(page, name);
      expect(problems).toEqual([]);
    });
  }

  test('there is a still for each of the 15 reasons, 12 refusals and both other verdicts', () => {
    const names = Object.keys(STATES);
    expect(names.filter((name) => name.startsWith('not-proven-') || name === 'prove-not-finished').length).toBeGreaterThanOrEqual(15);
    expect(names.filter((name) => name.startsWith('refused-'))).toHaveLength(12);
    expect(names).toEqual(expect.arrayContaining(['verdict-same', 'verdict-different', 'verdict-call-only', 'verdict-asks-as-app']));
  });
});
