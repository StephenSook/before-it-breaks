import { describe, expect, it } from 'vitest';
import { initialState, pack, unpack } from './storage.ts';
import { hash, feedUrl, groups, specifications, specIndex, feedIndex } from './sources.ts';
import { daily, page, markSeen, type WatchState, type RequestPublic } from './daily.ts';

const date = '2026-12-13T00:00:00.000Z';
const later = '2026-12-15T00:00:01.000Z';
const body = (day: string, count = 10) => ({
  openapi: '3.0.1', paths: Object.fromEntries(Array.from({ length: count }, (_, i) =>
    ['/test/' + i, { get: { description: i ? 'A read' : 'This operation stops working from ' + day } }])),
});
const change = (n: number) => ({
  key: 'CHANGE-' + n, summary: 'Change', type: 'Deprecation Notice', date: '2020-01-01',
  description: { type: 'doc', content: [{ type: 'text', text: 'Removal date: 2027-03-16' }] },
});
function initial(): WatchState {
  return {
    sources: {
      'jira-software': { index: specIndex(body('30 January 2027')), lastRead: date },
      feed: { index: feedIndex([change(1)]), lastRead: date },
    },
    changes: [], lastScheduled: date, lastAttempt: date,
  };
}
const ok = (data: unknown, etag = '"tag"') => Response.json(data, { headers: { etag } });
const first = { changes: [change(1)], offset: 0, totalCount: 2 };
const last = { changes: [change(2)], offset: 1, totalCount: 2 };
const get: RequestPublic = async url => url.startsWith(feedUrl) ? ok(url.endsWith('0') ? first : last) : ok(body('14 March 2027'));

describe('one daily read', () => {
  it('follows offsets to the end, records the observation and handles another run and a late event', async () => {
    const urls: string[] = [];
    const result = await daily(initial(), async (url, init) => {
      urls.push(url);
      return get(url, init);
    }, later);
    expect(urls).toEqual([specifications['jira-software'], feedUrl + '0', feedUrl + '1']);
    expect(groups.every(group => feedUrl.includes(group))).toBe(true);
    expect(result.requests).toBe(urls.length);
    expect(result.state.changes.map(c => c.kind)).toEqual(['moved date', 'new retirement']);
    expect(result.state.changes[0]?.after?.date).toBe('2027-03-14');
    expect(result.state.changes[0]?.observedAt).toBe(later);
    const again = await daily(result.state, async (url, options) => {
      if (url.startsWith(feedUrl)) return get(url, options);
      expect(options.headers['If-None-Match']).toBe('"tag"');
      return new Response(null, { status: 304 });
    }, '2026-12-16T00:00:00Z');
    expect(again.state.changes).toEqual(result.state.changes);
    const old = await daily(again.state, get, date);
    expect(old.requests).toBe(0);
    expect(old.state).toEqual(again.state);
    const id = result.state.changes[0]!.id;
    expect(markSeen(old.state, id)).toBe(true);
    expect(markSeen(old.state, id)).toBe(true);
    expect(markSeen(old.state, 'unknown')).toBe(false);
    expect(page(old.state, later).changes.map(c => c.status)).toEqual(['seen', 'waits for a person']);
    expect(page(initial(), later).changes).toEqual([]);
  });

  it.each([ok(body('30 January 2027', 9)), ok(body('30 January 2027', 5)), new Response('not JSON'),
    new Response('', { status: 403 }), new Response(null, { status: 304 }), ok({ paths: {} }),
  ])('keeps the last facts on a bad spec or an incomplete final page %#', async bad => {
    const old = initial();
    const result = await daily(old, async url => url.startsWith(feedUrl) ? ok(url.endsWith('0') ? first : { ...last, changes: [] }) : bad, later);
    expect(result.state.lastScheduled).toBe(date);
    expect(result.state.changes).toHaveLength(0);
    expect(result.state.sources.feed?.index).toEqual(old.sources.feed?.index);
    expect(result.state.sources['jira-software']?.index).toEqual(old.sources['jira-software']?.index);
    const status = page(result.state, later);
    expect(status.missed).toBe(true);
    for (const source of status.sources) {
      expect(source.say).toContain('Last read 2026-12-13');
      expect(source.stale).toBe(true);
      expect(source.failedAt).toBe(later);
    }
  });

  it('records a manual read separately and keeps seen changes on an ETag-only change', async () => {
    const { state } = await daily(initial(), get, later, 'manual');
    markSeen(state, state.changes[0]!.id);
    const next = await daily(state, async (url, options) =>
      url.startsWith(feedUrl) ? get(url, options) : ok(body('14 March 2027'), '"new tag"'), later, 'manual');
    expect(next.state.sources['jira-software']?.etag).toBe('"new tag"');
    expect(next.state.changes).toEqual(state.changes);
    expect(page(next.state, later)).toMatchObject({ missed: true, lastScheduled: date, lastManual: later });
  });

  it('saves as many of 200 unseen changes as fit, the newest first, and counts those dropped', async () => {
    const old = initialState();
    old.sources.feed!.index = { count: 0, items: {} };
    const notices = Array.from({ length: 200 }, (_, i) => ({
      ...change(i), summary: Array.from({ length: 32 }, (_, j) => hash(JSON.stringify([i, j]))).join(''),
    }));
    const { state } = await daily(old, async url => {
      if (!url.startsWith(feedUrl)) return new Response('', { status: 403 });
      const offset = Number(url.slice(feedUrl.length));
      return ok({ changes: notices.slice(offset, offset + 50), totalCount: notices.length, offset });
    }, later);
    const saved = pack(state);
    expect(saved.length).toBeLessThanOrEqual(220 * 1024);
    const result = unpack(saved);
    expect(result.sources.feed?.index.count).toBe(200);
    // These notices are long and can't be squeezed, so not all of them fit. The newest stay, and the rest is counted.
    const kept = result.changes.length;
    expect(kept).toBeGreaterThan(50);
    expect(page(result)).toMatchObject({ dropped: 200 - kept });
    expect(result.changes.map(c => c.key)).toEqual(notices.slice(-kept).map(c => c.key));
    expect(result.changes.every(c => c.status !== 'seen')).toBe(true);
  });

  it('isolates an index too big to save while advancing the other sources', async () => {
    const old = initial();
    const huge = body('14 March 2027');
    huge.paths['/' + Array.from({ length: 6000 }, (_, i) => hash(String(i))).join('')] = huge.paths['/test/0']!;
    const { state } = await daily(old, async (url, options) =>
      url.startsWith(feedUrl) ? get(url, options) : ok(huge), later);
    expect(state.sources.feed?.lastRead).toBe(later);
    expect(state.sources['jira-software']).toEqual({ ...old.sources['jira-software'], failedAt: later });
    expect(state.changes.map(c => c.key)).toEqual(['CHANGE-2']);
    expect(pack(state).length).toBeLessThanOrEqual(220 * 1024);
  });

  it('keeps the day of the newest change, also after a change that was seen is long gone', async () => {
    expect(page(initial(), later).since).toBeNull();
    const { state } = await daily(initial(), get, later);
    expect(state.lastChange).toBe(later);
    expect(page(state, later).since).toBe(later);
    // A read that finds nothing new leaves that day as it is.
    const quiet: RequestPublic = async url => url.startsWith(feedUrl) ? ok({ changes: [change(1), change(2)], offset: 0, totalCount: 2 }) : ok(body('14 March 2027'));
    const next = await daily(state, quiet, '2026-12-16T00:00:00Z');
    expect([next.state.changes.length, next.state.lastChange]).toEqual([2, later]);
    // Changes that a person has seen leave after 30 days. The day stays, so no screen can say that nothing was new since an older day.
    for (const one of next.state.changes) markSeen(next.state, one.id);
    const gone = await daily(next.state, quiet, '2027-01-20T00:00:00Z');
    expect([gone.state.changes.length, page(gone.state, later).since]).toEqual([0, later]);
    // A state from before this was kept says the day of the newest change that it still holds.
    expect(page({ sources: state.sources, changes: state.changes }, later).since).toBe(later);
  });

  it('stops before the outside call limit and rejects a deadline overrun', async () => {
    const state = initial();
    const large = await daily(state, async url => {
      const offset = Number(url.split('=').at(-1));
      return ok({ changes: [change(offset)], offset, totalCount: 1000 });
    }, later);
    expect(large.requests).toBeLessThanOrEqual(90);
    expect(large.state.sources.feed?.lastRead).toBe(date);
    let ms = 0;
    const late = await daily(state, async (url, options) => {
      ms += 290000;
      return get(url, options);
    }, later, 'scheduled', () => ms);
    expect(late.requests).toBe(1);
    expect(late.state.sources.feed?.lastRead).toBe(date);
  });
});
