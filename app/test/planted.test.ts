import { describe, expect, it, vi } from 'vitest';
import { proposeWork } from '../src/deliver/work-item.ts';
import { historyOf } from '../src/deliver/history.ts';
import { ownerOf, startProof } from '../src/proof/check.ts';
import { PLANTED, PLANTS } from '../src/proof/planted.ts';
import { ANNA, bench, carryOn, prove, rust, sample, saveApp, shape, type Bench } from './help/app.ts';

vi.setConfig({ testTimeout: 90_000 });

const signing = (tools: Bench): Bench => {
  let n = 0;
  return { ...tools, receipt: async () => `receipt ${(n += 1)}` };
};
const told = ({ result, reason }: { result: string; reason: string }) => `${result} ${reason}`;

describe('a repair that we broke on purpose', () => {
  it('never reads SAME, on answers that Jira really gives, and the whole repair still does', async () => {
    const tools = signing(bench(rust, { boards: [{ id: 1, name: 'One', items: 101 }, { id: 2, name: 'Two', items: 101 }] }));
    const whole = await prove(tools, { files: sample, args: ['1'] });
    expect([told(whole.verdict), whole.ended.receipt]).toEqual(['SAME same', 'receipt 1']);

    const seen: Record<string, string> = {};
    for (const planted of PLANTS) {
      if (planted === 'parent-null') {
        await expect(prove(tools, { files: sample, args: ['1'], planted })).rejects.toThrow('This fault does not fit');
        continue;
      }
      const before = tools.jira.log.length;
      const done = await prove(tools, { files: sample, args: ['1'], planted });
      seen[planted] = told(done.verdict);
      expect(tools.jira.log.length - before).toBeGreaterThan(5);
      expect([done.ended.origin, done.ended.planted, done.ended.receipt]).toEqual(['live', planted, undefined]);
      expect(done.verdict.say.startsWith(PLANTED)).toBe(true);
      expect(done.steps.new?.planted).toBe(planted);
    }
    expect(seen).toEqual({ 'lost-row': 'DIFFERENT different-twice', 'page-length': 'DIFFERENT different-twice', 'other-board': expect.stringMatching(/^(DIFFERENT|NOT PROVEN) /) as string });
  });

  it('keeps both totals equal when one row is lost, and says which answer moved', async () => {
    const tools = bench(rust, { items: 101 });
    const { steps, verdict, counted } = await prove(tools, { files: sample, args: ['1'], planted: 'lost-row' });
    expect([steps.old?.shown, steps.new?.shown, counted]).toEqual([101, 101, 101]);
    expect(verdict.result).toBe('DIFFERENT');
  });

  it('takes only our own sample', async () => {
    const tools = bench(rust, { items: 101 });
    const { files } = shape('S02');
    const { scanId, callId } = await saveApp(tools, ANNA, files);
    await expect(startProof(tools, ANNA, { scanId, callId, args: ['1'], level: 'cheap', app: 'a test', planted: 'lost-row' })).rejects.toThrow('We only break our own sample app.');
  });

  it('is not taken by a work item, and an agent hears that it was broken', async () => {
    const tools = bench(rust, { items: 101 });
    const { scanId, callId } = await saveApp(tools, ANNA, sample);
    const started = await startProof(tools, ANNA, { scanId, callId, args: ['1'], level: 'cheap', app: 'a test', planted: 'page-length' });
    if (!('proofId' in started)) throw new Error('no proof');
    await carryOn(tools, started.proofId);
    const env = { tools, person: ANNA, kv: tools.kv, version: 'test' };
    await expect(proposeWork(env, { scanId, callId, proofId: started.proofId, projectId: '10240' })).rejects.toThrow('We broke this repair on purpose. Check the whole repair first.');
    const history = await historyOf(env, started.proofId);
    expect(history && !history.running && history.proof.planted).toBe('page-length');
    expect((await tools.store.openProof(ownerOf(await tools.store.salt(), ANNA), started.proofId))?.planted).toBe('page-length');
  });

  it('carries on after a reload as the same broken repair', async () => {
    const tools = bench(rust, { items: 101 });
    const { scanId, callId } = await saveApp(tools, ANNA, sample);
    const started = await startProof(tools, ANNA, { scanId, callId, args: ['1'], level: 'cheap', app: 'a test', planted: 'page-length' });
    if (!('proofId' in started)) throw new Error('no proof');
    const done = await carryOn(tools, started.proofId);
    expect(done.steps.new?.shown).toBe(50);
    expect(told(done.verdict)).toBe('DIFFERENT different-twice');
  });
});
