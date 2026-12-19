import { afterEach, describe, expect, it, vi } from 'vitest';
import { catalogue } from '@bib/catalogue';
import type { PageCalls, Which } from '@bib/contracts';
import { CASES, type CaseName } from '../dev/cases.ts';
import { loadGolden } from '../dev/golden.ts';
import { pretend, type Case } from '../dev/pretend.ts';
import { NO_REPLY_MS, SLOW_MS, type Timers } from '../src/calls.ts';
import { Flow, headline, heldBack, reasonOf, testsOf, type State } from '../src/flow.ts';
import { entryNamed } from '../src/schedule.ts';
import { KEY_REASON } from '../src/sendable.ts';
import { FIND, WHY, why, type NotProven } from '../src/words.ts';

const golden = loadGolden();
const site = { project: { id: '10000', key: 'DEMO' }, entries: catalogue.entries };

/** A clock that only moves when a test moves it. */
function clock(start = Date.parse('2026-12-14T15:00:00Z')) {
  let now = start;
  let ids = 0;
  const waiting = new Map<number, { at: number; run: () => void }>();
  const timers: Timers = {
    now: () => now,
    set: (run, ms) => (waiting.set((ids += 1), { at: now + ms, run }), ids),
    clear: (id) => void waiting.delete(id as number),
  };
  const pass = (ms: number): void => {
    now += ms;
    for (const [id, timer] of [...waiting]) {
      if (timer.at > now) continue;
      waiting.delete(id);
      timer.run();
    }
  };
  return { timers, pass };
}

const settle = async (): Promise<void> => {
  for (let i = 0; i < 50; i += 1) await new Promise((resolve) => setTimeout(resolve, 0));
};

function start(play: Case | CaseName, calls?: (inner: PageCalls) => PageCalls) {
  const inner = pretend(golden, typeof play === 'string' ? CASES[play] : play);
  const time = clock();
  const flow = new Flow(calls ? calls(inner) : inner, site, time.timers);
  const said: string[] = [];
  flow.subscribe(() => {
    if (flow.state.said.text !== '' && said.at(-1) !== flow.state.said.text) said.push(flow.state.said.text);
  });
  return { flow, said, ...time };
}

async function toVerdict(play: Case | CaseName): Promise<{ flow: Flow; said: string[]; state: State }> {
  const run = start(play);
  await run.flow.scan({ kind: 'sample' });
  await run.flow.toPick();
  await run.flow.prove();
  return { ...run, state: run.flow.state };
}

describe('the space for the next work item', () => {
  const marketing = { id: '10015', key: 'MAR', name: 'Marketing' };
  const page = (cloudId = 'one', play: Case = CASES['space-refused'], project: typeof site.project | null = null) =>
    new Flow(pretend(golden, play), { ...site, cloudId, project }, clock().timers);

  async function hand(flow: Flow) {
    await flow.sample();
    flow.go('hand');
    await settle();
  }

  async function moveToMarketing(flow: Flow) {
    await hand(flow);
    expect(flow.state.space?.key).toBe('PT');
    await flow.proposeWork();
    expect(flow.state.misfits).toEqual(['10018']);
    flow.chooseTarget(marketing.id);
    await flow.proposeWork();
    expect(flow.state.work?.at).toBe('proposed');
  }

  function storage() {
    const data = new Map<string, string>();
    vi.stubGlobal('localStorage', {
      getItem: (key: string) => data.get(key) ?? null,
      setItem: (key: string, value: string) => data.set(key, value),
      removeItem: (key: string) => data.delete(key),
    });
    return data;
  }

  afterEach(() => vi.unstubAllGlobals());

  it.each([
    { alreadyMoved: true, permission: false, dated: false },
    { alreadyMoved: false, permission: false, dated: true },
    { alreadyMoved: true, permission: true, dated: true },
  ])('asks for the board space with the due date need for %j', async ({ alreadyMoved, permission, dated }) => {
    const calls = pretend(golden, CASES.film);
    const workSpaces = vi.fn(calls.workSpaces!);
    const flow = new Flow({ ...calls, workSpaces }, { ...site, project: null }, clock().timers);
    await flow.sample();
    flow.state.scan = structuredClone(flow.state.scan);
    flow.state.scan!.report.calls[0]!.alreadyMoved = alreadyMoved;
    if (permission && flow.state.repair?.kind === 'patched') {
      flow.state.repair = { ...flow.state.repair, diff: flow.state.repair.diff + '\n+++ b/app/manifest.yaml\n@@ -1 +1 @@\n+permissions:\n' };
    }
    await flow.findSpace();
    expect(workSpaces).toHaveBeenCalledWith({ boardId: '1', dated });
  });

  it('starts the next result in the space that took the item and keeps the refusal', async () => {
    const flow = page('one', { ...CASES['space-refused'], shapes: CASES['two-calls'].shapes });
    await moveToMarketing(flow);
    await flow.approveWork();
    expect(flow.state.work?.at).toBe('made');
    const first = flow.state.callId;
    await flow.nextCall();
    expect(flow.state.callId).not.toBe(first);
    flow.go('hand');
    await settle();
    expect(flow.state).toMatchObject({ space: marketing, misfits: ['10018'], picking: false, work: null });
    flow.changeSpace();
    await flow.findTargets();
    flow.chooseTarget('10018');
    expect(flow.state.space).toEqual(marketing);
    flow.chooseTarget('10016');
    flow.go('hand');
    expect(flow.state.space?.name).toBe('Mobile Apps');
  });

  it('keeps the choice through Start again when storage throws', async () => {
    const blocked = vi.fn(() => { throw new Error('Blocked'); });
    vi.stubGlobal('localStorage', { getItem: blocked, setItem: blocked, removeItem: blocked });
    const flow = page();
    await moveToMarketing(flow);
    await flow.approveWork();
    expect(flow.state.work?.at).toBe('made');
    expect(blocked).toHaveBeenCalled();
    flow.startAgain();
    await hand(flow);
    expect(flow.state).toMatchObject({ space: marketing, misfits: ['10018'] });
  });

  it('stores only the approved space on its own site and forgets it if it later refuses', async () => {
    const data = storage();
    const first = page();
    await moveToMarketing(first);
    expect(data.size).toBe(0);
    await first.approveWork();
    expect([...data.values()].map(value => JSON.parse(value))).toEqual([marketing]);

    const other = page('two');
    await hand(other);
    expect(other.state.space?.key).toBe('PT');
    const fresh = page('one', { ...CASES['space-refused'], misfits: ['MAR'] });
    await hand(fresh);
    expect(fresh.state).toMatchObject({ space: marketing, misfits: [] });
    await fresh.proposeWork();
    expect(fresh.state).toMatchObject({ space: null, misfits: [marketing.id], picking: true });
    expect(data.size).toBe(0);
    const reload = page();
    await hand(reload);
    expect(reload.state.space?.key).toBe('PT');
  });

  it('remembers the space in the approved preview even when the picker never opened', async () => {
    const data = storage();
    const opened = page('one', CASES['space-refused'], { id: marketing.id, key: marketing.key });
    await hand(opened);
    expect(opened.state.space).toBeNull();
    await opened.proposeWork();
    await opened.approveWork();
    expect(opened.state.work?.at).toBe('made');
    expect([...data.values()].map(value => JSON.parse(value))).toEqual([marketing]);
    const fresh = page();
    await hand(fresh);
    expect(fresh.state.space).toEqual(marketing);
  });

  it('uses the opening space first, then the last success if the opening space refuses', async () => {
    storage();
    const first = page();
    await moveToMarketing(first);
    await first.approveWork();
    const opened = page('one', CASES['space-refused'], { id: '10018', key: 'PT' });
    await hand(opened);
    expect(opened.state.space).toBeNull();
    await opened.proposeWork();
    expect(opened.state.misfits).toEqual(['10018']);
    opened.startAgain();
    await hand(opened);
    expect(opened.state.space).toEqual(marketing);
  });
});

it('runs only the two versions of moved code and the independent ID count', async () => {
  const steps: string[] = [];
  const { flow } = start('film', (inner) => ({
    ...inner,
    runStep: (input) => (steps.push(input.which), inner.runStep(input)),
    walkStep: (input) => (steps.push('walk'), inner.walkStep(input)),
    finishProof: async (input) => ({
      ...await inner.finishProof(input),
      moved: { result: 'differs', app: 50, counted: 4641, repaired: 4641 },
    }),
  }));
  await flow.scan({ kind: 'sample' });
  flow.state.scan = structuredClone(flow.state.scan);
  flow.state.scan!.report.calls[0]!.alreadyMoved = true;
  await flow.toPick();
  await flow.prove();
  expect(steps).toEqual(['old', 'new', 'walk']);
  expect(flow.state.proof?.moved?.result).toBe('differs');
  expect(flow.state.proof?.receipt).toBeNull();
});

describe('the whole journey on the sample app', () => {
  it('has our own count of a big board in pages of 5,000, each on the page before the next one is asked for', async () => {
    const seen: (number | null)[] = [];
    const run = start('big-board', (inner) => ({ ...inner, walkStep: (input) => (seen.push(run.flow.state.proof?.counted ?? null), inner.walkStep(input)) }));
    await run.flow.scan({ kind: 'sample' });
    await run.flow.toPick();
    await run.flow.prove();
    expect(seen).toEqual([null, 5_000, 10_000, 15_000, 20_000, 25_000, 30_000, 35_000]);
    expect(run.flow.state.proof).toMatchObject({ counted: 40_000, countDone: true, verdict: { result: 'SAME' } });
  });

  it('reads in the order the person sees, counts for itself, and ends with the verdict and a receipt', async () => {
    const asked: string[] = [];
    const run = start('film', (inner) => ({
      ...inner,
      runStep: (input) => (asked.push(input.which), inner.runStep(input)),
      walkStep: (input) => (asked.push('walk'), inner.walkStep(input)),
      finishProof: (input) => (asked.push('finish'), inner.finishProof(input)),
    }));
    await run.flow.scan({ kind: 'sample' });
    expect(run.flow.state.stage).toBe('find');
    await run.flow.toPick();
    expect(run.flow.state.repair?.kind).toBe('patched');
    expect(run.flow.state.input?.items).toBe(4641);
    await run.flow.prove();
    // The board holds 4,641 items and a page of our own count holds up to 5,000, so the count is one answer.
    expect(asked).toEqual(['old', 'swap', 'new', 'old2', 'walk', 'old3', 'swap2', 'finish']);
    const proof = run.flow.state.proof;
    expect(proof?.verdict?.result).toBe('SAME');
    expect(proof?.reads.old?.shown).toBe(4641);
    expect(proof?.reads.swap?.shown).toBeNull();
    expect(proof?.reads.swap?.run.items).toBe(50);
    expect(proof?.reads.new?.shown).toBe(4641);
    expect(proof?.counted).toBe(4641);
    expect(proof?.receipt).toBeTruthy();
    expect(run.said).toEqual([
      '1 of 3 Jira calls stops working on 30 January 2027. 2 files read.',
      'App today: 4,641.',
      'New address, no repair: no total, 50 rows.',
      'Repaired: 4,641.',
      'Counted one by one: 4,641.',
      'Same answer.',
    ]);
  });

  it('shows the missing row and then the lower count, each with its own values, and puts it back', async () => {
    let asked = 0;
    const run = start('film', (inner) => ({ ...inner, runStep: (input) => ((asked += input.which === 'control' ? 1 : 0), inner.runStep(input)) }));
    const { flow, said } = run;
    await flow.scan({ kind: 'sample' });
    await flow.toPick();
    await flow.prove();
    await flow.hideOne();
    const item = { what: 'item', shown: 4641, rows: 49, sameTotal: true, position: 1, caught: true, key: 'DEMO-1' };
    const count = { what: 'count', shown: 4640, rows: 50, sameTotal: false, position: null, caught: true };
    expect(flow.state.proof?.hidden).toEqual({ at: 0, tests: [item, count] });
    expect(said.at(-1)).toBe('We hid DEMO-1. Both totals stayed at 4,641. The item check noticed. Caught.');
    await flow.hideOne();
    expect(flow.state.proof?.hidden).toEqual({ at: 1, tests: [item, count] });
    expect(said.at(-1)).toBe('We played the count back one lower. Caught.');
    // The second test is of the same reading: the backend was asked once.
    expect(asked).toBe(1);
    flow.putBack();
    expect(flow.state.proof?.hidden).toBeNull();
  });

  it('shows only the test that a check has, and never a number that did not come with it', async () => {
    const { state } = await toVerdict('film');
    const fresh = state.proof!.reads.new!;
    const [item, count] = state.proof!.controls;
    expect(testsOf(fresh, [count!])).toEqual([{ what: 'count', shown: 4640, rows: 50, sameTotal: false, position: null, caught: true }]);
    expect(testsOf(fresh, [item!])).toEqual([{ what: 'item', shown: 4641, rows: 49, sameTotal: true, position: 1, caught: true }]);
    // The lower count comes first from the engine here, and the missing row is still shown first.
    expect(testsOf(fresh, [count!, item!]).map(({ what }) => what)).toEqual(['item', 'count']);
    // A test that gives no number has none, and is not called a matching total.
    expect(testsOf(fresh, [{ ...item!, shown: null }])).toMatchObject([{ shown: null, sameTotal: false }]);
    expect(testsOf(fresh, [])).toEqual([]);
  });

  it('needs a clean read and evidence of the loss before calling a replay caught', async () => {
    const { state } = await toVerdict('film');
    const fresh = state.proof!.reads.new!;
    const [item, count] = state.proof!.controls;
    const failed = { role: 'other', path: '/list', status: 503, kind: 'status' } as const;
    const bad = { ...item!, run: { ...item!.run, failures: [failed] } };
    expect(testsOf(fresh, [bad])).toEqual([]);
    expect(testsOf({ ...fresh, run: { ...fresh.run, failures: [failed] } }, [item!])).toEqual([]);
    expect(testsOf(fresh, [{ ...item!, run: { ...item!.run, items: fresh.run.items } }])).toEqual([]);
    expect(testsOf(fresh, [{ ...count!, run: { ...count!.run, jiraTotal: fresh.run.jiraTotal! } }])).toEqual([]);
    expect(testsOf(fresh, [fresh])).toEqual([]);
  });

  it('says not caught when a hidden item changes nothing', async () => {
    const run = start('film', (inner) => ({
      ...inner,
      runStep: async (input) => {
        const answer = await inner.runStep(input);
        if (input.which !== 'control') return answer;
        // The door hid the item, but the code returned exactly what it did before.
        const controls = answer.controls!.map(({ run }) => ({ shown: answer.shown, run: { ...run, answerSha256: answer.run.answerSha256! } }));
        return { ...answer, controls };
      },
    }));
    await run.flow.scan({ kind: 'sample' });
    await run.flow.toPick();
    await run.flow.prove();
    await run.flow.hideOne();
    expect(run.flow.state.proof?.hidden).toMatchObject({ at: 0, tests: [{ caught: false }, { caught: false }] });
    expect(run.said.at(-1)).toBe('We hid one item. Both totals stayed at 4,641. The answer did not change. Not caught.');
  });
});

describe('every reason for NOT PROVEN', () => {
  const reasons = Object.keys(WHY).filter((reason) => reason !== 'not-finished') as Exclude<NotProven, 'not-finished'>[];

  it.each(reasons)('%s is shown with its own line and one next step', async (reason) => {
    const { state } = await toVerdict(reason);
    expect(state.proof?.verdict?.result).toBe('NOT PROVEN');
    expect(reasonOf(state.proof!)).toBe(reason);
    expect(state.proof?.receipt).toBeNull();
  });

  it('gives every reason a line of its own', () => {
    const lines = Object.values(WHY).map(({ say }) => say);
    expect(new Set(lines).size).toBe(lines.length);
  });

  it("says the board can't be opened when Jira answers 403", async () => {
    const { state } = await toVerdict('no-access-to-board');
    expect(why(reasonOf(state.proof!)!, Object.values(state.proof!.reads)).say).toBe("You can't open this board.");
  });

  it('says so when Jira asks us to slow down', async () => {
    const { state } = await toVerdict('slow-down');
    expect(why(reasonOf(state.proof!)!, Object.values(state.proof!.reads)).say).toBe('Jira asked us to slow down. Wait a minute.');
  });

  it('names the time of the 410 when the old call is gone, and remembers it', async () => {
    const { state } = await toVerdict('old-call-gone');
    expect(why('old-call-gone', Object.values(state.proof!.reads)).say).toBe('This site answered 410 at 15:00 UTC. Atlassian has switched this call off here.');
    expect(state.gone).toBe(true);
  });
});

describe('a step that gives no reply', () => {
  it('ends as NOT PROVEN after 30 seconds, and Check again works at once', async () => {
    const run = start('not-finished');
    await run.flow.scan({ kind: 'sample' });
    await run.flow.toPick();
    const proving = run.flow.prove();
    await settle();
    expect(run.flow.state.proof?.asking).toBe('new');
    run.pass(SLOW_MS);
    expect(run.flow.state.proof?.slow).toBe(true);
    expect(run.flow.state.proof?.notFinished).toBe(false);
    run.pass(NO_REPLY_MS - SLOW_MS);
    await proving;
    expect(reasonOf(run.flow.state.proof!)).toBe('not-finished');
    expect(run.flow.state.proof?.verdict).toBeNull();
    expect(run.said.at(-1)).toBe('Not proven. One step gave no reply in 30 seconds.');
  });

  it('does not end a read that answers in time', async () => {
    const { state } = await toVerdict('film');
    expect(state.proof?.notFinished).toBe(false);
  });
});

describe('a person who has not allowed the app yet', () => {
  it('is never a failure and never NOT PROVEN, and the same step runs again afterwards', async () => {
    const run = start('allow-access');
    await run.flow.scan({ kind: 'sample' });
    expect(run.flow.state.stop).toEqual({ kind: 'allow' });
    expect(run.flow.state.proof).toBeNull();
    await run.flow.retry();
    expect(run.flow.state.stop).toBeNull();
    expect(run.flow.state.scan?.report.calls).toHaveLength(1);
  });

  it('is kept apart from a failed read in the middle of a proof', async () => {
    const run = start('allow-access-in-proof');
    await run.flow.scan({ kind: 'sample' });
    await run.flow.toPick();
    await run.flow.prove();
    expect(run.flow.state.stop).toEqual({ kind: 'allow' });
    expect(run.flow.state.proof?.notFinished).toBe(false);
    await run.flow.retry();
    expect(run.flow.state.proof?.verdict?.result).toBe('SAME');
  });

  it('a call that fails for another reason does stop with a failure', async () => {
    const run = start('backend-failed');
    await run.flow.scan({ kind: 'sample' });
    await run.flow.toPick();
    expect(run.flow.state.stop).toEqual({ kind: 'failed' });
    await run.flow.retry();
    expect(run.flow.state.stop).toBeNull();
    expect(run.flow.state.input?.items).toBe(4641);
  });
});

describe('states before the proof', () => {
  it('keeps the whole name on screen and sends only complete characters on the short receipt', async () => {
    let receiptName = '';
    const run = start('film', (calls) => ({
      ...calls,
      startProof(input) {
        receiptName = input.app;
        return calls.startProof(input);
      },
    }));
    const repo = 'year-end-backlog-migration-tool';
    await run.flow.scan({ kind: 'repo', url: 'https://github.com/example/' + repo, ref: 'main' });
    expect(run.flow.state.appName).toBe(repo);
    run.flow.startAgain();
    const prefix = 'x'.repeat(23);
    const folder = prefix + '🗂️資料';
    await run.flow.scan({ kind: 'files', files: [{ path: folder + '/main.ts', text: '' }] });
    expect(run.flow.state.appName).toBe(folder);
    await run.flow.toPick();
    await run.flow.prove();
    expect(receiptName).toBe(prefix);
    expect(run.flow.state.appName).toBe(folder);
  });

  it.each(['empty-site', 'one-page', 'too-big'] as const)('%s stops with its own reason', async (none) => {
    const run = start(none);
    await run.flow.scan({ kind: 'sample' });
    await run.flow.toPick();
    expect(run.flow.state.stop).toEqual({ kind: 'no-input', none });
  });

  it('stays in one wait from the first practice items to the last, so the screen is not built again between two steps', async () => {
    const steps: number[] = [];
    const { flow } = start('pick-a-space', inner => ({ ...inner, makePractice: async input => (steps.push(seen.length), inner.makePractice(input)) }));
    const seen: (string | null)[] = [];
    await flow.sample();
    flow.subscribe(() => seen.push(flow.state.busy?.what ?? null));
    await flow.addPractice();
    // Two steps were asked for. From the first to the wait for a board, the page was never without a wait.
    expect(steps).toHaveLength(2);
    const during = seen.slice(steps[0], seen.lastIndexOf('practice') + 1);
    expect(during.length).toBeGreaterThan(2);
    expect(during.filter(what => what !== 'practice')).toEqual([]);
    // And it does end: the practice wait is over when the board is looked for.
    expect(seen.slice(seen.lastIndexOf('practice') + 1)).toContain('board');
    expect(flow.state.busy).toBeNull();
  });

  it('offers the best space with no writes, then checks the sample on one press', async () => {
    const writes: string[] = [];
    const { flow } = start('pick-a-space', inner => ({
      ...inner,
      makePractice: input => {
        writes.push(input.projectId);
        return inner.makePractice(input);
      },
    }));
    await flow.sample();
    expect(flow.state.spaces?.list.map(one => one.projectId)).toEqual(['10001', '10002']);
    expect(writes).toEqual([]);
    await flow.addPractice();
    expect(new Set(writes)).toEqual(new Set(['10001']));
    expect(flow.state).toMatchObject({ stage: 'prove', level: 'cheap', proof: { counted: 60, verdict: { result: 'SAME' } } });
  });

  it('resumes a lost space lookup and a lost board lookup after setup', async () => {
    let choices = 0;
    let boards = 0;
    const { flow } = start('one-page', inner => ({
      ...inner,
      practiceSpaces: async () => {
        if (++choices === 1) throw new Error('Function stopped');
        return { spaces: [{ projectId: '10000', name: 'Demo', board: 'Demo board', items: 0 }] };
      },
      bestInput: input => {
        if (++boards === 2) throw new Error('Function stopped');
        return inner.bestInput(input);
      },
    }));
    await flow.sample();
    expect(choices).toBe(2);
    await flow.addPractice();
    expect(boards).toBe(3);
    expect(flow.state.proof?.verdict?.result).toBe('SAME');
  });

  it('offers the public sample if permission changes before the press', async () => {
    const stop = 'You may not add work items to Demo.';
    const { flow } = start('one-page', inner => ({
      ...inner,
      makePractice: async () => ({ batchId: '', made: 0, ready: false, stop }),
    }));
    await flow.sample();
    expect(flow.state.spaces?.list).toHaveLength(1);
    await flow.addPractice();
    expect(flow.state).toMatchObject({ practice: null, spaces: { list: [], why: stop }, stop: { kind: 'no-input', none: 'one-page' } });
    expect(flow.state.said.text).toContain('add work items to Demo.');
    expect(flow.state.said.text).toContain('ask your Jira admin');
  });

  it.each(['hang', 'throw', 'allow'] as const)('retries a dead practice step once, without retrying access (%s)', async kind => {
    let tries = 0;
    const run = start({ shows: 'Interrupted', input: { none: 'one-page' }, fault: { on: 'makePractice', kind } }, inner => ({
      ...inner,
      makePractice: input => { tries++; return inner.makePractice(input); },
    }));
    await run.flow.sample();
    const work = run.flow.addPractice();
    await settle();
    if (kind === 'hang') {
      run.pass(8_001);
      expect(run.flow.state.busy?.slow).toBe(true);
      for (let i = 0; i < 2; i++) {
        run.pass(19_999);
        await settle();
      }
    }
    await work;
    expect(tries).toBe(kind === 'allow' ? 1 : 2);
    expect(run.flow.state.stop?.kind).toBe(kind === 'allow' ? 'allow' : 'failed');
  });

  it('keeps the batch after a lost step and never shows an error if the next one works', async () => {
    const ids: (string | undefined)[] = [];
    const run = start('one-page', inner => ({
      ...inner,
      makePractice: async input => {
        ids.push(input.batchId);
        if (ids.length === 2) throw new Error('Function stopped');
        return inner.makePractice(input);
      },
    }));
    await run.flow.sample();
    await run.flow.addPractice();
    expect(ids.slice(0, 3)).toEqual([undefined, 'batch-1', 'batch-1']);
    expect(run.said.join(' ')).not.toContain('Our app did not answer');
    expect(run.flow.state.proof?.verdict?.result).toBe('SAME');
  });

  it('offers cleanup if no more parts ever fit in a step', async () => {
    let calls = 0;
    const run = start('one-page', inner => ({
      ...inner,
      makePractice: async input => {
        if (++calls === 1 || calls > 20) return inner.makePractice(input);
        run.pass(10_000);
        return { batchId: 'batch-1', made: 30, ready: false };
      },
    }));
    await run.flow.sample();
    await run.flow.addPractice();
    expect(run.flow.state.stop).toMatchObject({ kind: 'failed', say: expect.stringContaining('remove') });
    expect(run.flow.state.practice?.made).toBe(30);
    expect(calls).toBeLessThan(20);
    await run.flow.removePractice();
    expect(run.flow.state.practice?.removed?.removed).toBe(28);
  });

  it('finishes a long removal in one press and reports every item left', async () => {
    let attempts = 0;
    const { flow } = start('one-page', inner => ({
      ...inner,
      removePractice: async ({ batchId }) => {
        const again = attempts++ === 0;
        return { batchId, again, removed: again ? 30 : 29, left: [{ key: 'DEMO-1', why: 'changed' }] };
      },
    }));
    await flow.sample();
    await flow.addPractice();
    await flow.removePractice();
    expect(attempts).toBe(2);
    expect(flow.state.practice).toMatchObject({ removed: { removed: 59, left: 1 }, kept: [{ key: 'DEMO-1', why: 'changed' }] });
  });

  it('does not count an unresolved label as one item left', async () => {
    const left = [{ key: 'before-it-breaks-aabbccdd', why: 'We could not confirm every item.' }];
    const run = start('one-page', inner => ({
      ...inner,
      removePractice: async ({ batchId }) => ({ batchId, removed: 20, left }),
    }));
    await run.flow.sample();
    await run.flow.addPractice();
    await run.flow.removePractice();
    expect(run.said.at(-1)).toBe('Removed 20. Check the label for any other items.');
    expect(run.flow.state.practice?.kept).toEqual(left);
  });

  it('adds practice items step by step, then finds a board', async () => {
    const run = start('one-page');
    await run.flow.scan({ kind: 'sample' });
    await run.flow.toPick();
    await run.flow.addPractice();
    expect(run.flow.state.practice).toMatchObject({ made: 60, ready: true });
    expect(run.flow.state.stop).toBeNull();
    expect(run.flow.state.input?.items).toBe(60);
  });

  it('stops before the first read when the check would use too many points', async () => {
    const run = start('too-many-points');
    await run.flow.scan({ kind: 'sample' });
    await run.flow.toPick();
    await run.flow.prove();
    expect(run.flow.state.stop).toEqual({ kind: 'too-many-points', pointsEstimate: 12400, limit: 10000 });
    expect(run.flow.state.proof).toBeNull();
  });

  it('shows a refusal with its fixed sentence and asks for no board', async () => {
    const asked: string[] = [];
    const run = start('refused-X4', (inner) => ({ ...inner, bestInput: (input) => (asked.push('bestInput'), inner.bestInput(input)) }));
    await run.flow.scan({ kind: 'sample' });
    await run.flow.toPick();
    expect(run.flow.state.repair).toMatchObject({ kind: 'refused', code: 'X4' });
    expect(asked).toEqual([]);
  });

  it('gives a repository we cannot read its own stop', async () => {
    const run = start('film');
    await run.flow.scan({ kind: 'repo', url: 'https://github.com/someone/missing', ref: 'main' });
    expect(run.flow.state.stop).toEqual({ kind: 'no-repo' });
    expect(run.said.at(-1)).toBe(FIND.noRepo);
  });

  it('shows the sentence our backend sent for a repository it could not read', async () => {
    const busy = 'GitHub is busy, so try again later or upload the folder.';
    const run = start('film', (inner) => ({ ...inner, startScan: () => Promise.reject(new Error(busy)) }));
    await run.flow.scan({ kind: 'repo', url: 'https://github.com/someone/app', ref: 'main' });
    expect(run.flow.state.stop).toEqual({ kind: 'no-repo', says: busy });
    expect(run.said.at(-1)).toBe(busy);
  });

  it.each([
    ['a bare code', new Error('404')],
    ['text that is not a sentence', new Error('TypeError: fetch failed\n    at read (index.js:1:1)')],
    ['page code', new Error('We read <b>nothing</b> at that address.')],
    ['no error at all', undefined],
  ])('keeps the fixed line for a repository failure that brings %s', async (_name, error) => {
    const run = start('film', (inner) => ({ ...inner, startScan: () => Promise.reject(error) }));
    await run.flow.scan({ kind: 'repo', url: 'https://github.com/someone/app', ref: 'main' });
    expect(run.flow.state.stop).toEqual({ kind: 'no-repo' });
    expect(run.said.at(-1)).toBe(FIND.noRepo);
  });
});

describe('calls that stop and have no repair', () => {
  it('are in the headline, so it never says that nothing stops', async () => {
    const alone = start('stops-no-repair');
    await alone.flow.scan({ kind: 'sample' });
    const { report } = alone.flow.state.scan!;
    expect(report.reportOnly.map(({ entryId }) => entryNamed(site.entries, entryId)?.id)).toEqual(report.reportOnly.map(({ entryId }) => entryId));
    expect(alone.said.at(-1)).toMatch(/^2 of 7 Jira calls /);
    expect(alone.said.join(' ')).not.toContain(FIND.nothing);
    expect(alone.flow.state.callId).toBeNull();

    const both = start('one-of-each');
    await both.flow.scan({ kind: 'sample' });
    expect(both.said.at(-1)).toMatch(/^2 of 4 Jira calls are being retired\./);
    expect(both.flow.state.callId).not.toBeNull();
  });
});

describe('files that were not sent', () => {
  const held = [{ path: 'src/credentials.ts', why: KEY_REASON }, { path: 'README.md', why: 'Not code we read' }];

  it('are never hidden behind a clean result', async () => {
    const run = start('nothing-found');
    await run.flow.scan({ kind: 'files', files: [{ path: 'src/index.ts', text: '' }] }, held);
    const { state } = run.flow;
    expect(headline(state.scan!.report, site.entries, 0, false, heldBack(state.left))).toBe('We did not send 1 file that may hold a key.');
    expect(run.said.at(-1)).toBe('We did not send 1 file that may hold a key. 14 files read, 1 skipped.');
    // With every file sent, the same scan does say that nothing stops.
    expect(headline(state.scan!.report, site.entries, 0, false, 0)).toBe('Nothing in this app stops working.');
  });

  it('are counted as skipped beside a call that was found', async () => {
    const run = start('film');
    await run.flow.scan({ kind: 'files', files: [{ path: 'src/index.ts', text: '' }] }, held);
    expect(run.flow.state.left).toEqual(held);
    expect(run.said.at(-1)).toBe('1 of 3 Jira calls stops working on 30 January 2027. 2 files read, 1 skipped.');
  });
});

describe('a held file that the person ticks', () => {
  const left = [{ path: 'src/credentials.ts', why: KEY_REASON }, { path: 'README.md', why: 'Not code we read' }];

  it('is sent with the rest in a new scan, and is no longer listed as held', async () => {
    const sent: string[][] = [];
    const run = start('nothing-found', (inner) => ({
      ...inner,
      startScan: (input) => (sent.push(input.source.kind === 'files' ? input.source.files.map(({ path }) => path) : []), inner.startScan(input)),
    }));
    await run.flow.scan({ kind: 'files', files: [{ path: 'src/index.ts', text: 'one' }] }, left, [{ path: 'src/credentials.ts', read: async () => 'two' }]);
    expect(run.flow.state.held).toEqual(['src/credentials.ts']);
    await run.flow.sendAnyway(['src/credentials.ts']);
    expect(sent).toEqual([['src/index.ts'], ['src/index.ts', 'src/credentials.ts']]);
    expect(run.flow.state.left).toEqual([{ path: 'README.md', why: 'Not code we read' }]);
    expect(run.flow.state.held).toEqual([]);
    expect(run.said.at(-1)).toBe('Nothing in this app stops working. 14 files read.');
  });

  it('sends nothing when no file is ticked, or the path was never held', async () => {
    const sent: unknown[] = [];
    const run = start('nothing-found', (inner) => ({ ...inner, startScan: (input) => (sent.push(input), inner.startScan(input)) }));
    await run.flow.scan({ kind: 'files', files: [{ path: 'src/index.ts', text: 'one' }] }, left, [{ path: 'src/credentials.ts', read: async () => 'two' }]);
    await run.flow.sendAnyway([]);
    await run.flow.sendAnyway(['README.md', '.env']);
    expect(sent).toHaveLength(1);
  });
});

describe('starting over', () => {
  it('leaves nothing of the last app on the page when the next one fails to load', async () => {
    const { flow } = await toVerdict('film');
    expect(flow.state.proof?.verdict).toBeTruthy();
    await flow.scan({ kind: 'repo', url: 'https://github.com/someone/missing', ref: 'main' });
    expect(flow.state.proof).toBeNull();
    expect(flow.state.repair).toBeNull();
    expect(flow.state.scan).toBeNull();
    expect(flow.state.stop).toEqual({ kind: 'no-repo' });
  });

  it('drops an answer that comes back after the person started over', async () => {
    let release: (() => void) | undefined;
    const run = start('film', (inner) => ({
      ...inner,
      runStep: async (input) => {
        if (input.which === ('swap' satisfies Which)) await new Promise<void>((resolve) => (release = resolve));
        return inner.runStep(input);
      },
    }));
    await run.flow.scan({ kind: 'sample' });
    await run.flow.toPick();
    const proving = run.flow.prove();
    await settle();
    run.flow.startAgain();
    release?.();
    await proving;
    expect(run.flow.state.stage).toBe('open');
    expect(run.flow.state.proof).toBeNull();
  });
});

describe('check again', () => {
  it('starts a new attempt that reads Jira again', async () => {
    const asked: string[] = [];
    const run = start('data-moved', (inner) => ({ ...inner, runStep: (input) => (asked.push(input.which), inner.runStep(input)) }));
    await run.flow.scan({ kind: 'sample' });
    await run.flow.toPick();
    await run.flow.prove();
    const first = asked.length;
    expect(run.flow.state.proof?.attempt).toBe(1);
    await run.flow.next('again');
    expect(run.flow.state.proof?.attempt).toBe(2);
    expect(asked.length).toBe(first * 2);
  });
});

describe('the sample app in one press', () => {
  it('starts both repair levels together and takes the first call without stopping', async () => {
    const levels: string[] = [];
    let release!: () => void;
    const ready = new Promise<void>((resolve) => { release = resolve; });
    const { flow } = start('two-calls', (inner) => ({
      ...inner,
      getRepair: async (input) => {
        levels.push(input.level);
        await ready;
        return inner.getRepair(input);
      },
    }));
    const checking = flow.sample();
    await settle();
    expect(levels).toEqual(['cheap', 'fallback']);
    release();
    await checking;
    expect(flow.state.callId).toBe(flow.state.scan!.report.calls[0]!.id);
    expect(flow.state.proof?.verdict?.result).toBe('SAME');
    expect(flow.state.proof?.counted).toBe(4641);
    expect(levels).toHaveLength(2);
  });

  it('skips checked calls in order, wraps around and asks before proving a personal app', async () => {
    const { flow } = start({ ...CASES.film, shapes: ['S02', 'S01', 'S03'], scan: { reportOnly: ['GET /rest/api/3/workflow'] } });
    const source = { kind: 'files' as const, files: [{ path: 'src/app.ts', text: '' }] };
    await flow.scan(source);
    const calls = flow.state.scan!.report.calls;
    flow.choose(calls[1]!.id);
    await flow.toPick();
    await flow.prove();
    flow.patchWasSaved();
    for (const call of [calls[2]!, calls[0]!]) {
      await flow.nextCall();
      expect(flow.state).toMatchObject({ stage: 'pick', callId: call.id, auto: false, input: { items: 4641 }, proof: null, work: null, pull: null, patchSaved: false });
      await flow.prove();
    }
    const last = flow.state;
    await flow.nextCall();
    expect(flow.state).toBe(last);
    await flow.scan(source);
    expect(flow.state.results.size).toBe(0);
  });

  it('keeps a real result when a planted or simulated check follows it', async () => {
    const { flow } = start('two-calls');
    await flow.sample();
    const first = flow.state.callId!;
    await flow.plant('lost-row');
    expect(flow.state.proof?.verdict?.result).toBe('DIFFERENT');
    expect(flow.state.results.get(first)).toBe('SAME');
    await flow.playSwitchOff();
    expect(flow.state.proof?.verdict?.result).toBe('NOT PROVEN');
    expect(flow.state.results.get(first)).toBe('SAME');
    flow.startAgain();
    expect(flow.state.results.size).toBe(0);
  });

  it('goes from the press to the verdict by itself, on the board we would have offered', async () => {
    const { flow, said } = start('film');
    await flow.sample();
    expect(flow.state.stage).toBe('prove');
    expect(flow.state.proof?.verdict?.result).toBe('SAME');
    expect(flow.state.level).toBe('cheap');
    expect(flow.state.input).not.toBeNull();
    expect(flow.state.auto).toBe(false);
    // The sample asked for a guess on its way, and nobody picked. So the answer that the guess was about was not
    // read out when it came. It is read out with the result, and the question is gone.
    expect(said.at(-1)).toBe('New address, no repair: no total, 50 rows. Same answer.');
    expect(said).toContain('App today: 4,641. Atlassian says: change the address. What will your app say?');
    expect(flow.state.proof?.guess).toBeNull();
  });

  it('shows the board while the repair is written, before any check has started', async () => {
    const { flow } = start({ ...CASES.film, fault: { on: 'getRepair', kind: 'hang' } });
    void flow.sample();
    await settle();
    expect(flow.state).toMatchObject({ auto: true, proof: null, stage: 'pick', stop: null });
    expect(flow.state.scan).not.toBeNull();
  });

  it.each([
    ['empty-site', 'no-input'],
    ['too-many-points', 'too-many-points'],
  ] as const)('stops where it stops today: %s', async (play, kind) => {
    const { flow } = start(play);
    await flow.sample();
    expect(flow.state.stop?.kind).toBe(kind);
    expect(flow.state).toMatchObject({ auto: false, proof: null });
  });

  it('ends at the result of the scan when nothing can be repaired, and at the refusal when we refuse', async () => {
    const nothing = start('nothing-found');
    await nothing.flow.sample();
    expect(nothing.flow.state).toMatchObject({ stage: 'find', auto: false, proof: null, stop: null });
    const refused = start('refused-X4');
    await refused.flow.sample();
    expect(refused.flow.state).toMatchObject({ stage: 'pick', auto: false, proof: null });
    expect(refused.flow.state.repair?.kind).toBe('refused');
  });

  it('goes on by itself after the person allows access', async () => {
    const { flow } = start('allow-access');
    await flow.sample();
    expect(flow.state.stop).toEqual({ kind: 'allow' });
    expect(flow.state.auto).toBe(true);
    await flow.retry();
    expect(flow.state.proof?.verdict?.result).toBe('SAME');
  });

  it('cancels one of two overlapping checks, ignores its late reply and lets it restart', async () => {
    const inner = pretend(golden, CASES.film);
    const pending = new Set<string>();
    const finished: string[] = [];
    let started = 0;
    let bothReading!: () => void;
    let release!: () => void;
    const together = new Promise<void>(resolve => { bothReading = resolve; });
    const held = new Promise<void>(resolve => { release = resolve; });
    const calls: PageCalls = {
      ...inner,
      startProof: async input => {
        const answer = await inner.startProof(input);
        return 'refused' in answer ? answer : { ...answer, proofId: 'check-' + ++started };
      },
      runStep: async input => {
        if (input.which === 'new' && started === 2) {
          pending.add(input.proofId);
          if (pending.size === 2) bothReading();
          await held;
        }
        return inner.runStep(input);
      },
      finishProof: input => {
        finished.push(input.proofId);
        return inner.finishProof(input);
      },
    };
    const left = new Flow(calls, site, clock().timers);
    const right = new Flow(calls, site, clock().timers);
    const running = Promise.all([left.sample(), right.sample()]);
    await together;
    const cancelled = left.state.proof!.proofId;
    const kept = right.state.proof!.proofId;
    expect(pending).toEqual(new Set([cancelled, kept]));
    left.stopCheck();
    const stopped = left.state;
    expect(stopped).toMatchObject({ stage: 'pick', proof: null, stop: null, busy: null, auto: false });
    expect(right.state.proof).toMatchObject({ proofId: kept, asking: 'new' });
    release();
    await running;
    expect(left.state).toBe(stopped);
    expect(left.state.results.size).toBe(0);
    expect(right.state.proof).toMatchObject({ proofId: kept, asking: null, verdict: { result: 'SAME' } });
    expect(finished).toEqual([kept]);

    await left.prove();
    expect(left.state.proof).toMatchObject({ proofId: 'check-3', verdict: { result: 'SAME' } });
    expect(finished).toEqual([kept, 'check-3']);
  });

  it('can be stopped while it runs, and a late answer changes nothing', async () => {
    const { flow, pass } = start('not-finished');
    void flow.sample();
    await settle();
    expect(flow.state.proof?.asking).toBe('new');
    flow.stopCheck();
    expect(flow.state).toMatchObject({ stage: 'pick', proof: null, stop: null, busy: null, auto: false });
    const stopped = flow.state;
    pass(NO_REPLY_MS + 1);
    await settle();
    expect(flow.state).toBe(stopped);
  });

  it("keeps the two screens before the check for a person's own app", async () => {
    const { flow } = start('film');
    await flow.scan({ kind: 'repo', url: 'https://github.com/you/your-app', ref: 'HEAD' });
    expect(flow.state).toMatchObject({ stage: 'find', auto: false, proof: null, repair: null });
    await flow.toPick();
    expect(flow.state).toMatchObject({ stage: 'pick', proof: null });
    expect(flow.state.input).not.toBeNull();
  });
});

describe('a repair of our own sample that is broken on purpose', () => {
  const asked = (play: CaseName) => {
    const starts: unknown[] = [];
    const run = start(play, (inner) => ({ ...inner, startProof: (input) => (starts.push(input), inner.startProof(input)) }));
    return { ...run, starts };
  };

  it('runs the whole check again with the fault, says so first, and is never signed', async () => {
    const { flow, said, starts } = asked('film');
    await flow.sample();
    expect(flow.state.proof).toMatchObject({ planted: null, attempt: 1 });
    expect(flow.state.proof?.receipt).toMatch(/^pretend-receipt/);
    said.length = 0;
    await flow.plant('lost-row');
    expect(starts.at(-1)).toMatchObject({ planted: 'lost-row' });
    expect(starts[0]).not.toHaveProperty('planted');
    expect(flow.state.proof).toMatchObject({ planted: 'lost-row', attempt: 2, receipt: null, origin: 'live' });
    expect(flow.state.proof?.verdict?.result).toBe('DIFFERENT');
    // It is said before the first answer of that check, and again with its result.
    expect(said.indexOf('We broke this repair on purpose.')).toBeGreaterThanOrEqual(0);
    expect(said.indexOf('We broke this repair on purpose.')).toBeLessThan(said.indexOf('App today: 4,641.'));
    expect(said.at(-1)).toBe('We broke this repair on purpose. Different answer.');
  });

  it("is never run for a person's own app", async () => {
    const { flow, starts } = asked('film');
    await flow.scan({ kind: 'repo', url: 'https://github.com/you/your-app', ref: 'HEAD' });
    await flow.toPick();
    await flow.prove();
    const before = flow.state.proof;
    await flow.plant('lost-row');
    expect(flow.state.proof).toBe(before);
    expect(starts).toHaveLength(1);
  });

  it('checks the real repair when the person checks again', async () => {
    const { flow, starts } = asked('film');
    await flow.sample();
    await flow.plant('page-length');
    expect(flow.state.proof?.verdict?.result).toBe('DIFFERENT');
    await flow.next('again');
    expect(starts.at(-1)).not.toHaveProperty('planted');
    expect(flow.state.proof).toMatchObject({ planted: null, attempt: 3 });
    expect(flow.state.proof?.verdict?.result).toBe('SAME');
  });

  it('takes the word of the backend that a repair was broken, also when the page did not ask for it', async () => {
    const run = start('film', (inner) => ({ ...inner, runStep: async (input) => ({ ...(await inner.runStep(input)), planted: 'other-board' }) }));
    await run.flow.sample();
    expect(run.flow.state.proof?.planted).toBe('other-board');
  });

  it('makes no work item of it', async () => {
    const run = start('film', (inner) => ({ ...inner, proposeWork: () => Promise.reject(new Error('The page asked for a work item.')) }));
    await run.flow.sample();
    await run.flow.plant('lost-row');
    run.flow.go('hand');
    await run.flow.proposeWork();
    expect(run.flow.state.work).toEqual({ at: 'refused', why: 'This repair was broken on purpose. No work item is made from it.' });
    expect(run.flow.state.stop).toBeNull();
  });
});

describe("a person's saved filters", () => {
  it('are read quietly as the first screen opens, and a backend without that call leaves nothing behind', async () => {
    const run = start('filters-some');
    expect(run.flow.state.saved.list).toBeNull();
    await run.flow.peekFilters();
    expect(run.flow.state.saved.list).toMatchObject({ read: 12, notRead: 0, hits: [{ id: '10001' }, { id: '10002' }, { id: '10003' }, { id: '10004' }] });
    expect([run.flow.state.stage, run.flow.state.stop, run.said]).toEqual(['open', null, []]);
    const none = start('film');
    await none.flow.peekFilters();
    expect([none.flow.readsFilters(), none.flow.countsFilters(), none.flow.state.saved.list]).toEqual([false, false, null]);
  });

  it('say nothing on the first screen when they can not be read, and say why on their own screen', async () => {
    const run = start('filters-allow');
    await run.flow.peekFilters();
    expect([run.flow.state.saved.list, run.flow.state.stop]).toEqual([null, null]);
    await run.flow.toFilters('watch');
    expect([run.flow.state.stage, run.flow.state.stop, run.said.at(-1)]).toEqual(['filters', { kind: 'allow' }, 'Jira is asking for your yes. Press Allow access.']);
    // The way back leaves the stop behind and goes where the person came from.
    run.flow.leaveFilters();
    expect([run.flow.state.stage, run.flow.state.stop]).toEqual(['watch', null]);
    // An answer that is not whole is no answer.
    const odd = start('filters-some', (inner) => ({ ...inner, quietFilters: async () => ({ read: 'many', hits: null }) }) as unknown as PageCalls);
    await odd.flow.peekFilters();
    expect(odd.flow.state.saved.list).toBeNull();
    await odd.flow.toFilters('open');
    expect(odd.flow.state.stop).toEqual({ kind: 'failed' });
  });

  it('are counted one after the other, and each number is on the page as soon as it came', async () => {
    const seen: string[] = [];
    const run = start('filters-some', (inner) => {
      const all = inner as ReturnType<typeof pretend>;
      return { ...all, countFilter: async (input: { id: string }) => (seen.push(`${input.id} while ${run.flow.state.saved.counting}, ${run.flow.state.saved.list?.hits.filter(({ counts }) => counts.length > 0).length} counted`), all.countFilter!(input)) } as PageCalls;
    });
    await run.flow.toFilters('open');
    await run.flow.countFilters();
    expect(seen).toEqual(['10001 while 10001, 0 counted', '10002 while 10002, 1 counted', '10003 while 10003, 2 counted', '10004 while 10004, 3 counted']);
    expect(run.flow.state.saved.list?.hits.map(({ counts }) => counts.map(({ count }) => count))).toEqual([[2104], [318], [12_640], [57]]);
    expect([run.flow.state.saved.counting, run.flow.state.busy, run.said.at(-1)]).toEqual([null, null, 'Counted 4 filters.']);
  });

  it('count the first ten only', async () => {
    const run = start('filters-many');
    await run.flow.toFilters('open');
    await run.flow.countFilters();
    const counted = run.flow.state.saved.list?.hits.map(({ counts }) => counts.length);
    expect(counted).toEqual([1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 0, 0, 0, 0]);
    expect(run.said.at(-1)).toBe('Counted 10 filters.');
  });

  it('keep the first count beside the new one', async () => {
    const run = start('filters-lower');
    await run.flow.toFilters('open');
    await run.flow.countFilters();
    expect(run.flow.state.saved.list?.hits[0]?.counts).toEqual([{ count: 2104, at: '2026-12-14T15:00:00.000Z' }, { count: 1377, at: '2027-01-12T10:00:00.000Z' }]);
  });

  it('stop counting at the sentence of our backend, and keep the numbers that came', async () => {
    const run = start('filters-hour-full');
    await run.flow.toFilters('open');
    await run.flow.countFilters();
    const says = 'You have asked Jira enough for this hour, so try again in 12 minutes.';
    expect(run.flow.state.saved).toMatchObject({ counting: null, says });
    expect(run.flow.state.saved.list?.hits.map(({ counts }) => counts.length)).toEqual([1, 1, 0, 0]);
    expect([run.flow.state.busy, run.flow.state.stop, run.said.at(-1)]).toEqual([null, null, says]);
    // The next press starts again and takes the old sentence away first.
    const again = run.flow.countFilters();
    expect(run.flow.state.saved.says).toBeNull();
    await again;
  });

  it('stay when the person starts over, so the first screen keeps its line', async () => {
    const run = start('filters-some');
    await run.flow.peekFilters();
    await run.flow.scan({ kind: 'sample' });
    run.flow.startAgain();
    expect(run.flow.state.saved.list?.hits).toHaveLength(4);
  });
});

describe('a pull request that the same person opened from an earlier check', () => {
  const SAID = 'This site already has an open pull request for this patch. Your patch file is ready.';
  const toHand = async (play: Case) => {
    const run = start(play);
    await run.flow.scan({ kind: 'sample' });
    await run.flow.toPick();
    await run.flow.prove();
    run.flow.go('hand');
    await settle();
    return run.flow.state.pull;
  };

  it('is held as the open one, with its number and its address', async () => {
    expect(await toHand(CASES['pull-mine-open'])).toEqual({ at: 'open', number: 12, url: 'https://github.com/example/backlog-brief/pull/12', branch: 'bib/821b8c7e6906-7960', state: 'open', fresh: false, where: null });
  });

  it.each(['javascript:alert(1)', 'https://github.com.evil.invalid/a/b/pull/1', 'https://outside.invalid/example/backlog-brief/pull/12', 'https://github.com/example/backlog-brief/pull/12?x=<b>', 'http://github.com/example/backlog-brief/pull/12'])(
    'is only the sentence when its address is no pull request on GitHub: %s',
    async (hostile) => {
      expect(await toHand({ ...CASES['pull-mine-open'], hostile })).toEqual({ at: 'no', why: SAID });
    },
  );

  it('is only the sentence for anybody else', async () => {
    expect(await toHand(CASES['pull-other-open'])).toEqual({ at: 'no', why: SAID });
  });
});
