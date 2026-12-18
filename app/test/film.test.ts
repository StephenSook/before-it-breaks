import { describe, expect, it, vi } from 'vitest';
import { runStep } from '../src/proof/check.ts';
import { ANNA, bench, engineFor, madeFrom, prove, rust, sample, shape } from './help/app.ts';

vi.setConfig({ testTimeout: 120_000 });

describe('the case of the film, from start to end', () => {
  it('our sample app: 4,641, then 50 rows and no total, then 4,641, then our own 4,641', async () => {
    const tools = bench(rust);
    const { steps, order, counted, verdict, swap, proofId } = await prove(tools, { files: sample, args: ['1'] });
    expect(order).toEqual(['old', 'swap', 'new', 'old2', 'walk', 'old3', 'swap2', 'finish']);
    expect([steps.old?.shown, steps.swap?.shown, steps.new?.shown]).toEqual([4641, null, 4641]);
    expect(steps.swap?.run).toMatchObject({ state: 'ok', items: 50 });
    expect(counted).toBe(4641);
    expect(steps.new?.controls?.map(({ run, shown }) => [run.hid?.what, shown, run.requests])).toEqual([
      ['item', 4641, 0],
      ['count', 4640, 0],
    ]);
    expect(verdict).toMatchObject({ result: 'SAME', reason: 'same', control: 'caught', cautions: ['count-is-approximate'] });
    expect(swap).toMatchObject({ result: 'DIFFERENT', reason: 'different-twice', firstDifference: { path: 'waiting', old: '4641', new: 'undefined' } });

    // The button: the repaired code reads once more, and nothing of it is saved.
    const before = JSON.stringify(await tools.store.openReads(proofId));
    const again = await runStep(tools, ANNA, { proofId, which: 'control' });
    expect(steps.new).not.toHaveProperty('picked');
    expect(again.picked).toEqual({ position: 1, key: 'DEMO-1' });
    expect(JSON.stringify(again.controls)).not.toContain('DEMO-1');
    expect([again.shown, ...(again.controls ?? []).map(({ shown }) => shown)]).toEqual([4641, 4641, 4640]);
    expect(JSON.stringify(await tools.store.openReads(proofId))).toBe(before);
  });

  it.each([[1, 50, 51], [7, 25, 2317]] as const)('hides only the picked rows %i and %i, or the count at %i, without storing keys', async (first, last, beyond) => {
    const tools = bench(rust);
    const { proofId } = await prove(tools, { files: sample, args: ['1'] });
    const before = JSON.stringify(await tools.store.openReads(proofId));
    const keysBefore = new Set(tools.kv.keys());
    // An item of the page that the repaired code read: it goes from the list, and the total from the count stays.
    for (const position of [first, last]) {
      const near = await runStep(tools, ANNA, { proofId, which: 'control', position });
      expect(near.run).toMatchObject({ requests: 2, items: 50, jiraTotal: 4641 });
      expect(near.picked).toEqual({ position, key: `DEMO-${position}` });
      expect(near.controls).toMatchObject([{ shown: 4641, run: { items: 49, requests: 0, hid: { what: 'item', role: 'new-call', position } } }]);
    }
    // An item that the repaired code never read: what it holds of that item is the count, so the count is one lower.
    const far = await runStep(tools, ANNA, { proofId, which: 'control', position: beyond });
    expect(far.picked).toEqual({ position: beyond });
    expect(far.controls).toMatchObject([{ shown: 4640, run: { items: 50, requests: 0, hid: { what: 'count', role: 'count-call' } } }]);
    // Nothing of it is saved: not a read, not a test, and not the key.
    expect(JSON.stringify(await tools.store.openReads(proofId))).toBe(before);
    const added = tools.kv.keys().filter((key) => !keysBefore.has(key) && !key.includes(':show:'));
    expect(added.filter((key) => key.startsWith('proof:'))).toEqual([]);
    // A read of the check itself takes no place: the item is picked only for the test that is shown.
    expect((await runStep(tools, ANNA, { proofId, which: 'new', position: 7 })).picked).toBeUndefined();
  });

  it.each(['cheap', 'fallback'] as const)('the golden S02 with the %s repair', async (level) => {
    const S02 = shape('S02');
    const tools = bench(engineFor(madeFrom(S02)), S02.mock);
    const { steps, counted, verdict, swap } = await prove(tools, { files: S02.files, args: S02.args, level });
    expect([steps.old?.shown, steps.swap?.shown, steps.new?.shown, counted]).toEqual([4641, null, 4641, 4641]);
    expect(steps.new?.controls?.map(({ run, shown }) => [run.hid?.what, shown])).toEqual(level === 'cheap' ? [['item', 4641], ['count', 4640]] : [['item', 4640]]);
    expect(verdict).toMatchObject({ result: 'SAME', control: 'caught' });
    expect(swap).toMatchObject({ result: 'DIFFERENT', firstDifference: { path: 'maxResults' } });
  });
});
