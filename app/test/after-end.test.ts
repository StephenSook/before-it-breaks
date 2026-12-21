import { describe, expect, it, vi } from 'vitest';
import { checkShipped, closeWork } from '../src/deliver/close.ts';
import { approveWork, proposeWork, saveRevision } from '../src/deliver/work-item.ts';
import { runStep } from '../src/proof/check.ts';
import { makeStore } from '../src/store/index.ts';
import { memoryKv, type AfterEnd } from '../src/store/kv.ts';
import { lock } from '../src/store/pack.ts';
import { ANNA, bench, engineFor, prove, rust, sample, saveApp, start } from './help/app.ts';
import { panelOf } from '../src/deliver/panel.ts';
import { desk, key, openCheck } from './deliver-help.ts';
import { good } from './help/small.ts';

// Forge may keep a value for two more days after its end, and "write only when it is not there" can still say that it is
// there. Every name that is taken for a while is tried here against each thing that storage may do in that time.

vi.setConfig({ testTimeout: 120_000 });

const MINUTE = 60_000;
const DAY = 24 * 60 * MINUTE;
const ways: AfterEnd[] = ['kept', 'hidden', 'gone'];

describe.each(ways)('a value after its end is %s', (after) => {
  function names() {
    let now = 1_000 * MINUTE;
    const kv = memoryKv(() => now, after);
    return { kv, store: makeStore(kv, () => now), set: (to: number) => (now = to), take: (at = now) => lock(kv, 'name', { ttlMs: MINUTE, now: at }) };
  }

  it('a lock is for one of all who ask at the same moment, and free again as soon as it is handed back', async () => {
    const { take } = names();
    const all = (await Promise.all(Array.from({ length: 20 }, () => take()))).filter((one) => one !== undefined);
    expect(all).toHaveLength(1);
    expect(await take()).toBeUndefined();
    await all[0]!();
    expect(await take()).toBeDefined();
  });

  it('a lock is never for two, also when one asks just before and one just after the time in its name changes', async () => {
    for (const order of [[-1, 0], [0, -1], [-1, 0, -1, 0], [1, -1, 0]]) {
      const { take } = names();
      const all = await Promise.all(order.map((ms) => take(1_000 * MINUTE + ms)));
      expect(all.filter((one) => one !== undefined)).toHaveLength(1);
    }
    const { take } = names();
    expect(await take(1_000 * MINUTE - 1)).toBeDefined();
    expect(await take(1_000 * MINUTE)).toBeUndefined();
  });

  it('a lock of a function that died holds for its time, and is over after twice that', async () => {
    const { take, set } = names();
    for (let n = 0; n < 4; n++) {
      const at = (1_000 + 2.25 * n) * MINUTE;
      set(at);
      expect(await take()).toBeDefined();
      set(at + MINUTE - 1);
      expect(await take()).toBeUndefined();
      set(at + 2 * MINUTE);
    }
  });

  it('a record that is written once can be written again after its own end', async () => {
    const { store, set } = names();
    expect([await store.saveOwn('anna', 'practice', { n: 1 }, true), await store.saveOwn('anna', 'practice', { n: 2 }, true)]).toEqual([true, false]);
    set(1_000 * MINUTE + 90 * DAY);
    const all = await Promise.all(Array.from({ length: 8 }, (_, n) => store.saveOwn('anna', 'practice', { n: 10 + n }, true)));
    // When storage has it and does not show it, nobody can say that it is over. Then it waits until it is deleted.
    expect(all.filter(Boolean)).toHaveLength(after === 'hidden' ? 0 : 1);
    if (after !== 'hidden') expect(await store.openOwn('anna', 'practice')).toEqual({ n: 10 + all.indexOf(true) });
  });

  it('the salt is there again after its year', async () => {
    const { store, set } = names();
    expect(await store.salt()).toMatch(/^[0-9a-f]{64}$/);
    set(1_000 * MINUTE + 365 * DAY);
    const salt = await store.salt();
    expect(salt).toMatch(/^[0-9a-f]{64}$/);
    expect(await store.salt()).toBe(salt);
  });

  it('a read whose function died can be made again', async () => {
    const made = good();
    const tools = bench(engineFor(made), {}, after);
    const proofId = await start(tools, { files: made.files, args: ['1'] });
    await tools.store.claim(proofId, 'old');
    tools.later(30_000);
    expect((await runStep(tools, ANNA, { proofId, which: 'old' })).shown).toBe(4641);
  });

  it('a work item can be closed after an earlier try died in the middle', async () => {
    const { env, tools, input, owner, posts } = await desk(sample, after);
    const url = 'https://github.com/example/sample';
    const commit = 'a'.repeat(40);
    const first = await prove(tools, { files: sample, args: ['1'] });
    const scanId = (await tools.store.openProof(owner, first.proofId))!.scanId;
    await saveRevision(env, scanId, { kind: 'commit', name: 'b'.repeat(40), url });
    const { proposalId } = await proposeWork(env, { ...input, scanId, proofId: first.proofId });
    expect(await approveWork(env, { proposalId })).toMatchObject({ key });
    const repair = rust.repair(sample, input.callId, 'cheap');
    if (repair.kind !== 'patched') throw new Error('No repair');
    env.repo = async () => ({ commit, label: 'test', files: repair.files, skipped: [], found: repair.files.length });
    const { openId } = await openCheck(env);
    await prove(tools, { files: sample, args: ['1'] });
    const { closeId } = await checkShipped(env, { openId, commit });

    // The first try never hears from Jira again, so it never hands anything back.
    const before = tools.jira.before;
    tools.jira.before = () => new Promise<void>(() => {});
    void closeWork(env, { closeId });
    await new Promise((done) => setTimeout(done, 20));
    tools.jira.before = before;
    await expect(closeWork(env, { closeId })).rejects.toThrow('Closing is in progress.');
    tools.later(MINUTE);
    expect(await closeWork(env, { closeId })).toEqual({ key, say: 'Saved as approved.' });
    expect(posts).toHaveLength(2);
  });

  it('a call can get a new work item when the note about the first one is over', async () => {
    const { env, tools, posts } = await desk(sample, after);
    const make = async () => {
      const { proposalId } = await proposeWork(env, { ...(await saveApp(tools, ANNA, sample)), projectId: '10240' });
      return approveWork(env, { proposalId });
    };
    expect(await make()).toEqual({ key, say: 'Saved as approved.' });
    expect(await make()).toEqual({ key, say: key + ' already covers this call.' });
    tools.later(90 * DAY);
    expect(await make()).toEqual({ key, say: 'Saved as approved.' });
    expect(await panelOf(env, {}, { key, page: null })).toMatchObject({ is: 'ours', key });
    expect(posts).toHaveLength(2);
  });
});
