import { CHECKER_URL } from '@bib/contracts';
import { afterEach, expect, it, vi } from 'vitest';
import * as graph from '../src/deliver/graph.ts';
import { page } from '../src/deliver/page.ts';
import * as card from '../src/deliver/receipt-card.ts';
import * as live from '../src/resolvers/live.ts';
import { ANNA, bench, rust } from './help/app.ts';
import { authenticationError } from './help/jira.ts';
import { reply } from './deliver-help.ts';

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

/** A stand-in for a signed receipt: the stubbed check reads the word back out of it. receipt-card tests sign real ones. */
const signedUrl = (word: string) => CHECKER_URL + 'signed-' + word.replace(/ /g, '-');
const titleOf = (word: string) => word + ': GET /private';
const link = graph.receiptLinkOf({ word: 'SAME ANSWER', method: 'GET', path: '/private', planFor: null, url: signedUrl('SAME ANSWER') });
const found = (title = link.title, relationship = graph.RELATIONSHIP, webUrl = link.url, next?: string) => {
  const data = { __typename: 'JiraWorkItemRemoteLink', title, webUrl, relationship };
  const edges = [{ node: { columns: [{ key: 'link', value: { data } }] } }];
  return reply(200, { data: { customQuery: { edges, pageInfo: { hasNextPage: !!next, endCursor: next } } } });
};
const failed = (code: string) => reply(200, { errors: [{ message: 'private', extensions: { code } }] });
const issue = (n: number) => ({ id: '99' + n, key: 'WORK-' + n });
const ourPath = (key: string) => `/rest/api/3/issue/${key}/remotelink?globalId=before-it-breaks%3Areceipt`;
/** Jira's answer for our global id: one link, ours unless a test changes it. */
const held = (title = link.title, { relationship = graph.RELATIONSHIP, url = link.url, globalId = graph.GLOBAL_ID } = {}) =>
  reply(200, { id: 1, globalId, relationship, object: { url, title } });

function setup(numbers = [1]) {
  const tools = bench(rust);
  const person = vi.spyOn(live, 'personOf').mockReturnValue(ANNA);
  vi.spyOn(live, 'liveTools').mockReturnValue(tools);
  const ask = vi.fn<graph.Graph['ask']>().mockResolvedValue(found());
  const site = vi.spyOn(graph, 'liveGraph').mockReturnValue({ cloudId: 'cloud', queryKey: 'registered', ask });
  const signed = vi.spyOn(card, 'receiptWord').mockImplementation(url => /signed-([A-Z-]+)$/.exec(url)?.[1]!.replace(/-/g, ' '));
  /** The link Jira holds under our global id, by work item key. Missing means the default link. */
  const links = new Map<string, ReturnType<typeof held>>();
  const jira = vi.spyOn(tools, 'ask').mockImplementation(async ({ path }) => {
    const key = /\/issue\/([^/]+)\/remotelink/.exec(path)?.[1];
    if (key) return links.get(key) ?? held();
    return reply(200, { issues: numbers.map(issue), isLast: true });
  });
  const run = (payload = {}) => page({ call: { functionKey: 'receiptItems', payload }, context: { cloudId: 'cloud' } } as never,
    { principal: { accountId: ANNA.account }, installContext: ANNA.site } as never);
  return { tools, run, ask, jira, site, person, links, signed };
}

it('searches Jira once as the person and keeps the order Jira gave the graph reads', async () => {
  const { run, tools, ask, jira, site, person, links } = setup([3, 1, 2]);
  const [different, unproven] = ['DIFFERENT ANSWER', 'NOT PROVEN'];
  ask.mockResolvedValueOnce(found(titleOf(different), graph.RELATIONSHIP, signedUrl(different)))
    .mockResolvedValueOnce(found(titleOf(unproven), graph.RELATIONSHIP, signedUrl(unproven)));
  links.set('WORK-3', held(titleOf(different), { url: signedUrl(different) }));
  links.set('WORK-1', held(titleOf(unproven), { url: signedUrl(unproven) }));
  await expect(run({ accountId: 'other' })).rejects.toThrow('accountId');
  expect(jira).not.toHaveBeenCalled();
  const result = await run();
  expect(person).toHaveBeenCalledWith(expect.objectContaining({ accountId: ANNA.account }));
  expect(site).toHaveBeenCalledWith(expect.objectContaining({ cloudId: 'cloud' }));
  const searches = jira.mock.calls.filter(([{ path }]) => path === '/rest/api/3/search/jql');
  expect(searches).toEqual([[{ method: 'POST', path: '/rest/api/3/search/jql', body: expect.any(String) }]]);
  expect(jira.mock.calls.slice(1).map(([request]) => request)).toEqual(
    ['WORK-3', 'WORK-1', 'WORK-2'].map(key => ({ method: 'GET', path: ourPath(key) })),
  );
  expect(JSON.parse(jira.mock.calls[0]![0].body!)).toEqual({
    jql: 'issue in issuesWithRemoteLinksByGlobalId("before-it-breaks:receipt") ORDER BY created DESC',
    fields: ['id', 'key'], maxResults: 10,
  });
  expect(ask.mock.calls.map(([, variables]) => variables)).toEqual([3, 1, 2].map(n => ({
    queryKey: 'registered', params: { item: 'ari:cloud:jira:cloud:issue/99' + n }, first: 25,
  })));
  expect(result).toEqual({ rows: [
    { key: 'WORK-3', word: 'DIFFERENT ANSWER' }, { key: 'WORK-1', word: 'NOT PROVEN' }, { key: 'WORK-2', word: 'SAME ANSWER' },
  ], left: 0 });
  expect(tools.lines).toEqual([{ step: 'receipt-items', rows: 3 }]);
});

it('drops a work item as soon as Jira hides it and never asks the graph for it again', async () => {
  const { run, jira, ask } = setup([]);
  jira.mockResolvedValueOnce(reply(200, { issues: [issue(1)] }));
  expect(await run()).toEqual({ rows: [{ key: 'WORK-1', word: 'SAME ANSWER' }], left: 0 });
  expect(await run()).toEqual({ rows: [], left: 0 });
  expect(ask).toHaveBeenCalledTimes(1);
});

it('shows the verdict of our own link, past another link with the same words that the graph gives first', async () => {
  const { run, ask, links } = setup();
  const different = 'DIFFERENT ANSWER';
  links.set('WORK-1', held(titleOf(different), { url: signedUrl(different) }));
  ask.mockResolvedValueOnce(found(link.title, graph.RELATIONSHIP, link.url, 'next'))
    .mockResolvedValueOnce(found(titleOf(different), graph.RELATIONSHIP, signedUrl(different)));
  expect(await run()).toEqual({ rows: [{ key: 'WORK-1', word: 'DIFFERENT ANSWER' }], left: 0 });
});

it('shows no row for a link rewritten to say SAME ANSWER over a receipt we did not sign', async () => {
  const { run, ask, links, signed } = setup();
  const forged = CHECKER_URL + 'forged';
  links.set('WORK-1', held(link.title, { url: forged }));
  ask.mockResolvedValue(found(link.title, graph.RELATIONSHIP, forged));
  expect(await run()).toEqual({ rows: [], left: 1 });
  expect(signed).toHaveBeenCalledWith(forged);
  expect(ask).not.toHaveBeenCalled();
});

it('shows no row when the title word and the signed word disagree', async () => {
  const { run, ask, links } = setup();
  const url = signedUrl('NOT PROVEN');
  links.set('WORK-1', held(link.title, { url }));
  ask.mockResolvedValue(found(link.title, graph.RELATIONSHIP, url));
  expect(await run()).toEqual({ rows: [], left: 1 });
});

it('shows no row when the graph does not hold the link that Jira holds', async () => {
  const { run, ask } = setup();
  ask.mockResolvedValueOnce(found('DIFFERENT ANSWER: GET /private'));
  expect(await run()).toEqual({ rows: [], left: 1 });
});

it.each([
  ['no link', reply(404, {})],
  ['unreadable answer', { status: 200, body: 'not json', headers: {} }],
  ['another global id', held(link.title, { globalId: 'someone:else' })],
  ['another relationship', held(link.title, { relationship: 'mentioned in' })],
  ['another address', held(link.title, { url: 'https://example.com/r#x' })],
  ['no verdict word', held('Edited: ' + link.title)],
] as const)('counts an item whose own link Jira does not hold as ours, without asking the graph: %s', async (_, answer) => {
  const { run, ask, links } = setup([2, 1]);
  links.set('WORK-2', answer as ReturnType<typeof held>);
  expect(await run()).toEqual({ rows: [{ key: 'WORK-1', word: 'SAME ANSWER' }], left: 1 });
  expect(ask).toHaveBeenCalledTimes(1);
});

it('counts an item whose own link read was lost and passes a request for access through', async () => {
  const { run, jira, tools } = setup([2, 1]);
  const routed = jira.getMockImplementation()!;
  jira.mockImplementation(async (request) => {
    if (request.path === ourPath('WORK-2')) throw new Error('private');
    return routed(request);
  });
  expect(await run()).toEqual({ rows: [{ key: 'WORK-1', word: 'SAME ANSWER' }], left: 1 });
  expect(JSON.stringify(tools.lines)).not.toContain('private');
  jira.mockImplementation(async (request) => {
    if (request.path === ourPath('WORK-2')) throw authenticationError();
    return routed(request);
  });
  await expect(run()).rejects.toMatchObject({ name: 'NEEDS_AUTHENTICATION_ERR' });
});

it.each([
  ['relationship', found(link.title, 'mentioned in')],
  ['address', found(link.title, graph.RELATIONSHIP, 'https://example.com/' + link.url)],
  ['title', found('Edited: ' + link.title)],
  ['word boundary', found('SAME ANSWERS: GET /private')],
  ['missing link', reply(200, { data: { customQuery: { edges: [], pageInfo: { hasNextPage: false } } } })],
] as const)('counts a bad or missing graph link without showing its key: %s', async (_, answer) => {
  const { run, ask, tools } = setup([2, 1]);
  ask.mockResolvedValueOnce(answer);
  expect(await run()).toEqual({ rows: [{ key: 'WORK-1', word: 'SAME ANSWER' }], left: 1 });
  expect(tools.lines).toEqual([{ step: 'receipt-items', rows: 1 }]);
});

it('keeps looking past an unrelated title and stops after four pages', async () => {
  const { run, ask } = setup();
  const other = found('Edited', graph.RELATIONSHIP, link.url, 'next');
  ask.mockResolvedValueOnce(other).mockResolvedValueOnce(found()).mockResolvedValue(other);
  expect(await run()).toEqual({ rows: [{ key: 'WORK-1', word: 'SAME ANSWER' }], left: 0 });
  expect(ask.mock.calls[1]![1]).toMatchObject({ after: 'next' });
  expect(await run()).toEqual({ rows: [], left: 1 });
  expect(ask).toHaveBeenCalledTimes(6);
});

it('reports an unregistered site or a lasting error for every graph read', async () => {
  const { run, site, ask, jira } = setup([1, 2]);
  site.mockReturnValueOnce(undefined);
  const unavailable = { rows: [], left: 0, say: graph.GRAPH_SAY.unavailable };
  expect(await run()).toEqual(unavailable);
  expect(jira).not.toHaveBeenCalled();
  ask.mockResolvedValue(failed('FEATURE_UNAVAILABLE'));
  expect(await run()).toEqual(unavailable);
  ask.mockResolvedValueOnce(found());
  expect(await run()).toEqual({ rows: [{ key: 'WORK-1', word: 'SAME ANSWER' }], left: 1 });
});

it('counts a temporary error without logging its text and passes requests for access through', async () => {
  const { run, ask, jira, tools } = setup();
  ask.mockResolvedValueOnce(failed('TEMPORARY'));
  expect(await run()).toEqual({ rows: [], left: 1 });
  expect(tools.lines).toEqual([{ step: 'receipt-items', rows: 0 }]);
  ask.mockRejectedValueOnce(authenticationError());
  await expect(run()).rejects.toMatchObject({ name: 'NEEDS_AUTHENTICATION_ERR' });
  jira.mockRejectedValueOnce(authenticationError());
  await expect(run()).rejects.toMatchObject({ name: 'NEEDS_AUTHENTICATION_ERR' });
});

it('does not report a failed or unreadable search as an empty list', async () => {
  const { run, jira, ask } = setup();
  for (const answer of [reply(403, {}), reply(200, {}), reply(200, { issues: [{ id: '99' }] })]) {
    jira.mockResolvedValueOnce(answer);
    expect(await run()).toMatchObject({ rows: [], say: expect.stringContaining('Could not read') });
  }
  expect(ask).not.toHaveBeenCalled();
});

it('reads at most ten items with three workers and gives each graph read a time limit', async () => {
  vi.useFakeTimers();
  const { run, ask, jira } = setup(Array.from({ length: 11 }, (_, i) => i + 1));
  ask.mockImplementation(() => new Promise(() => {}));
  const result = run();
  await vi.advanceTimersByTimeAsync(1);
  expect(ask).toHaveBeenCalledTimes(3);
  await vi.advanceTimersByTimeAsync(4 * graph.GRAPH_MS);
  expect(await result).toEqual({ rows: [], left: 10 });
  expect(ask).toHaveBeenCalledTimes(10);
  // One search and one read of our own link for each of the ten items.
  expect(jira).toHaveBeenCalledTimes(11);
  expect(vi.getTimerCount()).toBe(0);
});

it('shares 22 seconds with Jira and counts unfinished items without losing a finished row', async () => {
  vi.useFakeTimers();
  const { run, jira, ask } = setup();
  jira.mockImplementationOnce(() => new Promise(done => setTimeout(() => done(reply(200, { issues: [1, 2, 3, 4, 5].map(issue) })), 21_000)));
  ask.mockResolvedValueOnce(found()).mockImplementation(() => new Promise(() => {}));
  const [result] = await Promise.all([run(), vi.advanceTimersByTimeAsync(22_000)]);
  expect(result).toEqual({ rows: [{ key: 'WORK-1', word: 'SAME ANSWER' }], left: 4 });
  expect(ask).toHaveBeenCalledTimes(4);
  expect(vi.getTimerCount()).toBe(0);
});

it('bounds a stalled search without reporting an empty list', async () => {
  vi.useFakeTimers();
  const { run, jira, ask } = setup();
  jira.mockImplementation(() => new Promise(() => {}));
  const [result] = await Promise.all([run(), vi.advanceTimersByTimeAsync(22_000)]);
  expect(result).toMatchObject({ rows: [], say: expect.stringContaining('Could not read') });
  expect(ask).not.toHaveBeenCalled();
  expect(vi.getTimerCount()).toBe(0);
});

it('does not start a graph read after the deadline, even if the timer runs late', async () => {
  const { run, tools, jira, ask } = setup();
  jira.mockImplementationOnce(async () => {
    tools.later(25_000);
    return reply(200, { issues: [issue(1)] });
  });
  expect(await run()).toEqual({ rows: [], left: 1 });
  expect(ask).not.toHaveBeenCalled();
});
