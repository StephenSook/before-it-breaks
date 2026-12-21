import { describe, expect, it } from 'vitest';
import { catalogue, lookup } from '../src/index.ts';

// Sources: spec-fetch-log.json, changelog-all.json and live-results.jsonl from 13 December.
const docs = 'https://developer.atlassian.com';
const boardNotice = docs + '/changelog/#CHANGE-3193';
const workflowNotice = docs + '/cloud/jira/platform/changelog/#CHANGE-2569';
const feedReadAt = '2026-12-13T22:25:05+00:00';
const platformSpec = {
  source: 'spec',
  url: docs + '/cloud/jira/platform/swagger-v3.v3.json',
  readAt: '2026-12-13T21:56:50+00:00',
};
const agile = '/rest/agile/1.0';
const boardCount = 'GET /rest/software/1.0/board/{boardId}/issue/approximate-count';
const searchCount = 'POST /rest/api/3/search/approximate-count';
const boardCalls = [
  ['board/{boardId}/issue', boardCount, '22:27:10'],
  ['board/{boardId}/backlog', 'GET /rest/software/1.0/board/{boardId}/backlog/approximate-count', '22:27:27'],
  ['board/{boardId}/epic/{epicId}/issue', boardCount + '?jql=parent = {epicId}', '22:45:58'],
  ['board/{boardId}/epic/none/issue', undefined, '22:46:03'],
  ['board/{boardId}/sprint/{sprintId}/issue', boardCount + '?jql=sprint = {sprintId}', '22:39:37'],
  ['epic/{epicIdOrKey}/issue', searchCount + ' (jql: parent = {epicIdOrKey})', '22:41:52'],
  ['epic/none/issue', undefined, '22:41:56'],
  ['sprint/{sprintId}/issue', searchCount + ' (jql: sprint = {sprintId})', '22:42:13'],
] as const;

describe('retiring calls', () => {
  it('keeps a separate entry for every method and path in the snapshot', () => {
    expect(catalogue.builtAt).toBe('2026-12-13');
    expect(new Set(catalogue.entries.map(e => e.id)).size).toBe(catalogue.entries.length);
    expect(catalogue.entries.length).toBeGreaterThan(boardCalls.length + 3);
    for (const entry of catalogue.entries) {
      expect(entry.id).toBe(entry.method + ' ' + entry.path);
      expect(lookup(entry.method, entry.path)).toEqual(entry);
    }
  });

  it.each(boardCalls)('uses the January deadline and the right count for %s', (suffix, countCall, at) => {
    const path = agile + '/' + suffix;
    const call = lookup('GET', path);
    expect(call).toMatchObject({
      family: 'board-issues',
      path,
      replacement: { method: 'GET', path: '/rest/software/1.0/' + suffix },
      lost: ['total', 'startAt'],
      status: 'retiring',
      datesDisagree: true,
      planFor: '2027-01-30',
    });
    if (countCall === undefined) expect(call).not.toHaveProperty('countCall');
    else expect(call?.countCall).toBe(countCall);
    expect(call?.dates).toEqual([
      {
        source: 'changelog', date: '2026-11-01', words: 'these endpoints will be removed after November 1, 2026',
        url: boardNotice, readAt: feedReadAt,
      },
      {
        source: 'spec', date: '2027-01-30', words: 'stops working from 30 January 2027',
        url: docs + '/cloud/jira/software/swagger.v3.json', readAt: '2026-12-13T21:56:58+00:00',
      },
      {
        source: 'header', date: '2027-01-30', words: 'Sat, 30 Jan 2027 00:00:00 GMT',
        url: boardNotice, readAt: '2026-12-13T' + at + '+00:00',
      },
    ]);
  });

  it.each(['GET', 'POST'])('keeps the %s search method when changing paths', (method) => {
    const call = lookup(method, '/rest/api/3/search?jql=project%3DABC');
    expect(call).toMatchObject({
      method,
      family: 'search',
      replacement: { method, path: '/rest/api/3/search/jql' },
      status: 'gone',
      lost: ['total', 'startAt', 'default-fields'],
      countCall: searchCount,
      datesDisagree: false,
      planFor: '2025-05-01',
    });
    expect(call?.dates).toEqual([
      {
        source: 'changelog', date: '2025-05-01', words: 'these endpoints will be removed after 2025-05-01',
        url: docs + '/changelog/#CHANGE-2046', readAt: feedReadAt,
      },
      { ...platformSpec, date: '2025-05-01', words: 'Endpoint is currently being removed' },
    ]);
  });

  it('uses the workflow Sunset header even though it differs from both published dates', () => {
    const call = lookup('GET', '/rest/api/3/workflow/search');
    expect(call).toMatchObject({
      family: 'workflow-search',
      replacement: { method: 'GET', path: '/rest/api/3/workflows/search' },
      status: 'overdue',
      lost: ['scope'],
      datesDisagree: false,
      planFor: '2026-06-02',
    });
    expect(call?.countCall).toBeUndefined();
    expect(call?.dates).toEqual([
      {
        source: 'changelog', date: '2026-06-01', words: 'Removal date: 2026-06-01',
        url: workflowNotice, readAt: feedReadAt,
      },
      { ...platformSpec, date: '2026-06-01', words: 'This will be removed on June 1, 2026' },
      {
        source: 'header', date: '2026-06-02', words: 'Tue, 2 Jun 2026 00:00:00 GMT',
        url: workflowNotice, readAt: '2026-12-13T22:22:28+00:00',
      },
    ]);
  });
});

describe('lookup', () => {
  it('keeps numeric and dynamic content IDs and literal Jira keys', () => {
    const content = '/wiki/rest/api/content/';
    expect(lookup('GET', content + '123')?.path).toBe(content + '{id}');
    expect(lookup('GET', content + '${id}/child/page')?.path).toBe(content + '{id}/child/{type}');
    expect(lookup('GET', '/rest/api/3/fieldconfiguration/PROJ-1/fields')?.path).toBe('/rest/api/3/fieldconfiguration/{id}/fields');
  });

  it.each([
    ['board/12/backlog?x=1', 'board/{boardId}/backlog'],
    ['board/12/issue', 'board/{boardId}/issue'],
    ['board/12/epic/34/issue', 'board/{boardId}/epic/{epicId}/issue'],
    ['board/12/epic/none/issue', 'board/{boardId}/epic/none/issue'],
    ['board/12/sprint/34/issue', 'board/{boardId}/sprint/{sprintId}/issue'],
    ['epic/34/issue', 'epic/{epicIdOrKey}/issue'],
    ['epic/ABC-34/issue', 'epic/{epicIdOrKey}/issue'],
    ['epic/none/issue', 'epic/none/issue'],
    ['sprint/12/issue', 'sprint/{sprintId}/issue'],
    ['board/${ctx.boardId}/backlog?maxResults=${n}', 'board/{boardId}/backlog'],
    ['board/${board?.id}/issue?x=1', 'board/{boardId}/issue'],
    ['board/${id}/sprint/${sprints[0].id}/issue', 'board/{boardId}/sprint/{sprintId}/issue'],
    ['epic/${...}/issue', 'epic/{epicIdOrKey}/issue'],
  ])('matches %s', (path, expected) => {
    expect(lookup('GET', agile + '/' + path)?.path).toBe(agile + '/' + expected);
  });

  it.each([
    ['POST', agile + '/board/12/backlog'],
    ['PUT', '/rest/api/3/search'],
    ['GET', '/wiki/rest/api/3/search'],
    ['GET', '/wiki/rest/api/content/search?cql=type=page'],
    ['GET', '/wiki/rest/api/content/abc'],
    ['GET', '/wiki/rest/api/content/12a/child/comment'],
    ['GET', '/wiki/api/v2/pages/abc/children'],
    ['GET', 'https://example.org/rest/api/3/search'],
    ['GET', '/rest/api/3/search/jql'],
    ['GET', '/rest/api/3/searching'],
    ['GET', '/rest/api/3/workflows/search'],
    ['GET', '/rest/software/1.0/board/12/backlog'],
    ['GET', agile + '/board/12/backlog/extra?x=1'],
    ['GET', agile + '/board/12/backlog-more'],
    ['GET', agile + '/board//backlog'],
    ['GET', agile + '/board/${id}xyz/backlog'],
    ['GET', agile + '/board/${id/extra}/backlog'],
    ['GET', agile + '/board/${}/backlog'],
    ['GET', agile + '/sprint/none/issue'],
    ['GET', agile + '/epic/../issue'],
  ])('rejects %s %s', (method, path) => {
    expect(lookup(method, path)).toBeNull();
  });
});
