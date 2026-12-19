import { describe, expect, it, vi } from 'vitest';
import type { RunRecord } from '@bib/contracts';
import { oldCallIn, PLAYED_ITEMS, playedArgs, sayOldCall, timeOf } from '../src/proof/retired.ts';
import { finishProof, runStep, startProof, walkStep } from '../src/proof/check.ts';
import { historyOf } from '../src/deliver/history.ts';
import { compare, specIndex } from '../src/watch/sources.ts';
import replay from '../src/watch/december.json' with { type: 'json' };
import { ANNA, BEN, bench, carryOn, engineFor, madeFrom, prove, rust, sample, saveApp, shape, start, type Bench } from './help/app.ts';
import { app, COUNT, good, OLD, told } from './help/small.ts';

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

  it('code that gives up on the old call and makes up its answer proves nothing', async () => {
    // Jira never answers the old call. The code stops waiting and gives back what the new code will say.
    const guess = 'const later = new Promise((done) => setTimeout(() => done({ total: 4641, issues: [] }), 300));';
    const made = app(`${guess} const page = await Promise.race([ask(${OLD}), later]); return { total: page.total };`, `const { count } = await ask(${COUNT}); return { total: count };`, { mustCatch: { cheap: ['count'] }, needs: ['not-empty'] });
    const tools = { ...bench(engineFor(made)), limits: { wallMs: 4_000 } };
    oldCall(tools, () => new Promise<never>(() => {}));
    const done = await prove(tools, { files: made.files, args: ['1'] });
    expect(done.verdict.result).toBe('NOT PROVEN');
    expect([done.steps.old?.run.state, done.steps.old?.run.usedOld, done.steps.old?.run.targetsSha256]).toEqual(['cut', false, []]);
    expect([done.steps.new?.shown, done.counted]).toEqual([4641, 4641]);
    // With an answer from the old call the same code is fine, so nothing else is wrong with it.
    const fine = bench(engineFor(made));
    expect(told(await prove(fine, { files: made.files, args: ['1'] }))).toEqual(['SAME', 'same']);
  });

  it('shows no number for an answer that never had one', async () => {
    // The old call answers, and this code gives back no total. The count in the new answer must not stand there alone.
    const made = good({ holdsTotal: true });
    const bare = { ...made, files: made.files.map(({ path, text }) => ({ path, text: text.replace('total: page.total, ', '') })) };
    const done = await prove(bench(engineFor(bare)), { files: bare.files, args: ['1'] });
    expect([done.steps.old?.shown, done.steps.new?.shown]).toEqual([null, null]);
  });
});

function signing(tools: Bench): Bench {
  let n = 0;
  return { ...tools, receipt: async () => `receipt ${(n += 1)}` };
}

describe('the signed result from before', () => {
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

describe('the day itself, played before it comes', () => {
  it('asks Jira nothing, shows the repaired answer beside our own count, and says so in every answer', async () => {
    const tools = signing(bench(rust));
    const done = await prove(tools, { files: sample, args: [], play410: true });
    expect(tools.jira.log).toEqual([]);
    expect(told(done)).toEqual(['NOT PROVEN', 'old-call-gone']);
    expect([done.steps.old?.shown, done.steps.swap?.shown, done.steps.new?.shown, done.counted]).toEqual([null, null, PLAYED_ITEMS, PLAYED_ITEMS]);
    expect(done.steps.new?.controls?.map(({ shown }) => shown)).toEqual([PLAYED_ITEMS, PLAYED_ITEMS - 1]);
    expect(done.order).toEqual(['old', 'swap', 'new', 'old2', 'walk', 'old3', 'swap2', 'new2', 'finish']);
    expect([...Object.values(done.steps).map(({ origin }) => origin), done.ended.origin]).toEqual(Array.from({ length: 8 }, () => 'simulated'));
    for (const { say } of [done.verdict, done.swap]) expect(say).toMatch(/^Simulated\. No live request\. /);
    // It never says that this site did something.
    expect(done.verdict.say).not.toMatch(/This site|switched/);
    expect(tools.lines.filter(({ step }) => step === 'start' || step === 'finish').map(({ origin }) => origin)).toEqual(['simulated', 'simulated']);

    // The same check without playing does ask Jira, and says that it is live.
    const live = await prove(tools, { files: sample, args: ['1'] });
    expect([tools.jira.log.length > 5, live.ended.origin, live.ended.receipt]).toEqual([true, 'live', 'receipt 1']);
  });

  it('is never signed, takes the place of no result, and shows the real one from before with its date', async () => {
    const tools = signing(bench(rust));
    await prove(tools, { files: sample, args: ['1'] });
    const asked = tools.jira.log.length;
    const played = await prove(tools, { files: sample, args: ['1'], play410: true });
    expect(played.ended).not.toHaveProperty('receipt');
    expect(played.ended.before).toMatchObject({ receipt: 'receipt 1', result: 'SAME', madeAt: expect.any(Number) });
    expect(tools.jira.log).toHaveLength(asked);
    expect((await prove(tools, { files: sample, args: ['1'] })).ended.receipt).toBe('receipt 2');
  });

  it.each(['S02', 'S03', 'S04', 'S05', 'S09', 'S16'])('never ends as a proof: %s', async (id) => {
    const one = shape(id);
    const tools = signing(bench(engineFor(madeFrom(one)), one.mock));
    const played = await prove(tools, { files: one.files, args: [], play410: true });
    expect([played.verdict.result, played.swap.result, played.ended.receipt, tools.jira.log.length]).toEqual(['NOT PROVEN', 'NOT PROVEN', undefined, 0]);
  });

  it('a played check that would end as a proof breaks instead', async () => {
    const same = { ...rust, verdict: (...given: Parameters<typeof rust.verdict>) => ({ ...rust.verdict(...given), result: 'SAME' as const, reason: 'same' as const }) };
    const tools = signing(bench(same));
    await expect(prove(tools, { files: sample, args: [], play410: true })).rejects.toThrow('A played check ended as a proof.');
    // Nothing of it is saved as a result. The same engine does end a live check.
    expect((await prove(tools, { files: sample, args: ['1'] })).ended.receipt).toBe('receipt 1');
  });

  it('does not count as one of five checks on moving data, and does not start that count again', async () => {
    const tools = bench(rust, { items: 101 });
    const { scanId, callId } = await saveApp(tools, ANNA, sample);
    const check = async (play410: boolean) => {
      const started = await startProof(tools, ANNA, { scanId, callId, args: ['1'], level: 'cheap', app: '', play410 });
      if ('refused' in started) throw new Error('refused');
      tools.jira.set('normal');
      return carryOn(tools, started.proofId, { before: (step) => void (step === 'old2' && tools.jira.set({ mode: 'moving', afterCalls: 0 })) });
    };
    const counts = [];
    for (const play410 of [false, true, false, true, false, true, false, true]) counts.push((await check(play410)).verdict.reason);
    expect(counts.filter((reason) => reason === 'data-moved')).toHaveLength(4);
    expect((await check(false)).verdict.reason).toBe('data-moved');
    // That was the fifth. A real check has to wait now, and a played one asks Jira nothing, so it may go on.
    await expect(check(false)).rejects.toThrow('The data moved in 5 checks in a row.');
    expect((await check(true)).verdict.reason).toBe('old-call-gone');
  });

  it('needs an input that we can make up', () => {
    expect(playedArgs({ params: [{ name: 'a', kind: 'sprint' }, { name: 'b', kind: 'jql' }] })).toEqual(['1', 'created >= "2000-01-01"']);
    expect(() => playedArgs({ params: [{ name: 'a', kind: 'unknown' }] })).toThrow('only you know');
  });
});

it('keeps the observation, scheduled date, check expiry and first 410 separate', async () => {
  const observedAt = '2026-12-13T22:25:05Z';
  const spec = (paths: object) => specIndex({ openapi: '3.0.1', paths });
  const { before, after } = replay['jira-software'];
  const notices = compare('jira-software', spec(before), spec(after), observedAt);
  const clock = vi.spyOn(Date, 'now').mockReturnValue(Date.parse('2027-01-29T23:45:00Z'));
  try {
    const tools = bench(rust, { items: 101 });
    const input = { files: sample, args: ['1'] };
    const proofId = await start(tools, input);
    const history = () => historyOf({ tools, person: ANNA, kv: tools.kv }, proofId);
    const key = (await history())!.proof.facts.call.entryId;
    expect(notices.find(change => change.key === key)).toMatchObject({ observedAt, after: { date: '2027-01-30' } });
    await runStep(tools, ANNA, { proofId, which: 'old' });

    clock.mockReturnValue(Date.parse('2027-01-30T00:00:01Z'));
    expect((await prove(tools, input)).ended.oldCall).toEqual({ says: 'answers' });
    clock.mockReturnValue(Date.parse('2027-01-30T00:14:59.999Z'));
    expect(await history()).toMatchObject({ running: true, expired: false });
    expect((await tools.store.openRead(proofId, 'old'))?.run.answerText).toBeDefined();

    clock.mockReturnValue(Date.parse('2027-01-30T00:15:00Z'));
    expect((await tools.store.openRead(proofId, 'old'))?.run.answerText).toBeUndefined();
    expect.soft(await history()).toMatchObject({ running: true, expired: true });
    await expect.soft(walkStep(tools, ANNA, { proofId })).rejects.toThrow('30 minutes');
    await expect.soft(runStep(tools, ANNA, { proofId, which: 'swap' })).rejects.toThrow('30 minutes');

    clock.mockReturnValue(Date.parse(AT));
    oldCall(tools, json(410, '{}'));
    const gone = await prove(tools, input);
    expect(gone.ended.oldCall).toEqual({ says: 'switched-off', at: AT });
    expect(gone.verdict.say).toContain('410 at 15:04 UTC on 30 January 2027');
    expect(tools.catalogue.entries.find(entry => entry.id === key)?.planFor).toBe('2027-01-30');
  } finally {
    clock.mockRestore();
  }
});
