import { expect, it, vi } from 'vitest';
import { pointsOf } from '../src/jira/door.ts';
import { START_LIMIT } from '../src/proof/budget.ts';
import { runStep, startProof } from '../src/proof/check.ts';
import { makeCalls } from '../src/resolvers/calls.ts';
import { ANNA, bench, carryOn, rust, sample } from './help/app.ts';

vi.setConfig({ testTimeout: 60_000 });

// The two questions have different answers on the same board. See docs/live-facts.md, section 5.
async function open(items = 1086) {
  const tools = bench(rust, { boards: [{ id: 1, name: 'One', items }] });
  const charges: number[] = [];
  tools.ask = async (request) => {
    const answer = await tools.jira.ask(request);
    charges.push(pointsOf(answer));
    return answer;
  };
  tools.jira.before = ({ path }) => {
    const url = new URL(path, 'https://example.invalid');
    if (url.pathname === '/rest/software/1.0/board/1/issue/approximate-count' && url.searchParams.get('jql') === 'parent = null') {
      return { status: 200, headers: {}, body: JSON.stringify({ count: 24 }) };
    }
  };
  const calls = makeCalls({ tools: () => tools, sample: () => sample });
  const { scanId, report } = await calls.startScan(() => ANNA, { source: { kind: 'sample' } });
  const callId = report.calls.find(({ call }) => call.which === '4')!.id;
  const pick = () => calls.bestInput(() => ANNA, { scanId, callId });
  const start = { scanId, callId, args: ['1'], level: 'fallback' as const, app: 'Sample' };
  return { tools, pick, start, charges };
}

it('sizes the same list before booking, counts it twice and catches one missing item', async () => {
  const { tools, pick, start, charges } = await open();
  // Six one-row reads plus the repair's page count and the independent walk.
  const pointsEstimate = 6 * 2 + 2 * (1086 + 1);
  expect(await pick()).toMatchObject({ args: ['1'], items: 1086, pointsEstimate });
  expect(tools.jira.log).toHaveLength(2);
  const started = await startProof(tools, ANNA, start);
  expect(started.pointsEstimate).toBe(pointsEstimate);
  if ('refused' in started) throw new Error('No proof');
  const { steps, counted, verdict, swap } = await carryOn(tools, started.proofId);
  expect([steps.old?.shown, steps.swap?.shown, steps.new?.shown, counted]).toEqual([1086, null, 1086, 1086]);
  expect(verdict).toMatchObject({ result: 'SAME', control: 'caught' });
  expect(swap.result).toBe('DIFFERENT');
  expect(steps.new?.controls).toMatchObject([{ shown: 1085, run: { hid: { what: 'item' }, requests: 0, pointsEstimate: 0 } }]);
  expect(tools.jira.log).toHaveLength(12);
  expect(charges.slice(0, 4)).toEqual([2, 2, 2, 2]);
  expect(charges.slice(4).reduce((sum, cost) => sum + cost, 0)).toBe(pointsEstimate);
  expect(tools.jira.log.every(({ path, query }) => !path.includes('approximate-count') && !query.includes('jql'))).toBe(true);
  const again = await runStep(tools, ANNA, { proofId: started.proofId, which: 'control' });
  expect(again.controls?.map(({ shown }) => shown)).toEqual([1085]);
  expect(charges.slice(12)).toEqual([2, 1087]);
});

it('distinguishes a missing total from an empty board', async () => {
  const { tools, pick, start } = await open(0);
  expect(await pick()).toMatchObject({ none: 'empty-site' });
  tools.jira.before = ({ path }) => path.includes('/epic/none/') ? { status: 200, headers: {}, body: '{"count":0,"issues":[]}' } : undefined;
  await expect(pick()).rejects.toThrow(/could not.*size/i);
  await expect(startProof(tools, ANNA, start)).rejects.toThrow(/could not.*size/i);
});

it('checks the page cost again even if the picker was bypassed', async () => {
  const { tools, pick, start } = await open(5100);
  expect(await pick()).toMatchObject({ none: 'too-big' });
  expect(await startProof(tools, ANNA, start)).toMatchObject({ refused: 'too-many-points', limit: START_LIMIT });
});

it('cannot break a different question in the same sample', async () => {
  const { tools, start } = await open();
  await expect(startProof(tools, ANNA, { ...start, planted: 'lost-row' })).rejects.toThrow('This fault does not fit');
  expect(tools.jira.log).toEqual([]);
});

it('sees the wrong parent = null count twice on the same board', async () => {
  const { tools, start } = await open();
  const started = await startProof(tools, ANNA, { ...start, planted: 'parent-null' });
  if ('refused' in started) throw new Error('No proof');
  const { steps, counted, verdict, ended } = await carryOn(tools, started.proofId);
  expect([steps.old?.shown, steps.new?.shown, steps.new2?.shown, counted]).toEqual([1086, 24, 24, 1086]);
  expect(verdict).toMatchObject({ result: 'DIFFERENT', reason: 'different-twice' });
  expect(ended.receipt).toBeUndefined();
  expect(tools.jira.log.filter(({ query }) => new URLSearchParams(query).get('jql') === 'parent = null')).toHaveLength(2);
});

it('cannot claim a difference when the wrong filter returned no count', async () => {
  const { tools, start } = await open();
  tools.jira.before = ({ path }) => path.includes('approximate-count') ? { status: 200, headers: {}, body: '{}' } : undefined;
  const started = await startProof(tools, ANNA, { ...start, planted: 'parent-null' });
  if ('refused' in started) throw new Error('No proof');
  const { verdict } = await carryOn(tools, started.proofId);
  expect(verdict.result).toBe('NOT PROVEN');
});
