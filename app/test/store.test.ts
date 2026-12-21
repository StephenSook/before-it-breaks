import { describe, expect, it } from 'vitest';
import type { RunRecord, SourceFile } from '@bib/contracts';
import { filesSha256 } from '../src/proof/hash.ts';
import { checkSize, makeStore, MAX_SENT_BYTES, withoutTexts, type Scan } from '../src/store/index.ts';
import { MAX_VALUE_BYTES, memoryKv } from '../src/store/kv.ts';
import { take } from '../src/store/pack.ts';

const HOUR = 3_600_000;
const report = { filesFound: 1, filesRead: 1, skipped: [], calls: [], reportOnly: [], unreadable: [], entries: {}, otherAtlassianCalls: 0, otherUses: [] } as Scan['report'];
const run = (more: Partial<RunRecord> = {}) => ({ run: { which: 'old', answerText: '["n","4641"]', answerSha256: 'a'.repeat(64), state: 'ok', failures: [], wantedWrites: [], refusals: [], ...more } as RunRecord, shown: 4641 });

function setUp() {
  let now = 1_000_000;
  const kv = memoryKv();
  return { kv, store: makeStore(kv, () => now), later: (ms: number) => (now += ms) };
}
/** Text that can hardly be made smaller, so the parts are really used. */
function noise(length: number, letters = 'abcdefghijklmnopqrstuvwxyz0123456789'): string {
  const all = [...letters];
  let seed = 7;
  return Array.from({ length }, () => all[(seed = (seed * 48_271) % 2_147_483_647) % all.length]).join('');
}

describe('a scan', () => {
  it('comes back as it was, after any reload, for the person who made it', async () => {
    const { store } = setUp();
    const files = [{ path: 'src/a.ts', text: 'one\r\n"two"' }];
    const id = await store.saveScan({ owner: 'anna', files, report }, 'page');
    expect(await store.openScan('anna', id)).toEqual({ owner: 'anna', files, report });
  });

  it('stores successful paths once and reopens them in report order', async () => {
    const { store, kv } = setUp();
    const files = ['z.ts', 'bad.js', 'a.js'].map(path => ({ path, text: '' }));
    const scan: Scan = {
      owner: 'anna', files,
      report: {
        ...report, filesFound: 3, filesRead: 2, readPaths: ['a.js', 'z.ts'],
        skipped: [{ path: 'bad.js', why: 'X12: The code is broken at line 1.', kind: 'failed' }],
      },
    };
    const id = await store.saveScan(scan, 'page');
    const stored = await take(kv, 'scan:' + id, 1_000_000);
    expect(stored).toHaveProperty('readIndices', [2, 0]);
    expect(stored).not.toHaveProperty('report.readPaths');
    expect(await store.openScan('anna', id)).toEqual(scan);
    expect(scan.report.readPaths).toEqual(['a.js', 'z.ts']);
  });

  it('preserves an unexpected read path instead of silently replacing it', async () => {
    const { store } = setUp();
    const files = [{ path: 'a.ts', text: '' }];
    const scan = { owner: 'anna', files, report: { ...report, readPaths: ['other.ts'] } };
    const id = await store.saveScan(scan, 'page');
    expect(await store.openScan('anna', id)).toEqual(scan);
  });

  it.each([
    ['emoji', '😀🚀🧪👩‍🚀'],
    ['Chinese', '漢字仮名交文'],
    ['plain letters', undefined],
  ])('keeps 190 KB of %s, in parts that storage takes', async (_name, letters) => {
    const { store, kv } = setUp();
    const size = letters === undefined ? 190_000 : 45_000;
    const files: SourceFile[] = [{ path: 'src/a.ts', text: noise(size, letters) }, { path: 'src/b.ts', text: noise(150_000) }, { path: 'src/c.ts', text: noise(140_000) }];
    const id = await store.saveScan({ owner: 'anna', files, report }, 'page');
    expect(kv.keys().length).toBeGreaterThan(1);
    expect(filesSha256((await store.openScan('anna', id))?.files ?? [])).toBe(filesSha256(files));
  });

  it('is for another person the same as no scan at all', async () => {
    const { store } = setUp();
    const id = await store.saveScan({ owner: 'anna', files: [{ path: 'a.ts', text: '1' }], report }, 'page');
    expect(await store.openScan('anna', id)).toBeDefined();
    expect([await store.openScan('ben', id), await store.openScan('ben', 'no-such-id')]).toEqual([undefined, undefined]);
  });

  it('is gone for us after 24 hours, also when storage still has it', async () => {
    const { store, later, kv } = setUp();
    const id = await store.saveScan({ owner: 'anna', files: [{ path: 'a.ts', text: '1' }], report }, 'page');
    later(24 * HOUR - 1);
    expect(await store.openScan('anna', id)).toBeDefined();
    later(1);
    expect(kv.keys()).toContain(`scan:${id}`);
    expect(await store.openScan('anna', id)).toBeUndefined();
  });

  it('is gone when one of its parts is another one', async () => {
    const { store, kv } = setUp();
    const id = await store.saveScan({ owner: 'anna', files: [{ path: 'a.ts', text: noise(199_000) }, { path: 'b.ts', text: noise(199_000, '漢字仮abcdefg').slice(0, 90_000) }], report }, 'page');
    const part = kv.keys().find((key) => key.includes(':part:')) as string;
    expect(await store.openScan('anna', id)).toBeDefined();
    await kv.set(part, 'AAAA', { ttlMs: 1000 });
    expect(await store.openScan('anna', id)).toBeUndefined();
  });

  it('that is too large is refused with a sentence, and nothing is saved', async () => {
    const { store, kv } = setUp();
    const save = (files: SourceFile[], from: 'page' | 'repo' = 'page') => store.saveScan({ owner: 'anna', files, report }, from);
    const many = (bytes: number, text = 'x') => Array.from({ length: 5 }, (_, n) => ({ path: `f${n}.ts`, text: text.repeat(Math.ceil(bytes / 5 / text.length)) }));
    await expect(save(many(501_000))).rejects.toThrow(/^These files are 502 KB together. We take at most 500 KB. Pick a smaller folder.$/);
    // Quotes and new lines take two bytes on the way to us, so 490 KB of them is too much for one call.
    await expect(save(many(490_000, '"\n'))).rejects.toThrow(/at most 500 KB/);
    await expect(save([{ path: 'big.ts', text: 'x'.repeat(200_001) }])).rejects.toThrow('big.ts is larger than 200 KB. Leave it out and try again.');
    await expect(save(Array.from({ length: 401 }, (_, n) => ({ path: `f${n}.ts`, text: '' })))).rejects.toThrow('This app has 401 files. We read at most 400. Pick a smaller folder.');
    await expect(save([])).rejects.toThrow('There are no files to read.');
    await expect(save(Array.from({ length: 6 }, (_, n) => ({ path: `f${n}.ts`, text: 'x'.repeat(170_000) })), 'repo')).rejects.toThrow(/at most 1 MB/);
    expect(kv.keys()).toEqual([]);
    expect(JSON.stringify(many(499_000)).length).toBeLessThan(MAX_SENT_BYTES);
    expect(() => checkSize(many(499_000), 'page')).not.toThrow();
    expect(() => checkSize(many(900_000), 'repo')).not.toThrow();
  });
});

describe('a read', () => {
  it('is kept without its text, and the text goes to its own place for 30 minutes', async () => {
    const { store, later, kv } = setUp();
    await store.saveRead('p', 'old', run());
    expect(await store.openRead('p', 'old')).toEqual(run());
    expect(kv.keys().sort()).toEqual(['answer:p:old', 'proof:p:read:old']);
    later(30 * 60_000);
    // The answer is gone, and the number that a person saw is still there.
    const { answerText, ...rest } = run().run;
    expect(answerText).toBeDefined();
    expect(await store.openRead('p', 'old')).toEqual({ run: rest, shown: 4641 });
  });

  it('is written once: the second window gets what the first one found', async () => {
    const { store } = setUp();
    expect(await store.saveRead('p', 'old', run({ items: 1 }))).toEqual(run({ items: 1 }));
    expect(await store.saveRead('p', 'old', run({ items: 2, answerText: '["n","5"]' }))).toEqual(run({ items: 1 }));
  });

  it('of a very large answer keeps only the hash', async () => {
    const { store } = setUp();
    await store.saveRead('p', 'old', run({ answerText: JSON.stringify(['s', noise(1_000_000)]) }));
    expect((await store.openRead('p', 'old'))?.run).not.toHaveProperty('answerText');
    const large = JSON.stringify(['s', 'the same words again '.repeat(50_000)]);
    await store.saveRead('q', 'old', run({ answerText: large }));
    expect((await store.openRead('q', 'old'))?.run.answerText).toBe(large);
  });

  it('is kept in one piece with its hidden-item tests, and they come back without their answers', async () => {
    const { store, kv } = setUp();
    const tests = [run({ which: 'control', items: 49 }), run({ which: 'control', items: 50 })];
    await store.saveRead('p', 'new', { ...run({ which: 'new' }), controls: tests });
    // Another window was later. Nothing of it may mix with the first one.
    await store.saveRead('p', 'new', { ...run({ which: 'new', items: 7 }), controls: [run({ which: 'control', items: 6 })] });
    expect(await store.openRead('p', 'new')).toEqual({ ...run({ which: 'new' }), controls: tests.map(withoutTexts) });
    expect(tests.map(withoutTexts)[0]?.run).not.toHaveProperty('answerText');
    expect(kv.keys().sort()).toEqual(['answer:p:new', 'proof:p:read:new']);
  });

  it('keeps the words of an error only as long as an answer', async () => {
    const { store, later, kv } = setUp();
    await store.saveRead('p', 'old', run({ state: 'error', error: 'Error: a title from Jira' }));
    expect((await store.openRead('p', 'old'))?.run.error).toBe('Error: a title from Jira');
    later(30 * 60_000);
    expect((await store.openRead('p', 'old'))?.run).not.toHaveProperty('error');
    expect(await kv.get('proof:p:read:old')).toBeDefined();
  });
});

it('the end of a check deletes every answer and keeps no text of a difference', async () => {
  const { store, kv } = setUp();
  await store.saveRead('p', 'old', run());
  await store.saveRead('p', 'new', run({ which: 'new' }));
  await store.saveRead('q', 'old', run());
  const verdict = { result: 'DIFFERENT', reason: 'different-twice', say: 'x', cautions: [], scope: 'code', control: 'caught', firstDifference: { path: 'a', old: 'a title', new: 'b' } } as const;
  await store.saveEnd('p', { verdict: { ...verdict, cautions: [] }, swap: { ...verdict, cautions: [] }, held: true });
  expect(kv.keys().filter((key) => key.startsWith('answer:'))).toEqual(['answer:q:old']);
  expect(await store.openEnd('p')).toMatchObject({ verdict: { result: 'DIFFERENT' }, held: true });
  expect(JSON.stringify(await store.openEnd('p'))).not.toContain('title');
});

it('the salt is made once and stays the same', async () => {
  const { store, kv } = setUp();
  const salts = await Promise.all([store.salt(), store.salt(), makeStore(kv, () => 5).salt()]);
  expect(new Set(salts).size).toBe(1);
  expect(salts[0]).toMatch(/^[0-9a-f]{64}$/);
  expect(await setUp().store.salt()).not.toBe(salts[0]);
});

it('the storage in memory has the limits of the real one', async () => {
  const kv = memoryKv();
  await expect(kv.set('src/a.ts', 1, { ttlMs: 1 })).rejects.toThrow(/key/);
  await expect(kv.set('a@b', 1, { ttlMs: 1 })).rejects.toThrow(/key/);
  await expect(kv.set('a'.repeat(501), 1, { ttlMs: 1 })).rejects.toThrow(/key/);
  await expect(kv.set('a', 'x'.repeat(MAX_VALUE_BYTES), { ttlMs: 1 })).rejects.toThrow(/bytes/);
  await expect(kv.set('a', 1, { ttlMs: 0 })).rejects.toThrow(/time to live/);
  expect([await kv.set('a:b.c_d-e#1', 1, { ttlMs: 1, once: true }), await kv.set('a:b.c_d-e#1', 2, { ttlMs: 1, once: true }), await kv.get('a:b.c_d-e#1')]).toEqual([true, false, 1]);
});

describe('a record of one person', () => {
  it('opens for that person only, whatever name somebody else asks for', async () => {
    const { store, kv } = setUp();
    await store.saveOwn('anna', 'practice', { items: 60 });
    expect(await store.openOwn('anna', 'practice')).toEqual({ items: 60 });
    expect([await store.openOwn('ben', 'practice'), await store.openOwn('ben', 'anna:practice')]).toEqual([undefined, undefined]);
    await store.dropOwn('ben', 'practice');
    expect(kv.keys()).toEqual(['own:anna:practice']);
    await store.dropOwn('anna', 'practice');
    expect(kv.keys()).toEqual([]);
  });

  it('that is written once stays as the first one wrote it', async () => {
    const { store } = setUp();
    expect([await store.saveOwn('anna', 'claim', { n: 1 }, true), await store.saveOwn('anna', 'claim', { n: 2 }, true)]).toEqual([true, false]);
    expect(await store.openOwn('anna', 'claim')).toEqual({ n: 1 });
    await store.saveOwn('anna', 'claim', { n: 3 });
    expect(await store.openOwn('anna', 'claim')).toEqual({ n: 3 });
  });
});
