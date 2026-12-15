import { describe, expect, it, vi } from 'vitest';
import { finishProof, runStep, walkStep } from '../src/proof/check.ts';
import type { MetricName } from '../src/proof/metrics.ts';
import { ANNA, bench, engineFor, prove, rust, sample, start, type Bench } from './help/app.ts';
import { app, COUNT, good, GOOD_NEW, GOOD_OLD, NEW, OLD } from './help/small.ts';

// What a finished check adds to the counts that the app's owner sees. Only a live check of the whole repair counts, and once.

vi.setConfig({ testTimeout: 120_000 });

/** The same tools with a counter that writes down every name it is given. */
function counting(tools: Bench): { tools: Bench; counted: MetricName[] } {
  const counted: MetricName[] = [];
  return { tools: { ...tools, count: (name: MetricName) => void counted.push(name) }, counted };
}

const moving = (tools: Bench, at: string) => (step: string) => void (step === at && tools.jira.set({ mode: 'moving', afterCalls: 0 }));

describe('a live check that ends', () => {
  it('SAME, with the hidden item caught, counts finished, same and hidden-caught', async () => {
    const made = good();
    const { tools, counted } = counting(bench(engineFor(made)));
    const done = await prove(tools, { files: made.files, args: ['1'] });
    expect([done.verdict.result, done.verdict.control, done.ended.origin]).toEqual(['SAME', 'caught', 'live']);
    expect(counted).toEqual(['proof.finished', 'proof.same', 'proof.hidden-caught']);
  });

  it('DIFFERENT counts finished and different, and the hidden item when it was caught', async () => {
    const made = app(GOOD_OLD, GOOD_NEW.replace('total: count', 'total: count - 1'));
    const { tools, counted } = counting(bench(engineFor(made)));
    const done = await prove(tools, { files: made.files, args: ['1'] });
    expect([done.verdict.result, done.verdict.control, done.ended.origin]).toEqual(['DIFFERENT', 'caught', 'live']);
    expect(counted).toEqual(['proof.finished', 'proof.different', 'proof.hidden-caught']);
  });

  it('NOT PROVEN counts finished and not-proven', async () => {
    // Code that always says the same can not notice the item we hid.
    const made = app(`await ask(${OLD}); return { total: 4641 };`, `await ask(${NEW}); await ask(${COUNT}); return { total: 4641 };`);
    const { tools, counted } = counting(bench(engineFor(made)));
    const done = await prove(tools, { files: made.files, args: ['1'] });
    expect([done.verdict.result, done.verdict.reason, done.verdict.control, done.ended.origin]).toEqual(['NOT PROVEN', 'control-not-caught', 'not-caught', 'live']);
    expect(counted).toEqual(['proof.finished', 'proof.not-proven']);
  });

  it('NOT PROVEN after the data moved still counts the hidden item, because it was caught', async () => {
    const made = good();
    const { tools, counted } = counting(bench(engineFor(made)));
    const done = await prove(tools, { files: made.files, args: ['1'], before: moving(tools, 'new') });
    expect([done.verdict.result, done.verdict.reason, done.verdict.control, done.ended.origin]).toEqual(['NOT PROVEN', 'data-moved', 'caught', 'live']);
    expect(counted).toEqual(['proof.finished', 'proof.not-proven', 'proof.hidden-caught']);
  });
});

describe('counts nothing', () => {
  it('for a played check, and a live check on the same counter still counts', async () => {
    const made = good();
    const { tools, counted } = counting(bench(engineFor(made)));
    const played = await prove(tools, { files: made.files, args: ['1'], play410: true });
    expect([played.ended.origin, played.verdict.result]).toEqual(['simulated', 'NOT PROVEN']);
    expect(counted).toEqual([]);
    await prove(tools, { files: made.files, args: ['1'] });
    expect(counted).toEqual(['proof.finished', 'proof.same', 'proof.hidden-caught']);
  });

  it('for a repair that we broke on purpose, or for code that moved already, and the whole repair still counts', async () => {
    const { tools, counted } = counting(bench(rust, { items: 101 }));
    const whole = await prove(tools, { files: sample, args: ['1'] });
    expect([whole.ended.origin, whole.verdict.result]).toEqual(['live', 'SAME']);
    const once = [...counted];
    expect(once[0]).toBe('proof.finished');

    const planted = await prove(tools, { files: sample, args: ['1'], planted: 'lost-row' });
    expect([planted.ended.origin, planted.ended.planted, planted.verdict.result]).toEqual(['live', 'lost-row', 'DIFFERENT']);
    expect(counted).toEqual(once);

    const files = [{ path: 'src/load.js', text: "import api, { route } from '@forge/api';\nexport async function load(boardId) {\n  const response = await api.asUser().requestJira(route`/rest/software/1.0/board/${boardId}/backlog?maxResults=50`);\n  const page = await response.json();\n  return { total: page.total || page.issues.length, issues: page.issues };\n}" }];
    const proofId = await start(tools, { files, args: ['1'] });
    await runStep(tools, ANNA, { proofId, which: 'old' });
    await runStep(tools, ANNA, { proofId, which: 'new' });
    await walkStep(tools, ANNA, { proofId });
    const moved = await finishProof(tools, ANNA, { proofId });
    expect(moved.moved).toBeDefined();
    expect(counted).toEqual(once);
  });

  it('more when the end is asked for again, or by two windows at once', async () => {
    const made = good();
    const { tools, counted } = counting(bench(engineFor(made)));
    let other: Promise<unknown> = Promise.resolve();
    const done = await prove(tools, { files: made.files, args: ['1'], before: (step, proofId) => void (step === 'finish' && (other = finishProof(tools, ANNA, { proofId }))) });
    await other;
    expect(await finishProof(tools, ANNA, { proofId: done.proofId })).toEqual(done.ended);
    expect(counted).toEqual(['proof.finished', 'proof.same', 'proof.hidden-caught']);
  });
});

describe('a counter that fails', () => {
  it('changes nothing in the result, and the log names only the metric', async () => {
    const made = good();
    const calm = await prove(bench(engineFor(made)), { files: made.files, args: ['1'] });
    const loud = bench(engineFor(made));
    const tried: MetricName[] = [];
    const breaking = { ...loud, count: (name: MetricName) => { tried.push(name); throw new Error('metrics are down for site-1'); } };
    const done = await prove(breaking, { files: made.files, args: ['1'] });
    // The positive control: the counter was really asked, each time.
    expect(tried).toEqual(['proof.finished', 'proof.same', 'proof.hidden-caught']);
    expect(done.ended).toEqual(calm.ended);
    expect(loud.lines.filter(({ step }) => step === 'metric')).toEqual(tried.map((metric) => ({ step: 'metric', failed: true, metric, kind: 'Error' })));
    expect(JSON.stringify(loud.lines)).not.toContain('metrics are down');
  });
});
