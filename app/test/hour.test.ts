import { describe, expect, it, vi } from 'vitest';
import { PERSON_HOUR, SITE_HOUR } from '../src/proof/budget.ts';
import { finishProof, ownerOf, runStep, startProof, walkStep, type Person } from '../src/proof/check.ts';
import { take } from '../src/store/pack.ts';
import { ANNA, BEN, bench, carryOn, engineFor, prove, rust, sample, saveApp, type Bench } from './help/app.ts';
import { readBy } from './help/reads.ts';
import { app, GOOD_NEW, GOOD_OLD, told } from './help/small.ts';

// The Jira points of one hour. All sites that use this app share them, so one person may never use them up.

vi.setConfig({ testTimeout: 120_000 });

/** What one check of our sample costs, and how many of them one person and one site can start in an hour. */
const ONE = 4_950;
const MOST = Math.floor(PERSON_HOUR / ONE);
const SITE_MOST = Math.floor(SITE_HOUR / ONE);

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const CARL: Person = { ...ANNA, account: 'carl' };
const MINE = /^You have used your checks for this hour, so try again in 5\d minutes\.$/;

/** The clock of every test starts one minute after a full hour, so no test runs over the end of one. */
function early(tools: Bench): Bench {
  tools.later(HOUR - (tools.clock() % HOUR) + MINUTE);
  return tools;
}
/** Starts a check of our sample on a list of 4,641 items, without its reads. */
async function begin(tools: Bench, person = ANNA, play410 = false): Promise<string> {
  const { scanId, callId } = await saveApp(tools, person, sample);
  const started = await startProof(tools, person, { scanId, callId, args: ['1'], level: 'cheap', app: '', play410 });
  if ('refused' in started) throw new Error('refused');
  return started.proofId;
}
const words = (answers: PromiseSettledResult<unknown>[]): string[] => answers.flatMap((one) => (one.status === 'rejected' ? [(one.reason as Error).message] : []));

describe('one person', () => {
  it('can check our sample, put all three faults in and look again in one hour, and then has to wait for the next one', async () => {
    const tools = early(bench(rust));
    const whole = await prove(tools, { files: sample, args: ['1'] });
    await runStep(tools, ANNA, { proofId: whole.proofId, which: 'control' });
    // A repair that is wrong is read once more.
    const broken = await prove(tools, { files: sample, args: ['1'], planted: 'lost-row' });
    expect([told(whole)[0], told(broken)[0]]).toEqual(['SAME', 'DIFFERENT']);
    expect(MOST).toBe(7);
    for (let n = 0; n < MOST - 3; n++) await begin(tools);
    const last = await begin(tools);
    const asked = tools.jira.log.length;
    await expect(begin(tools)).rejects.toThrow(MINE);
    // It says no after the two small questions that tell us the cost.
    expect(tools.jira.log.length - asked).toBe(2);
    // The last one can still be finished.
    expect(told(await carryOn(tools, last))).toEqual(['SAME', 'same']);
    tools.later(HOUR - (tools.clock() % HOUR));
    expect(await begin(tools)).toMatch(/^[0-9a-f-]{36}$/);
  });

  it('gets its checks and not more when they all start at the same moment', async () => {
    const tools = early(bench(rust));
    const answers = await Promise.allSettled(Array.from({ length: 12 }, () => begin(tools)));
    expect(answers.filter(({ status }) => status === 'fulfilled')).toHaveLength(MOST);
    for (const sentence of words(answers)) expect(sentence).toMatch(MINE);
    expect(tools.kv.keys().filter((key) => /^proof:[^:]+$/.test(key))).toHaveLength(MOST);
  });

  it('can still see what happens when the old call is gone, because that asks Jira nothing', async () => {
    const tools = early(bench(rust));
    for (let n = 0; n < MOST; n++) await begin(tools);
    await expect(begin(tools)).rejects.toThrow(MINE);
    for (let n = 0; n < 2; n++) expect(await begin(tools, ANNA, true)).toMatch(/^[0-9a-f-]{36}$/);
  });

  it('gets back what a check did not ask for', async () => {
    const tools = early(bench(rust));
    const short = await begin(tools);
    await runStep(tools, ANNA, { proofId: short, which: 'old' });
    await finishProof(tools, ANNA, { proofId: short });
    for (let n = 0; n < MOST - 1; n++) await begin(tools);
    expect(await begin(tools)).toMatch(/^[0-9a-f-]{36}$/);
    await expect(begin(tools)).rejects.toThrow(MINE);
  });

  it('gets nothing back while a read of that check is still on its way', async () => {
    const tools = early(bench(rust));
    const proofId = await begin(tools);
    await runStep(tools, ANNA, { proofId, which: 'old' });
    let answer = (): void => {};
    const waits = new Promise<void>((done) => (answer = done));
    const reached = new Promise<void>((now) => {
      tools.jira.before = ({ path }) => {
        if (!path.includes('maxResults=5000')) return undefined;
        now();
        return waits;
      };
    });
    const count = walkStep(tools, ANNA, { proofId });
    await reached;
    // The check ends in another window while our own count has asked for 4,641 items.
    await finishProof(tools, ANNA, { proofId });
    answer();
    await count;
    for (let n = 0; n < MOST - 1; n++) await begin(tools);
    await expect(begin(tools)).rejects.toThrow(MINE);
  });
});

it('a step that died is paid for again when it is made again', async () => {
  const tools = early(bench(rust));
  const proofId = await begin(tools);
  await runStep(tools, ANNA, { proofId, which: 'old' });
  // Our own count asked for 4,641 items, and its function died before it could save them.
  await tools.store.claim(proofId, 'walk-0');
  tools.later(30_000);
  expect(await walkStep(tools, ANNA, { proofId })).toMatchObject({ done: true, items: 4641 });
  for (let n = 0; n < MOST - 2; n++) await begin(tools);
  await expect(begin(tools)).rejects.toThrow(MINE);
});

it('a step that starts after the hour turned is booked in the new hour', async () => {
  const tools = early(bench(rust));
  // The check begins half a minute before the hour ends, and all of its steps run after that.
  tools.later(58 * MINUTE + 30_000);
  const proofId = await begin(tools);
  tools.later(MINUTE);
  for (const which of ['old', 'swap', 'new', 'old2'] as const) await runStep(tools, ANNA, { proofId, which });
  expect(await walkStep(tools, ANNA, { proofId })).toMatchObject({ done: true });
  for (let n = 0; n < MOST - 1; n++) await begin(tools);
  await expect(begin(tools)).rejects.toThrow(/^You have used your checks for this hour, so try again in (?:60|59) minutes\.$/);
});

it('our own count stops when its booking is used up, and goes on only with a new one', async () => {
  const run = async (free: boolean) => {
    const tools = early(bench(rust));
    const proofId = await begin(tools);
    await runStep(tools, ANNA, { proofId, which: 'old' });
    const who = ownerOf(await tools.store.salt(), ANNA);
    if (!free) await tools.store.book({ id: 'another check', who, points: PERSON_HOUR - ONE, free: PERSON_HOUR - ONE }, { person: PERSON_HOUR, site: SITE_HOUR });
    // Jira said 4,641 items. The list is longer than that, and comes in pages of 5,000.
    let pages = 0;
    tools.jira.before = ({ path }) => {
      if (!path.includes('maxResults=5000')) return undefined;
      const at = 5_000 * pages++;
      return { status: 200, headers: {}, body: JSON.stringify({ issues: Array.from({ length: 5_000 }, (_, n) => ({ id: String(at + n) })), isLast: pages === 3, nextPageToken: `t${pages}` }) };
    };
    const first = await walkStep(tools, ANNA, { proofId });
    // Each step reads one page. The steps after the first go on until the count is whole or one of them says why not.
    let second: Awaited<ReturnType<typeof walkStep>> | string = first;
    while (typeof second !== 'string' && !second.done) second = await walkStep(tools, ANNA, { proofId }).catch((error: Error) => error.message);
    return { first, second, pages };
  };
  // The hour is full, so the pages after the first one have to wait. What was counted stays.
  expect(await run(false)).toEqual({ first: { done: false, complete: false, items: 5_000, origin: 'live' }, second: expect.stringMatching(MINE), pages: 1 });
  expect(await run(true)).toMatchObject({ first: { done: false, items: 5_000 }, second: { done: true, complete: true, items: 15_000 }, pages: 3 });
});

it('the pages of a list as long as Jira said use what the check booked, and book nothing more', async () => {
  // 7,000 items come in two pages of up to 5,000, so the count takes two steps.
  const tools = early(bench(rust, { items: 7_000 }));
  const proofId = await begin(tools);
  await runStep(tools, ANNA, { proofId, which: 'old' });
  const who = ownerOf(await tools.store.salt(), ANNA);
  const cost = (await tools.store.openProof(who, proofId))?.pointsEstimate ?? 0;
  expect(cost).toBeGreaterThan(7_000);
  // The rest of the hour is gone, so one more booking would be a no.
  await tools.store.book({ id: 'another check', who, points: PERSON_HOUR - cost, free: PERSON_HOUR - cost }, { person: PERSON_HOUR, site: SITE_HOUR });
  expect(await walkStep(tools, ANNA, { proofId })).toMatchObject({ done: false, items: 5_000 });
  expect(await walkStep(tools, ANNA, { proofId })).toMatchObject({ done: true, items: 7_000 });
});

it('a question that got no answer is spent, and nothing of it is given back', async () => {
  const search = 'try { await ask(route`/rest/api/3/search/jql?jql=x&maxResults=5000`); } catch {}';
  const made = app(`${search} ${GOOD_OLD}`, `${search} ${GOOD_NEW}`);
  const tools = early(bench(engineFor(made), { items: 101 }));
  tools.jira.before = ({ path }) => {
    if (path.startsWith('/rest/api/3/search/jql')) throw new Error('The line was cut.');
  };
  const { scanId, callId } = await saveApp(tools, ANNA, made.files);
  const started = await startProof(tools, ANNA, { scanId, callId, args: ['1'], level: 'cheap', app: '' });
  if ('refused' in started) throw new Error('refused');
  const { proofId } = started;
  expect((await runStep(tools, ANNA, { proofId, which: 'old' })).run).toMatchObject({ state: 'ok', pointsEstimate: 5_001 + 51 });
  await finishProof(tools, ANNA, { proofId });
  // The hour less these 5,052.
  const who = ownerOf(await tools.store.salt(), ANNA);
  const book = (points: number) => tools.store.book({ id: 'the rest', who, points, free: points }, { person: PERSON_HOUR, site: SITE_HOUR });
  expect([await book(PERSON_HOUR - 5_051), await book(PERSON_HOUR - 5_052)]).toEqual(['person', null]);
});

it('everybody on one site together has a limit too', async () => {
  const tools = early(bench(rust));
  for (let n = 0; n < MOST; n++) await begin(tools);
  for (let n = 0; n < SITE_MOST - MOST; n++) await begin(tools, BEN);
  await expect(begin(tools, CARL)).rejects.toThrow(/^The people on this site have used their checks for this hour, so try again in 5\d minutes\.$/);
  await expect(begin(tools, ANNA)).rejects.toThrow(MINE);
});

it('code that asks for more than we thought books it first, and stops when the hour is used', async () => {
  // A short list, and beside it a search for 5,000 items in every read.
  const more = 'await ask(route`/rest/api/3/search/jql?jql=x&maxResults=5000`);';
  const made = app(`${more} ${GOOD_OLD}`, `${more} ${GOOD_NEW}`);
  const tools = early(bench(engineFor(made), { items: 101 }));
  tools.jira.before = ({ path }) => (path.startsWith('/rest/api/3/search/jql') ? { status: 200, headers: {}, body: JSON.stringify({ issues: Array.from({ length: 5_000 }, (_, n) => ({ id: String(n) })) }) } : undefined);
  const searches = () => tools.jira.log.filter(({ path }) => path === '/rest/api/3/search/jql').length;
  const who = ownerOf(await tools.store.salt(), ANNA);
  await tools.store.book({ id: 'another check', who, points: PERSON_HOUR - 6_000, free: PERSON_HOUR - 6_000 }, { person: PERSON_HOUR, site: SITE_HOUR });

  const { scanId, callId } = await saveApp(tools, ANNA, made.files);
  const started = await startProof(tools, ANNA, { scanId, callId, args: ['1'], level: 'cheap', app: '' });
  if ('refused' in started) throw new Error('refused');
  const step = async (which: 'old' | 'swap' | 'new') => (await runStep(tools, ANNA, { proofId: started.proofId, which })).run;
  expect([(await step('old')).state, searches()]).toEqual(['ok', 1]);
  // The sum is still under the limit, so the second search goes out. It fills the hour, and nothing follows it.
  expect([await step('swap'), searches()]).toMatchObject([{ state: 'cut', cutWhy: 'points', requests: 1 }, 2]);
  expect([await step('new'), searches()]).toMatchObject([{ state: 'cut', cutWhy: 'points', requests: 0 }, 2]);
});

it('no booking is lost when many come at the same moment', async () => {
  const tools = bench(rust);
  const most = { person: 1_000_000, site: 1_000_000 };
  const book = (id: string, points: number, free = points) => tools.store.book({ id, who: 'a person', points, free }, most);
  expect(new Set(await Promise.all(Array.from({ length: 30 }, (_, n) => book(`check ${n}`, 100))))).toEqual(new Set([null]));
  expect([await book('too much', 997_001), await book('just right', 997_000)]).toEqual(['person', null]);
});

it('one booking of points reads the newest sums once, and only a no looks twice', async () => {
  const tools = bench(rust);
  const most = { person: PERSON_HOUR, site: SITE_HOUR };
  const book = (id: string, points: number) => tools.store.book({ id, who: 'a person', points, free: points }, most);
  for (const id of ['one', 'two', 'three']) {
    const { names, value } = await readBy(tools.kv, () => book(id, 100));
    expect([value, names.length]).toEqual([null, 1]);
  }
  const no = await readBy(tools.kv, () => book('too much', PERSON_HOUR - 299));
  expect([no.value, no.names.length]).toEqual(['person', 2]);
  expect(await book('just right', PERSON_HOUR - 300)).toBeNull();
});

it('a booking stands when only the copy of the newest sums can not be written', async () => {
  const tools = bench(rust);
  const { kv, store } = tools;
  const most = { person: 1_000, site: 1_000 };
  const set = kv.set.bind(kv);
  kv.set = async (key, ...rest) => {
    if (key.endsWith(':newest')) throw new Error('Storage is busy');
    return set(key, ...rest);
  };
  expect(await store.book({ id: 'one', who: 'a person', points: 600, free: 600 }, most)).toBeNull();
  // The next booking reads on to the list that was written, so the first one still counts.
  expect(await store.book({ id: 'two', who: 'a person', points: 600, free: 600 }, most)).toBe('person');
});

it('a booking on old sums never says no, and never forgets a newer booking', async () => {
  const tools = bench(rust);
  const { kv, store } = tools;
  const most = { person: 1_000, site: 1_000 };
  const book = (id: string, points: number, free = points) => store.book({ id, who: 'a person', points, free }, most);
  const newest = () => kv.keys().find((key) => key.endsWith(':newest'))!;
  await book('one', 900);
  const old = await kv.get(newest());
  await store.settle('one', 100);
  await book('two', 300);
  // The hint is written after the list, so it can be behind. Here it still says that 900 points are gone.
  await kv.set(newest(), old, { ttlMs: 1_000_000 });
  expect(await book('three', 500)).toBeNull();
  await kv.set(newest(), old, { ttlMs: 1_000_000 });
  await store.settle('two', 250);
  await kv.delete(newest());
  expect([await book('four', 151), await book('five', 150)]).toEqual(['person', null]);
  const last = (await take(kv, newest(), tools.clock())) as { all: Record<string, unknown> };
  expect(Object.keys(last.all).sort()).toEqual(['five', 'sum:a person', 'three']);
});
