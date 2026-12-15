import { beforeEach, expect, it, vi } from 'vitest';
import { getWatch, markWatchSeen, watch } from './index.ts';
import { specifications, feedUrl } from './sources.ts';
import { initialState, pack, unpack } from './storage.ts';

const site = vi.hoisted(() => new Map<string, string>());
const request = vi.hoisted(() => vi.fn());
vi.mock('@forge/api', () => ({ fetch: request }));
vi.mock('@forge/kvs', () => ({ kvs: {
  get: async (key: string) => site.get(key),
  set: async (key: string, value: string, options?: { keyPolicy: string }) => {
    if (options?.keyPolicy === 'FAIL_IF_EXISTS' && site.has(key)) throw Error('Busy');
    site.set(key, value);
  },
  delete: async (key: string) => site.delete(key),
} }));
const event = { context: { cloudId: 'site', moduleKey: 'daily-watch' } };
beforeEach(() => { site.clear(); request.mockReset(); });

it('starts with the bundled public sources and no claim of a run on this site', async () => {
  const first = await getWatch();
  expect(first.lastScheduled).toBeNull();
  expect(first.sources).toHaveLength(Object.keys(specifications).length + 1);
  expect(first.sources.every(s => s.say.includes('Last read 2026-12-13'))).toBe(true);
  const state = initialState();
  expect(unpack(pack(state))).toEqual(state);
  expect(pack(state).length).toBeLessThan(240 * 1024);
  expect(state.sources.feed?.index.items['CHANGE-3193']?.date).toEqual('2026-11-01');
});

it('saves a changed public notice, even when a different source fails, once per site', async () => {
  const state = initialState();
  const item = state.sources.feed!.index.items['CHANGE-3193']!;
  state.sources.feed!.index = { count: 1, items: { 'CHANGE-3193': item } };
  site.set('watch:state', pack(state));
  request.mockImplementation(async (url: string) => {
    const response = url === feedUrl + '0' ? Response.json({ offset: 0, totalCount: 1, changes: [{
      key: 'CHANGE-3193', type: 'Deprecation Notice', summary: 'New date',
      description: { type: 'doc', content: [{ type: 'text', text: 'Removal on 2027-02-28.' }] },
    }] }) : new Response('', { status: 403 });
    return { status: response.status, headers: response.headers, arrayBuffer: () => response.arrayBuffer() };
  });
  await Promise.all([watch(event), watch(event)]);
  expect(request.mock.calls.map(([url]) => url)).toEqual([...Object.values(specifications), feedUrl + '0']);
  const first = await getWatch();
  expect(first.changes).toMatchObject([{
    kind: 'moved date', status: 'waits for a person', before: { date: '2026-11-01' },
    after: { date: '2027-02-28' }, words: 'Removal on 2027-02-28.',
  }]);
  expect(first.sources.find(s => s.name === 'feed')?.lastRead).toBe(first.changes[0]!.observedAt);
  expect(await markWatchSeen(first.changes[0]!.id)).toBe(true);
  await watch(event);
  expect((await getWatch()).changes.map(c => c.status)).toEqual(['seen']);
  expect((await getWatch()).lastScheduled).toBeNull();
  // One state and the times of the last day. No lock and no second copy stays behind.
  expect([...site.keys()].sort()).toEqual(['watch:state', 'watch:times']);
});

it('rejects unknown notice ids before taking the lock', async () => {
  const writes = vi.spyOn(site, 'set');
  try {
    expect(await markWatchSeen('missing')).toBe(false);
    expect(writes).not.toHaveBeenCalled();
    request.mockImplementation(async () => new Response('', { status: 403 }));
    await watch(event);
    expect(writes).toHaveBeenCalledWith(expect.stringMatching(/^watch:running:/), true);
  } finally {
    writes.mockRestore();
  }
});

it('retries a daily read after another writer releases the lock', async () => {
  const key = 'watch:running:' + Math.floor(Date.now() / 360000);
  site.set(key, 'busy');
  const read = site.get.bind(site);
  const reads = vi.spyOn(site, 'get').mockImplementation(name => {
    const value = read(name);
    if (name === key) site.delete(key);
    return value;
  });
  try {
    request.mockImplementation(async () => new Response('', { status: 403 }));
    await watch(event);
    expect(reads).toHaveBeenCalledWith(key);
    expect(request).toHaveBeenCalledTimes(Object.keys(specifications).length + 1);
    expect(site.has('watch:state')).toBe(true);
  } finally {
    reads.mockRestore();
  }
});

it('runs again the next day after a run that died in the middle', async () => {
  const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
  vi.useFakeTimers({ toFake: ['Date'], now: Date.parse('2026-12-14T05:00:00Z') });
  try {
    // No source ever answers, so this run never hands anything back.
    request.mockImplementation(() => new Promise(() => {}));
    void watch(event);
    await vi.waitFor(() => expect(request).toHaveBeenCalledTimes(1));
    vi.setSystemTime(Date.parse('2026-12-14T05:05:59Z'));
    await watch(event);
    expect([request.mock.calls.length, warn.mock.calls.length]).toEqual([1, 1]);
    vi.setSystemTime(Date.parse('2026-12-15T05:00:00Z'));
    request.mockImplementation(async () => ({ status: 403, headers: new Headers(), arrayBuffer: async () => new ArrayBuffer(0) }));
    await watch(event);
    expect((await getWatch()).sources[0]?.failedAt).toBe('2026-12-15T05:00:00.000Z');
    expect(warn).toHaveBeenCalledTimes(1);
  } finally {
    vi.useRealTimers();
    warn.mockRestore();
  }
});

it('does not replace a damaged stored value with a fresh install', async () => {
  site.set('watch:state', 'bad');
  const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
  try {
    await watch(event);
    expect(warn).toHaveBeenCalled();
    expect(site.get('watch:state')).toBe('bad');
    expect(request).not.toHaveBeenCalled();
  } finally {
    warn.mockRestore();
  }
});

/** Answers of every public page on a day with no news: the same notice and the same specifications each time. */
function samePages(notice = 'Removal on 2027-02-28.') {
  request.mockImplementation(async (url: string) => {
    const response = Response.json(url.startsWith(feedUrl) ? { offset: 0, totalCount: 1, changes: [{ key: 'CHANGE-3193', type: 'Deprecation Notice', summary: 'New date',
      description: { type: 'doc', content: [{ type: 'text', text: notice }] } }] } : { openapi: '3.0.1', paths: { '/a': { get: { summary: 'One' } } } });
    return { status: 200, headers: response.headers, arrayBuffer: () => response.arrayBuffer() };
  });
}
/** A state of one notice and of specifications with one call each, so that the pretend pages are complete. */
function smallState() {
  const state = initialState();
  for (const source of Object.values(state.sources)) source!.index = { count: 1, items: {} };
  state.sources.feed!.index.items = { 'CHANGE-3193': initialState().sources.feed!.index.items['CHANGE-3193']! };
  return state;
}

it('writes the large state only when something is new, and the times of every day all the same', async () => {
  vi.useFakeTimers({ toFake: ['Date'], now: Date.parse('2026-12-15T05:00:00Z') });
  try {
    site.set('watch:state', pack(smallState()));
    samePages();
    await watch(event);
    const first = site.get('watch:state');
    expect((await getWatch()).changes).toHaveLength(1);
    vi.setSystemTime(Date.parse('2026-12-16T05:00:00Z'));
    await watch(event);
    const second = await getWatch();
    expect(site.get('watch:state')).toBe(first);
    expect(JSON.stringify(site.get('watch:times')).length).toBeLessThan(2_000);
    expect([second.lastScheduled, second.changes.length]).toEqual(['2026-12-16T05:00:00.000Z', 1]);
    expect(second.sources.map(({ lastRead, failedAt }) => [lastRead, failedAt])).toEqual(second.sources.map(() => ['2026-12-16T05:00:00.000Z', null]));

    // A page that fails is said the same evening, and the last good day stays.
    vi.setSystemTime(Date.parse('2026-12-17T05:00:00Z'));
    request.mockImplementation(async () => ({ status: 500, headers: new Headers(), arrayBuffer: async () => new ArrayBuffer(0) }));
    await watch(event);
    const third = await getWatch();
    expect(site.get('watch:state')).toBe(first);
    expect([third.lastScheduled, third.sources[0]?.failedAt, third.sources[0]?.lastRead]).toEqual(['2026-12-16T05:00:00.000Z', '2026-12-17T05:00:00.000Z', '2026-12-16T05:00:00.000Z']);

    // News goes into the large state again, and the older times no longer count.
    vi.setSystemTime(Date.parse('2026-12-18T05:00:00Z'));
    samePages('Removal on 2027-03-31.');
    await watch(event);
    const fourth = await getWatch();
    expect(site.get('watch:state')).not.toBe(first);
    expect([fourth.lastScheduled, fourth.sources[0]?.failedAt, fourth.changes.at(-1)?.after?.date]).toEqual(['2026-12-18T05:00:00.000Z', null, '2027-03-31']);
  } finally {
    vi.useRealTimers();
  }
});

it('keeps the mark of a person, also when only the times were new on the day before', async () => {
  site.set('watch:state', pack(smallState()));
  samePages();
  await watch(event);
  await watch(event);
  expect(site.has('watch:times')).toBe(true);
  const before = await getWatch();
  expect(await markWatchSeen(before.changes[0]!.id)).toBe(true);
  const after = await getWatch();
  expect(after.changes[0]?.status).toBe('seen');
  expect(after.sources).toEqual(before.sources);
  await watch(event);
  expect((await getWatch()).changes[0]?.status).toBe('seen');
});
