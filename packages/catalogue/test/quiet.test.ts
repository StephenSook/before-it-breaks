import { expect, it } from 'vitest';
import { catalogue, quietChanges } from '../src/index.ts';

it('keeps the announcements separate from calls and only warns once per change', () => {
  const warnings = quietChanges([
    'status WAS Open', 'assignee was in (currentUser())', 'priority CHANGED AFTER -2w',
    'issue in updatedBy ("reader")', 'worklogDate >= -1w AND status WAS NOT Done',
    'issue in linkedIssues("B-1")', 'workItemLinkType = blocks', 'workItemLink["blocks"] = A-1',
    'issueLink IS NOT EMPTY', 'worklogAuthor = currentUser()', 'worklogComment ~ "test"',
    'workItem IN linkedWorkItems("B-1")', '"worklogDate" >= -2w',
  ]);
  expect(warnings.map(w => w.id)).toEqual(['CHANGE-3652', 'CHANGE-3657']);
  expect(warnings[0]?.matches).toEqual([0, 1, 2, 3, 4]);
  expect(warnings[1]?.matches).toEqual([4, 5, 6, 7, 8, 9, 10, 11, 12]);
  expect(warnings[0]?.say).toBe('From 11 January 2027 this search looks back one year by default. An admin can set up to three.');
  expect(warnings[1]?.words).toContain('Any links beyond these limits are excluded from JQL results.');
  expect(warnings[1]?.words).toContain('Only the latest 1,000 worklogs per work item remain searchable via JQL.');
  for (const change of catalogue.quiet) {
    expect(change.kind).toBe('quiet change');
    expect(change.starts).toBe('2027-01-11');
    expect(change.url).toBe('https://developer.atlassian.com/changelog/#' + change.id);
    expect(change).not.toHaveProperty('replacement');
    expect(change).not.toHaveProperty('verdict');
  }
});

it('ignores quoted search text, longer names and current values', () => {
  expect(quietChanges([])).toEqual([]);
  expect(quietChanges([
    'project = ABC AND status = Open', 'summary ~ "WAS IN worklogAuthor" AND description ~ \'changed\'',
    'summary ~ "this \\"was\\" updatedBy()"', 'labels in (changedTest, wasabi)',
    'updatedBy = test', 'summary ~ "linkedIssues()"', 'labels = "worklogDate"', 'status = Changed',
    'project = WAS', 'created >= -1w ORDER BY updated DESC',
  ])).toEqual([]);
});
