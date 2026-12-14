import { expect, it, vi } from 'vitest';
import { catalogue } from '@bib/catalogue';
import { bridgeCalls } from '../../ui/src/calls.ts';
import { Flow } from '../../ui/src/flow.ts';
import { makeCalls, type Calls } from '../src/resolvers/calls.ts';
import { ANNA, bench, rust, sample } from './help/app.ts';
import { pretendSpaces } from './help/spaces.ts';

const pause = (ms: number) => new Promise<void>((done) => setTimeout(done, ms));

// The real sample, page, resolvers and proof engine. Only Jira, storage and elapsed time are local.
it.each(['one second per item', 'one 30 s call', 'one 429', 'search 40 s late'] as const)('%s from Add to Same answer', async (scenario) => {
  const tools = bench(rust);
  const jira = pretendSpaces([{ id: '1', name: 'Shop', boards: [{ id: 1, name: 'Shop board', items: 0 }] }], tools.clock);
  if (scenario === 'search 40 s late') jira.late.search = 40_000;
  const sizes: number[] = [];
  const steps: number[] = [];
  let active = 0;
  let peak = 0;
  tools.wait = pause;
  tools.ask = async (request) => {
    if (request.method !== 'POST') return jira.ask(request);
    const size = JSON.parse(request.body!).issueUpdates.length as number;
    const middle = sizes.push(size) === 2;
    peak = Math.max(peak, ++active);
    try {
      if (middle && scenario === 'one 429') {
        await pause(100);
        return { status: 429, headers: { 'retry-after': '3' }, body: '{}' };
      }
      await pause(middle && scenario === 'one 30 s call' ? 30_000 : size * 1000);
      const answer = await jira.ask(request);
      if (middle && scenario === 'search 40 s late') throw new Error('Reply lost');
      return answer;
    } finally {
      active--;
    }
  };
  const calls = makeCalls({ tools: () => tools, sample: () => structuredClone(sample) });
  const flow = new Flow(bridgeCalls(async (name, input) => {
    const start = tools.clock();
    try {
      return await calls[name as keyof Calls](() => ANNA, input);
    } finally {
      if (name === 'makePractice') steps.push(tools.clock() - start);
    }
  }), { project: null, entries: catalogue.entries });
  const progress = new Set<number>();
  flow.subscribe(() => {
    if (flow.state.practice) progress.add(flow.state.practice.made);
    // The proof runs in a real sandbox. Keep its wall time and never advance its deadlines by hand.
    if (flow.state.practice?.ready && vi.isFakeTimers()) {
      const now = tools.clock();
      vi.useRealTimers();
      tools.later(now - tools.clock());
    }
  });
  vi.useFakeTimers({ toFake: ['Date', 'setTimeout', 'clearTimeout'] });
  try {
    await flow.sample();
    expect(jira.made.size).toBe(0);
    const start = tools.clock();
    const done = flow.addPractice('1');
    await vi.advanceTimersByTimeAsync(scenario === 'one 30 s call' ? 18_500 : 12_000);
    expect(sizes).toEqual([10, 10, 10]);
    expect(peak).toBe(3);
    expect(flow.state.practice?.made).toBe(scenario === 'one second per item' ? 30 : 20);
    for (let tick = 0; tick < 200 && vi.isFakeTimers() && vi.getTimerCount(); tick++) {
      await vi.advanceTimersToNextTimerAsync();
    }
    expect(vi.isFakeTimers()).toBe(false);
    await done;
    expect(Math.max(...steps)).toBeLessThanOrEqual(20_000);
    expect(sizes.every(size => size === 10)).toBe(true);
    expect(peak).toBe(3);
    expect(jira.made.size).toBe(60);
    expect(new Set([...jira.made.values()].map(item => item.fields.summary)).size).toBe(60);
    expect([...progress]).toEqual([...progress].sort((a, b) => a - b));
    expect(tools.lines.filter(line => line.step === 'practice' && typeof line.ms === 'number')).toHaveLength(sizes.length);
    const proof = flow.state.proof;
    expect(flow.state.stop).toBeNull();
    expect([proof?.reads.old?.shown, proof?.reads.swap?.shown, proof?.reads.swap?.run.items, proof?.reads.new?.shown, proof?.counted, proof?.verdict?.result])
      .toEqual([60, null, 50, 60, 60, 'SAME']);
    const elapsed = tools.clock() - start;
    console.log({ scenario, elapsed, steps, progress: [...progress] });
    expect(elapsed).toBeLessThan(180_000);
  } finally {
    vi.useRealTimers();
  }
}, 60_000);
