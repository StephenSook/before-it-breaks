import { expect, it, vi } from 'vitest';
import { requestReview } from '../src/mcp/pending.ts';
import { PERSON_HOUR, SITE_HOUR } from '../src/proof/budget.ts';
import { makeCalls } from '../src/resolvers/calls.ts';
import { PART, putSqueezed, take } from '../src/store/pack.ts';
import { ANNA, BEN, sample } from './help/app.ts';
import { desk } from './deliver-help.ts';

vi.setConfig({ testTimeout: 90_000 });
const hour = 3_600_000;
const limits = { person: PERSON_HOUR, site: SITE_HOUR };
const person = () => ANNA;

it('allows 60 scans per person per hour before loading more code', async () => {
  const { tools } = await desk();
  tools.later(hour - tools.clock() % hour);
  const load = vi.fn(() => sample);
  const calls = makeCalls({ tools: () => tools, sample: load });
  const scan = () => calls.startScan(person, { source: { kind: 'sample' } });
  for (let i = 0; i < 59; i++) await scan();
  const last = await Promise.allSettled([scan(), scan()]);
  expect(last.filter(r => r.status === 'fulfilled')).toHaveLength(1);
  tools.later(58 * 60_000);
  await expect(scan()).rejects.toThrow(/scans.*2 minutes\.$/);
  expect(load).toHaveBeenCalledTimes(60);
  await calls.startScan(() => BEN, { source: { kind: 'sample' } });
  tools.later(2 * 60_000);
  expect(await scan()).toHaveProperty('scanId');
});

it('gives a check back when the start fails before it can save a proof', async () => {
  const { tools, input } = await desk();
  tools.later(hour - tools.clock() % hour);
  const calls = makeCalls({ tools: () => tools, sample: () => sample });
  const start = () => calls.startProof(person, { ...input, args: ['1'], level: 'cheap' });
  const slots = () => tools.kv.keys().filter(key => /:checks:\d+$/.test(key));
  const ask = tools.ask;
  for (const path of ['myself', 'approximate-count']) {
    tools.ask = async request => {
      if (request.path.includes(path)) throw new Error('No reply');
      return ask(request);
    };
    await expect(start()).rejects.toThrow();
    expect(slots()).toHaveLength(0);
  }
  tools.ask = ask;
  const book = tools.store.book;
  tools.store.book = async () => 'person';
  await expect(start()).rejects.toThrow(/checks for this hour/);
  expect(slots()).toHaveLength(0);
  tools.store.book = book;
  expect(await start()).toHaveProperty('proofId');
  expect(slots()).toHaveLength(1);
});

it('counts live, planted and simulated starts in the same 60', async () => {
  const { tools } = await desk();
  tools.later(hour - tools.clock() % hour);
  const calls = makeCalls({ tools: () => tools, sample: () => sample });
  const { scanId, report } = await calls.startScan(person, { source: { kind: 'sample' } });
  const start = (extra: object) => calls.startProof(person, { scanId, callId: report.calls[0]!.id, args: ['1'], level: 'cheap', ...extra });
  expect(await start({})).toHaveProperty('proofId');
  expect(await start({ planted: 'lost-row' })).toHaveProperty('proofId');
  for (let i = 0; i < 58; i++) expect(await start({ play410: true })).toHaveProperty('proofId');
  await expect(start({ play410: true })).rejects.toThrow(/checks.*60 minutes\.$/);
  await expect(start({})).rejects.toThrow(/checks.*60 minutes\.$/);
  tools.later(hour);
  expect(await start({})).toHaveProperty('proofId');
});

it('charges the board search for the board list and the count', async () => {
  const { tools, owner } = await desk();
  const calls = makeCalls({ tools: () => tools, sample: () => sample });
  const { scanId, report } = await calls.startScan(person, { source: { kind: 'sample' } });
  const pick = () => calls.bestInput(person, { scanId, callId: report.calls[0]!.id });
  expect(await pick()).toMatchObject({ items: 101 });
  expect(tools.jira.log).toHaveLength(2);
  const book = (points: number) => tools.store.book({ id: 'rest', who: owner, points, free: points }, limits);
  expect(await book(PERSON_HOUR - 3)).toBe('person');
  expect(await book(PERSON_HOUR - 4)).toBeNull();
  await expect(pick()).rejects.toThrow(/minutes?\.$/);
  expect(tools.jira.log).toHaveLength(2);
});

it('folds finished bookings, even exact estimates, into a single sum', async () => {
  const { tools, owner } = await desk();
  const { store, kv } = tools;
  tools.later(hour - tools.clock() % hour);
  const prefix = 'points:' + Math.floor(tools.clock() / hour) + ':';
  for (let i = 0; i < 60; i++) {
    const id = String(i);
    expect(await store.book({ id, who: owner, points: 10, free: 10 }, limits)).toBeNull();
    await store.settle(id, 10);
    await store.settle(id, 9);
  }
  const { n, all } = await take(kv, prefix + 'newest', tools.clock()) as { n: number; all: object };
  const book = await take(kv, prefix + String(n), tools.clock()) as object;
  expect(Object.values(book)).toEqual([[owner.slice(0, 16), 600]]);
  expect(all).toEqual(book);
});

it('fits the largest one-part hour book in one storage value', async () => {
  const { tools, owner } = await desk();
  const now = tools.clock();
  const keep = { now, ttlMs: hour, once: true };
  expect(await putSqueezed(tools.kv, 'full', 'A'.repeat(PART), keep)).toBe(true);
  expect(Buffer.byteLength(JSON.stringify(await tools.kv.get('full')))).toBe(200_119);
  // An entry larger than a whole book is refused before any partial write.
  const id = Array.from({ length: 9_000 }, () => crypto.randomUUID()).join('');
  expect(await tools.store.book({ id, who: owner, points: 1, free: 1 }, limits)).toBe('site');
  expect(await tools.store.book({ id: 'small', who: owner, points: 1, free: 1 }, limits)).toBeNull();
});

it('returns only the requested positions when reusing one or several requests', async () => {
  const { env } = await desk();
  const one = { line: 1, file: 'a.js', path: '/rest/agile/1.0/board/{boardId}/backlog', method: 'GET' as const, reads: ['issues'] };
  const two = { ...one, line: 2 };
  const three = { ...one, line: 3 };
  const pair = await requestReview(env, [one, two]);
  expect(pair.items).toBe(2);
  const second = { requestId: pair.requestId, index: 1, existing: true };
  expect(await requestReview(env, [two])).toMatchObject({ items: 1, newItems: 0, existingItems: 1, proposals: [second] });
  const last = await requestReview(env, [three]);
  const again = await requestReview(env, [three, two]);
  expect(again).toMatchObject({ items: 2, newItems: 0, existingItems: 2,
    proposals: [{ requestId: last.requestId, index: 0, existing: true }, second] });
  expect(again.requestId).toBeUndefined();
});

it('counts each waiting proposal once across overlapping batches', async () => {
  const { env } = await desk();
  const one = { line: 1, file: 'a.js', path: '/rest/agile/1.0/board/{boardId}/backlog', method: 'GET' as const, reads: ['issues'] };
  const two = { ...one, line: 2 };
  const first = await requestReview(env, [one, one]);
  expect(first.items).toBe(1);
  const rest = await requestReview(env, [one, two]);
  const other = await requestReview(env, [two]);
  expect(other.requestId).not.toBe(first.requestId);
  expect(rest).toMatchObject({ items: 2, newItems: 1, existingItems: 1, proposals: [
    { requestId: first.requestId, index: 0, existing: true },
    { requestId: other.requestId, index: 0, existing: false },
  ] });
  expect((await requestReview(env, [one])).requestId).toBe(first.requestId);
  await requestReview(env, Array.from({ length: 8 }, (_, i) => ({ ...one, line: i + 3 })));
  await expect(requestReview(env, [{ ...one, line: 11 }])).rejects.toThrow(/10.*minutes?\.$/);
});

it('counts ten waiting proposals once until they are decided or expire', async () => {
  const { env, as, tools } = await desk();
  const facts = (line: number) => ({ line, file: 'a.js', path: '/rest/agile/1.0/board/{boardId}/backlog', method: 'GET' as const, reads: ['issues'] });
  const ask = () => requestReview(env, [facts(1)]);
  const [first, second] = await Promise.all([ask(), ask()]);
  expect(second.requestId).toBe(first.requestId);
  await requestReview(env, Array.from({ length: 9 }, (_, i) => facts(i + 2)));
  expect((await ask()).requestId).toBe(first.requestId);
  await expect(requestReview(env, [facts(11)])).rejects.toThrow(/10.*minutes?\.$/);
  await requestReview(as(BEN), [facts(11)]);
  await env.kv.set('work:decision:' + first.requestId + ':0', true, { ttlMs: hour });
  expect(await requestReview(env, [facts(11)])).toHaveProperty('requestId');
  tools.later(24 * hour);
  expect((await ask()).requestId).not.toBe(first.requestId);
});
