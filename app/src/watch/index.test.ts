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
  expect(site.size).toBe(1);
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
