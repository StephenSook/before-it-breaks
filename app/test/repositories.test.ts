import { afterEach, expect, it, vi } from 'vitest';
import { InputError } from '../src/input/index.ts';
import { makeCalls } from '../src/resolvers/calls.ts';
import { ANNA, bench, rust, sample, shape } from './help/app.ts';

const read = vi.hoisted(() => vi.fn<typeof fetch>());
vi.mock('@forge/api', () => ({ fetch: read }));
afterEach(() => read.mockReset());

const person = () => ANNA;
const owner = 'Maker';
const commit = 'ca01ab23'.repeat(5);
const repo = (name: string) => ({ full_name: owner + '/' + name, private: false, archived: false, fork: false });
function setup(files = sample) {
  const tools = bench(rust);
  const load = vi.fn(async () => ({ files, commit, found: files.length, skipped: [], label: 'github.com/Maker/app@HEAD' }));
  const calls = makeCalls({ tools: () => tools, sample: () => sample, repo: load });
  return { calls, tools, load };
}

it('keeps the sample and ordinary scans available after all repository reads are used', async () => {
  const { calls, tools, load } = setup();
  tools.later(3_600_000 - tools.clock() % 3_600_000);
  const readOne = () => calls.scanRepository(person, { project: 'Maker/app' });
  for (let n = 0; n < 60; n++) await readOne();
  await expect(readOne()).rejects.toThrow(/60 repository reads.*minutes?\.$/);
  expect(load).toHaveBeenCalledTimes(60);
  expect(await calls.startScan(person, { source: { kind: 'sample' } })).toHaveProperty('scanId');
  expect(await calls.startScan(person, { source: { kind: 'repo', url: 'https://github.com/Maker/app', ref: commit } })).toHaveProperty('scanId');
  tools.later(3_600_000);
  expect(await readOne()).toHaveProperty('commit');
});

it('lists only the public repositories of the named owner in push order and counts exclusions once', async () => {
  read.mockResolvedValueOnce(Response.json([
    repo('z'), { ...repo('copy'), fork: true }, { ...repo('old'), archived: true },
    { ...repo('both'), archived: true, fork: true }, { ...repo('hidden'), private: true }, repo('a'),
  ]));
  const { calls, tools } = setup();
  expect(await calls.listRepositories(person, { owner: 'maker', page: 1 })).toEqual({
    projects: ['Maker/z', 'Maker/a'], skipped: 3, more: false,
  });
  const [address, init] = read.mock.calls[0]!;
  const url = new URL(String(address));
  expect(url.origin + url.pathname).toBe('https://api.github.com/users/maker/repos');
  expect(Object.fromEntries(url.searchParams)).toEqual({ type: 'owner', sort: 'pushed', direction: 'desc', per_page: '100', page: '1' });
  expect(new Headers(init?.headers).get('accept')).toBe('application/vnd.github+json');
  expect(new Headers(init?.headers).has('authorization')).toBe(false);
  expect(tools.jira.log).toEqual([]);
  expect(tools.kv.keys().filter(key => /:repositories:\d+$/.test(key))).toHaveLength(1);
  expect(tools.kv.keys().filter(key => key !== 'salt' && !key.startsWith('starts:'))).toEqual([]);
});

it('rejects page four and charges each listing against the same allowance as a read', async () => {
  const { calls, tools, load } = setup();
  tools.later(3_600_000 - tools.clock() % 3_600_000);
  const page = (page: number) => calls.listRepositories(person, { owner, page });
  await expect(page(4)).rejects.toThrow();
  expect(read).not.toHaveBeenCalled();
  read.mockImplementation(async () => Response.json([]));
  for (let n = 0; n < 59; n++) await page(1);
  await page(3);
  await expect(page(1)).rejects.toThrow(/60 repository reads/);
  await expect(calls.scanRepository(person, { project: 'Maker/app' })).rejects.toThrow(/60 repository reads/);
  expect(read).toHaveBeenCalledTimes(60);
  expect(load).not.toHaveBeenCalled();
});

it('leaves out malformed and foreign projects and asks for another page after a full page of forks', async () => {
  const { calls } = setup();
  read.mockResolvedValueOnce(Response.json(Array.from({ length: 100 }, (_, i) => ({ ...repo('f' + i), fork: true }))))
    .mockResolvedValueOnce(Response.json([repo('a/b'), repo('..'), { ...repo('ok'), full_name: 'other/app' }, repo('real')]));
  expect(await calls.listRepositories(person, { owner, page: 1 })).toEqual({ projects: [], skipped: 100, more: true });
  expect(await calls.listRepositories(person, { owner, page: 2 })).toEqual({ projects: ['Maker/real'], skipped: 0, more: false });
  expect(String(read.mock.calls[1]![0])).toContain('page=2');
});

it.each([[404, 'missing'], [403, 'network'], [429, 'limited'], [503, 'network']] as const)(
  'keeps HTTP %i out of the owner reply', async (status, error) => {
    read.mockResolvedValueOnce(new Response('raw failure', { status }));
    expect(await setup().calls.listRepositories(person, { owner, page: 1 })).toEqual({ error });
    expect(read).toHaveBeenCalledTimes(1);
  },
);

it('turns a broken listing into a failure, never an empty list', async () => {
  read.mockRejectedValueOnce(new Error('raw failure')).mockResolvedValueOnce(Response.json({}));
  const { calls } = setup();
  for (const page of [1, 2]) expect(await calls.listRepositories(person, { owner, page })).toEqual({ error: 'network' });
});

it('rejects addresses, extra fields and multiple projects before any read', async () => {
  const { calls, load } = setup();
  for (const input of [{ owner: '../other', page: 1 }, { owner, page: -1 }, { owner, page: 1, ref: 'main' }]) {
    await expect(calls.listRepositories(person, input)).rejects.toThrow();
  }
  for (const project of ['../x', 'Maker/..', 'Maker/a.git', 'Maker/a/b', ['Maker/a', 'Maker/b']]) {
    await expect(calls.scanRepository(person, { project })).rejects.toThrow();
  }
  await expect(calls.scanRepository(person, { project: 'Maker/a', projects: [] })).rejects.toThrow();
  expect(read).not.toHaveBeenCalled();
  expect(load).not.toHaveBeenCalled();
});

it('runs only the finder, counts report-only calls and returns the earliest catalogue day and actual commit', async () => {
  const files = [...sample, { path: 'extra.js', text: "fetch('/rest/api/3/search');" }];
  const { calls, tools, load } = setup(files);
  const repair = vi.spyOn(tools.engine, 'repair');
  expect(await calls.scanRepository(person, { project: 'Maker/app' })).toEqual({
    commit, count: 3, earliest: '2025-05-01', partial: false,
  });
  expect(load).toHaveBeenCalledWith('https://github.com/Maker/app');
  expect(tools.jira.log).toEqual([]);
  expect(repair).not.toHaveBeenCalled();
  repair.mockRestore();
  expect(tools.kv.keys().filter(key => key !== 'salt' && !key.startsWith('starts:'))).toEqual([]);
});

it('counts moved paging calls apart from retirements and ignores their old dates', async () => {
  const search = shape('S14').files;
  const board = { path: 'board.js', text: "import api, { route } from '@forge/api';\n" +
    'export async function read(id, startAt) {\n' +
    '  const res = await api.asUser().requestJira(route`/rest/software/1.0/board/${id}/backlog?startAt=${startAt}`);\n' +
    '  return (await res.json()).issues;\n}' };
  const sweep = (files: typeof sample) => setup(files).calls.scanRepository(person, { project: 'Maker/app' });
  expect(await sweep(search)).toEqual({ commit, count: 0, moved: 1, earliest: null, partial: false });
  expect(await sweep([...search, board, ...sample])).toEqual({
    commit, count: 2, moved: 2, earliest: '2027-01-30', partial: false,
  });
});

it('counts a readable file with no calls without requiring a saved scan', async () => {
  const { calls } = setup([{ path: 'app.js', text: 'export const n = 1;' }]);
  expect(await calls.scanRepository(person, { project: 'Maker/empty' })).toEqual({ count: 0, earliest: null, partial: false, commit });
});

it('distinguishes an unreadable repository from a scan with no matches', async () => {
  const { calls, load } = setup();
  for (const error of ['too-big', 'no-code', 'not-found', 'timeout'] as const) {
    load.mockRejectedValueOnce(new InputError(error));
    expect(await calls.scanRepository(person, { project: 'Maker/app' })).toEqual({ error });
  }
});

it('keeps storage and engine failures on one row, but passes on the access prompt', async () => {
  const { calls, tools, load } = setup();
  const scan = () => calls.scanRepository(person, { project: 'Maker/app' });
  const failed = new Error('private details');
  vi.spyOn(tools.store, 'start').mockRejectedValueOnce(failed);
  expect(await scan()).toEqual({ error: 'network' });
  const engine = vi.spyOn(tools.engine, 'scan').mockImplementationOnce(() => { throw failed; });
  try {
    expect(await scan()).toEqual({ error: 'network' });
  } finally {
    engine.mockRestore();
  }
  const prompt = Object.assign(new Error(), { name: 'NEEDS_AUTHENTICATION_ERR' });
  load.mockRejectedValueOnce(prompt);
  await expect(scan()).rejects.toBe(prompt);
  expect(tools.kv.keys().filter(key => /:repositories:\d+$/.test(key))).toEqual([]);
  expect(await scan()).toHaveProperty('commit');
});

it.each([
  [403, {}, 'network'],
  [403, { 'x-ratelimit-reset': '1800000000' }, 'network'],
  [403, { 'retry-after': '15' }, 'limited'],
  [429, {}, 'limited'],
] as const)('classifies HTTP %i during a download using the limit headers', async (status, headers, error) => {
  const calls = makeCalls({ tools: () => bench(rust), sample: () => [] });
  read.mockResolvedValueOnce(new Response('', { status, headers }));
  expect(await calls.scanRepository(person, { project: 'Maker/app' })).toMatchObject({ error });
  expect(read).toHaveBeenCalledTimes(1);
});

it('separates an empty repository from a missing one in the table', async () => {
  const calls = makeCalls({ tools: () => bench(rust), sample: () => [] });
  read.mockResolvedValueOnce(new Response('0000')).mockResolvedValueOnce(new Response('', { status: 404 }));
  expect(await calls.scanRepository(person, { project: 'Maker/empty' })).toEqual({ error: 'empty-repo' });
  expect(await calls.scanRepository(person, { project: 'Maker/missing' })).toEqual({ error: 'not-found' });
});

it('passes the reset on a listing and the shorter retry time on a download', async () => {
  const reset = '2026-12-17T14:08:00.000Z';
  const headers = { 'x-ratelimit-reset': String(Date.parse(reset) / 1000) };
  const calls = makeCalls({ tools: () => bench(rust), sample: () => [] });
  read.mockResolvedValueOnce(new Response('', { status: 429, headers }))
    .mockResolvedValueOnce(new Response('', { status: 403, headers: { ...headers, 'retry-after': '15' } }));
  expect(await calls.listRepositories(person, { owner, page: 1 })).toEqual({ error: 'limited', retryAt: reset });
  vi.useFakeTimers({ toFake: ['Date'] }).setSystemTime(new Date('2026-12-17T14:02:00Z'));
  try {
    expect(await calls.scanRepository(person, { project: 'Maker/app' })).toEqual({
      error: 'limited', retryAt: '2026-12-17T14:02:15.000Z',
    });
  } finally {
    vi.useRealTimers();
  }
});

it('recognizes the limit during a repository download without retrying', async () => {
  const tools = bench(rust);
  const calls = makeCalls({ tools: () => tools, sample: () => [] });
  read.mockResolvedValueOnce(new Response('', { status: 403, headers: { 'x-ratelimit-remaining': '0' } }));
  expect(await calls.scanRepository(person, { project: 'Maker/app' })).toEqual({ error: 'limited' });
  expect(read).toHaveBeenCalledTimes(1);
});

it('keeps a repository with only untraced text out of the clean group', async () => {
  const { calls } = setup([{ path: 'only.ts', text: "mystery('/rest/api/3/search');" }]);
  expect(await calls.scanRepository(person, { project: 'Maker/app' })).toEqual({ commit, count: 0, earliest: null, partial: false, untraced: true });
});

it('opens a scan with only untraced text and no repair choice', async () => {
  const files = [{ path: 'only.ts', text: "mystery('/rest/api/3/search');" }];
  const { calls } = setup(files);
  const { scanId, report } = await calls.startScan(person, { source: { kind: 'files', files } });
  expect(report).toMatchObject({
    untraced: [{ file: 'only.ts', line: 1, entryId: 'GET /rest/api/3/search', path: '/rest/api/3/search' }],
    calls: [], reportOnly: [], unreadable: [], otherAtlassianCalls: 0,
  });
  await expect(calls.getRepair(person, { scanId, callId: report.untraced![0]!.entryId, level: 'cheap' }))
    .rejects.toThrow(/do not know this call/);
});

it('filters untraced repository rows to Jira and JSM even when capped', async () => {
  const confluence = "mystery('/wiki/rest/api/content/1');\n".repeat(51);
  const summary = (text: string) => setup([{ path: 'app.ts', text }]).calls.scanRepository(person, { project: 'Maker/app' });
  expect(await summary(confluence)).toEqual({ commit, count: 0, earliest: null, partial: false });
  expect(await summary(confluence + "mystery('/rest/servicedeskapi/insight/workspace');")).toMatchObject({ count: 0, untraced: true });
});

it('keeps the no-jira stop for plain identifiers and releases the hourly scan', async () => {
  const { calls, tools } = setup();
  const files = [{ path: 'app.ts', text: 'const teams = await loadTeams();' }];
  await expect(calls.startScan(person, { source: { kind: 'files', files } })).rejects.toThrow(/no Jira calls/);
  expect(tools.kv.keys().filter(key => key.includes(':scans:'))).toEqual([]);
});
