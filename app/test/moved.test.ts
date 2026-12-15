import { expect, it, vi } from 'vitest';
import { ANNA, bench, rust, start } from './help/app.ts';
import { finishProof, runStep, walkStep } from '../src/proof/check.ts';

const board = 'route`/rest/software/1.0/board/${boardId}/backlog?maxResults=50`';
const search = "route`/rest/api/3/search/jql`, { method: 'POST', body: JSON.stringify({ jql: 'project = GREEN', maxResults: 50 }) }";
async function check(items: number, request = board, total = 'page.total || page.issues.length', fault?: 'walk' | 'pins' | 'control' | 'different-ids' | 'grew' | 'app') {
  const tools = bench(rust, { items });
  tools.receipt = vi.fn(async () => 'must not sign');
  const files = [{ path: 'src/load.js', text: `import api, { route } from '@forge/api';
export async function load(boardId) {
  const response = await api.${fault === 'app' ? 'asApp' : 'asUser'}().requestJira(${request});
  const page = await response.json();
  return { total: ${total}, issues: page.issues };
}` }];
  const proofId = await start(tools, { files, args: ['1'] });
  const run = (which: 'old' | 'new' | 'swap') => runStep(tools, ANNA, { proofId, which });
  await run('old');
  await expect(run('swap')).rejects.toThrow();
  await expect(walkStep(tools, ANNA, { proofId })).rejects.toThrow();
  if (fault === 'different-ids') tools.jira.before = ({ path }) => {
    if (!path.endsWith('backlog?maxResults=50')) return;
    const issues = Array.from({ length: 50 }, (_, i) => ({ id: String(1000 + i) }));
    return { status: 200, headers: {}, body: JSON.stringify({ issues, isLast: false, nextPageToken: 'next' }) };
  };
  await run('new');
  if (fault === 'grew') tools.jira.set({ items: items + 30 });
  await walkStep(tools, ANNA, { proofId });
  const open = tools.store.openReads.bind(tools.store);
  const walk = tools.store.openWalk.bind(tools.store);
  if (fault === 'walk') tools.store.openWalk = async (id) => ({ ...(await walk(id))!, failures: 1 });
  if (fault === 'pins' || fault === 'control') tools.store.openReads = async (id) => {
    const reads = await open(id);
    if (fault === 'pins') reads.new!.run.seed++;
    else reads.new!.controls = [];
    return reads;
  };
  const finish = () => finishProof(tools, ANNA, { proofId });
  const first = await finish();
  expect(first.verdict.result).toBe('NOT PROVEN');
  expect(first.swap.result).toBe('NOT PROVEN');
  expect(first.receipt).toBeUndefined();
  expect(await finish()).toEqual(first);
  expect(tools.receipt).not.toHaveBeenCalled();
  return { moved: first.moved, log: tools.jira.log };
}

it('compares a page with a full ID count, without an old-call verdict or receipt', async () => {
  const { moved } = await check(4641);
  expect(moved).toMatchObject({ result: 'differs', app: 50, counted: 4641, repaired: 4641 });
});
it('uses the POST body for the independent walk and keeps zero', async () => {
  const { moved, log } = await check(101, search, 'page.total ?? 0');
  expect(log.some(({ path, method, query }) => path.endsWith('/search/jql') && method === 'GET' && new URLSearchParams(query).get('jql') === 'project = GREEN')).toBe(true);
  expect(moved).toMatchObject({ result: 'differs', app: 0, counted: 101, repaired: 101 });
});
it('names no number when the list changed while we counted it', async () => {
  expect((await check(101, board, undefined, 'grew')).moved).toEqual({ result: 'NOT PROVEN', why: 'The list changed while we counted it. Try again.' });
});
it('cannot show the short page mistake on one page', async () => {
  expect((await check(50)).moved).toMatchObject({ result: 'NOT PROVEN', why: 'Try a list with more than one page.' });
});
it('keeps agreement separate from a signed verdict', async () => {
  expect((await check(101, board, 'page.total ?? 101')).moved?.result).toBe('agrees');
});
it('does not call a list short if it grew after its last page', async () => {
  expect((await check(30, board, undefined, 'grew')).moved?.result).toBe('NOT PROVEN');
});
it('checks the same user view even when the code asks as an app', async () => {
  expect((await check(101, board, undefined, 'app')).moved?.result).toBe('differs');
});
it.each(['walk', 'pins', 'control', 'different-ids'] as const)('rejects bad evidence for %s', async (fault) => {
  expect((await check(101, board, undefined, fault)).moved?.result).toBe('NOT PROVEN');
});
