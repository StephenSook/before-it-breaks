import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { Change } from '../watch/sources.ts';
import { initialState, pack, unpack } from '../watch/storage.ts';
import { page } from '../deliver/page.ts';

// The page calls about the daily read, asked through the one door that Forge starts. Only Forge's storage is pretend.

const site = vi.hoisted(() => new Map<string, unknown>());
const reads = vi.hoisted(() => ({ n: 0, writes: 0 }));
vi.mock('@forge/api', () => ({ getAppContext: () => ({ permissions: { scopes: ['read:jira-work'] } }), fetch: vi.fn() }));
vi.mock('@forge/kvs', () => ({ kvs: {
  get: async (key: string) => ((reads.n += 1), site.get(key)),
  set: async (key: string, value: unknown, options?: { keyPolicy?: string }) => {
    if (options?.keyPolicy === 'FAIL_IF_EXISTS' && site.has(key)) throw new Error('KEY_ALREADY_EXISTS');
    reads.writes += 1;
    site.set(key, value);
  },
  delete: async (key: string) => void site.delete(key),
} }));

/** Who Forge says is asking. The page can't send this. */
const ANNA = { principal: { accountId: 'anna' }, installContext: 'ari:cloud:jira::site/1' };
const WRONG = 'The page sent something that we do not understand. Reload the page and try again.';
const SIGN_IN = 'Sign in to Jira first. We ask Jira as you.';

const ask = (functionKey: string, payload: unknown, who: object = ANNA): Promise<unknown> =>
  (page as (request: unknown, runtime: unknown) => Promise<unknown>)({ call: { functionKey, payload }, context: {} }, who);

/** What the page would show: the sentence, and nothing of our code. */
async function said(run: () => Promise<unknown>): Promise<string> {
  const error = await run().then(() => new Error('it answered'), (found: Error) => found);
  expect(error.stack).toBe(error.message === 'it answered' ? error.stack : error.message);
  return error.message;
}

const change = (n: number, more: Partial<Change> = {}): Change => ({
  id: String(n).padStart(43, 'a'),
  key: `GET /rest/api/3/thing/${n}`,
  source: 'jira-platform-v3',
  kind: 'moved date',
  before: { hash: 'h1', date: '2027-01-30', words: 'Removed after 30 January 2027.', retiring: true },
  after: { hash: 'h2', date: '2027-03-01', words: 'Removed after 1 March 2027.', retiring: true },
  words: 'We are extending the period.',
  url: 'https://developer.atlassian.com/cloud/jira/platform/swagger-v3.v3.json',
  observedAt: new Date(Date.parse('2026-12-01T04:10:00Z') + n * 86_400_000).toISOString(),
  status: 'waits for a person',
  ...more,
});

function save(changes: Change[]): void {
  site.set('watch:state', pack({ ...initialState(), changes }));
}

beforeEach(() => {
  site.clear();
  reads.n = 0;
  reads.writes = 0;
});

const statuses = (): string[] => unpack(site.get('watch:state') as string).changes.map(({ status }) => status);

describe('getWatch', () => {
  it('wants a signed-in person on a Jira site first, and reads no storage before that', async () => {
    save([change(1)]);
    expect(await said(() => ask('getWatch', {}, {}))).toBe(SIGN_IN);
    expect(await said(() => ask('getWatch', {}, { principal: { accountId: 'anna' } }))).toBe('Open the page on your Jira site.');
    expect(reads.n).toBe(0);
    // The same question from a person who is signed in gets its answer.
    expect(await ask('getWatch', {})).toMatchObject({ changes: [{ key: 'GET /rest/api/3/thing/1' }] });
    expect(reads.n).toBeGreaterThan(0);
  });

  it('refuses anything but an empty question, before it reads storage', async () => {
    // Forge itself turns a missing payload into an empty one, so only a payload with something in it can be wrong.
    for (const payload of [5, 'x', [1], { id: 'x' }, { changes: [] }]) expect([JSON.stringify(payload), await said(() => ask('getWatch', payload))]).toEqual([JSON.stringify(payload), WRONG]);
    expect(reads.n).toBe(0);
  });

  it('gives each page with the time of its last read, also on a site where the daily read never ran', async () => {
    const answer = (await ask('getWatch', {})) as { changes: unknown[]; more: number; sources: Record<string, unknown>[] };
    expect([answer.changes, answer.more]).toEqual([[], 0]);
    expect(answer.sources.map(({ name }) => name)).toEqual(expect.arrayContaining(['jira-platform-v3', 'jira-software', 'feed']));
    for (const source of answer.sources) {
      expect(Object.keys(source).sort()).toEqual(['failedAt', 'lastRead', 'name', 'stale']);
      expect(source.lastRead).toMatch(/^2026-12-13T/);
    }
  });

  it('says since which day nothing is new: the newest change, or our first look when there is none', async () => {
    // A site where the daily read never ran: the day our first look was made.
    expect(((await ask('getWatch', {})) as { since: string }).since).toMatch(/^2026-12-13T21:56:50/);
    save([change(1, { status: 'seen' }), change(3, { status: 'seen' })]);
    expect(((await ask('getWatch', {})) as { since: string }).since).toBe('2026-12-04T04:10:00.000Z');
    // The day that the daily read wrote down wins, because a seen change leaves after 30 days.
    site.set('watch:state', pack({ ...initialState(), changes: [], lastChange: '2026-12-20T04:10:00.000Z' }));
    expect(((await ask('getWatch', {})) as { since: string }).since).toBe('2026-12-20T04:10:00.000Z');
  });

  it('gives the newest change first, with what the page shows and nothing else', async () => {
    save([change(1, { status: 'seen' }), change(3), change(2)]);
    const { changes } = (await ask('getWatch', {})) as { changes: Record<string, unknown>[] };
    expect(changes.map(({ key }) => key)).toEqual(['GET /rest/api/3/thing/3', 'GET /rest/api/3/thing/2', 'GET /rest/api/3/thing/1']);
    expect(changes[2]).toEqual({
      id: change(1).id,
      key: 'GET /rest/api/3/thing/1',
      source: 'jira-platform-v3',
      kind: 'moved date',
      before: { date: '2027-01-30', words: 'Removed after 30 January 2027.' },
      after: { date: '2027-03-01', words: 'Removed after 1 March 2027.' },
      words: 'We are extending the period.',
      url: 'https://developer.atlassian.com/cloud/jira/platform/swagger-v3.v3.json',
      observedAt: '2026-12-02T04:10:00.000Z',
      status: 'seen',
    });
    // A change with nothing before it keeps that place empty.
    save([change(1, { before: null })]);
    expect(((await ask('getWatch', {})) as { changes: { before: unknown }[] }).changes[0]?.before).toBeNull();
  });

  it('keeps the oldest waiting change ahead of 200 seen rows and excludes discarded rows', async () => {
    const changes = [change(0), ...Array.from({ length: 200 }, (_, i) => change(i + 1, { status: 'seen' }))];
    site.set('watch:state', pack({ ...initialState(), changes, dropped: 7 }));
    const reply = await ask('getWatch', {}) as { changes: Change[]; more: number; dropped: number };
    expect(reply.changes[0]?.id).toBe(change(0).id);
    expect([reply.more, reply.dropped]).toEqual([0, 7]);
    expect(await ask('markWatchSeen', { id: change(0).id })).toBe(true);
    expect(await ask('getWatch', {})).toMatchObject({ more: 0, dropped: 7 });
  });

  it('reports changes discarded by storage separately from waiting changes', async () => {
    save(Array.from({ length: 203 }, (_, n) => change(n)));
    const answer = (await ask('getWatch', {})) as { changes: { key: string }[]; more: number };
    expect(answer.changes).toHaveLength(200);
    expect(answer).toMatchObject({ more: 0, dropped: 3 });
    expect(answer.changes[0]?.key).toBe('GET /rest/api/3/thing/202');
    expect(answer.changes.at(-1)?.key).toBe('GET /rest/api/3/thing/3');
  });

  it('says one plain sentence when the saved read is damaged, and nothing about our code', async () => {
    site.set('watch:state', 'bad');
    const log = vi.spyOn(console, 'log').mockImplementation(() => {});
    try {
      expect(await said(() => ask('getWatch', {}))).toBe('Something went wrong on our side. Nothing in Jira was changed. Try again.');
      expect(log.mock.calls.flat().join(' ')).not.toMatch(/bad|watch:state/);
    } finally {
      log.mockRestore();
    }
  });
});

describe('markWatchSeen', () => {
  const id = change(1).id;

  it('wants a signed-in person on a Jira site first, and touches no storage before that', async () => {
    save([change(1)]);
    reads.writes = 0;
    expect(await said(() => ask('markWatchSeen', { id }, {}))).toBe(SIGN_IN);
    expect(await said(() => ask('markWatchSeen', { id }, { principal: { accountId: 'anna' } }))).toBe('Open the page on your Jira site.');
    expect([reads.n, reads.writes, statuses()]).toEqual([0, 0, ['waits for a person']]);
  });

  it('refuses anything but the name of one change, before it touches storage', async () => {
    save([change(1)]);
    reads.writes = 0;
    for (const payload of [{}, { id: 5 }, { id: '' }, { id: 'c1' }, { id: `${id}a` }, { id: id.replace('a', '/') }, { id: [id] }, { id, status: 'seen' }, { id, also: 1 }]) {
      expect([JSON.stringify(payload), await said(() => ask('markWatchSeen', payload))]).toEqual([JSON.stringify(payload), WRONG]);
    }
    expect([reads.n, reads.writes]).toEqual([0, 0]);
  });

  it('marks the one change and says yes, and the next question shows it as seen', async () => {
    save([change(1), change(2)]);
    expect(await ask('markWatchSeen', { id })).toBe(true);
    expect(statuses()).toEqual(['seen', 'waits for a person']);
    const { changes } = (await ask('getWatch', {})) as { changes: { key: string; status: string }[] };
    expect(changes.map(({ key, status }) => [key.at(-1), status])).toEqual([['2', 'waits for a person'], ['1', 'seen']]);
    // Nothing of the marking is left behind that could block the daily read.
    expect([...site.keys()]).toEqual(['watch:state']);
  });

  it('says no for a change that we do not hold, and writes nothing', async () => {
    save([change(1)]);
    const before = site.get('watch:state');
    reads.writes = 0;
    // The lock is taken and given back. The saved read itself is not written.
    expect(await ask('markWatchSeen', { id: change(7).id })).toBe(false);
    expect([site.get('watch:state') === before, [...site.keys()]]).toEqual([true, ['watch:state']]);
    // The same call does mark a change that is there.
    expect(await ask('markWatchSeen', { id })).toBe(true);
  });

  it('says so in one plain sentence while the daily read runs, and leaves that run its lock', async () => {
    save([change(1)]);
    // The lock of a run that started just now, as the shared lock keeps it: this piece of time and the next one.
    const piece = Math.floor(Date.now() / 360_000);
    const held = [`watch:running:${piece}`, `watch:running:${piece + 1}`];
    for (const key of held) site.set(key, true);
    expect(await said(() => ask('markWatchSeen', { id }))).toBe('The daily read is running now. Try again in a few minutes.');
    expect([statuses(), [...site.keys()].sort()]).toEqual([['waits for a person'], [...held, 'watch:state']]);
    for (const key of held) site.delete(key);
    expect(await ask('markWatchSeen', { id })).toBe(true);
  });
});
