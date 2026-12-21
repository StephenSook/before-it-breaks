import { describe, expect, it, vi } from 'vitest';
import { finishProof, runStep, walkStep } from '../src/proof/check.ts';
import { ANNA, bench, carryOn, engineFor, start, type Bench } from './help/app.ts';
import { authenticationError } from './help/jira.ts';
import { check, good, told } from './help/small.ts';

// What one person can ask of Jira by asking for the same thing many times at once.

vi.setConfig({ testTimeout: 120_000 });

/** A check of the small app that is ready for its first read. */
async function ready(): Promise<{ tools: Bench; proofId: string; asked: () => number }> {
  const made = good();
  const tools = bench(engineFor(made));
  const proofId = await start(tools, { files: made.files, args: ['1'] });
  const before = tools.jira.log.length;
  return { tools, proofId, asked: () => tools.jira.log.length - before };
}
const many = <T>(run: () => Promise<T>): Promise<T[]> => Promise.all(Array.from({ length: 8 }, run));
/** A wait that moves the clock, for a window that waits for somebody who never answers. */
const patient = (tools: Bench): Bench => ({ ...tools, wait: async (ms) => tools.later(ms) });

describe('the same step, asked for many times at once', () => {
  it('a read asks Jira once, and every window gets that one answer', async () => {
    const { tools, proofId, asked } = await ready();
    const answers = await many(() => runStep(tools, ANNA, { proofId, which: 'old' }));
    expect(asked()).toBe(1);
    for (const answer of answers) expect(answer).toEqual(answers[0]);
    expect(answers[0]?.shown).toBe(4641);
    expect(told(await carryOn(tools, proofId))).toEqual(['SAME', 'same']);
  });

  it('our own count reads each page once', async () => {
    const { tools, proofId, asked } = await ready();
    await runStep(tools, ANNA, { proofId, which: 'old' });
    const before = asked();
    const answers = await many(() => walkStep(tools, ANNA, { proofId }));
    expect(asked() - before).toBe(1);
    expect(answers).toEqual(Array.from({ length: 8 }, () => ({ done: true, complete: true, items: 4641, origin: 'live' })));
  });

  it('a count of many steps goes on from page to page, and no page is read twice', async () => {
    const { tools, proofId } = await ready();
    await runStep(tools, ANNA, { proofId, which: 'old' });
    // Small pages, and only one of them in each step.
    const pages: string[] = [];
    tools.jira.before = ({ path }) => {
      const at = Number(new URLSearchParams(path.split('?')[1]).get('nextPageToken') ?? 0);
      pages.push(String(at));
      tools.later(15_000);
      const issues = Array.from({ length: 1_000 }, (_, n) => ({ id: String(at + n) }));
      return { status: 200, headers: {}, body: JSON.stringify({ issues, isLast: at === 3_000, ...(at === 3_000 ? {} : { nextPageToken: String(at + 1_000) }) }) };
    };
    const seen: number[] = [];
    for (let done = false; !done; ) {
      const [one, two] = await Promise.all([walkStep(tools, ANNA, { proofId }), walkStep(tools, ANNA, { proofId })]);
      expect(one).toEqual(two);
      seen.push(one!.items);
      done = one!.done;
    }
    expect([seen, pages]).toEqual([[1_000, 2_000, 3_000, 4_000], ['0', '1000', '2000', '3000']]);
  });
});

it('our own count hands each page to the page as soon as it is in, also when Jira is fast', async () => {
  const { tools, proofId } = await ready();
  await runStep(tools, ANNA, { proofId, which: 'old' });
  // Four pages that all come at once. The clock does not move, so only the rule of one page a step can end a step.
  tools.jira.before = ({ path }) => {
    const at = Number(new URLSearchParams(path.split('?')[1]).get('nextPageToken') ?? 0);
    const issues = Array.from({ length: 1_000 }, (_, n) => ({ id: String(at + n) }));
    return { status: 200, headers: {}, body: JSON.stringify({ issues, isLast: at === 3_000, ...(at === 3_000 ? {} : { nextPageToken: String(at + 1_000) }) }) };
  };
  const seen: { done: boolean; items: number }[] = [];
  while (seen.at(-1)?.done !== true && seen.length < 9) seen.push(await walkStep(tools, ANNA, { proofId }));
  expect(seen.map(({ done, items }) => [items, done])).toEqual([[1_000, false], [2_000, false], [3_000, false], [4_000, true]]);
});

it('keeps the verdict and repairs missing history without repeating the check', async () => {
  const { tools, proofId, asked } = await ready();
  const save = tools.store.saveOwn.bind(tools.store);
  const moved = vi.spyOn(tools.store, 'saveMoved');
  tools.receipt = async () => 'signed';
  let offline = true;
  const writes = vi.spyOn(tools.store, 'saveOwn').mockImplementation(async (owner, key, value, once) => {
    if (offline && key.startsWith('newest-')) throw Error('storage');
    return save(owner, key, value, once);
  });
  await carryOn(tools, proofId);
  const count = asked();
  const [owner, key] = writes.mock.calls.find(([, name]) => name.startsWith('newest-'))!;
  expect(await tools.store.openOwn(owner, key)).toBeUndefined();
  expect(tools.lines).toContainEqual(expect.objectContaining({ step: 'history', failed: true }));
  offline = false;
  expect(await finishProof(tools, ANNA, { proofId })).toMatchObject({ receipt: 'signed', verdict: { result: 'SAME' } });
  expect(await tools.store.openOwn(owner, key)).toMatchObject({ proofId });
  expect(moved).toHaveBeenCalledTimes(1);
  expect(asked()).toBe(count);
});

it('still reports a failure to save required accounting', async () => {
  const { tools, proofId } = await ready();
  vi.spyOn(tools.store, 'saveMoved').mockRejectedValue(Error('accounting'));
  await expect(carryOn(tools, proofId)).rejects.toThrow('accounting');
});

it('finishes once across windows and gives every window the saved receipt', async () => {
  const { tools, proofId } = await ready();
  let signed = 0;
  const write = vi.spyOn(tools.store, 'saveOwn');
  const moved = vi.spyOn(tools.store, 'saveMoved');
  tools.receipt = async () => String(++signed);
  await carryOn(tools, proofId, { before: async (step) => {
    if (step !== 'finish') return;
    const answers = await many(() => finishProof(tools, ANNA, { proofId }));
    const saved = await tools.store.openEnd(proofId);
    expect(saved).toMatchObject({ verdict: { result: 'SAME' }, receipt: '1' });
    expect(answers.map((answer) => answer.receipt)).toEqual(Array(8).fill(saved!.receipt));
  } });
  expect(signed).toBe(1);
  expect(write).toHaveBeenCalledTimes(2);
  expect(moved).toHaveBeenCalledTimes(1);
});

describe('the hidden item, shown live', () => {
  const show = (tools: Bench, proofId: string) => runStep(tools, ANNA, { proofId, which: 'control' });

  it('can be shown three times for one check, also when many windows ask at once, and each one is counted', async () => {
    const { tools, proofId } = await check(good());
    const before = tools.jira.log.length;
    const answers = await Promise.allSettled(Array.from({ length: 10 }, () => show(tools, proofId)));
    const words = answers.flatMap((one) => (one.status === 'rejected' ? [(one.reason as Error).message] : []));
    expect(words).toEqual(Array.from({ length: 7 }, () => 'You have seen this test three times for this check. Start a new check to see it again.'));
    // Each one asks for the page and for the count.
    expect(tools.jira.log.length - before).toBe(6);
    expect(await tools.store.openShows(proofId)).toBe(3 * 53);
    // The check has ended, and the person still sees the total, and one less of it.
    const seen = answers.flatMap((one) => (one.status === 'fulfilled' ? [[one.value.shown, one.value.controls?.map(({ shown }) => shown)]] : []));
    expect(seen).toEqual(Array.from({ length: 3 }, () => [4641, [4641, 4640]]));
    await expect(show(tools, proofId)).rejects.toThrow('three times');
  });

  it('ends 30 minutes after the check began', async () => {
    const { tools, proofId } = await check(good());
    expect(await show(tools, proofId)).toHaveProperty('controls');
    tools.later(30 * 60_000);
    const before = tools.jira.log.length;
    await expect(show(tools, proofId)).rejects.toThrow('This check expired after 30 minutes. Start a new one.');
    expect(tools.jira.log).toHaveLength(before);
  });

  it('costs no turn when the person had not allowed the app', async () => {
    const { tools, proofId } = await check(good());
    tools.jira.before = () => {
      throw authenticationError();
    };
    for (let n = 0; n < 4; n++) await expect(show(tools, proofId)).rejects.toMatchObject({ name: 'NEEDS_AUTHENTICATION_ERR' });
    tools.jira.before = undefined;
    expect(await show(tools, proofId)).toHaveProperty('controls');
  });
});

describe('a step whose function died', () => {
  it('is running for 30 seconds, and then it can be made again, also while storage still has the old note', async () => {
    const { tools, proofId, asked } = await ready();
    // Two functions that took the read and were never heard of again.
    for (let n = 0; n < 2; n++) {
      expect(await tools.store.claim(proofId, 'old')).not.toBeNull();
      await expect(runStep(patient(tools), ANNA, { proofId, which: 'old' })).rejects.toThrow('This read is running.');
      expect(asked()).toBe(0);
      tools.later(30_000);
    }
    expect(tools.kv.keys().filter((key) => key.startsWith('claim:'))).toHaveLength(2);
    expect((await runStep(tools, ANNA, { proofId, which: 'old' })).shown).toBe(4641);
    expect(asked()).toBe(1);
  });

  it('is not started for ever', async () => {
    const { tools, proofId, asked } = await ready();
    for (let n = 0; n < 5; n++) {
      expect(await tools.store.claim(proofId, 'old')).not.toBeNull();
      tools.later(30_000);
    }
    await expect(runStep(tools, ANNA, { proofId, which: 'old' })).rejects.toThrow('This read broke off too often. Start a new check.');
    expect(asked()).toBe(0);
  });

  it('can be made again at once when the person had not allowed the app, because nothing was read', async () => {
    const { tools, proofId } = await ready();
    tools.jira.before = () => {
      throw authenticationError();
    };
    await expect(runStep(tools, ANNA, { proofId, which: 'old' })).rejects.toMatchObject({ name: 'NEEDS_AUTHENTICATION_ERR' });
    tools.jira.before = undefined;
    expect((await runStep(tools, ANNA, { proofId, which: 'old' })).shown).toBe(4641);
  });
});

it('a call that is slow before its read still makes it', async () => {
  const { tools, proofId } = await ready();
  const { engine } = tools;
  const slow = { ...patient(tools), engine: { ...engine, swapOnly: (...given: Parameters<typeof engine.swapOnly>) => (tools.later(4_000), engine.swapOnly(...given)) } };
  expect((await runStep(slow, ANNA, { proofId, which: 'old' })).shown).toBe(4641);
});

it('a check that ends while a window is about to read asks Jira nothing more', async () => {
  const { tools, proofId, asked } = await ready();
  // The window looked before the end was written, and takes the read after it.
  const claim = tools.store.claim.bind(tools.store);
  const store = { ...tools.store, claim: async (...given: Parameters<typeof claim>) => {
    await finishProof(tools, ANNA, { proofId });
    return claim(...given);
  } };
  await expect(runStep({ ...tools, store }, ANNA, { proofId, which: 'old' })).rejects.toThrow('This check is finished.');
  expect(asked()).toBe(0);
});
