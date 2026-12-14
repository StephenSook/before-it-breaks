import { describe, expect, it } from 'vitest';
import { filterPage, type MockFilter } from '../../../tests/mock-jira/filters.ts';
import { ANNA, BEN, bench, rust } from '../../test/help/app.ts';
import { authenticationError } from '../../test/help/jira.ts';
import { ownerOf } from '../proof/check.ts';
import { PERSON_HOUR, SITE_HOUR } from '../proof/budget.ts';
import { makeFilterCalls } from './filters.ts';

// A person's saved filters, and which of them a change at Atlassian reaches. Only the id, the name, the change and
// whether the filter is the person's own leave the request. The query itself never does.

const WRONG = 'The page sent something that we do not understand. Reload the page and try again.';
const NOT_READ = 'Could not read your filters. Try again.';
const HISTORY = 'CHANGE-3652';
const LINKS = 'CHANGE-3657';
const SECRET = 'status WAS "Secret Launch Plan"';

const one = (n: number, jql: string, more: Partial<MockFilter> = {}): MockFilter => ({ id: String(10000 + n), name: `Filter ${String(n).padStart(4, '0')}`, jql, ...more });
/** `many` filters, of which every `each`th looks at history. */
const plenty = (many: number, each = 100): MockFilter[] => Array.from({ length: many }, (_, n) => one(n + 1, (n + 1) % each === 0 ? 'status was Open' : 'project = DEMO'));

function desk(filters: MockFilter[], counts: Record<string, number> = {}) {
  const tools = bench(rust, { filters, counts, items: 7 });
  return { tools, calls: makeFilterCalls({ tools: () => tools, kv: tools.kv }) };
}
const anna = () => ANNA;
const asked = (tools: ReturnType<typeof bench>): string[] => tools.jira.log.map(({ method, path, query }) => `${method} ${path}?${query}`);

async function said(run: () => Promise<unknown>): Promise<string> {
  const error = await run().then(() => new Error('it answered'), (found: Error) => found);
  expect(error.stack).toBe(error.message === 'it answered' ? error.stack : error.message);
  return error.message;
}

describe('quietFilters', () => {
  it('reads the filters as the person and names the ones that a change reaches, with nothing of their queries', async () => {
    const { calls, tools } = desk([
      one(1, 'project = DEMO ORDER BY created'),
      one(2, SECRET, { name: 'What was planned' }),
      one(3, 'issue in linkedIssues("DEMO-1")', { owner: 'anna' }),
      one(4, 'status changed AFTER -1w AND worklogAuthor = currentUser()', { owner: 'anna' }),
      one(5, 'summary ~ "status was Open"'),
    ]);
    const answer = await calls.quietFilters(anna, {});
    expect(answer).toEqual({
      read: 5,
      notRead: 0,
      hits: [
        { id: '10003', name: 'Filter 0003', changes: [LINKS], own: true, counts: [] },
        { id: '10004', name: 'Filter 0004', changes: [HISTORY, LINKS], own: true, counts: [] },
        { id: '10002', name: 'What was planned', changes: [HISTORY], own: false, counts: [] },
      ],
    });
    expect(asked(tools)).toEqual(['GET /rest/api/3/filter/search?expand=jql,favourite,approximateLastUsed,owner&maxResults=100&startAt=0']);
    // The query never leaves the request: not in the answer, not in a log line, not in storage.
    const left = JSON.stringify([answer, tools.lines, tools.kv.dump()]);
    for (const part of ['Secret', 'Launch', 'linkedIssues', 'worklogAuthor', 'ORDER BY']) expect([part, left.includes(part)]).toEqual([part, false]);
    // Only the secret text of this install is saved, which every hash of a person needs.
    expect([tools.lines, tools.kv.keys()]).toEqual([[], ['salt']]);
    // The mock did hold those words, so the check above looked for something real.
    expect(JSON.stringify(filterPage(new URLSearchParams('expand=jql'), [one(2, SECRET)]))).toContain('Secret');
  });

  it('puts the person\'s own filters first, then favourites, then the ones used last', async () => {
    const jql = 'status was Open';
    const { calls } = desk([
      one(1, jql, { name: 'never used' }),
      one(2, jql, { name: 'used in May', approximateLastUsed: '2026-05-01T09:00:00.000+0000' }),
      one(3, jql, { name: 'favourite', favourite: true }),
      one(4, jql, { name: 'used in June', approximateLastUsed: '2026-06-01T09:00:00.000+0000' }),
      one(5, jql, { name: 'own, used in March', owner: 'anna', approximateLastUsed: '2026-03-01T09:00:00.000+0000' }),
      one(6, jql, { name: 'own favourite', owner: 'anna', favourite: true }),
      one(7, jql, { name: 'own, used in April', owner: 'anna', approximateLastUsed: '2026-04-01T09:00:00.000+0000' }),
    ]);
    const { hits } = await calls.quietFilters(anna, {});
    expect(hits.map(({ name }) => name)).toEqual(['own favourite', 'own, used in April', 'own, used in March', 'favourite', 'used in June', 'used in May', 'never used']);
    expect(hits.map(({ own }) => own)).toEqual([true, true, true, false, false, false, false]);
  });

  it('goes on page by page, however many Jira gives at once', async () => {
    const { calls, tools } = desk(plenty(230));
    expect(await calls.quietFilters(anna, {})).toMatchObject({ read: 230, notRead: 0, hits: [{ id: '10100' }, { id: '10200' }] });
    expect(asked(tools).map((line) => line.split('&').at(-1))).toEqual(['startAt=0', 'startAt=100', 'startAt=200']);
    // A Jira that gives 50 although 100 were asked for is read to the end too.
    const small = desk(plenty(230));
    small.tools.jira.before = ({ path }) => {
      const query = new URLSearchParams(path.split('?')[1]);
      query.set('maxResults', '50');
      return { status: 200, headers: {}, body: JSON.stringify(filterPage(query, plenty(230))) };
    };
    expect(await small.calls.quietFilters(anna, {})).toMatchObject({ read: 230, notRead: 0, hits: [{ id: '10100' }, { id: '10200' }] });
    expect(asked(small.tools).map((line) => line.split('&').at(-1))).toEqual(['startAt=0', 'startAt=50', 'startAt=100', 'startAt=150', 'startAt=200']);
  });

  it('reads 1,000 filters at most and says how many it did not read', async () => {
    const { calls, tools } = desk(plenty(1204));
    const answer = await calls.quietFilters(anna, {});
    expect([answer.read, answer.notRead, answer.hits.length]).toEqual([1000, 204, 10]);
    expect(tools.jira.log).toHaveLength(10);
    // Exactly 1,000 are all read, and nothing is said to be left.
    expect(await desk(plenty(1000)).calls.quietFilters(anna, {})).toMatchObject({ read: 1000, notRead: 0 });
  });

  it('stops after 8 seconds and says how many it did not read', async () => {
    const { calls, tools } = desk(plenty(900));
    tools.jira.before = () => tools.later(3_000);
    const answer = await calls.quietFilters(anna, {});
    // Three pages of three seconds each. The fourth is not asked for.
    expect([answer.read, answer.notRead, answer.hits.length, tools.jira.log.length]).toEqual([300, 600, 3, 3]);
    // The same filters on a quick Jira are all read.
    expect(await desk(plenty(900)).calls.quietFilters(anna, {})).toMatchObject({ read: 900, notRead: 0 });
  });

  it('keeps what it read when a later page fails, and counts the rest as not read', async () => {
    const { calls, tools } = desk(plenty(230));
    tools.jira.before = (_, n) => (n === 1 ? { status: 500, headers: {}, body: '{}' } : undefined);
    expect(await calls.quietFilters(anna, {})).toMatchObject({ read: 100, notRead: 130, hits: [{ id: '10100' }] });
    // A page that does not say how many there are leaves that number open.
    const blind = desk(plenty(230));
    blind.tools.jira.before = ({ path }, n) => {
      if (n === 1) return { status: 200, headers: {}, body: 'not JSON' };
      const page = filterPage(new URLSearchParams(path.split('?')[1]), plenty(230));
      return { status: 200, headers: {}, body: JSON.stringify({ values: page?.values, isLast: false }) };
    };
    expect(await blind.calls.quietFilters(anna, {})).toMatchObject({ read: 100, notRead: null });
  });

  it('counts a filter that it can not judge as not read, never as not hit', async () => {
    const { calls, tools } = desk([one(1, 'status was Open'), one(2, 'project = DEMO')]);
    tools.jira.before = () => ({
      status: 200,
      headers: {},
      body: JSON.stringify({ total: 6, isLast: true, values: [
        { id: '10001', name: 'whole', jql: 'status was Open' },
        { id: '10002', name: 'no query' },
        { id: '10003', name: 'query is no text', jql: 5 },
        { id: '../../admin', name: 'odd id', jql: 'status was Open' },
        { id: '10005', name: 7, jql: 'status was Open' },
        'not a filter',
      ] }),
    });
    expect(await calls.quietFilters(anna, {})).toEqual({ read: 1, notRead: 5, hits: [{ id: '10001', name: 'whole', changes: [HISTORY], own: false, counts: [] }] });
  });

  it('answers for a person with no filter, or with none that is reached', async () => {
    expect(await desk([]).calls.quietFilters(anna, {})).toEqual({ read: 0, notRead: 0, hits: [] });
    expect(await desk(plenty(12, 99)).calls.quietFilters(anna, {})).toEqual({ read: 12, notRead: 0, hits: [] });
    // The same twelve with one history search in them do give a hit.
    expect((await desk(plenty(12, 12)).calls.quietFilters(anna, {})).hits).toHaveLength(1);
  });

  it('says one plain sentence when the first page can not be read', async () => {
    for (const bad of [{ status: 403, body: '{}' }, { status: 200, body: 'not JSON' }, { status: 200, body: '{"values":{}}' }, { status: 200, body: '[]' }]) {
      const { calls, tools } = desk(plenty(5));
      tools.jira.before = () => ({ ...bad, headers: {} });
      expect([bad.body, await said(() => calls.quietFilters(anna, {}))]).toEqual([bad.body, NOT_READ]);
    }
  });

  it('refuses what it does not understand, before it asks Jira', async () => {
    const { calls, tools } = desk(plenty(5));
    for (const input of [null, 5, [], 'x', { id: '1' }, { search: '' }]) expect([JSON.stringify(input), await said(() => calls.quietFilters(anna, input))]).toEqual([JSON.stringify(input), WRONG]);
    expect(await said(() => calls.quietFilters(() => ({ ...ANNA, site: '' }), {}))).toBe('Open the page on your Jira site.');
    expect(tools.jira.log).toEqual([]);
    // The same desk does answer an empty question.
    expect((await calls.quietFilters(anna, {})).read).toBe(5);
  });

  it('passes on the request for access as Forge threw it', async () => {
    const { calls, tools } = desk(plenty(5));
    tools.jira.before = () => {
      throw authenticationError();
    };
    await expect(calls.quietFilters(anna, {})).rejects.toMatchObject({ name: 'NEEDS_AUTHENTICATION_ERR' });
  });
});

describe('countFilter', () => {
  const DAY = 86_400_000;
  const WAS = 'status WAS "In Progress"';
  const SAVED = [one(1, 'project = DEMO'), one(2, WAS, { name: 'What was in progress', owner: 'anna' }), one(3, 'issue in linkedIssues("DEMO-1")')];
  const at = (tools: ReturnType<typeof bench>): string => new Date(tools.clock()).toISOString();
  const kept = (tools: ReturnType<typeof bench>): string[] => tools.kv.keys().filter((key) => key.startsWith('filter-count:'));

  it('reads the filter as the person, asks Jira for its count, and keeps the number with a hash of the query', async () => {
    const { calls, tools } = desk(SAVED, { [WAS]: 2104 });
    const answer = await calls.countFilter(anna, { id: '10002' });
    expect(answer).toEqual({ id: '10002', counts: [{ count: 2104, at: expect.stringMatching(/^20\d\d-\d\d-\d\dT[\d:.]+Z$/) }] });
    expect(tools.jira.log.map(({ method, path, body }) => [method, path, body])).toEqual([
      ['GET', '/rest/api/3/filter/10002', undefined],
      ['POST', '/rest/api/3/search/approximate-count', JSON.stringify({ jql: WAS })],
    ]);
    // What stays: one value for this person and this filter. It holds the number, the time and a hash. No query, no name.
    expect(kept(tools)).toHaveLength(1);
    const saved = tools.kv.dump();
    for (const part of ['In Progress', 'WAS', 'What was']) expect([part, saved.includes(part)]).toEqual([part, false]);
    expect(tools.lines).toEqual([]);
    // The two questions to Jira are booked in the hour book of this person.
    expect(tools.kv.keys().some((key) => key.startsWith('points:'))).toBe(true);
  });

  it('gives the first count and the newest one, and the list of filters shows them', async () => {
    const { calls, tools } = desk(SAVED, { [WAS]: 2104 });
    const first = at(tools);
    await calls.countFilter(anna, { id: '10002' });
    tools.later(29 * DAY);
    tools.jira.set({ counts: { [WAS]: 1377 } });
    const again = await calls.countFilter(anna, { id: '10002' });
    expect(again.counts.map(({ count }) => count)).toEqual([2104, 1377]);
    expect(Date.parse(again.counts[0]!.at) - Date.parse(first)).toBeLessThan(1000);
    expect(Date.parse(again.counts[1]!.at) - Date.parse(again.counts[0]!.at)).toBeGreaterThanOrEqual(29 * DAY);
    const { hits } = await calls.quietFilters(anna, {});
    expect(hits.map(({ id, counts }) => [id, counts.map(({ count }) => count)])).toEqual([['10002', [2104, 1377]], ['10003', []]]);
    // Only the person who counted sees the numbers.
    expect((await calls.quietFilters(() => BEN, {})).hits.map(({ counts }) => counts)).toEqual([[], []]);
  });

  it('keeps the first count and the newest ones, however often a person counts', async () => {
    const { calls, tools } = desk(SAVED, { [WAS]: 5 });
    for (let day = 0; day < 30; day += 1) {
      tools.jira.set({ counts: { [WAS]: 100 + day } });
      await calls.countFilter(anna, { id: '10002' });
      // Two counts on one day leave one number for that day: the newer one.
      tools.jira.set({ counts: { [WAS]: 200 + day } });
      await calls.countFilter(anna, { id: '10002' });
      tools.later(DAY);
    }
    const { counts } = await calls.countFilter(anna, { id: '10002' });
    expect(counts.map(({ count }) => count)).toEqual([100, 229]);
    expect(kept(tools)).toHaveLength(1);
    // 61 counts leave one small value: the first count and the eleven newest.
    expect(JSON.stringify(await tools.kv.get(kept(tools)[0]!)).length).toBeLessThan(1_000);
  });

  it('starts again when the query of the filter was changed, because the two numbers are not about the same search', async () => {
    const { calls, tools } = desk(SAVED, { [WAS]: 2104 });
    await calls.countFilter(anna, { id: '10002' });
    tools.later(DAY);
    const edited = 'status WAS "In Progress" AND project = DEMO';
    tools.jira.set({ filters: SAVED.map((filter) => (filter.id === '10002' ? { ...filter, jql: edited } : filter)), counts: { [edited]: 40 } });
    // The list no longer shows the old number beside this filter.
    expect((await calls.quietFilters(anna, {})).hits[0]).toMatchObject({ id: '10002', counts: [] });
    expect((await calls.countFilter(anna, { id: '10002' })).counts.map(({ count }) => count)).toEqual([40]);
  });

  it('drops a count after 90 days', async () => {
    const { calls, tools } = desk(SAVED, { [WAS]: 2104 });
    await calls.countFilter(anna, { id: '10002' });
    tools.later(89 * DAY);
    expect((await calls.quietFilters(anna, {})).hits[0]?.counts.map(({ count }) => count)).toEqual([2104]);
    tools.later(2 * DAY);
    expect((await calls.quietFilters(anna, {})).hits[0]?.counts).toEqual([]);
    tools.jira.set({ counts: { [WAS]: 1377 } });
    expect((await calls.countFilter(anna, { id: '10002' })).counts.map(({ count }) => count)).toEqual([1377]);
  });

  it('shows kept counts for the first ten filters only', async () => {
    const twelve = Array.from({ length: 12 }, (_, n) => one(n + 1, `status was Open AND priority = ${n}`));
    const { calls } = desk(twelve);
    for (const { id } of twelve) await calls.countFilter(anna, { id });
    expect((await calls.quietFilters(anna, {})).hits.map(({ counts }) => counts.length)).toEqual([1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 0, 0]);
  });

  it('counts no filter that no change reaches', async () => {
    const { calls, tools } = desk(SAVED, { [WAS]: 2104 });
    expect(await said(() => calls.countFilter(anna, { id: '10001' }))).toBe('No change at Atlassian reaches this filter.');
    expect(tools.jira.log.map(({ method }) => method)).toEqual(['GET']);
    expect(kept(tools)).toEqual([]);
    // A filter that a change does reach is counted from the same desk.
    expect((await calls.countFilter(anna, { id: '10003' })).counts).toHaveLength(1);
  });

  it('says one plain sentence when the filter or its count can not be read, and keeps no number then', async () => {
    const { calls, tools } = desk(SAVED, { [WAS]: 2104 });
    expect(await said(() => calls.countFilter(anna, { id: '99' }))).toBe('Could not read this filter. Try again.');
    for (const bad of [{ status: 400, body: '{}' }, { status: 200, body: '{"count":"12"}' }, { status: 200, body: '{"count":-1}' }, { status: 200, body: '{"count":1.5}' }, { status: 200, body: 'not JSON' }]) {
      tools.jira.before = ({ method }) => (method === 'POST' ? { ...bad, headers: {} } : undefined);
      expect([bad.body, await said(() => calls.countFilter(anna, { id: '10002' }))]).toEqual([bad.body, 'Jira could not count this filter. Try again later.']);
    }
    expect(kept(tools)).toEqual([]);
    tools.jira.before = undefined;
    expect((await calls.countFilter(anna, { id: '10002' })).counts).toMatchObject([{ count: 2104 }]);
  });

  it('asks Jira for no count when this person or this site has no points left in this hour', async () => {
    const { calls, tools } = desk(SAVED, { [WAS]: 2104 });
    const who = ownerOf(await tools.store.salt(), ANNA);
    expect(await tools.store.book({ id: 'a-check', who, points: PERSON_HOUR, free: 0 }, { person: PERSON_HOUR, site: SITE_HOUR })).toBeNull();
    expect(await said(() => calls.countFilter(anna, { id: '10002' }))).toMatch(/^You have asked Jira enough for this hour, so try again in \d+ minutes?\.$/);
    expect(tools.jira.log.map(({ method }) => method)).toEqual(['GET']);
    // Another person on the same site still can, and in the next hour so can the first one.
    expect((await calls.countFilter(() => BEN, { id: '10002' })).counts).toHaveLength(1);
    tools.later(3_600_000);
    expect((await calls.countFilter(anna, { id: '10002' })).counts).toHaveLength(1);
  });

  it('refuses what it does not understand, before it asks Jira', async () => {
    const { calls, tools } = desk(SAVED);
    for (const input of [null, {}, { id: 10002 }, { id: '' }, { id: '1/../2' }, { id: '10002 ' }, { id: ['10002'] }, { id: '10002', jql: 'x' }]) expect([JSON.stringify(input), await said(() => calls.countFilter(anna, input))]).toEqual([JSON.stringify(input), WRONG]);
    expect(await said(() => calls.countFilter(() => ({ ...ANNA, site: '' }), { id: '10002' }))).toBe('Open the page on your Jira site.');
    expect(tools.jira.log).toEqual([]);
    tools.jira.before = () => {
      throw authenticationError();
    };
    await expect(calls.countFilter(anna, { id: '10002' })).rejects.toMatchObject({ name: 'NEEDS_AUTHENTICATION_ERR' });
  });
});
