import { CHECKER_URL } from '@bib/contracts';
import { kvs, WhereConditions } from '@forge/kvs';
import { afterEach, expect, it, vi } from 'vitest';
import * as graph from '../src/deliver/graph.ts';
import { page } from '../src/deliver/page.ts';
import * as live from '../src/resolvers/live.ts';
import { forgeKv } from '../src/store/forge.ts';
import { put } from '../src/store/pack.ts';
import { ANNA, bench, rust } from './help/app.ts';
import { authenticationError } from './help/jira.ts';
import { reply } from './deliver-help.ts';

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

const link = graph.receiptLinkOf({ word: 'SAME ANSWER', method: 'GET', path: '/private', planFor: null, url: CHECKER_URL + 'private' });
const found = (title = link.title, relationship = graph.RELATIONSHIP) => {
  const data = { __typename: 'JiraWorkItemRemoteLink', title, webUrl: link.url, relationship };
  const edges = [{ node: { columns: [{ key: 'link', value: { data } }] } }];
  return reply(200, { data: { customQuery: { edges, pageInfo: { hasNextPage: false } } } });
};
const failed = (code: string) => reply(200, { errors: [{ message: 'private', extensions: { code } }] });

function setup() {
  const tools = bench(rust);
  const person = vi.spyOn(live, 'personOf').mockReturnValue(ANNA);
  vi.spyOn(live, 'liveTools').mockReturnValue(tools);
  const ask = vi.fn<graph.Graph['ask']>().mockResolvedValue(found());
  const site = vi.spyOn(graph, 'liveGraph').mockReturnValue({ cloudId: 'cloud', queryKey: 'registered', ask });
  const get = vi.spyOn(forgeKv, 'get').mockImplementation(tools.kv.get);
  const where = vi.fn().mockReturnThis();
  const limit = vi.fn().mockReturnThis();
  vi.spyOn(kvs, 'query').mockReturnValue({
    where, limit,
    async getMany() {
      const keys = await tools.kv.list('work:link:', 50);
      return { results: keys.map(key => ({ key })) };
    },
  } as unknown as ReturnType<typeof kvs.query>);
  const save = (n: number, note = link, ttlMs = 60_000) =>
    put(tools.kv, 'work:link:WORK-' + n, { ...note, at: n }, { now: tools.clock(), ttlMs });
  const jira = vi.spyOn(tools, 'ask').mockImplementation(async ({ path }) => {
    const n = /WORK-(\d+)/.exec(path)![1]!;
    return reply(200, { key: 'WORK-' + n, id: '99' + n, fields: { summary: 'private' } });
  });
  const run = (payload = {}) => page({ call: { functionKey: 'receiptItems', payload }, context: { cloudId: 'cloud' } } as never,
    { principal: { accountId: ANNA.account }, installContext: ANNA.site } as never);
  return { tools, run, save, ask, jira, site, person, get, where, limit };
}

it('lists only graph receipt links, newest first, with the person and site from the resolver', async () => {
  const { run, tools, save, ask, jira, site, person, where, limit } = setup();
  await save(2);
  await save(1);
  await save(3, { ...link, title: 'DIFFERENT ANSWER: GET /private' });
  ask.mockImplementation(async (_, variables) => {
    const { item } = (variables as { params: { item: string } }).params;
    if (item.endsWith('/993')) return found('Edited');
    return item.endsWith('/992') ? found() : found('Design', 'mentioned in');
  });
  await expect(run({ accountId: 'other' })).rejects.toThrow('accountId');
  expect(jira).not.toHaveBeenCalled();
  expect(await run()).toEqual({ rows: [{ key: 'WORK-3', word: 'DIFFERENT ANSWER' }, { key: 'WORK-2', word: 'SAME ANSWER' }], left: 1 });
  expect(person).toHaveBeenCalledWith(expect.objectContaining({ accountId: ANNA.account }));
  expect(site).toHaveBeenCalledWith(expect.objectContaining({ cloudId: 'cloud' }));
  expect(where).toHaveBeenCalledWith('key', WhereConditions.beginsWith('work:link:'));
  expect(limit).toHaveBeenCalledWith(50);
  expect(jira.mock.calls.map(([request]) => request)).toEqual([3, 2, 1].map(n => ({ method: 'GET', path: '/rest/api/3/issue/WORK-' + n + '?fields=summary' })));
  expect(ask.mock.calls.map(([, variables]) => variables)).toEqual([3, 2, 1].map(n => ({
    queryKey: 'registered', params: { item: 'ari:cloud:jira:cloud:issue/99' + n }, first: 25,
  })));
  expect(tools.lines).toEqual([{ step: 'receipt-items', rows: 2 }]);
});

it('omits forbidden and absent items without asking the graph or counting them', async () => {
  const { run, save, ask, jira } = setup();
  await save(1);
  await save(2);
  jira.mockResolvedValueOnce(reply(403, {})).mockResolvedValueOnce(reply(404, {}));
  expect(await run()).toEqual({ rows: [], left: 0 });
  expect(ask).not.toHaveBeenCalled();
});

it('reads at most 50 notes and keeps the latest ten after expiry and address checks', async () => {
  const { tools, run, save, jira, get } = setup();
  await put(tools.kv, 'other', link, { now: tools.clock(), ttlMs: 60_000 });
  for (let n = 1; n <= 48; n++) await save(n);
  await save(49, { ...link, url: 'https://example.com/' });
  await save(50, link, 1);
  await save(51);
  tools.later(2);
  const rows = Array.from({ length: 10 }, (_, i) => ({ key: 'WORK-' + (48 - i), word: 'SAME ANSWER' }));
  expect(await run()).toEqual({ rows, left: 0 });
  expect(get).toHaveBeenCalledTimes(50);
  expect(jira).toHaveBeenCalledTimes(10);
});

it('reports an unregistered site or a lasting graph error without claiming an empty list', async () => {
  const { run, site, save, ask, jira } = setup();
  await save(1);
  site.mockReturnValueOnce(undefined);
  const unavailable = { rows: [], left: 0, say: graph.GRAPH_SAY.unavailable };
  expect(await run()).toEqual(unavailable);
  expect(jira).not.toHaveBeenCalled();
  ask.mockResolvedValue(failed('FEATURE_UNAVAILABLE'));
  expect(await run()).toEqual(unavailable);
});

it('counts a temporary error without logging its text and passes requests for access through', async () => {
  const { run, save, ask, tools } = setup();
  await save(1);
  ask.mockResolvedValueOnce(failed('TEMPORARY'));
  expect(await run()).toEqual({ rows: [], left: 1 });
  expect(tools.lines).toEqual([{ step: 'receipt-items', rows: 0 }]);
  ask.mockRejectedValueOnce(authenticationError());
  await expect(run()).rejects.toMatchObject({ name: 'NEEDS_AUTHENTICATION_ERR' });
});

it('bounds stalled Jira reads, keeps a completed row and counts everything left unfinished', async () => {
  vi.useFakeTimers();
  const { run, save, jira, ask } = setup();
  for (let n = 1; n <= 10; n++) await save(n);
  jira.mockResolvedValueOnce(reply(200, { key: 'WORK-10', id: '10' })).mockImplementation(() => new Promise(() => {}));
  const [result] = await Promise.all([run(), vi.advanceTimersByTimeAsync(24_999)]);
  expect(jira.mock.calls.length).toBeLessThanOrEqual(4);
  expect(ask).toHaveBeenCalledTimes(1);
  expect(result).toEqual({ rows: [{ key: 'WORK-10', word: 'SAME ANSWER' }], left: 9 });
  expect(vi.getTimerCount()).toBe(0);
});

it('gives a stalled graph read only its share of the time', async () => {
  vi.useFakeTimers();
  const { run, save, ask } = setup();
  for (let n = 1; n <= 10; n++) await save(n);
  ask.mockImplementation(() => new Promise(() => {}));
  const [result] = await Promise.all([run(), (async () => {
    await vi.advanceTimersByTimeAsync(1);
    expect(ask.mock.calls.length).toBeGreaterThanOrEqual(2);
    expect(ask.mock.calls.length).toBeLessThanOrEqual(3);
    await vi.advanceTimersByTimeAsync(24_998);
  })()]);
  expect(ask).toHaveBeenCalledTimes(10);
  expect(result).toEqual({ rows: [], left: 10 });
  expect(vi.getTimerCount()).toBe(0);
});

it('bounds a stalled storage read without reporting an empty list', async () => {
  vi.useFakeTimers();
  const { run, save, get, jira } = setup();
  await save(1);
  get.mockImplementation(() => new Promise(() => {}));
  const [result] = await Promise.all([run(), vi.advanceTimersByTimeAsync(24_999)]);
  expect(result).toMatchObject({ rows: [], say: expect.stringContaining('Could not read') });
  expect(jira).not.toHaveBeenCalled();
  expect(vi.getTimerCount()).toBe(0);
});

it('does not start a graph read after the deadline, even if the timer runs late', async () => {
  const { run, tools, save, jira, ask } = setup();
  await save(1);
  jira.mockImplementationOnce(async () => {
    tools.later(25_000);
    return reply(200, { key: 'WORK-1', id: '1' });
  });
  expect(await run()).toEqual({ rows: [], left: 1 });
  expect(ask).not.toHaveBeenCalled();
});
