import { kvs, WhereConditions } from '@forge/kvs';
import { afterEach, expect, expectTypeOf, it, vi } from 'vitest';
import { listSpaces, page as resolvePage, pendingWork, startScan } from '../src/deliver/page.ts';
import { approveWork, proposeWork, rejectWork, reviewWork } from '../src/deliver/work-item.ts';
import { checkShipped, closeWork } from '../src/deliver/close.ts';
import * as other from '../src/resolvers/index.ts';
import * as pending from '../src/mcp/pending.ts';
import { PROOF_MS, SCAN_MS } from '../src/store/index.ts';
import { BEN, sample } from './help/app.ts';
import { desk, projectId, reply } from './deliver-help.ts';

afterEach(() => vi.restoreAllMocks());

it.each(['getPatch', 'openWork', 'engineVersion'])('does not expose the retired %s call', async functionKey => {
  const request = { call: { functionKey, payload: {} }, context: {} } as Parameters<typeof resolvePage>[0];
  await expect(resolvePage(request)).rejects.toThrow(/no definition/);
});

it('accepts only item reviews from the agent', () => {
  expect(pending).not.toHaveProperty('requestPull');
  expect(pending.requestReview).toHaveLength(2);
});

it('keeps only the latest scan locations for the owner after the files expire', async () => {
  const { env, tools, owner } = await desk();
  const { scanId } = await startScan(env, { source: { kind: 'files', files: sample } });
  tools.later(SCAN_MS + 1);
  expect(await tools.store.openScan(owner, scanId)).toBeUndefined();
  const saved = await tools.store.openOwn(owner, 'last-scan');
  expect(saved).toMatchObject({ owner, scanId, calls: expect.arrayContaining([
    expect.objectContaining({ file: 'src/backlog.js', line: 5, date: '2027-01-30' }),
  ]) });
  expect(JSON.stringify(saved)).not.toMatch(/requestJira|return |answerText|function |fieldPaths|appName|sourceSha256/);
  tools.later(PROOF_MS - SCAN_MS);
  expect(await tools.store.openOwn(owner, 'last-scan')).toBeUndefined();
});

it('carries the resolved commit from the real scan call to the item', async () => {
  const { env, as, input } = await desk();
  const commit = '1234567' + 'a'.repeat(33);
  env.repo = async () => ({ commit, files: sample, skipped: [], found: sample.length, label: 'local' });
  const { scanId } = await startScan(env, { source: { kind: 'repo', ref: 'refs/tags/v2', url: 'https://github.com/example/sample' } });
  const { preview } = await proposeWork(env, { ...input, scanId });
  expect(preview).toContain('commit ' + commit + ' (refs/tags/v2)');
  expect(preview).toContain('We did not run a type check.');
  await expect(proposeWork(as(BEN), { ...input, scanId })).rejects.toThrow();
});

it('shows only my waiting calls across requests, scopes and decisions', async () => {
  const { env, tools, as, owner } = await desk();
  const facts = { file: 'main.js', line: 4, method: 'GET' as const, path: '/rest/agile/1.0/board/{boardId}/backlog', reads: ['issues'] };
  const [one, repeat] = await Promise.all([
    pending.requestReview(env, [facts, { ...facts, line: 5 }]), pending.requestReview(env, [facts]),
  ]);
  expect(repeat.requestId).toBe(one.requestId);
  const two = await pending.requestReview(env, [{ ...facts, line: 6 }]);
  expect(two.requestId).not.toBe(one.requestId);
  const results = tools.kv.keys().filter(key => key.startsWith('work:pending:')).map(key => ({ key }));
  const where = vi.fn().mockReturnThis();
  vi.spyOn(kvs, 'query').mockImplementation(() => {
    let second = false;
    const builder = {
      where, limit: vi.fn().mockReturnThis(),
      cursor(value: string) {
        expect(value).toBe('more');
        second = true;
        return builder;
      },
      async getMany() {
        return second ? { results } : { results: results.slice(0, 1), nextCursor: 'more' };
      },
    };
    return builder as unknown as ReturnType<typeof kvs.query>;
  });
  const page = as({ ...env.person, scopes: ['different'] });
  expect(await pendingWork(as(BEN), {})).toEqual([]);
  expect(await pendingWork(as({ ...env.person, site: 'elsewhere' }), {})).toEqual([]);
  const first = { requestId: one.requestId, index: 0 };
  const second = { requestId: one.requestId, index: 1 };
  const remaining = { requestId: two.requestId, index: 0, until: two.until, ...facts, line: 6 };
  const all = await pendingWork(page, {});
  expectTypeOf(all).items.toHaveProperty('requestId');
  expectTypeOf(all).items.not.toHaveProperty('pull');
  expect(all).toHaveLength(3);
  expect(all.filter(row => row.line === facts.line)).toHaveLength(1);
  expect(all).toContainEqual(remaining);
  expect(where).toHaveBeenLastCalledWith('key', WhereConditions.beginsWith('work:pending:' + owner + ':'));
  expect(all).toContainEqual({ ...facts, ...first, until: one.until });
  expect(all).toContainEqual({ ...facts, ...second, line: 5, until: one.until });
  const a = await reviewWork(page, { ...first, projectId });
  const b = await reviewWork(page, { ...second, projectId });
  await rejectWork(page, { proposalId: a.proposalId });
  expect(await approveWork(page, { proposalId: b.proposalId })).toHaveProperty('key');
  expect(await pendingWork(page, {})).toEqual([remaining]);
  tools.later(SCAN_MS + 1);
  expect(await pendingWork(page, {})).toEqual([]);
});

it('searches the spaces I can create in, up to 50, with no extra Jira data', async () => {
  const { env, tools } = await desk();
  const values = Array.from({ length: 51 }, (_, i) => ({ id: String(i + 1), key: 'K' + i, name: 'Demo ' + i, lead: 'private' }));
  const requests: string[] = [];
  tools.jira.before = ({ method, path }) => {
    requests.push(method + ' ' + path);
    return reply(200, { values });
  };
  const spaces = await listSpaces(env, { search: '  a&b #1 ' });
  expect(spaces).toHaveLength(50);
  expect(spaces[0]).toEqual({ id: '1', key: 'K0', name: 'Demo 0' });
  expect(requests).toEqual(['GET /rest/api/3/project/search?maxResults=50&action=create&query=a%26b%20%231']);
  values[0]!.key = '';
  await expect(listSpaces(env, { search: '' })).rejects.toThrow('read this space');
  await expect(listSpaces(env, { search: 3 })).rejects.toThrow('search');
});

it('names extra fields before doing any delivery work', async () => {
  const { env, posts } = await desk();
  const raw = { uninvited: 'private' };
  for (const call of [startScan, listSpaces, pendingWork, proposeWork, reviewWork, rejectWork, checkShipped, closeWork]) {
    await expect(call(env, raw)).rejects.toThrow('uninvited');
  }
  await expect(startScan(env, { source: { kind: 'sample', ...raw } })).rejects.toThrow('uninvited');
  await expect(startScan(env, { source: { kind: 'files', files: [raw] } })).rejects.toThrow('uninvited');
  expect(await approveWork(env, raw)).toEqual({ refused: 'Remove the extra field "uninvited".' });
  expect(posts).toEqual([]);
});

it('names extra fields on calls passed to the other page handlers', async () => {
  const forward = vi.spyOn(other, 'page').mockResolvedValue('forwarded');
  const invoke = (functionKey: string, payload: object) =>
    resolvePage({ call: { functionKey, payload }, context: {} } as Parameters<typeof resolvePage>[0]);
  for (const name of ['getRepair', 'bestInput', 'startProof', 'runStep', 'walkStep', 'finishProof', 'makePractice', 'removePractice']) {
    await expect(invoke(name, { uninvited: 'private' })).rejects.toThrow('uninvited');
  }
  expect(forward).not.toHaveBeenCalled();
  await expect(invoke('getRepair', { scanId: 'a', callId: 'b', level: 'cheap' })).resolves.toBe('forwarded');
  await expect(invoke('bestInput', { scanId: 'a', callId: 'b', scope: 'call' })).resolves.toBe('forwarded');
  await expect(invoke('startProof', { scope: 'call', play410: true })).resolves.toBe('forwarded');
  await expect(invoke('practiceSpaces', { mineOnly: true })).resolves.toBe('forwarded');
  await expect(invoke('practiceSpaces', { uninvited: true })).rejects.toThrow('uninvited');
  expect(forward).toHaveBeenCalledTimes(4);
});
