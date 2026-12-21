import { expect, it } from 'vitest';
import type { Entry } from '@bib/contracts';
import { catalogue } from '../../packages/catalogue/src/index.ts';
import { hasPassed } from '../../ui/src/schedule.ts';
import { itemDocument, previewText } from '../src/deliver/document.ts';

const entry: Entry = {
  id: 'call', method: 'GET', path: '/backlog', dates: [], datesDisagree: false, planFor: null, lost: [], status: 'unknown',
};
const sample = { file: 'file.js', line: 1, entry, addsPermission: false, panel: true,
  binding: { revision: { kind: 'snapshot' as const, name: 'sample' } } };
const show = (input: Parameters<typeof itemDocument>[0]) =>
  previewText({ ...itemDocument(input, 0), destination: 'Test', warning: null });

it.each(['content/{id}', 'space/{spaceKey}', 'content'])('dates the overdue %s read from today', route => {
  const recorded = catalogue.entries.find(e => e.id === 'GET /wiki/rest/api/' + route)!;
  const form = itemDocument({ ...sample, entry: recorded }, Date.parse('2026-12-21T23:59:59Z'));
  const preview = previewText({ ...form, destination: 'Test', warning: null });
  expect.soft(form.due).toBe('2026-12-21');
  expect(form.title).toContain('Replace a Confluence call');
  expect(preview).not.toMatch(/stops on|Atlassian stops/);
  expect(preview).toContain("Atlassian's removal date has passed");
  expect(preview).toContain('31 March 2025');
  expect(preview).toContain('still answered when we recorded it on our test site');
});

it.each([
  ['2027-01-22T23:59:59Z', '2027-01-23', false],
  ['2027-01-23T00:00:00Z', '2027-01-23', false],
  ['2027-01-29T23:59:59Z', '2027-01-29', false],
  ['2027-01-30T00:00:00Z', '2027-01-30', true],
  ['2027-01-31T00:00:00Z', '2027-01-31', true],
] as const)('keeps Jira work due today or later and matches the page at %s', (instant, due, passed) => {
  const backlog = catalogue.entries.find(e => e.id === 'GET /rest/agile/1.0/board/{boardId}/backlog')!;
  const now = Date.parse(instant);
  const form = itemDocument({ ...sample, entry: backlog }, now);
  expect(form.due).toBe(due);
  expect(hasPassed(backlog.planFor, now)).toBe(passed);
  expect(form.title.includes('Jira call past its removal date')).toBe(passed);
  expect(JSON.stringify(form.description).includes('removal date has passed')).toBe(passed);
});

it('does not claim a recording for other overdue calls', () => {
  const other = { ...entry, path: '/wiki/rest/api/content/{id}/version', planFor: '2025-03-31' };
  const form = itemDocument({ ...sample, entry: other }, Date.parse('2026-12-22T00:00:00Z'));
  expect(form.due).toBe('2026-12-22');
  expect(JSON.stringify(form)).not.toMatch(/still answered|stops on/);
});

it('keeps the location when there is no day, shortening only the title of a long path', () => {
  const undated = itemDocument(sample, 0);
  expect(undated.title).toBe('Replace a Jira call that Atlassian is retiring (file.js:1)');
  expect(undated.due).toBeUndefined();
  const file = 'src/'.repeat(90) + 'main.js';
  const long = itemDocument({ ...sample, file }, 0);
  expect(long.title.length).toBeLessThanOrEqual(255);
  expect(long.title.endsWith('/main.js:1)')).toBe(true);
  expect(JSON.stringify(long.description)).toContain(file + ':1');
  expect(() => itemDocument({ ...sample, file: 'x'.repeat(32_767) }, 0)).toThrow('too long for Jira');
});

it.each(['DIFFERENT', 'NOT PROVEN'] as const)('gives the next check for %s without claiming a fix', result => {
  const summary = { result, word: result, at: 0, scope: 'code' as const, receipt: null, cautions: [] };
  const preview = show({ ...sample, check: { summary, approximate: false, row: ['4,641', 'no total', 'read failed', 'not counted'] } });
  expect(preview).toContain(result === 'DIFFERENT' ? 'gives a different answer' : 'could not confirm');
  expect(preview).toContain('4,641 | no total | read failed | not counted');
  expect(preview).toContain('Wait for matching answers');
  expect(preview).not.toMatch(/Ship it|apply the patch|gives the same answer/);
});

it('keeps a call-only result separate from a check of the code', () => {
  const preview = show({ ...sample, check: {
    summary: { result: 'SAME', word: 'SAME ANSWER', scope: 'call', at: 0, receipt: null, cautions: ['asked-as-you-not-as-the-app'] },
    row: ['no total', 'no total', 'no total', 'not counted'], approximate: false,
  } });
  expect(preview).toContain('The new call gives the same answer');
  expect(preview).toContain('Your code was not run.');
  expect(preview).toContain('Asked as the app: NOT PROVEN');
  expect(preview).toContain('Test your code');
  expect(preview).not.toContain('The repaired code');
});

it('keeps repository text and agent facts inert in all document nodes', () => {
  const name = '@someone [click|https://outside.invalid] <strong>word</strong>';
  const binding = { ...sample.binding, agent: { proposedBy: name, read: name } };
  const result = itemDocument({ ...sample, binding, file: name, repository: 'https://outside.invalid' }, 0);
  const doc = JSON.stringify(result.description);
  expect(doc).toContain(name);
  expect(doc).not.toMatch(/"type":"(link|mention|inlineCard|strong)"/);
});
