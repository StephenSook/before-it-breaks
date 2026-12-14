import { expect, it } from 'vitest';
import { mockDoor } from './index.ts';

// 2026-12-13 live-results.jsonl: the successful Agile/Software GETs (including
// retries), COUNTCHECK pairs and PAIR workflow reads. Only response shapes,
// totals and public headers were recorded. IDs and item text here are local.
const json = { 'content-type': 'application/json;charset=UTF-8' };
const agile = {
  ...json,
  deprecation: '@1777593600',
  sunset: 'Sat, 30 Jan 2027 00:00:00 GMT',
  link: '<https://developer.atlassian.com/changelog/#CHANGE-3193>; rel="deprecation"; type="text/html"',
};
const workflow = {
  ...json,
  deprecation: '@1780358400',
  sunset: 'Tue, 2 Jun 2026 00:00:00 GMT',
  link: '<https://developer.atlassian.com/cloud/jira/platform/changelog/#CHANGE-2569>; rel="deprecation"',
};

const get = (path: string) => ({ method: 'GET', path, as: 'user' as const });
const issue = {
  id: expect.any(String), key: expect.any(String), self: expect.any(String), expand: expect.any(String),
  fields: { status: expect.objectContaining({ name: expect.any(String) }) },
};

it.each([
  ['board/1/issue', 31153],
  ['board/1/backlog', 4641],
  ['board/1/epic/2/issue', 3784],
  ['board/1/epic/none/issue', 1086],
  ['board/1/sprint/2/issue', 0],
  ['epic/2/issue', 3784],
  ['epic/none/issue', 18134],
  ['sprint/2/issue', 0],
] as const)('matches both recorded pages for %s', async (route, items) => {
  const door = mockDoor({ items });
  const suffix = '/1.0/' + route + '?maxResults=1&fields=status';
  const old = await door(get('/rest/agile' + suffix));
  const next = await door(get('/rest/software' + suffix));
  expect(old.status).toBe(200);
  expect(next.status).toBe(200);
  expect(old.headers).toEqual(agile);
  expect(next.headers).toEqual(json);
  const page = items ? { expand: expect.any(String), issues: [issue] } : { issues: [] };
  expect(JSON.parse(old.body)).toEqual({ ...page, startAt: 0, maxResults: 1, total: items });
  expect(JSON.parse(next.body)).toEqual(items
    ? { ...page, isLast: false, nextPageToken: expect.any(String) }
    : { ...page, isLast: true });
});

it.each([['backlog', 4641], ['issue', 31153], ['backlog', 0]] as const)(
  'matches the recorded %s approximate count of %i', async (resource, items) => {
    const door = mockDoor({ items });
    const reply = await door(get('/rest/software/1.0/board/1/' + resource + '/approximate-count'));
    expect(reply.headers).toEqual(json);
    expect(reply.status).toBe(200);
    expect(JSON.parse(reply.body)).toEqual({ count: items });
  },
);

it.each([
  ['workflow', 'orderBy=name', 103, 0],
  ['workflow', 'isActive=true', 75, 0],
  ['workflows', 'orderBy=name', 108, 5],
  ['workflows', 'scope=GLOBAL', 103, 7],
  ['workflows', 'scope=PROJECT', 5, 5],
  ['workflows', 'isActive=true', 80, 5],
  ['workflows', 'isActive=true&scope=GLOBAL', 75, 4],
] as const)('matches %s/search with %s', async (route, filter, total, statusCount) => {
  const door = mockDoor({ dataset: 'workflows' });
  const reply = await door(get('/rest/api/3/' + route + '/search?maxResults=1&' + filter));
  const old = route === 'workflow';
  expect(reply.status).toBe(200);
  expect(reply.headers).toEqual(old ? workflow : json);
  const page = JSON.parse(reply.body);
  if (!old) expect(page.statuses).toHaveLength(statusCount);
  expect(page).toEqual({
    self: expect.any(String), nextPage: expect.any(String),
    startAt: 0, maxResults: 1, isLast: false, total,
    ...(old ? {} : { statuses: expect.any(Array) }),
    values: [expect.objectContaining(old
      ? { id: { name: expect.any(String), entityId: expect.any(String) } }
      : { id: expect.any(String), name: expect.any(String), scope: expect.any(Object) })],
  });
});

// workflow-pair.json recorded the first 50 in the same order. Compare all
// three pages as well, so a second page that repeats the first cannot pass.
it('moves id.name to name and restores the old list with scope=GLOBAL', async () => {
  const door = mockDoor({ dataset: 'workflows' });
  async function names(path: string) {
    const result: string[] = [];
    for (const startAt of [0, 50, 100]) {
      const page = JSON.parse((await door(get(path + '&startAt=' + startAt))).body);
      expect(page.startAt).toBe(startAt);
      expect(page.maxResults).toBe(50);
      expect(page.isLast).toBe(startAt === 100);
      expect('nextPage' in page).toBe(!page.isLast);
      for (const row of page.values) result.push(row.name ?? row.id.name);
    }
    expect(new Set(result).size).toBe(result.length);
    return result;
  }
  const old = await names('/rest/api/3/workflow/search?orderBy=name');
  const next = '/rest/api/3/workflows/search?orderBy=name';
  expect(old).toHaveLength(103);
  expect(await names(next)).toHaveLength(108);
  expect(await names(next + '&scope=GLOBAL')).toEqual(old);
});

// The GET /search recording was a 410. The successful search tests use
// SearchResults, SearchAndReconcileResults and JQLCountResultsBean from the
// saved Jira platform v3 spec, plus the documented field defaults.
it('replays the recorded search removal and keeps its replacement available', async () => {
  const path = '/rest/api/3/search';
  const door = mockDoor({ dataset: 'search-mixed', mode: 'gone' });
  const reply = await door(get(path));
  expect(reply.status).toBe(410);
  expect(reply.headers).toEqual(json);
  expect(JSON.parse(reply.body)).toEqual({
    errorMessages: ['The requested API has been removed. Please migrate to the /rest/api/3/search/jql API. ' +
      'A full migration guideline is available at https://developer.atlassian.com/changelog/#CHANGE-2046'],
    errors: {},
  });
  expect((await door(get(path + '/jql?jql=project=DEMO'))).status).toBe(200);
  expect((await mockDoor({ dataset: 'search-mixed' })(get(path))).status).toBe(200);
});

it.each(['GET', 'POST'])('models the field defaults and paging change for %s search', async (method) => {
  const door = mockDoor({ dataset: 'search-mixed' });
  async function search(suffix: string, options: Record<string, string | number | string[]> = {}) {
    const path = '/rest/api/3/search' + suffix;
    const params = { jql: 'project = DEMO', maxResults: 1, ...options };
    const query = new URLSearchParams();
    for (const [key, value] of Object.entries(params)) query.set(key, String(value));
    const reply = await door(method === 'GET' ? get(path + '?' + query) :
      { method, path, as: 'app', body: JSON.stringify(params) });
    expect(reply.status).toBe(200);
    expect(reply.headers).toEqual(json);
    return JSON.parse(reply.body);
  }
  const old = await search('');
  expect(old).toEqual({
    expand: expect.any(String), startAt: 0, maxResults: 1, total: expect.any(Number),
    issues: [expect.objectContaining({ key: expect.any(String), fields: expect.any(Object) })],
  });
  const next = await search('/jql');
  expect(next).toEqual({ issues: [{ id: old.issues[0].id }], isLast: false, nextPageToken: expect.any(String) });
  expect((await search('/jql', { fields: ['*navigable'] })).issues).toEqual(old.issues);
  const second = await search('/jql', { nextPageToken: next.nextPageToken, fields: ['summary', 'status'] });
  expect(second.issues).toEqual((await search('', { startAt: 1, fields: ['summary', 'status'] })).issues);
  expect(Object.keys(second.issues[0].fields).sort()).toEqual(['status', 'summary']);
  expect(second.issues[0].id).not.toBe(next.issues[0].id);
  const count = await door({
    method: 'POST', path: '/rest/api/3/search/approximate-count', as: 'user',
    body: JSON.stringify({ jql: 'project = DEMO' }),
  });
  expect(count.headers).toEqual(json);
  expect(count.status).toBe(200);
  expect(JSON.parse(count.body)).toEqual({ count: old.total });
});
