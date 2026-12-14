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

const hit = (jql: string): string => quietChanges([jql]).map(w => w.id.slice(-4)).join('+');

it('finds a history search however it is written', () => {
  const history = [
    'status WAS NOT IN ("Open", "Done")', 'status was not in (Open)', 'status WAS NOT EMPTY', 'status WAS IN (Open, Done) BEFORE "2026-01-01"',
    'status CHANGED TO "Done" AFTER -1w', 'status changed from "In Progress" to "Done" by currentUser() during ("2026/01/01", "2026/02/01")',
    'priority CHANGED', 'assignee was currentUser()', 'assignee WAS IN membersOf("jira-users")', 'fixVersion was in releasedVersions()',
    'status\nWAS\n"In Progress"', 'project = A AND\r\n  status\twas "Open"', 'status WAS"Done"', "status was 'In Progress'",
    '"Story Points" was 5', '"Flagged" CHANGED', 'cf[10010] was 5', 'issue.property[plan].state was "x"',
    'issue in UPDATEDBY("reader")', 'key IN updatedBy (reader, "-7d")', 'workItem in updatedBy("a b", "2026/01/01")',
    'NOT status was Open', '(project = A) and (status was Open)', 'was was 5',
  ];
  for (const jql of history) expect([jql, hit(jql)]).toEqual([jql, '3652']);
});

it('does not take a word for a history search because of how it looks', () => {
  const clean = [
    // A field, a value, a label or a space can have these names.
    'was = 5', 'project = A AND was = 5', 'project = A and "was" = 5', 'project = A OR changed is EMPTY', 'NOT was in (1, 2)',
    'project = A ORDER BY was', 'project = A order by changed DESC, created', 'project = WAS and labels = changed', 'labels in (was, changed, updatedBy)',
    // Words inside quotes are text to search for, whatever they say.
    'summary ~ "status was Open"', 'comment ~ "it WAS NOT IN the plan"', 'comment ~ "status changed to done" AND project = A', "description ~ 'updatedBy(me)'",
    'summary ~ "a \\" was \\" b"', 'text ~ "line one\nstatus was Open"', 'comment ~ changed', 'comment ~ "updatedBy (x)"',
    // Longer names, and a function that only shares letters.
    'wasabi = 1', 'statusWas = Open', 'haschanged = 1', 'issue in myUpdatedBy("x")', 'updatedByMe = 1', 'updatedBy = reader', 'updated >= -1w',
    'status = Open', '', '   ',
  ];
  for (const jql of clean) expect([jql, hit(jql)]).toEqual([jql, '']);
});

it('finds searches over links and worklogs in the same ways', () => {
  const limits = [
    'issue in LINKEDISSUES("A-1", "blocks")', 'issue in linkedWorkItems ("A-1")', 'issue in issuesWithRemoteLinksByGlobalId("x")', 'workItem in workItemsWithRemoteLinksByGlobalId("x")',
    'issuelinktype = blocks', 'issueLinkType not in (blocks)', 'issueLink is not EMPTY', 'workItemLink != A-1', 'worklogdate >=\n-1w', 'worklogAuthor in (currentUser())',
    'worklogComment !~ "x"', '"issueLinkType" = blocks',
  ];
  for (const jql of limits) expect([jql, hit(jql)]).toEqual([jql, '3657']);
  for (const jql of ['summary ~ "issueLinkType = blocks"', 'labels = worklogAuthor', 'project = A ORDER BY worklogDate', 'myworklogDate = 1', 'issue in notLinkedIssues("A-1")', 'comment ~ "linkedIssues(A-1)"'])
    expect([jql, hit(jql)]).toEqual([jql, '']);
  // One query can be hit by both changes.
  expect(hit('status was Open AND issue in linkedIssues("A-1")')).toBe('3652+3657');
});
