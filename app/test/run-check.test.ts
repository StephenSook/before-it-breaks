import { generateKeyPairSync } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { afterEach, expect, it, vi } from 'vitest';
import { CHECKER_URL, type Check } from '@bib/contracts';
import { RECORDED } from '../../web/recorded.ts';
import { engine as checker } from '../../web/tests/samples.ts';
import { getProof, nextBreaks, runCheck } from '../src/index.ts';
import { WHO_AM_I } from '../src/jira/ask.ts';
import { PERSON_HOUR, SITE_HOUR } from '../src/proof/budget.ts';
import { ownerOf } from '../src/proof/check.ts';
import { receiptWriter } from '../src/receipt.ts';
import * as live from '../src/resolvers/live.ts';
import { forgeKv } from '../src/store/forge.ts';
import { ANNA, BEN, bench, rust } from './help/app.ts';
import { authenticationError, type Pretend } from './help/jira.ts';

afterEach(() => vi.restoreAllMocks());
vi.setConfig({ testTimeout: 90_000 });
const context = { accountId: ANNA.account, installContext: ANNA.site };
const consent = 'Sample app. Open Before It Breaks in Jira once and allow it, then ask again.';
const boards = [{ id: 2, name: 'Smaller', items: 71 }, { id: 9, name: 'Larger', items: 5101 }];

function setup(options: Pretend = { boards }) {
  const tools = bench(rust, options);
  const { privateKey, publicKey } = generateKeyPairSync('ed25519');
  tools.receipt = receiptWriter(rust, JSON.stringify({
    name: 'local', pkcs8: privateKey.export({ type: 'pkcs8', format: 'der' }).toString('base64'),
  }))!;
  vi.spyOn(live, 'personOf').mockImplementation(({ accountId, installContext }) => ({
    account: String(accountId), site: String(installContext), scopes: ANNA.scopes,
  }));
  vi.spyOn(live, 'liveTools').mockReturnValue(tools);
  vi.spyOn(forgeKv, 'get').mockImplementation(tools.kv.get);
  vi.spyOn(forgeKv, 'set').mockImplementation(tools.kv.set);
  vi.spyOn(forgeKv, 'delete').mockImplementation(tools.kv.delete);
  return { tools, local: publicKey.export({ format: 'jwk' }).x! };
}

it('runs the sample on the largest suitable board and returns its signed result to the caller alone', async () => {
  const { tools, local } = setup();
  const answer = await runCheck({ context: { accountId: BEN.account }, orgId: 'other' }, context);
  expect(answer).toMatchObject({
    tool: 'run-check', known: true, complete: true, word: 'SAME ANSWER', boardId: '9',
    counts: { old: 5101, swap: 'no total', new: 5101, counted: 5101 },
    proofId: expect.any(String), checkedAt: expect.stringMatching(/Z$/), say: expect.stringContaining('approximate'),
  });
  // The agent repeats say word for word. It carries the counts in the page's words, never our names for the reads.
  expect(answer.say).toMatch(/^Sample app\. App today 5,101\. New address only: no total\. Repaired about 5,101\. Counted one by one 5,101\. /);
  expect(String(answer.say)).not.toMatch(/\b(old|swap|new|counted):/);
  expect(tools.lines.map(l => l.step)).toEqual([
    'scan', 'pick', 'start', 'old', 'swap', 'new', 'old2', 'walk', 'walk', 'old3', 'swap2', 'finish', 'run-check',
  ]);
  expect(JSON.stringify(tools.lines)).not.toMatch(/Larger|Smaller|anna|ben|DEMO|Item/);
  // A board name is free text from Jira. The agent gets the board's digits only.
  expect(JSON.stringify(answer)).not.toMatch(/Larger|Smaller/);
  expect(tools.jira.log.every(r => r.method === 'GET')).toBe(true);
  const link = String(answer.receipt);
  expect(link.startsWith(CHECKER_URL)).toBe(true);
  const check = checker();
  const published = JSON.parse(readFileSync('web/keys.json', 'utf8')) as Record<string, string>;
  // The recorded receipt uses a published key. Only this process knows the test key.
  expect(check<Check>('check', { receipt: RECORDED, keys: published, now: tools.clock() }).word).toBe('SAME ANSWER');
  const receipt = link.slice(CHECKER_URL.length);
  expect(check<Check>('check', { receipt, keys: { ...published, local }, now: tools.clock() }).word).toBe(answer.word);
  const input = { proof_id: answer.proofId };
  const saved = await getProof(input, context);
  expect(saved).toMatchObject({ complete: true, origin: 'live', word: answer.word, receipt: link, proofId: answer.proofId });
  expect(new Date(Number(saved.at)).toISOString()).toBe(answer.checkedAt);
  expect(await nextBreaks({}, context)).toMatchObject({ proofId: answer.proofId });
  expect(await getProof(input, { ...context, accountId: BEN.account })).toMatchObject({ known: false });
});

it('checks the requested board and repeats a difference before reporting it', async () => {
  const { tools } = setup({ boards, mode: 'short-page' });
  tools.jira.before = ({ path }) => {
    if (path === '/rest/agile/1.0/board/2') return { status: 200, body: JSON.stringify(boards[0]), headers: {} };
  };
  const answer = await runCheck({ boardId: '2' }, context);
  expect(answer).toMatchObject({ boardId: '2', word: 'DIFFERENT ANSWER', reason: 'different-twice' });
  expect(tools.lines.map(l => l.step)).toContain('new2');
  expect(tools.jira.log.some(r => r.path.includes('/board/9/'))).toBe(false);
});

it('stops between pages of the count when the clock reaches the deadline', async () => {
  const { tools } = setup();
  tools.jira.before = ({ path }) => {
    if (path.includes('maxResults=5000')) tools.later(45_000);
  };
  const answer = await runCheck({}, context);
  expect(answer).toMatchObject({ word: 'NOT PROVEN', reason: 'deadline', complete: false, say: expect.stringMatching(/time/i) });
  expect(answer.receipt).toBeFalsy();
  expect(tools.lines.map(l => l.step)).toContain('old2');
  expect(tools.lines.map(l => l.step)).not.toContain('old3');
  expect(tools.jira.log.filter(r => r.query.includes('maxResults=5000'))).toHaveLength(1);
});

it.each(['boards', 'person', 'access error'])('explains how to allow access on a refusal from %s', async where => {
  const { tools } = setup();
  tools.jira.before = ({ path }) => {
    if (where === 'access error') throw authenticationError();
    if (where === 'boards' || path === WHO_AM_I) return { status: 401, body: '{}', headers: {} };
  };
  expect(await runCheck({}, context)).toMatchObject({ complete: false, say: consent });
  expect(tools.lines.some(l => l.step === 'start')).toBe(false);
});

it('stops if Jira asks for consent during the first read of the sample', async () => {
  const { tools } = setup({ items: 75 });
  tools.jira.before = ({ path }) => {
    if (path.startsWith('/rest/agile/1.0/board/1/backlog')) return { status: 401, body: '{}', headers: {} };
  };
  expect(await runCheck({}, context)).toMatchObject({ complete: false, say: consent });
  expect(tools.lines.map(l => l.step)).not.toContain('swap');
});

it('keeps board names out of the log even when Jira names a board in an error', async () => {
  const { tools } = setup({ items: 75 });
  tools.jira.before = ({ path }) => {
    if (path.includes('approximate-count')) return { status: 400, headers: {}, body: JSON.stringify({ message: 'Board one has no backlog' }) };
  };
  expect(await runCheck({}, context)).toMatchObject({ word: 'NOT PROVEN' });
  expect(JSON.stringify(tools.lines)).not.toContain('Board one');
});

it('refuses a bad board id or a person supplied in the request before asking Jira', async () => {
  const { tools } = setup();
  for (const boardId of ['1?x', ' 2', 2, '2x']) {
    expect(await runCheck({ boardId }, context)).toMatchObject({ complete: false, say: expect.stringContaining('digits') });
  }
  expect(await runCheck({ context }, {})).toMatchObject({ complete: false });
  expect(await runCheck({ accountId: BEN.account }, context)).toMatchObject({ complete: false });
  expect(tools.jira.log).toEqual([]);
  expect(tools.kv.keys()).toEqual([]);
});

it.each(['', null])('treats an empty boardId (%j) as no board, the way models often send it', async boardId => {
  setup();
  expect(await runCheck({ boardId }, context)).toMatchObject({ word: 'SAME ANSWER', boardId: '9' });
});

it('limits a single board answer to the requested board', async () => {
  const board = { id: 5, name: 'Empty', items: 0 };
  const { tools } = setup({ boards: [board, ...boards] });
  tools.jira.before = ({ path }) => path.endsWith('/board/5') ? { status: 200, body: JSON.stringify(board), headers: {} } : undefined;
  const answer = await runCheck({ boardId: '5' }, context);
  expect(answer.say).toContain('We checked only board 5.');
  expect(answer.say).not.toMatch(/This Jira|Every backlog/);
});

it('says it checked only the first 200 boards when the site has more', async () => {
  setup({ boards: Array.from({ length: 201 }, (_, n) => ({ id: n + 1, name: `Board ${n + 1}`, items: 0 })) });
  const answer = await runCheck({}, context);
  expect(answer.word).toBe('NOT PROVEN');
  expect(answer.say).toContain('We checked only the first 200 boards. None of them has a backlog with work in it.');
  expect(answer.say).not.toContain('This Jira has no backlog');
});

it('uses the page sentence when no board has a backlog', async () => {
  setup({ boards: [{ id: 5, name: 'No list', items: 'none' }] });
  expect(await runCheck({}, context)).toMatchObject({ word: 'NOT PROVEN', say: 'Sample app. This Jira has no backlog with work in it.' });
});

it('asks for a retry when only the smaller backlog could be counted', async () => {
  const { tools } = setup({ boards: [{ id: 1, name: 'Small', items: 7 }, { id: 2, name: 'Large', items: 101 }] });
  tools.jira.before = ({ path }) => path.endsWith('/board/2/backlog/approximate-count') ? { status: 503, headers: {}, body: '' } : undefined;
  expect(await runCheck({}, context)).toMatchObject({
    complete: false, word: 'NOT PROVEN', reason: 'failed', say: 'Sample app. We could not get the size of any of these lists. Try again.',
  });
});

it('uses the same hourly allowance as the page before asking about boards', async () => {
  const { tools } = setup();
  const who = ownerOf(await tools.store.salt(), ANNA);
  await tools.store.book({ who, id: 'prior', points: PERSON_HOUR, free: PERSON_HOUR }, { person: PERSON_HOUR, site: SITE_HOUR });
  expect(await runCheck({}, context)).toMatchObject({ word: 'NOT PROVEN', say: expect.stringContaining('this hour') });
  expect(tools.jira.log).toEqual([]);
});

it('never returns a signed success if making the receipt fails', async () => {
  const { tools } = setup({ items: 75 });
  tools.receipt = async () => { throw new Error('private text'); };
  const answer = await runCheck({}, context);
  expect(answer).toMatchObject({ word: 'NOT PROVEN', complete: false, say: expect.stringContaining('receipt') });
  expect(JSON.stringify(answer)).not.toContain('private text');
});

it('never calls a check that reached its finish out of time', async () => {
  const { tools } = setup({ items: 75 });
  const sign = tools.receipt!;
  // The clock passes the deadline while the receipt is signed, then the last save fails.
  tools.receipt = async (...args: Parameters<NonNullable<typeof tools.receipt>>) => {
    tools.later(46_000);
    return sign(...args);
  };
  const save = tools.store.saveOwn.bind(tools.store);
  vi.spyOn(tools.store, 'saveOwn').mockImplementation(async (owner, key, value) => {
    if (key.startsWith('last-check:')) throw new Error('storage');
    return save(owner, key, value);
  });
  const answer = await runCheck({}, context);
  expect(answer).not.toMatchObject({ reason: 'deadline' });
  expect(answer).toMatchObject({ complete: true, word: 'SAME ANSWER', proofId: expect.any(String) });
  expect(tools.lines).toContainEqual(expect.objectContaining({ step: 'history', failed: true }));
  expect(JSON.stringify(answer)).not.toMatch(/ran out of time/);
});
