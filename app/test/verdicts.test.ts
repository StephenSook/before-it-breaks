import { describe, expect, it, vi } from 'vitest';
import type { ReasonId, SourceFile } from '@bib/contracts';
import { shapes } from '../../tests/reference/golden-files.ts';
import { ownerOf, runStep } from '../src/proof/check.ts';
import { NO_TARGET } from '../src/proof/describe.ts';
import { filesSha256 } from '../src/proof/hash.ts';
import { ANNA, bench, engineFor, madeFrom, prove, shape, start, type Made, type Walked } from './help/app.ts';
import { app, check, COUNT, good, GOOD_NEW, GOOD_OLD, KEYS, NEW, OLD, told, type Change } from './help/small.ts';

// What a check says, each time from a real run in the sealed box on the pretend Jira.

vi.setConfig({ testTimeout: 120_000 });

describe('every golden shape, from start to end', () => {
  const wanted: Record<string, [string, ReasonId]> = {
    // A yes or no answer needs a second board, an empty one.
    S10: ['NOT PROVEN', 'need-not-tested'],
    // The old search by POST is not one of the two that only read. It never leaves the box.
    S12: ['NOT PROVEN', 'tried-to-change-jira'],
    // The old code asks the new call first, so there is no old answer to compare with.
    S15: ['NOT PROVEN', 'wrong-question'],
    S16: ['NOT PROVEN', 'wrong-question'],
  };
  // S14 already asks the new search, so the catalogue has no old call for it, and no check can start.
  const rows = shapes.filter(({ id }) => id !== 'S14').flatMap((one) => one.offer.map((level) => ({ id: one.id, level, one })));

  it.each(rows)('$id $level', async ({ id, level, one }) => {
    const tools = bench(engineFor(madeFrom(one)), one.mock);
    const done = await prove(tools, { files: one.files, args: one.args, level });
    expect(told(done)).toEqual(wanted[id] ?? ['SAME', 'same']);
    if (!wanted[id]) expect(done.verdict.control).toBe('caught');
    // Compare the entire repair verdict with the engine given only the original and repaired reads.
    const { proofId, steps } = done;
    const proof = (await tools.store.openProof(ownerOf(await tools.store.salt(), ANNA), proofId))!;
    const targetSha256 = (await tools.store.openAsked(proofId))?.targetSha256 ?? NO_TARGET;
    const repair = [steps.old!, steps.new!, steps.old2!, steps.old3!, ...(steps.new!.controls ?? [])];
    if (steps.new2) repair.push(steps.new2);
    const walk = await tools.store.openWalk(proofId);
    expect(done.verdict).toEqual(tools.engine.verdict({ ...proof.pins, targetSha256 }, proof.needs, repair.map(step => step.run), walk));
    // The address-only copy is SAME only when it is the repair.
    expect(done.swap.result === 'SAME').toBe(!wanted[id] && filesSha256(one.swap) === filesSha256(one[level] as SourceFile[]));
  });

  it('S14 does not start, because there is no old call to compare with', async () => {
    const one = shape('S14');
    await expect(start(bench(engineFor(madeFrom(one)), one.mock), { files: one.files, args: one.args })).rejects.toThrow('We do not know this call');
  });

  it.each(['S05', 'S06'])('%s: the address-only copy never ends, is stopped on its second page, and does not spoil the repair', async (id) => {
    const one = shape(id);
    const { steps, verdict, swap } = await prove(bench(engineFor(madeFrom(one)), one.mock), { files: one.files, args: one.args });
    expect(steps.swap?.run).toMatchObject({ state: 'cut', cutWhy: 'calls', requests: 1, pointsEstimate: 202 });
    expect([verdict.result, swap.result, swap.reason]).toEqual(['SAME', 'NOT PROVEN', 'read-missing']);
  });
});

describe('a repair that is wrong', () => {
  const withCount = `const page = await ask(${NEW}); const { count } = await ask(${COUNT});`;
  it.each([
    ['shows the length of the page as the total', `const page = await ask(${NEW}); return { total: page.issues.length, keys: ${KEYS} };`, { path: 'total', old: '4641', new: '50' }],
    ['counts one page twice', `${withCount} return { total: count + 50, keys: ${KEYS} };`, { path: 'total', old: '4641', new: '4691' }],
    ['loses an item', `${withCount} page.issues.splice(3, 1); return { total: count, keys: ${KEYS} };`, { path: 'keys[3]', old: '"DEMO-4"', new: '"DEMO-5"' }],
    ['turns the order round', `${withCount} return { total: count, keys: ${KEYS}.reverse() };`, { path: 'keys[0]', old: '"DEMO-1"', new: '"DEMO-50"' }],
    ['drops a field', `${withCount} return { keys: ${KEYS} };`, { path: 'total', old: '4641', new: 'not there' }],
    ['makes the total a text', `${withCount} return { total: String(count), keys: ${KEYS} };`, { path: 'total', old: '4641', new: '"4641"' }],
  ])('%s: DIFFERENT, after it happened twice', async (_name, fresh, firstDifference) => {
    const { verdict, order } = await check(app(GOOD_OLD, fresh));
    expect(order.at(-2)).toBe('new2');
    expect(verdict).toMatchObject({ result: 'DIFFERENT', reason: 'different-twice', firstDifference });
  });

  it('asks another board that gives the same numbers: NOT PROVEN', async () => {
    expect(told(await check(app(GOOD_OLD, GOOD_NEW.replaceAll('/board/${boardId}/', '/board/2/'))))).toEqual(['NOT PROVEN', 'wrong-question']);
  });

  it('loses the filter of the maker: NOT PROVEN, also when the numbers are the same', async () => {
    const filtered = GOOD_OLD.replace('?fields=summary', '?fields=summary&jql=${"status = Open"}');
    expect(told(await check(app(filtered, GOOD_NEW)))).toEqual(['NOT PROVEN', 'wrong-question']);
    const kept = GOOD_NEW.replace('?fields=summary', '?fields=summary&jql=${"status = Open"}').replace('/approximate-count', '/approximate-count?jql=${"status = Open"}');
    expect(told(await check(app(filtered, kept)))).toEqual(['SAME', 'same']);
  });

  it('when Jira itself loses an item, our own count sees it', async () => {
    const lost = await check(good(), { mode: 'lost-item' });
    expect([...told(lost), lost.counted]).toEqual(['NOT PROVEN', 'our-count-disagrees', 4640]);
    const whole = await check(good());
    expect([...told(whole), whole.counted]).toEqual(['SAME', 'same', 4641]);
  });
});

describe('the hidden item', () => {
  it('costs no question to Jira, and is the same code with the same clock and dice', async () => {
    const tools = bench(engineFor(good()));
    const proofId = await start(tools, { files: good().files, args: ['1'] });
    await runStep(tools, ANNA, { proofId, which: 'old' });
    const before = tools.jira.log.length;
    const { run, controls = [] } = await runStep(tools, ANNA, { proofId, which: 'new' });
    expect(tools.jira.log.length - before).toBe(2);
    expect([run.requests, controls.map((one) => [one.run.hid?.what, one.run.requests, one.run.pointsEstimate, one.run.items, one.run.jiraTotal])]).toEqual([
      2,
      [['item', 0, 0, 49, 4641], ['count', 0, 0, 50, 4640]],
    ]);
    for (const { run: hidden } of controls) expect([hidden.now, hidden.seed, hidden.executedSha256, hidden.patchSha256]).toEqual([run.now, run.seed, run.executedSha256, run.patchSha256]);
  });

  it('is not noticed by code that always says the same', async () => {
    const { verdict } = await check(app(`await ask(${OLD}); return { total: 4641 };`, `await ask(${NEW}); await ask(${COUNT}); return { total: 4641 };`));
    expect(verdict).toMatchObject({ result: 'NOT PROVEN', reason: 'control-not-caught', control: 'not-caught', say: expect.stringContaining("can't see a lost item") });
  });

  it('is not called caught when another list could have been made shorter', async () => {
    const boards = 'const { values } = await ask(route`/rest/agile/1.0/board`);';
    const done = await check(
      app(
        `${boards} const page = await ask(${OLD}); return { total: page.total, boards: values.length };`,
        `${boards} const page = await ask(${NEW}); const { count } = await ask(${COUNT}); return { total: count, boards: values.length };`,
      ),
      { boards: [{ id: 1, name: 'One', items: 4641 }, { id: 2, name: 'Two', items: 3 }] },
    );
    expect(told(done)).toEqual(['NOT PROVEN', 'control-not-caught']);
  });
});

describe('NOT PROVEN, each with its own reason', () => {
  const hide = 'const hide = async (path) => { const res = await api.asUser().requestJira(path); return res.ok ? res.json() : { total: 0, issues: [] }; };';
  const hiding = app(
    `${hide} const page = await hide(${OLD}); return { total: page.total, issues: page.issues };`,
    `${hide} const page = await hide(${NEW}); const { count = 0 } = await hide(${COUNT}); return { total: count, issues: page.issues };`,
  );
  /** Runs a check in which Jira changes its ways for one step. */
  const during = async (step: string, mode: 'rate-limited' | 'repeated-id' | 'late-count' | 'forbidden', made: Made = good()): Promise<Walked> => {
    const tools = bench(engineFor(made));
    return prove(tools, { files: made.files, args: ['1'], before: (now) => tools.jira.set(now === step ? mode : 'normal') });
  };
  const always = (old: string, fresh: string, change: string, more: Change = {}) => app(`${change} ${old}`, `${change} ${fresh}`, more);
  const MADE: Change = { unreadable: [{ file: 'src/a.js', line: 1, why: 'made at run time' }] };

  const rows: [string, () => Promise<Walked>, ReasonId, string][] = [
    ['one page only', () => check(good(), { items: 50 }), 'need-not-tested', 'a total bigger than one page'],
    ['an empty board', () => check(good(), { items: 0 }), 'need-not-tested', 'a list with items in it'],
    ['a 403 that the code hides', () => check(hiding, { mode: 'forbidden' }), 'read-failed', 'A read failed'],
    ['a 403 on an empty board', () => check(hiding, { mode: 'forbidden', items: 0 }), 'read-failed', 'A read failed'],
    ['a 403 in the middle, when the person loses the board', () => during('old2', 'forbidden', hiding), 'read-failed', 'A read failed'],
    ['a 410 that the code hides', () => check(hiding, { mode: 'gone' }), 'old-call-gone', 'Atlassian has switched this call off here'],
    ['a 410 that the code does not hide', () => check(good(), { mode: 'gone' }), 'old-call-gone', 'Atlassian has switched this call off here'],
    ['a 500 in every read', () => check(good(), { mode: 'server-error' }), 'read-failed', 'A read failed'],
    ['an answer that is no JSON', () => check(good(), { mode: 'broken-json' }), 'read-failed', 'A read failed'],
    ['the same error in old and new', () => check(always(GOOD_OLD, GOOD_NEW, "await ask(route`/rest/api/3/myself`); throw new Error('no');")), 'read-failed', 'A read failed'],
    ['slow down, again after the wait', () => during('new', 'rate-limited'), 'read-missing', 'cut short'],
    ['a new call that never ran', () => check(app(GOOD_OLD, `return { total: 4641, keys: Array.from({ length: 50 }, (_, n) => 'DEMO-' + (n + 1)) };`)), 'wrong-question', 'did not use the call'],
    ['saved settings', () => check(always(GOOD_OLD, GOOD_NEW, "await kvs.get('limit');", { before: "import { kvs } from '@forge/kvs';" })), 'reads-saved-settings', 'its own saved settings'],
    ['a change to Jira, the same one every time', () => check(always(GOOD_OLD, GOOD_NEW, "await api.asUser().requestJira(route`/rest/api/3/issue/A-1`, { method: 'PUT', body: '{}' });")), 'tried-to-change-jira', 'PUT /rest/api/3/issue/A-1'],
    ['a value that can not be compared', () => check(app(GOOD_OLD.replace('return {', 'return { odd: new Map(),'), GOOD_NEW.replace('return {', 'return { odd: new Map(),'))), 'not-comparable', 'a Map'],
    ['an address made at run time that went to another call that stops', () => check(always(GOOD_OLD, GOOD_NEW, "await ask(route`/rest/api/3/search?jql=${'project = DEMO'}&maxResults=1`);", MADE)), 'not-pinned', 'could not read part of this code'],
    ['a file that the function needs and that we skipped', () => check(good({ before: "import './big.js';", skipped: [{ path: 'src/big.js', why: 'Over 200 KB' }] })), 'not-pinned', 'could not read part of this code'],
    ['our own count that meets an item twice', () => during('walk', 'repeated-id'), 'our-count-failed', 'the same item twice'],
    ['our own count that finds one less', () => check(good(), { mode: 'lost-item' }), 'our-count-disagrees', 'We counted 4640 ourselves'],
    ['a difference that does not come back', () => during('new', 'late-count'), 'difference-not-repeated', 'did not come back'],
  ];

  it.each(rows)('%s', async (_name, run, reason, words) => {
    const { verdict } = await run();
    expect([verdict.result, verdict.reason]).toEqual(['NOT PROVEN', reason]);
    expect(verdict.say).toContain(words);
  });

  it('every reason in the table comes out of a real run, here or in the two tests named below', () => {
    const all: Record<ReasonId, true> = {
      'not-pinned': true, 'read-missing': true, 'read-failed': true, 'tried-to-change-jira': true, 'reads-saved-settings': true, 'old-call-gone': true, 'wrong-question': true,
      'not-comparable': true, 'data-moved': true, 'our-count-failed': true, 'our-count-disagrees': true, 'need-not-tested': true, 'control-not-caught': true, same: true,
      'different-twice': true, 'difference-not-repeated': true,
    };
    const elsewhere = ['data-moved', 'control-not-caught', 'same', 'different-twice'];
    const here = new Set<string>([...rows.map(([, , reason]) => reason), ...elsewhere]);
    expect(Object.keys(all).filter((reason) => !here.has(reason))).toEqual([]);
  });

  it('an address made at run time changes nothing when it never ran, or when we saw that it went to a call that stays', async () => {
    const more: Change = { unreadable: [{ file: 'src/a.js', line: 1, why: 'made at run time' }] };
    expect(told(await check(good(more)))).toEqual(['SAME', 'same']);
    const asks = 'await ask(route`/rest/api/3/myself`);';
    expect(told(await check(app(`${asks} ${GOOD_OLD}`, `${asks} ${GOOD_NEW}`, more)))).toEqual(['SAME', 'same']);
  });

  it('an unread part that this function does not need changes nothing', async () => {
    expect(told(await check(good({ unreadable: [{ file: 'src/other.js', line: 1, why: 'made at run time' }] })))).toEqual(['SAME', 'same']);
  });

  it('keeps what went wrong in the record, also when the code hid it', async () => {
    const slow = await during('new', 'rate-limited');
    expect(slow.steps.new?.run).toMatchObject({ state: 'cut', cutWhy: 'rate', failures: [{ role: 'new-call', status: 429 }] });
    const closed = await during('old2', 'forbidden', hiding);
    expect(closed.steps.old2?.run).toMatchObject({ state: 'ok', failures: [{ role: 'old-call', status: 403, kind: 'status' }] });
  });

  it('a Jira that never answers ends the read in time', async () => {
    const made = good();
    const tools = { ...bench(engineFor(made)), limits: { wallMs: 1_500 } };
    const never = new Promise<void>(() => {});
    const done = await prove(tools, { files: made.files, args: ['1'], before: (step) => void (tools.jira.before = step === 'old2' ? () => never : undefined) });
    expect(done.steps.old2?.run).toMatchObject({ state: 'cut', cutWhy: 'time' });
    expect(told(done)).toEqual(['NOT PROVEN', 'read-missing']);
  });

  it('matches the changes that old and new wanted, and sends none', async () => {
    const { steps, tools } = await check(always(GOOD_OLD, GOOD_NEW, "await api.asUser().requestJira(route`/rest/api/3/issue/A-1`, { method: 'PUT', body: '{}' });"));
    expect(steps.old?.run.wantedWrites).toHaveLength(1);
    expect(steps.old?.run.wantedWrites).toEqual(steps.new?.run.wantedWrites);
    expect(tools.jira.log.filter(({ method }) => method !== 'GET')).toEqual([]);
  });
});

it('code that asks as the app: the result says that we asked as the person', async () => {
  const asApp = JSON.parse(JSON.stringify(good()).replaceAll('api.asUser()', 'api.asApp()')) as Made;
  const { verdict, steps } = await check(asApp);
  expect(verdict).toMatchObject({ result: 'SAME', cautions: ['asked-as-you-not-as-the-app', 'count-is-approximate'] });
  expect(steps.old?.run.codeAskedAs).toBe('app');
});

it('the clock and the dice are the same in every read', async () => {
  const add = (body: string): string => body.replace('return {', 'return { now: Date.now(), dice: Math.random(), day: new Date().toISOString(),');
  expect(told(await check(app(add(GOOD_OLD), add(GOOD_NEW))))).toEqual(['SAME', 'same']);
});
