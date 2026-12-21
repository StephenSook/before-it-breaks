import { expect, it, vi } from 'vitest';
import { catalogue } from '../../packages/catalogue/src/index.ts';
import { bridgeCalls } from '../../ui/src/calls.ts';
import { Flow, labelsOf, offersCalls, readsOf, typedInputs } from '../../ui/src/flow.ts';
import { PLAY, PRACTICE_FILTERED, why } from '../../ui/src/words.ts';
import { COUNT_MS } from '../src/jira/practice.ts';
import { makeCalls, type Calls } from '../src/resolvers/calls.ts';
import { ANNA, bench, rust, sample, shape } from './help/app.ts';
import { authenticationError, pretendJira } from './help/jira.ts';
import { pretendSpaces, type PretendSpace } from './help/spaces.ts';

// The real page's own journey, without a browser, on our real page calls. Only Jira and storage are pretend.

vi.setConfig({ testTimeout: 60_000 });

function open({ files = sample, spaces }: { files?: typeof sample; spaces?: PretendSpace[] } = {}) {
  const usual = bench(rust, { boards: [{ id: 1, name: 'Board one', items: 4641 }, { id: 2, name: 'Board two', items: 7 }, { id: 3, name: 'Board three', items: 'none' }] });
  const shops = spaces && pretendSpaces(spaces, usual.clock);
  const tools = { ...usual, receipt: async () => 'a-receipt', ...(shops ? { ask: shops.ask, wait: async (ms: number) => usual.later(ms) } : {}) };
  const calls = makeCalls({ tools: () => tools, sample: () => structuredClone(files) });
  // What the bridge does: JSON goes over, JSON comes back.
  const invoke = async (name: string, input: unknown) => JSON.parse(JSON.stringify(await (calls[name as keyof Calls] as (person: () => typeof ANNA, input: unknown) => Promise<unknown>)(() => ANNA, JSON.parse(JSON.stringify(input)))));
  return { tools, shops, flow: new Flow(bridgeCalls(invoke), { project: null, entries: catalogue.entries }) };
}

it('prices the selected repair without searching the board again', async () => {
  const { flow, tools } = open({ files: shape('S02').files });
  await flow.scan({ kind: 'sample' });
  await flow.toPick();
  const cheap = flow.state.input!.pointsEstimate;
  const reads = tools.jira.log.length;
  flow.setLevel('fallback');
  expect(flow.state.level).toBe('fallback');
  const exact = flow.state.input!.pointsEstimate;
  expect(exact).toBeGreaterThan(cheap);
  flow.setLevel('cheap');
  expect(flow.state.input!.pointsEstimate).toBe(cheap);
  flow.setLevel('fallback');
  expect(tools.jira.log).toHaveLength(reads);
  await flow.prove();
  expect(flow.state.proof?.pointsEstimate).toBe(exact);
});

function twoQuestions() {
  const { tools, flow } = open();
  const noEpic = pretendJira({ items: 1086 });
  tools.ask = async (request) => {
    const url = new URL(request.path, 'https://example.invalid');
    if (url.pathname.endsWith('/issue/approximate-count') && url.searchParams.get('jql') === 'parent = null') return { status: 200, headers: {}, body: '{"count":24}' };
    if (url.pathname.includes('/board/1/epic/none/')) return noEpic.ask(request);
    return tools.jira.ask(request);
  };
  return { tools, flow, noEpic };
}

it('checks the backlog in one press, then checks work without an epic on the same board', async () => {
  const { flow, noEpic } = twoQuestions();
  const heard = new Set<string>();
  flow.subscribe(() => heard.add(flow.state.said.text));
  await flow.sample();
  expect(heard).toContain('2 of 4 Jira calls stop working on 30 January 2027. 6 files read.');
  expect(flow.state.stage).toBe('prove');
  const first = flow.state.proof!;
  expect([first.reads.old?.shown, first.reads.swap?.shown, first.reads.new?.shown, first.counted]).toEqual([4641, null, 4641, 4641]);
  expect(first.verdict?.result).toBe('SAME');
  expect(noEpic.log).toHaveLength(0);

  await flow.nextCall();
  expect(flow.state).toMatchObject({ stage: 'prove', level: 'fallback', input: { items: 1086 } });
  const second = flow.state.proof!;
  expect(second.proofId).not.toBe(first.proofId);
  expect([second.reads.old?.shown, second.reads.swap?.shown, second.reads.new?.shown, second.counted]).toEqual([1086, null, 1086, 1086]);
  expect(second.verdict?.result).toBe('SAME');
  expect(second.swap?.result).toBe('DIFFERENT');
  await flow.plant('parent-null');
  expect(heard).toContain('parent = null: 24.');
  expect(flow.state.proof).toMatchObject({ planted: 'parent-null', verdict: { result: 'DIFFERENT' }, reads: { new: { shown: 24 }, new2: { shown: 24 } }, counted: 1086 });
});

it('offers just the working repair for each sample question in the finder', async () => {
  const { flow, tools, noEpic } = twoQuestions();
  await flow.scan({ kind: 'sample' });
  expect(flow.state.stage).toBe('find');
  expect(tools.jira.log).toHaveLength(0);
  expect(noEpic.log).toHaveLength(0);
  const calls = flow.state.scan!.report.calls;
  flow.choose(calls.find(({ call }) => call.which === '4')!.id);
  await flow.toPick();
  expect(flow.state.level).toBe('fallback');
  expect(flow.state.input?.items).toBe(1086);
  expect(flow.state.options?.cheap).toMatchObject({ kind: 'refused', message: expect.stringContaining('parent = null') });
  flow.setLevel('cheap');
  expect(flow.state.level).toBe('fallback');
  await flow.prove();
  expect(flow.state.proof?.verdict?.result).toBe('SAME');
  await flow.hideOne();
  expect(flow.state.proof?.hidden).toMatchObject({ tests: [{ what: 'item', shown: 1085, caught: true }] });
  await flow.plant('parent-null');
  expect(flow.state.proof?.verdict?.result).toBe('DIFFERENT');
  expect(flow.state.proof?.reads.new?.shown).toBe(24);
  flow.choose(calls[0]!.id);
  await flow.toPick();
  expect(flow.state.level).toBe('cheap');
  expect(flow.state.options?.fallback.kind).toBe('refused');
  flow.setLevel('fallback');
  expect(flow.state.level).toBe('cheap');
});

it('finds, picks the board, proves, and hides one item again', async () => {
  const { tools, flow } = open();
  await flow.scan({ kind: 'sample' });
  expect(flow.state.said.text).toBe('2 of 4 Jira calls stop working on 30 January 2027. 6 files read.');
  await flow.toPick();
  expect(flow.state.input).toMatchObject({ items: 4641, label: 'Board one' });
  await flow.prove();
  const proof = flow.state.proof!;
  expect([proof.reads.old?.shown, proof.reads.swap?.shown, proof.reads.new?.shown, proof.counted]).toEqual([4641, null, 4641, 4641]);
  expect([proof.verdict?.result, proof.swap?.result, proof.missing, proof.notFinished]).toEqual(['SAME', 'DIFFERENT', [], false]);
  expect(Object.keys(proof.reads)).toEqual(['old', 'swap', 'new', 'old2', 'old3', 'swap2']);
  await flow.hideOne();
  // The two tests that must fail, each with the values that came with it: the missing row first, then the lower count.
  expect(flow.state.proof?.hidden).toEqual({
    at: 0,
    tests: [
      { what: 'item', shown: 4641, rows: 49, sameTotal: true, position: 1, caught: true, key: 'DEMO-1' },
      { what: 'count', shown: 4640, rows: 50, sameTotal: false, position: null, caught: true },
    ],
  });
  expect(tools.jira.log.every(({ method }) => method === 'GET')).toBe(true);
});

it('shows "Allow access" to a person who has never allowed the app, and goes on after the yes', async () => {
  const { tools, flow } = open();
  await flow.scan({ kind: 'sample' });
  tools.jira.before = () => {
    throw authenticationError();
  };
  await flow.toPick();
  expect(flow.state.stop).toEqual({ kind: 'allow' });
  tools.jira.before = undefined;
  await flow.retry();
  expect(flow.state.stop).toBeNull();
  await flow.prove();
  expect(flow.state.proof?.verdict?.result).toBe('SAME');
});

it.each([
  [403, '/rest/agile/1.0/board/1/', /^You can't open this board\.$/],
  [429, '/rest/agile/1.0/board/1/', /^Jira asked us to slow down\. Wait a minute\.$/],
  [410, '/rest/agile/1.0/board/1/', /^This site answered 410 at \d\d:\d\d UTC\. Atlassian has switched this call off here\.$/],
  [404, '/rest/agile/1.0/board/1/', /^This old call no longer answers\.$/],
  [401, '/rest/agile/1.0/board/1/', /^This old call no longer answers\.$/],
  // The new call says the same, so it is the board and not the call.
  [404, '/1.0/board/1/', /^You can't open this board\.$/],
  [500, '/rest/agile/1.0/board/1/', /^A read failed, so there is nothing to compare\.$/],
] as const)('%i from %s has its own line on the page, and the backend says no more than that', async (status, place, line) => {
  const { tools, flow } = open();
  await flow.scan({ kind: 'sample' });
  await flow.toPick();
  tools.jira.before = ({ path }) => (path.includes(place) ? { status, headers: {}, body: '{}' } : undefined);
  await flow.prove();
  const proof = flow.state.proof!;
  expect(proof.verdict?.result).toBe('NOT PROVEN');
  const { say } = why(proof.verdict!.reason as Parameters<typeof why>[0], readsOf(proof));
  expect(say).toMatch(line);
  // Both sides work it out by themselves, and they must never say different things about the call.
  const claim = /switched this call off here|no longer answers/;
  expect(claim.exec(proof.verdict!.say)?.[0]).toBe(claim.exec(say)?.[0]);
  expect(flow.state.gone).toBe(status === 410);
  if (status === 410) {
    expect(proof).toMatchObject({ countDone: true, counted: 4641, reads: { new: { shown: 4641 } }, verdict: { control: 'caught' } });
    expect(proof.controls.map(({ run }) => run.hid?.what)).toContain('item');
  }
});

it('keeps a partial count separate even when it matches the repair after a 410', async () => {
  const { tools, flow } = open();
  await flow.scan({ kind: 'sample' });
  await flow.toPick();
  tools.jira.before = ({ path }) => path.startsWith('/rest/agile/1.0/board/1/') ? { status: 410, headers: {}, body: '{}' } : undefined;
  const ask = tools.ask;
  tools.ask = async (request) => {
    const answer = await ask(request);
    if (!request.path.includes('fields=id')) return answer;
    // All the ids arrived, but Jira says there is another page and gave no way to read it.
    return { ...answer, body: JSON.stringify({ ...JSON.parse(answer.body), isLast: false }) };
  };
  await flow.prove();
  const proof = flow.state.proof!;
  expect(proof.verdict).toMatchObject({ result: 'NOT PROVEN', reason: 'old-call-gone', control: 'caught' });
  expect(proof.reads.new?.shown).toBeGreaterThan(0);
  expect(proof.counted).toBe(proof.reads.new?.shown);
  expect(proof.countDone).toBe(false);
});

it('plays the day of the switch-off: labelled on every step, no work item, and the page never believes it', async () => {
  const { tools, flow } = open();
  await flow.scan({ kind: 'sample' });
  expect(labelsOf(flow.state)).toEqual([]);
  // No board was looked for. The played check needs none.
  await flow.playSwitchOff();
  const proof = flow.state.proof!;
  expect(tools.jira.log).toEqual([]);
  expect([proof.origin, proof.verdict?.result, proof.verdict?.reason, proof.receipt]).toEqual(['simulated', 'NOT PROVEN', 'old-call-gone', null]);
  expect([proof.reads.old?.shown, proof.reads.new?.shown, proof.counted, proof.countDone]).toEqual([null, 120, 120, true]);
  expect(proof.verdict?.control).toBe('caught');
  expect(proof.controls.map(({ run }) => run.hid?.what)).toContain('item');
  expect(flow.state.gone).toBe(false);
  expect(why('old-call-gone', readsOf(proof))).toEqual({ say: PLAY.say, next: 'change' });
  expect(flow.state.said.text).toBe('Simulated. No live request. Not proven.');
  for (const stage of ['prove', 'change', 'receipt', 'hand'] as const) {
    flow.go(stage);
    expect(labelsOf(flow.state)).toEqual(['Simulated. No live request.']);
  }
  await flow.proposeWork();
  expect(flow.state.work).toEqual({ at: 'refused', why: PLAY.noWork });

  // The real check after it has no label, and the same screens know the difference.
  await flow.toPick();
  await flow.prove();
  expect([flow.state.proof?.origin, flow.state.proof?.verdict?.result, labelsOf(flow.state)]).toEqual(['live', 'SAME', []]);
  expect(tools.jira.log.length).toBeGreaterThan(5);
  // Played once more, it shows the signed one from before.
  await flow.playSwitchOff();
  expect(flow.state.proof?.before).toMatchObject({ receipt: 'a-receipt', result: 'SAME', madeAt: expect.any(Number) });
});

it('does not blame the old call when the new one gives an empty list, as it may for a closed board', async () => {
  const { tools, flow } = open();
  await flow.scan({ kind: 'sample' });
  await flow.toPick();
  const empty = { status: 200, headers: {}, body: '{"issues":[],"isLast":true,"count":0}' };
  tools.jira.before = ({ path }) => (path.startsWith('/rest/agile/1.0/board/1/') ? { status: 404, headers: {}, body: '{}' } : path.startsWith('/rest/software/1.0/board/1/') ? empty : undefined);
  await flow.prove();
  const proof = flow.state.proof!;
  expect([proof.reads.new?.run.state, proof.reads.new?.run.items, proof.verdict?.reason]).toEqual(['ok', 0, 'read-failed']);
  expect(why('read-failed', readsOf(proof)).say).toBe('A read failed, so there is nothing to compare.');
  expect(proof.verdict?.say).not.toMatch(/no longer answers/);
});

it('trusts the label of the backend and not its own button', async () => {
  const { flow } = open();
  const { calls } = flow as unknown as { calls: ConstructorParameters<typeof Flow>[0] };
  // A backend that does not know the played day would run a live check, and the page must not call that played.
  const old = new Flow({ ...calls, startProof: (input) => calls.startProof({ ...input, play410: false } as typeof input) }, { project: null, entries: catalogue.entries });
  await old.scan({ kind: 'sample' });
  await old.toPick();
  await old.playSwitchOff();
  expect([old.state.proof, old.state.stop]).toEqual([null, { kind: 'failed' }]);
  await old.prove();
  expect(old.state.proof?.verdict?.result).toBe('SAME');
});

it('compares the calls only, for code that needs a package we do not have, and says on every step that it was not run', async () => {
  const files = [{ path: 'src/a.js', text: "import api, { route } from '@forge/api';\nimport { format } from 'not-here';\nexport async function run(boardId) {\n  const res = await api.asUser().requestJira(route`/rest/agile/1.0/board/${boardId}/backlog?fields=summary`);\n  const page = await res.json();\n  return format(page.total, page.issues.map((issue) => issue.key));\n}\n" }];
  const { flow } = open({ files });
  await flow.scan({ kind: 'sample' });
  await flow.toPick();
  expect(offersCalls(flow.state)).toBe(false);
  await flow.prove();
  expect(flow.state.proof?.verdict?.result).toBe('NOT PROVEN');
  expect(offersCalls(flow.state)).toBe(true);
  const [call] = flow.state.scan!.report.calls;
  expect(typedInputs(call!, catalogue.entries)).toEqual([]);

  await flow.callsOnly();
  const proof = flow.state.proof!;
  expect([proof.scope, proof.verdict?.result, proof.counted]).toEqual(['call', 'SAME', 4641]);
  expect(flow.state.said.text).toBe('Same answer. The calls agree. Your code was not run.');
  // The verdict on this step says it already. Every other step gets it from the label.
  expect(labelsOf(flow.state)).toEqual([]);
  for (const stage of ['change', 'receipt', 'hand'] as const) {
    flow.go(stage);
    expect(labelsOf(flow.state)).toEqual(['Your code was not run.']);
  }
  await flow.next('again');
  expect([flow.state.proof?.scope, flow.state.proof?.attempt]).toEqual(['call', 3]);
  expect(offersCalls(flow.state)).toBe(false);
});

it('offers a retry instead of practice when only the smaller backlog could be counted', async () => {
  const { tools, flow } = open();
  tools.jira.before = ({ path }) => path.endsWith('/board/1/backlog/approximate-count') ? { status: 503, headers: {}, body: '' } : undefined;
  await flow.sample();
  expect(flow.state.stop).toEqual({ kind: 'failed', say: 'We could not get the size of any of these lists. Try again.' });
  expect(flow.state.spaces).toBeNull();
  tools.jira.before = undefined;
  await flow.retry();
  expect(flow.state.input?.items).toBe(4641);
});

it('shows the spaces first, adds only after the press, and takes the items away again', async () => {
  const { tools, shops, flow } = open({ spaces: [{ id: '10001', name: 'Shop', boards: [{ id: 1, name: 'Shop board', items: 3 }] }, { id: '10002', name: 'Help', type: 'service_desk', boards: [{ id: 2, name: 'Desk', items: 0 }] }] });
  const writes = () => shops!.log.filter(({ method }) => method !== 'GET').length;
  await flow.sample();
  expect(flow.state.stop).toEqual({ kind: 'no-input', none: 'one-page' });
  expect(flow.state.spaces).toEqual({ list: [{ projectId: '10001', name: 'Shop', board: 'Shop board', items: 3 }], why: null });
  expect([writes(), flow.state.stop, flow.state.said.text]).toEqual([0, { kind: 'no-input', none: 'one-page' }, 'Which space gets the 60 practice items? Jira may notify people in this space.']);

  Object.assign(shops!.late, { count: 10_000 });
  const seen: unknown[] = [];
  flow.subscribe(() => seen.push(flow.state.practice?.seen?.count));
  await flow.addPractice();
  expect(flow.state.practice).toMatchObject({ made: 60, ready: true, before: 3, projectId: '10001' });
  expect(seen).toEqual(expect.arrayContaining([3, 63]));
  expect([flow.state.stop, flow.state.input?.items]).toEqual([null, 63]);
  expect(flow.state.stage).toBe('prove');
  expect(flow.state.proof?.verdict?.result).toBe('SAME');

  // The page is closed. Another one finds the items again and takes them away.
  const later = new Flow((flow as unknown as { calls: ConstructorParameters<typeof Flow>[0] }).calls, { project: null, entries: catalogue.entries });
  await later.findPractice();
  expect(later.state.practice).toMatchObject({ made: 60, name: 'Shop' });
  const [touched = ''] = shops!.made.keys();
  shops!.touch(touched, { comment: 1 });
  await later.removePractice();
  expect(later.state.practice).toMatchObject({ kept: [{ why: 'Somebody changed it.' }], removed: { removed: 59, left: 1 } });
  expect(later.state.said.text).toBe('Removed 59. We left 1, and here is why.');
  expect(shops!.made.size).toBe(1);
  expect(tools.kv.keys().filter((key) => key.startsWith('own:') && key.includes('practice'))).toEqual([]);
});

it('gets the board filter answer on the first press after the server count window', async () => {
  const { tools, shops, flow } = open({ spaces: [{ id: '10001', name: 'Shop', boards: [{ id: 1, name: 'Team', items: 0, requiresLabel: 'team' }] }] });
  await flow.sample();
  // The page and the server must spend the same time waiting, including the last search.
  vi.useFakeTimers({ toFake: ['Date', 'setTimeout', 'clearTimeout'] });
  try {
    tools.wait = ms => new Promise<void>(done => setTimeout(done, ms));
    tools.ask = async request => {
      if (request.path.includes('/search/jql')) await tools.wait(15_000);
      return shops!.ask(request);
    };
    const done = flow.addPractice();
    await vi.advanceTimersByTimeAsync(COUNT_MS);
    expect(flow.state.busy?.what).toBe('practice');
    await vi.advanceTimersByTimeAsync(15_000);
    await done;
    expect(flow.state.stop).toEqual({ kind: 'failed', say: PRACTICE_FILTERED });
    expect(shops!.made.size).toBe(60);
  } finally {
    vi.useRealTimers();
  }
});

it('stops with the exact sentence when Jira is late, and waits again after the press', async () => {
  const { shops, flow } = open({ spaces: [{ id: '10001', name: 'Shop', boards: [{ id: 1, name: 'Shop board', items: 0 }] }] });
  await flow.scan({ kind: 'sample' });
  await flow.toPick();
  shops!.late.count = 210_000;
  await flow.addPractice('10001');
  expect(flow.state.stop).toEqual({ kind: 'failed', say: 'Jira is still counting. Wait again, or remove the practice items.' });
  expect(flow.state.practice).toMatchObject({ made: 60, ready: false, seen: { old: 60, count: 0 } });
  await flow.retry();
  expect([flow.state.stop, flow.state.practice?.ready, flow.state.input?.items]).toEqual([null, true, 60]);
  expect(shops!.made.size).toBe(60);
});
