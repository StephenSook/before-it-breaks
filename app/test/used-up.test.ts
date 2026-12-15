import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { PageCalls, RunRecord } from '@bib/contracts';
import { saidBy } from '../../ui/src/calls.ts';
import { page } from '../src/deliver/page.ts';
import { checkCalls, getProof, nextBreaks, proposeWork } from '../src/mcp/index.ts';
import { watch } from '../src/watch/index.ts';
import { pretendJira } from './help/jira.ts';

// What a person reads when an allowance is used up: Jira says 429, or Forge's storage does. Everything here goes through
// the functions that Forge starts and through Forge's own packages. Only Jira and storage are pretend.

vi.setConfig({ testTimeout: 120_000 });
// Forge starts our code in the app's folder, and some of it looks there when it is loaded.
vi.hoisted(() => vi.spyOn(process, 'cwd').mockReturnValue(decodeURIComponent(new URL('..', import.meta.url).pathname).replace(/^\/(\w:)/, '$1')));

const ID = '00000000-0000-4000-8000-000000000000';
const values = new Map<string, unknown>();
let jira = pretendJira();
/** What is used up, and how often we were told so. */
let empty: 'jira' | 'storage' | undefined;
let refused = 0;
let headers: Record<string, string> = {};

const answer = (status: number, body?: unknown) => new Response(body === undefined ? null : JSON.stringify(body), { status });
/** https://developer.atlassian.com/platform/forge/storage-reference/kvs-errorhandling/ */
function storage(path: string, { key, value, options }: { key: string; value?: unknown; options?: { keyPolicy?: string } }): Response {
  if (empty === 'storage') {
    refused += 1;
    return answer(429, { code: 'RATE_LIMIT_EXCEEDED', message: 'Rate limit exceeded' });
  }
  if (path === '/api/v1/get') return values.has(key) ? answer(200, { key, value: values.get(key) }) : answer(404, { code: 'KEY_NOT_FOUND', message: 'no' });
  if (path === '/api/v1/delete') values.delete(key);
  else if (options?.keyPolicy === 'FAIL_IF_EXISTS' && values.has(key)) return answer(409, { code: 'KEY_ALREADY_EXISTS', message: 'there already' });
  else values.set(key, value);
  return answer(204);
}

const meter = { incr() {}, incrBy() {}, decr() {}, decrBy() {}, measure: () => ({ stop() {} }), set() {} };
Object.assign(globalThis, {
  __forge_runtime__: {
    metrics: { counter: () => meter, timing: () => meter, gauge: () => meter },
    tracing: { traceId: '', spanId: '' },
    lambdaContext: { getRemainingTimeInMillis: () => 25_000 },
    appContext: { permissions: { scopes: ['read:jira-work'], external: {} } },
  },
  __forge_fetch__: async (to: { type: string }, path: string, init: { method?: string; body?: string }) => {
    if (to.type === 'kvs') return storage(path, JSON.parse(init.body ?? '{}') as { key: string });
    if (empty === 'jira') {
      refused += 1;
      return new Response('{}', { status: 429, headers });
    }
    const said = await jira.ask({ method: init.method ?? 'GET', path, ...(init.body === undefined ? {} : { body: init.body }) });
    return new Response(said.body, { status: said.status, headers: said.headers });
  },
});

const SITE = 'ari:cloud:jira::site/c';
const call = (functionKey: string, payload: unknown) =>
  page({ call: { functionKey, payload }, context: { cloudId: 'c' } } as never, { principal: { accountId: 'anna' }, installContext: SITE } as never) as Promise<Record<string, unknown>>;

let ids = { scanId: '', callId: '', proofId: '' };
beforeEach(async () => {
  values.clear();
  jira = pretendJira({ boards: [{ id: 1, name: 'Board one', items: 101 }] });
  [empty, refused, headers] = [undefined, 0, {}];
  vi.spyOn(console, 'log').mockImplementation(() => {});
  const { scanId, report } = (await call('startScan', { source: { kind: 'sample' } })) as unknown as Awaited<ReturnType<PageCalls['startScan']>>;
  const callId = report.calls[0]!.id;
  const { proofId } = (await call('startProof', { scanId, callId, args: ['1'], level: 'cheap', app: '' })) as { proofId: string };
  ids = { scanId, callId, proofId };
});

/** The sentence that a person gets, by the same rule that the page has. A bare code or a line of our code gives nothing. */
async function sentence(run: () => Promise<Record<string, unknown>>): Promise<string | undefined> {
  try {
    const { say, why, stop, refused: no } = await run();
    return [say, why, stop, no].map(saidBy).find((text) => text !== undefined);
  } catch (error) {
    return saidBy(error);
  }
}

/** Each page call with an input that it takes, so that none stops before it has asked for anything. */
const inputs = (): Record<string, unknown> => {
  const { scanId, callId, proofId } = ids;
  return {
    startScan: { source: { kind: 'sample' } }, getRepair: { scanId, callId, level: 'cheap' }, bestInput: { scanId, callId },
    startProof: { scanId, callId, args: ['1'], level: 'cheap', app: '' }, runStep: { proofId, which: 'old' }, walkStep: { proofId }, finishProof: { proofId },
    makePractice: { projectId: '10000' }, removePractice: { batchId: ID }, getPatch: { scanId, callId, level: 'cheap' }, pendingWork: {},
    proposeWork: { scanId, callId, projectId: '10000', level: 'cheap' }, reviewWork: { requestId: ID, index: 0, projectId: '10000' },
    approveWork: { proposalId: ID }, rejectWork: { proposalId: ID }, openWork: { key: 'ABC-1' }, checkShipped: { openId: ID, commit: 'a'.repeat(40) }, closeWork: { closeId: ID },
    previewPull: { scanId, callId, proofId, level: 'cheap' }, openPull: { proposalId: ID, patchSha256: 'a'.repeat(64) }, pullState: { proofId },
    getWatch: {}, markWatchSeen: { id: 'a'.repeat(43) }, practiceSpaces: {},
    // workSpaces, listSpaces, quietFilters, countFilter and the panel ask Jira before storage. The Jira part below has them.
  };
};

describe('when the storage of this app is used up', () => {
  it.each(Object.keys(inputs()))('%s says it in one sentence', async (name) => {
    const input = inputs()[name];
    empty = 'storage';
    const said = await sentence(() => call(name, input));
    expect(refused, `${name} never asked storage`).toBeGreaterThan(0);
    expect(said, name).toBeDefined();
    expect(said).not.toMatch(/limit exceeded|RATE_LIMIT|\.ts|undefined/i);
  });

  it('a bare code or a line of our code is no sentence, so the test above can fail', async () => {
    for (const thrown of ['RATE_LIMIT_EXCEEDED', 'at take (pack.ts:61:3)', '']) expect(await sentence(async () => Promise.reject(new Error(thrown)))).toBeUndefined();
    expect(await sentence(async () => ({ say: 'Something went wrong on our side. Try again.' }))).toBeDefined();
  });

  it('an agent gets a sentence, and no result', async () => {
    const context = { accountId: 'anna', installContext: SITE, cloudId: 'c' };
    const call_ = [{ method: 'GET', path: '/rest/agile/1.0/board/{boardId}/backlog', file: 'src/a.js', line: 5, reads: ['total'] }];
    const tools = { getProof: () => getProof({ proof_id: ids.proofId }, context), nextBreaks: () => nextBreaks({}, context), proposeWork: () => proposeWork({ items_json: JSON.stringify(call_) }, context) };
    for (const [name, run] of Object.entries(tools)) {
      const before = await run();
      expect(before.known, name).toBe(true);
      empty = 'storage';
      refused = 0;
      const after = await run();
      expect(refused, name).toBeGreaterThan(0);
      expect(after, name).toMatchObject({ known: false, complete: false, say: expect.stringMatching(/Use the app page to check it before trying again\.$/) });
      empty = undefined;
    }
    // This one needs no storage, so it still answers.
    empty = 'storage';
    expect(await checkCalls({ calls_json: JSON.stringify(call_) }, context)).toMatchObject({ known: true });
  });

  it('the daily read leaves the old state alone and writes one line without a detail', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    empty = 'storage';
    await watch({ context: { cloudId: 'c', moduleKey: 'daily-watch' } });
    expect(refused).toBeGreaterThan(0);
    expect(warn.mock.calls).toEqual([['Daily watch busy or unavailable. Last read times are on the watch page.']]);
    expect([...values.keys()].filter((key) => key.startsWith('watch:'))).toEqual([]);
    warn.mockRestore();
  });
});

describe('when the hour of Jira points is used up', () => {
  /** Jira names the seconds until the next full hour. That is far more than one call can wait. */
  const hour = { 'retry-after': '1800', 'ratelimit-reason': 'jira-quota-global-based' };

  it.each([
    ['bestInput', () => inputs().bestInput],
    ['startProof', () => inputs().startProof],
    ['practiceSpaces', () => ({})],
    ['makePractice', () => inputs().makePractice],
    ['workSpaces', () => ({ search: '' })],
    ['listSpaces', () => ({ search: '' })],
    ['proposeWork', () => inputs().proposeWork],
    ['quietFilters', () => ({})],
    ['countFilter', () => ({ id: '1' })],
  ])('%s says it in one sentence and does not wait for the hour', async (name, input) => {
    const payload = input();
    [empty, headers] = ['jira', hour];
    const started = Date.now();
    const said = await sentence(() => call(name, payload));
    expect(refused, `${name} never asked Jira`).toBeGreaterThan(0);
    expect(said, name).toBeDefined();
    expect(said).not.toMatch(/429|\.ts|undefined/);
    expect(Date.now() - started).toBeLessThan(10_000);
  });

  it('a check in the middle ends as NOT PROVEN with a sentence, and each read names the answer 429', async () => {
    [empty, headers] = ['jira', hour];
    const { proofId } = ids;
    for (const which of ['old', 'swap', 'new'] as const) {
      const { run } = (await call('runStep', { proofId, which })) as { run: RunRecord };
      expect(run, which).toMatchObject({ state: 'cut', cutWhy: 'rate', failures: [{ status: 429 }] });
    }
    const { verdict } = (await call('finishProof', { proofId })) as { verdict: { result: string; say: string } };
    expect(verdict.result).toBe('NOT PROVEN');
    expect(saidBy({ message: verdict.say })).toBeDefined();
  });

  it('the control: the same check on a Jira with time gets its answer', async () => {
    const { run } = (await call('runStep', { proofId: ids.proofId, which: 'old' })) as { run: RunRecord };
    expect([run.state, refused]).toEqual(['ok', 0]);
  });
});
