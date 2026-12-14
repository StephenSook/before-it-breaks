import { describe, expect, it, vi } from 'vitest';
import type { RunRecord } from '@bib/contracts';
import { oldCallIn, sayOldCall, timeOf } from '../src/proof/retired.ts';
import { finishProof } from '../src/proof/check.ts';
import { ANNA, BEN, bench, engineFor, prove, rust, sample, type Bench } from './help/app.ts';
import { good, told } from './help/small.ts';

// What we may say about a retiring call, and when. The answers decide. The date never does.

vi.setConfig({ testTimeout: 120_000 });

const AT = '2027-01-30T15:04:05.000Z';
const read = (which: RunRecord['which'], more: Partial<RunRecord> = {}) =>
  ({ which, state: 'ok', usedOld: which.startsWith('old'), usedNew: !which.startsWith('old'), failures: [], items: 50, startedAt: AT, ...more }) as RunRecord;
const failed = (which: RunRecord['which'], ...statuses: number[]) =>
  read(which, { state: 'error', items: 0, failures: statuses.map((status) => ({ role: which.startsWith('old') ? 'old-call' : 'new-call', path: '/x', status, kind: 'status' })) });
const says = (...reads: RunRecord[]) => oldCallIn(reads, 'retiring').says;

describe('what the answers say about the old call', () => {
  it('a 410 says that this site has switched it off, also when another old read went through', () => {
    expect(oldCallIn([failed('old', 410), read('new')], 'retiring')).toEqual({ says: 'switched-off', at: AT });
    expect(says(read('old'), read('new'), failed('old2', 410))).toBe('switched-off');
    // The code can hide it. The record of the read does not.
    expect(says({ ...failed('old', 410), state: 'ok' }, read('new'))).toBe('switched-off');
  });

  it('a good answer says that it still answers', () => {
    expect(says(read('old'), read('new'))).toBe('answers');
    expect(says(failed('old', 404), read('new'), read('old2'))).toBe('answers');
  });

  it.each([404, 401])('%i says that it no longer answers, when the new call gives this person the same list', (status) => {
    expect(says(failed('old', status), read('new'), failed('old2', status), failed('old3', status))).toBe('no-longer-answers');
  });

  it.each([
    ['this person can not open the board: the new call says 404 too', [failed('old', 404), failed('new', 404)]],
    ['the new call gives an empty list, as it may for a board that stays closed', [failed('old', 404), read('new', { items: 0 })]],
    ['the new call was never read', [failed('old', 404)]],
    ['no permission', [failed('old', 403), read('new')]],
    ['the app lacks a permission', [failed('old', 0), read('new')]],
    ['Jira broke', [failed('old', 500), read('new')]],
    ['Jira said slow down', [failed('old', 429), read('new')]],
    ['one of the old reads failed in another way', [failed('old', 404), read('new'), failed('old2', 500)]],
    ['the read timed out', [read('old', { state: 'cut', usedOld: false, items: 0 }), read('new')]],
    ['nothing was read', []],
  ])('says nothing about it when %s', (_, reads) => {
    expect(says(...reads)).toBe('unknown');
    expect(sayOldCall(oldCallIn(reads, 'retiring'))).toBeNull();
  });

  it('a retirement that Atlassian has withdrawn is never called gone without a 410', () => {
    const reads = [failed('old', 404), read('new')];
    expect([oldCallIn(reads, 'withdrawn').says, oldCallIn(reads, 'retiring').says]).toEqual(['unknown', 'no-longer-answers']);
    expect(oldCallIn([failed('old', 410), read('new')], 'withdrawn').says).toBe('switched-off');
  });

  it('only a 410 names Atlassian, with the time and the day in UTC', () => {
    expect(sayOldCall({ says: 'switched-off', at: AT })).toBe('This site answered 410 at 15:04 UTC on 30 January 2027. Atlassian has switched this call off here.');
    expect(sayOldCall({ says: 'no-longer-answers', at: AT })).toBe('This old call no longer answers.');
    expect(sayOldCall({ says: 'answers' })).toBeNull();
    expect(timeOf('2027-01-29T19:30:00-05:00')).toBe('00:30 UTC on 30 January 2027');
  });
});

/** Answers the old call, and nothing else, in another way. */
function oldCall(tools: Bench, answer: () => Awaited<ReturnType<Bench['ask']>> | Promise<never>): void {
  tools.jira.before = ({ path }) => (path.startsWith('/rest/agile/1.0/board/1/backlog') ? (answer() as Awaited<ReturnType<Bench['ask']>>) : undefined);
}
const json = (status: number, body: string) => () => ({ status, headers: {}, body });

describe('a whole check when the old call gives nothing', () => {
  it.each([
    ['410', json(410, '{"errorMessages":["The requested API has been removed."],"errors":{}}'), 'old-call-gone', 'switched-off'],
    ['404 like a wrong address', json(404, '{"errorMessages":["No endpoint GET /rest/agile/1.0/board/1/backlog."]}'), 'read-failed', 'no-longer-answers'],
    ['404 with a web page', json(404, '<!doctype html><title>Page not found</title>'), 'read-failed', 'no-longer-answers'],
    ['401 with nothing in it', json(401, ''), 'read-failed', 'no-longer-answers'],
    ['403', json(403, '{"errorMessages":["You cannot open this resource."]}'), 'read-failed', 'unknown'],
    ['no answer in time', () => new Promise<never>(() => {}), 'read-missing', 'unknown'],
  ] as const)('%s: NOT PROVEN, with the repaired answer and our own count beside it', async (_, answer, reason, says) => {
    const tools = { ...bench(rust), limits: { wallMs: 6_000 } };
    oldCall(tools, answer);
    const done = await prove(tools, { files: sample, args: ['1'] });
    expect(told(done)).toEqual(['NOT PROVEN', reason]);
    expect(done.swap.result).toBe('NOT PROVEN');
    expect(done.ended.oldCall.says).toBe(says);
    const off = /^This site answered 410 at \d\d:\d\d UTC on .+\. Atlassian has switched this call off here\.$/;
    expect([off.test(done.verdict.say), done.verdict.say === 'This old call no longer answers.']).toEqual([says === 'switched-off', says === 'no-longer-answers']);
    expect(/switched|no longer/.test(done.verdict.say)).toBe(says !== 'unknown');
    expect([done.steps.old?.shown, done.steps.swap?.shown, done.steps.new?.shown, done.counted]).toEqual([null, null, 4641, 4641]);
    // The test that must fail still runs, and shows one less.
    expect(done.steps.new?.controls?.map(({ shown }) => shown)).toEqual([4641, 4640]);
  });

  it('it still answers after the date: the check is the same as before it', async () => {
    const tools = bench(rust);
    tools.later(Date.parse('2027-02-03T12:00:00Z') - Date.now());
    const done = await prove(tools, { files: sample, args: ['1'] });
    expect(told(done)).toEqual(['SAME', 'same']);
    expect(done.steps.old?.run.startedAt).toMatch(/^2027-02-03/);
    expect(done.ended.oldCall).toEqual({ says: 'answers' });
  });

  it('a board that this person can not open says nothing about the call, whatever the old call answers', async () => {
    const tools = bench(rust, { boards: [{ id: 1, name: 'Board one', items: 4641 }] });
    tools.jira.before = ({ path }) => (path.includes('/board/1/') ? { status: 404, headers: {}, body: '{"errorMessages":["The requested board cannot be viewed."]}' } : undefined);
    const done = await prove(tools, { files: sample, args: ['1'] });
    expect([...told(done), done.ended.oldCall.says]).toEqual(['NOT PROVEN', 'read-failed', 'unknown']);
    expect(done.verdict.say).not.toMatch(/switched|no longer/);
  });

  it('shows no number for an answer that never had one', async () => {
    // The old call answers, and this code gives back no total. The count in the new answer must not stand there alone.
    const made = good({ holdsTotal: true });
    const bare = { ...made, files: made.files.map(({ path, text }) => ({ path, text: text.replace('total: page.total, ', '') })) };
    const done = await prove(bench(engineFor(bare)), { files: bare.files, args: ['1'] });
    expect([done.steps.old?.shown, done.steps.new?.shown]).toEqual([null, null]);
  });
});

describe('the signed result from before', () => {
  const signing = (tools: Bench): Bench => {
    let n = 0;
    return { ...tools, receipt: async () => `receipt ${(n += 1)}` };
  };
  const turnOff = (tools: Bench): void => oldCall(tools, json(410, '{}'));

  it('stays readable with its date when the old call is gone, also after a reload', async () => {
    const tools = signing(bench(rust));
    const first = await prove(tools, { files: sample, args: ['1'] });
    expect([first.verdict.result, first.ended.receipt, first.ended.before]).toEqual(['SAME', 'receipt 1', undefined]);
    const then = tools.clock();
    tools.later(30 * 24 * 3_600_000);
    turnOff(tools);
    const now = await prove(tools, { files: sample, args: ['1'] });
    expect(told(now)).toEqual(['NOT PROVEN', 'old-call-gone']);
    const before = { receipt: 'receipt 1', result: 'SAME', madeAt: expect.any(Number), shown: { old: 4641, new: 4641, counted: 4641 } };
    expect(now.ended.before).toEqual(before);
    expect(Math.abs((now.ended.before?.madeAt ?? 0) - then)).toBeLessThan(60_000);
    expect((await finishProof(tools, ANNA, { proofId: now.proofId })).before).toEqual(before);
    // A result that proved nothing never takes its place.
    expect((await prove(tools, { files: sample, args: ['1'] })).ended.before?.receipt).toBe('receipt 1');
  });

  it('is not shown for another input, another person or other code', async () => {
    const tools = signing(bench(rust));
    await prove(tools, { files: sample, args: ['1'] });
    tools.jira.before = ({ path }) => (path.startsWith('/rest/agile/') ? { status: 410, headers: {}, body: '{}' } : undefined);
    const other = sample.map(({ path, text }) => ({ path, text: path.endsWith('backlog.js') ? `${text}// one more line\n` : text }));
    expect((await prove(tools, { files: sample, args: ['2'] })).ended.before).toBeUndefined();
    expect((await prove(tools, { files: sample, args: ['1'], person: BEN })).ended.before).toBeUndefined();
    expect((await prove(tools, { files: other, args: ['1'] })).ended.before).toBeUndefined();
    expect((await prove(tools, { files: sample, args: ['1'] })).ended.before?.receipt).toBe('receipt 1');
  });
});
