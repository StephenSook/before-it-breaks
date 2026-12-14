import { expect, it, vi } from 'vitest';
import { madeUpModes, mockDoor, startMockJira, type MockOptions } from './index.ts';

const old = '/rest/agile/1.0/board/12/backlog';
const next = '/rest/software/1.0/board/12/backlog';
const count = next + '/approximate-count';
const search = '/rest/api/3/search';
const get = (path: string) => ({ method: 'GET', path, as: 'user' as const });
type Door = ReturnType<typeof mockDoor>;

async function read(door: Door, path: string) {
  const reply = await door(get(path));
  expect(reply.status).toBe(200);
  return JSON.parse(reply.body);
}

// A full page can have a token even at an exact multiple. Bound the walk
// independently so a looping token fails the test without hanging it.
async function walk(door: Door, path = next) {
  const ids: string[] = [];
  let token: string | undefined;
  for (let page = 1; page <= 200; page++) {
    const query = new URLSearchParams({ fields: 'id' });
    if (token) query.set('nextPageToken', token);
    const body = await read(door, path + '?' + query);
    for (const row of body.issues) ids.push(row.id);
    if (body.isLast) {
      expect(body).not.toHaveProperty('nextPageToken');
      return { ids, pages: page };
    }
    expect(body.nextPageToken).toEqual(expect.any(String));
    expect(body.nextPageToken).not.toBe(token);
    token = body.nextPageToken;
  }
  throw new Error('Too many pages');
}

it.each([0, 49, 50, 51, 100, 101, 250])('walks %i items in the same order both ways', async (items) => {
  const door = mockDoor({ items });
  const expected: string[] = [];
  for (let offset = 0; offset <= items; offset += 50) {
    const page = await read(door, old + '?fields=id&startAt=' + offset);
    expect(page).toMatchObject({ maxResults: 50, startAt: offset, total: items });
    for (const row of page.issues) expected.push(row.id);
  }
  expect(new Set(expected).size).toBe(items);
  expect(await walk(door)).toEqual({ ids: expected, pages: Math.floor(items / 50) + 1 });
  expect(await read(door, count)).toEqual({ count: items });
});

it('keeps the same first 50 and walks every backlog item once', async () => {
  const door = mockDoor({ dataset: 'backlog-4641' });
  const first = await read(door, old);
  expect(first.total).toBe(4641);
  expect(first.issues).toHaveLength(50);
  const swapped = await read(door, next);
  expect(swapped.issues).toEqual(first.issues);
  expect(swapped.expand).toBe(first.expand);
  expect(swapped).not.toHaveProperty('total');
  expect(await read(door, next + '?startAt=50')).toEqual(swapped);
  expect((await read(door, old + '?startAt=50')).issues).not.toEqual(first.issues);
  const { ids, pages } = await walk(door);
  expect(pages).toBe(93);
  expect(ids).toHaveLength(4641);
  expect(new Set(ids).size).toBe(4641);
  expect(await read(door, count)).toEqual({ count: 4641 });
});

it('uses a sprint query for the approximate count, with no sprint count route', async () => {
  const path = '/rest/software/1.0/sprint/5/issue';
  const door = mockDoor({ dataset: 'sprint-231', pageSize: 20 });
  expect((await read(door, path)).issues).toHaveLength(20);
  expect((await read(door, path + '?maxResults=10')).issues).toHaveLength(10);
  expect((await walk(door, path)).ids).toHaveLength(231);
  expect((await door(get(path + '/approximate-count'))).status).toBe(404);
  const reply = await door({ method: 'POST', path: search + '/approximate-count',
    as: 'user', body: JSON.stringify({ jql: 'sprint = 5' }) });
  expect(reply.status).toBe(200);
  expect(JSON.parse(reply.body)).toEqual({ count: 231 });
});

it('has both populated and empty fields, including parent and sprint', async () => {
  const door = mockDoor({ dataset: 'search-mixed' });
  const path = search + '/jql?jql=project=DEMO&fields=parent,sprint,description';
  const { issues } = await read(door, path);
  for (const field of ['parent', 'sprint', 'description']) {
    const values = issues.map((item: { fields: Record<string, unknown> }) => item.fields[field]);
    expect(values.some(Boolean)).toBe(true);
    expect(values.every(Boolean)).toBe(false);
  }
  expect(await read(door, path + '&startAt=50')).toEqual(await read(door, path));
  const empty = mockDoor({ dataset: 'empty' });
  expect(await read(empty, path)).toEqual({ issues: [], isLast: true });
  expect((await read(empty, '/rest/api/3/workflows/search')).values).toEqual([]);
});

it('handles a zero-size old page, invalid tokens and invalid new POST options', async () => {
  const door = mockDoor({ items: 51 });
  expect(await read(door, old + '?maxResults=0')).toMatchObject({ total: 51, issues: [] });
  for (const bad of ['', 'null', 'undefined', 'bad']) {
    expect((await door(get(next + '?nextPageToken=' + bad))).status).toBe(400);
  }
  expect((await walk(door)).ids).toHaveLength(51);
  const post = (body: string) => door({ method: 'POST', path: search + '/jql', as: 'app', body });
  for (const invalid of [{ startAt: 0 }, { expand: ['names'] }, { validateQuery: true }]) {
    expect((await post(JSON.stringify({ jql: 'project = DEMO', ...invalid }))).status).toBe(400);
  }
  expect((await post('{')).status).toBe(400);
  expect((await post('{"jql":"project = DEMO","expand":"names"}')).status).toBe(200);
});

it.each([['GET', '/jql'], ['POST', '/jql'], ['POST', '/approximate-count']] as const)(
  'requires a filter before ORDER BY on %s search%s', async (method, suffix) => {
    const door = mockDoor({ dataset: 'search-mixed' });
    const path = search + suffix;
    const ask = (jql: string) => door(method === 'GET'
      ? get(path + '?jql=' + encodeURIComponent(jql))
      : { method, path, as: 'user', body: JSON.stringify({ jql }) });
    expect((await ask('  ORDER BY created')).status).toBe(400);
    expect((await ask('project = DEMO ORDER BY created')).status).toBe(200);
    expect((await door(get(search + '?jql=order+by+created'))).status).toBe(200);
  },
);

it('refuses a missing restriction or a POST that changes a parameter type', async () => {
  const door = mockDoor({ items: 1 });
  expect((await door(get(search + '/jql'))).status).toBe(400);
  expect((await door(get(search + '/jql?jql=project=DEMO'))).status).toBe(200);
  for (const path of [search + '/jql', search + '/approximate-count']) {
    const post = (params: object) => door({ method: 'POST', path, as: 'user', body: JSON.stringify(params) });
    for (const invalid of [{}, { jql: null }, { jql: ['project = DEMO'] }]) {
      expect((await post(invalid)).status).toBe(400);
    }
    const jql = 'project = DEMO';
    if (path.endsWith('/jql')) {
      expect((await post({ jql, fields: 'summary' })).status).toBe(400);
      expect((await post({ jql, maxResults: '50' })).status).toBe(400);
    }
    expect((await post({ jql })).status).toBe(200);
  }
});

it('logs repeated fields and honors a field exclusion without a wildcard', async () => {
  const door = mockDoor({ items: 1 });
  const path = search + '/jql?jql=project=DEMO&fields=';
  const subset = await read(door, path + 'summary&fields=status');
  expect(Object.keys(subset.issues[0].fields).sort()).toEqual(['status', 'summary']);
  expect(door.log[0]?.query.fields).toEqual(['summary', 'status']);
  const all = (await read(door, path + '*navigable')).issues[0].fields;
  expect(all.description).toBeTruthy();
  delete all.description;
  expect((await read(door, path + '-description')).issues[0].fields).toEqual(all);
});

it('does not serve a different product, a longer path or the wrong method', async () => {
  const door = mockDoor({ items: 1 });
  for (const bad of ['/wiki' + old, next + '/more', search + '/approximate-count', '/rest/api/3/issue']) {
    expect((await door(get(bad))).status).toBe(404);
  }
  expect((await door({ ...get(next), method: 'POST' })).status).toBe(404);
  expect((await door(get(next))).status).toBe(200);
});

it.each([['forbidden', 403], ['gone', 410], ['server-error', 500]] as const)(
  'returns %s alongside the normal read', async (mode, status) => {
    const door = mockDoor({ items: 1, mode });
    const reply = await door(get(old));
    expect(reply.status).toBe(status);
    expect(JSON.parse(reply.body).errorMessages).toHaveLength(1);
    door.set({ mode: 'normal' });
    expect((await read(door, old)).total).toBe(1);
    expect(door.log.map(row => row.status)).toEqual([status, 200]);
  },
);

it('rate-limited (madeUp: true) gives a retry delay only for 429', async () => {
  expect(madeUpModes['rate-limited'].madeUp).toBe(true);
  const door = mockDoor({ mode: 'rate-limited' });
  const limited = await door(get(next));
  expect(limited.status).toBe(429);
  expect(Number(limited.headers['retry-after'])).toBeGreaterThan(0);
  door.set('normal');
  const healthy = await door(get(next));
  expect(healthy.status).toBe(200);
  expect(healthy.headers).not.toHaveProperty('retry-after');
});

it('slow (madeUp: true) delays the same answer by the requested time', async () => {
  expect(madeUpModes.slow.madeUp).toBe(true);
  vi.useFakeTimers();
  try {
    const door = mockDoor({ items: 1, mode: 'slow', delayMs: 80 });
    const done = vi.fn();
    const delayed = door(get(next)).then(done);
    const normal = await mockDoor({ items: 1 })(get(next));
    await vi.advanceTimersByTimeAsync(79);
    expect(done).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(1);
    await delayed;
    expect(done).toHaveBeenCalledWith(normal);
  } finally {
    vi.useRealTimers();
  }
});

it('short-page leaves a working token and loses no rows', async () => {
  const door = mockDoor({ items: 101, mode: 'short-page' });
  const first = await read(door, next + '?maxResults=50');
  expect(first.issues.length).toBeGreaterThan(0);
  expect(first.issues.length).toBeLessThan(50);
  expect(first.isLast).toBe(false);
  const normal = mockDoor({ items: 101 });
  expect((await read(normal, next)).issues).toHaveLength(50);
  expect((await walk(door)).ids).toEqual((await walk(normal)).ids);
});

it('lost-token says there is more but gives no token, and loses the rest with status 200', async () => {
  const read = async (door: ReturnType<typeof mockDoor>, token = '') => {
    const path = '/rest/software/1.0/board/12/backlog?maxResults=50' + (token && '&nextPageToken=' + token);
    const { status, body } = await door({ method: 'GET', path, as: 'user' });
    const { issues, ...rest } = JSON.parse(body);
    return { status, items: issues.length, ...rest };
  };
  const lost = { status: 200, items: 25, expand: 'names,schema', isLast: false };
  expect(await read(mockDoor({ items: 101, mode: 'lost-token' }))).toEqual(lost);
  expect(await read(mockDoor({ items: 101 }))).toEqual({ ...lost, items: 50, nextPageToken: 't50' });
  const second = mockDoor({ items: 101, mode: 'lost-token', afterCalls: 1 });
  expect((await read(second)).nextPageToken).toBe('t50');
  expect(await read(second, 't50')).toEqual(lost);
  // The old call and the count call have no token to lose.
  for (const path of ['/rest/agile/1.0/board/12/backlog', '/rest/software/1.0/board/12/backlog/approximate-count']) {
    const ask = { method: 'GET', path, as: 'user' as const };
    expect(await mockDoor({ items: 101, mode: 'lost-token' })(ask)).toEqual(await mockDoor({ items: 101 })(ask));
  }
});

it('stuck-token repeats a token that normally advances', async () => {
  for (const mode of ['normal', 'stuck-token'] as const) {
    const door = mockDoor({ items: 101, mode });
    const first = await read(door, next);
    const second = await read(door, next + '?nextPageToken=' + first.nextPageToken);
    expect(second.isLast).toBe(false);
    expect(second.nextPageToken === first.nextPageToken).toBe(mode === 'stuck-token');
  }
});

it.each([['normal', 101, 101], ['repeated-id', 101, 100], ['lost-item', 100, 100]] as const)(
  '%s gives %i rows and %i distinct IDs', async (mode, size, distinct) => {
    const door = mockDoor({ items: 101, mode });
    expect((await read(door, old)).total).toBe(101);
    const { ids } = await walk(door);
    expect(ids).toHaveLength(size);
    expect(new Set(ids).size).toBe(distinct);
  },
);

it('moving changes rank and total once, after the configured number of calls', async () => {
  for (const mode of ['normal', 'moving'] as const) {
    const door = mockDoor({ items: 51, mode, afterCalls: 2 });
    const before = await read(door, old);
    expect(await read(door, old)).toEqual(before);
    const after = await read(door, old);
    expect(after.total === before.total).toBe(mode === 'normal');
    expect(after.issues[0].id === before.issues[0].id).toBe(mode === 'normal');
    expect(await read(door, old)).toEqual(after);
  }
});

it('late-count changes only the estimate, and never goes below zero', async () => {
  for (const items of [0, 51]) {
    const door = mockDoor({ items, mode: 'late-count' });
    expect(await read(door, count)).toEqual({ count: Math.max(0, items - 1) });
    expect((await walk(door)).ids).toHaveLength(items);
    expect(await read(mockDoor({ items }), count)).toEqual({ count: items });
  }
});

it('broken-json is an unreadable 200 response', async () => {
  const door = mockDoor({ mode: 'broken-json' });
  const reply = await door(get(next));
  expect(reply.status).toBe(200);
  expect(() => JSON.parse(reply.body)).toThrow(SyntaxError);
  door.set('normal');
  expect((await read(door, next)).issues).toHaveLength(50);
});

it('serves the same bytes over loopback and logs both identities and a POST body', async () => {
  const options: MockOptions = { items: 51 };
  const server = await startMockJira(options);
  const door = mockDoor(options);
  try {
    expect(new URL(server.url).hostname).toBe('127.0.0.1');
    expect(Number(new URL(server.url).port)).toBeGreaterThan(0);
    const body = JSON.stringify({ jql: 'project = DEMO', maxResults: 2 });
    const requests = [
      get(old + '?fields=status&maxResults=1'), get(next), get(count),
      { method: 'POST', path: search + '/jql', as: 'app' as const, body },
    ];
    for (const request of requests) {
      const expected = await door(request);
      const response = await fetch(server.url + request.path, {
        method: request.method, headers: { 'x-as': request.as },
        ...('body' in request ? { body: request.body } : {}),
      });
      expect(response.status).toBe(expected.status);
      for (const [key, value] of Object.entries(expected.headers)) expect(response.headers.get(key)).toBe(value);
      expect(await response.text()).toBe(expected.body);
    }
    server.set('rate-limited');
    const limited = await fetch(server.url + old);
    expect(limited.status).toBe(429);
    expect(limited.headers.get('Retry-After')).toBeTruthy();
    await limited.text();
    server.set({ mode: 'normal', dataset: 'empty' });
    expect(await (await fetch(server.url + next)).json()).toEqual({ issues: [], isLast: true });
    expect(server.log.slice(0, 4)).toEqual(door.log);
    expect(server.log[0]).toEqual({
      method: 'GET', path: old, query: { fields: 'status', maxResults: '1' },
      as: 'user', body: undefined, status: 200,
    });
    expect(server.log[3]).toEqual({ method: 'POST', path: search + '/jql', query: {}, as: 'app', body, status: 200 });
    expect(server.log.map(row => row.status)).toEqual([200, 200, 200, 200, 429, 200]);
  } finally {
    await server.close();
  }
  await expect(fetch(server.url + old)).rejects.toThrow();
});

const filters = Array.from({ length: 230 }, (_, n) => ({
  id: String(10000 + n), name: 'Filter ' + String(n + 1).padStart(3, '0'), jql: n % 50 === 7 ? 'status was "In Progress"' : 'project = DEMO',
  ...(n % 3 ? {} : { owner: 'someone' }), ...(n === 7 ? { favourite: true, approximateLastUsed: '2026-12-01T09:00:00.000+0000' } : {}),
}));

it('serves saved filters page by page, with only what the request asks to expand', async () => {
  const door = mockDoor({ filters });
  const seen: string[] = [];
  for (let startAt = 0; ; startAt += 100) {
    const page = await read(door, '/rest/api/3/filter/search?expand=jql,favourite,approximateLastUsed,owner&maxResults=100&startAt=' + startAt);
    expect(page).toMatchObject({ startAt, maxResults: 100, total: 230, isLast: startAt === 200 });
    for (const row of page.values) seen.push(row.id);
    if (page.isLast) break;
  }
  expect(seen).toEqual(filters.map(row => row.id));
  const page = await read(door, '/rest/api/3/filter/search?expand=jql,favourite,approximateLastUsed,owner&maxResults=100');
  expect(page.values[7]).toEqual({
    self: 'https://jira.invalid/rest/api/3/filter/10007', id: '10007', name: 'Filter 008', jql: 'status was "In Progress"',
    favourite: true, approximateLastUsed: '2026-12-01T09:00:00.000+0000', owner: { accountId: 'someone-else', accountType: 'atlassian', active: true, displayName: 'A Person' },
  });
  expect(page.values[0]).toMatchObject({ favourite: false, approximateLastUsed: null, owner: { accountId: 'someone' } });
  // Without an expand the query, the owner and the rest stay out. The default page is 50.
  const plain = await read(door, '/rest/api/3/filter/search');
  expect([plain.maxResults, plain.values.length, plain.values[7]]).toEqual([50, 50, { self: 'https://jira.invalid/rest/api/3/filter/10007', id: '10007', name: 'Filter 008' }]);
  for (const bad of ['expand=jql,nothing', 'startAt=x', 'maxResults=-1']) expect((await door(get('/rest/api/3/filter/search?' + bad))).status).toBe(400);
  // A site without saved filters answers with an empty page, and the other modes still apply.
  expect(await read(mockDoor(), '/rest/api/3/filter/search')).toMatchObject({ total: 0, isLast: true, values: [] });
  expect((await mockDoor({ filters, mode: 'forbidden' })(get('/rest/api/3/filter/search'))).status).toBe(403);
});

it('serves one saved filter with its query, and counts what that query finds', async () => {
  const door = mockDoor({ filters, items: 12, counts: { 'status was "In Progress"': 2104 } });
  expect(await read(door, '/rest/api/3/filter/10007')).toMatchObject({ id: '10007', name: 'Filter 008', jql: 'status was "In Progress"', favourite: true, owner: { accountId: 'someone-else' } });
  for (const bad of ['/rest/api/3/filter/99', '/rest/api/3/filter/x', '/rest/api/3/filter/10007/columns']) expect([bad, (await door(get(bad))).status]).toEqual([bad, bad.endsWith('99') ? 400 : 404]);
  const counted = async (jql: string) => JSON.parse((await door({ method: 'POST', path: search + '/approximate-count', as: 'user', body: JSON.stringify({ jql }) })).body);
  expect(await counted('status was "In Progress"')).toEqual({ count: 2104 });
  // A query with no number of its own gets the size of the dataset, as before.
  expect(await counted('project = DEMO')).toEqual({ count: 12 });
  door.set({ counts: { 'status was "In Progress"': 1377 } });
  expect(await counted('status was "In Progress"')).toEqual({ count: 1377 });
});
