import { describe, expect, it, vi } from 'vitest';
import { standInFor } from '../src/proof/stand-in/index.ts';
import { runStep } from '../src/proof/check.ts';
import { ANNA, bench, engineFor, madeFrom, prove, sample, shape } from './help/app.ts';

vi.setConfig({ testTimeout: 120_000 });

describe('the case of the film, from start to end', () => {
  it('our sample app: 4,641, then 50 rows and no total, then 4,641, then our own 4,641', async () => {
    const tools = bench(standInFor(sample));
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
    expect([again.shown, ...(again.controls ?? []).map(({ shown }) => shown)]).toEqual([4641, 4641, 4640]);
    expect(JSON.stringify(await tools.store.openReads(proofId))).toBe(before);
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
