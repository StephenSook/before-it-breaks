import { describe, expect, it, vi } from 'vitest';
import { finishProof, outOfDate, ownerOf, runStep, startProof, walkStep, type Person } from '../src/proof/check.ts';
import { argsSha256, filesSha256 } from '../src/proof/hash.ts';
import { ANNA, BEN, bench, carryOn, engineFor, prove, saveApp, start } from './help/app.ts';
import { authenticationError } from './help/jira.ts';
import { openedTexts } from './help/open.ts';
import { app, check, COUNT, good, GOOD_NEW, GOOD_OLD, NEW, OLD, told } from './help/small.ts';

// How a check is carried out: for one person, with what was written down first, over a reload, and inside its costs.

vi.setConfig({ testTimeout: 120_000 });

const said = (promise: Promise<unknown>): Promise<string> => promise.then(() => 'it opened', (error: Error) => error.message);

describe('a board that changes between the reads', () => {
  it.each(['new', 'old2', 'old3'] as const)('before %s: NOT PROVEN, the data moved', async (at) => {
    const made = good();
    const tools = bench(engineFor(made));
    const done = await prove(tools, { files: made.files, args: ['1'], before: (step) => void (step === at && tools.jira.set({ mode: 'moving', afterCalls: 0 })) });
    expect(told(done)).toEqual(['NOT PROVEN', 'data-moved']);
  });

  it('gets five checks in a row, and then a person has to wait', async () => {
    const made = good();
    // A short list, so that all five fit into one hour.
    const tools = bench(engineFor(made), { items: 101 });
    const { scanId, callId } = await saveApp(tools, ANNA, made.files);
    const begin = () => startProof(tools, ANNA, { scanId, callId, args: ['1'], level: 'cheap', app: '' });
    for (let n = 1; n <= 5; n++) {
      const started = await begin();
      if ('refused' in started) throw new Error('refused');
      tools.jira.set('normal');
      const done = await carryOn(tools, started.proofId, { before: (step) => void (step === 'old2' && tools.jira.set({ mode: 'moving', afterCalls: 0 })) });
      expect([n, done.verdict.reason]).toEqual([n, 'data-moved']);
    }
    await expect(begin()).rejects.toThrow('The data moved in 5 checks in a row.');
    tools.later(15 * 60_000);
    expect(await begin()).toHaveProperty('proofId');
  });
});

describe('a person', () => {
  it('who has never allowed the app gets the request for access from every step, and nothing is saved', async () => {
    const made = good();
    const tools = bench(engineFor(made));
    const error = authenticationError();
    const deny = () => {
      throw error;
    };
    const { scanId, callId } = await saveApp(tools, ANNA, made.files);
    const input = { scanId, callId, args: ['1'], level: 'cheap' as const, app: '' };
    tools.jira.before = deny;
    await expect(startProof(tools, ANNA, input)).rejects.toBe(error);
    tools.jira.before = undefined;
    const started = await startProof(tools, ANNA, input);
    if ('refused' in started) throw new Error('refused');
    const { proofId } = started;

    const keys = tools.kv.keys();
    tools.jira.before = deny;
    await expect(runStep(tools, ANNA, { proofId, which: 'old' })).rejects.toBe(error);
    expect(tools.kv.keys()).toEqual(keys);
    tools.jira.before = undefined;
    await runStep(tools, ANNA, { proofId, which: 'old' });
    tools.jira.before = deny;
    await expect(walkStep(tools, ANNA, { proofId })).rejects.toBe(error);
    for (const which of ['swap', 'new'] as const) await expect(runStep(tools, ANNA, { proofId, which })).rejects.toBe(error);
    // The person presses "Allow access", and the same check goes on.
    tools.jira.before = undefined;
    expect(told(await carryOn(tools, proofId))).toEqual(['SAME', 'same']);
  });

  it('is asked for nothing when only the app lacks a permission: that read failed', async () => {
    const made = good();
    const tools = bench(engineFor(made));
    tools.jira.before = ({ path }) => {
      if (path.startsWith('/rest/software/1.0/board/1/backlog?fields=summary')) throw authenticationError();
    };
    const done = await prove(tools, { files: made.files, args: ['1'] });
    expect(done.steps.new?.run.failures).toEqual([{ role: 'new-call', path: expect.any(String), status: 0, kind: 'status' }]);
    expect(told(done)).toEqual(['NOT PROVEN', 'read-failed']);
  });

  it('who is the app and not a person gets no check', async () => {
    await expect(check(good(), { accountType: 'app' })).rejects.toThrow('We could not see who is signed in');
  });

  it('can check at the same time as somebody else, and can not see or use the other check', async () => {
    const made = good();
    const tools = bench(engineFor(made));
    const one = await start(tools, { files: made.files, args: ['1'], person: ANNA });
    const two = await start(tools, { files: made.files, args: ['2'], person: BEN });
    const [first, second] = await Promise.all([carryOn(tools, one, { person: ANNA }), carryOn(tools, two, { person: BEN })]);
    expect([told(first), told(second)]).toEqual([['SAME', 'same'], ['SAME', 'same']]);
    expect(first.steps.old?.run.who).not.toBe(second.steps.old?.run.who);
    expect(first.steps.old?.run.targetsSha256).not.toEqual(second.steps.old?.run.targetsSha256);

    const asked = tools.jira.log.length;
    const kept = tools.kv.dump();
    const { scanId, callId } = (await tools.store.openProof(ownerOf(await tools.store.salt(), ANNA), one))!;
    const tryAll = (proofId: string, scan: string) =>
      Promise.all([
        said(runStep(tools, BEN, { proofId, which: 'old' })),
        said(runStep(tools, BEN, { proofId, which: 'control' })),
        said(walkStep(tools, BEN, { proofId })),
        said(finishProof(tools, BEN, { proofId })),
        said(startProof(tools, BEN, { scanId: scan, callId, args: ['1'], level: 'cheap', app: '' })),
      ]);
    const others = await tryAll(one, scanId);
    expect(others).toEqual(await tryAll('no-such-check', 'no-such-scan'));
    expect(others).not.toContain('it opened');
    expect([tools.jira.log.length, tools.kv.dump()]).toEqual([asked, kept]);
    // The positive control: the person who made it can.
    expect((await runStep(tools, ANNA, { proofId: one, which: 'old' })).shown).toBe(4641);
  });

  it('whose permissions changed has to start again', async () => {
    const made = good();
    const tools = bench(engineFor(made));
    const proofId = await start(tools, { files: made.files, args: ['1'] });
    const more: Person = { ...ANNA, scopes: [...ANNA.scopes, 'write:jira-work'] };
    await expect(runStep(tools, more, { proofId, which: 'old' })).rejects.toThrow('Something changed since this check started');
    await expect(finishProof(tools, more, { proofId })).rejects.toThrow('Something changed since this check started');
    expect((await runStep(tools, ANNA, { proofId, which: 'old' })).run.state).toBe('ok');
  });
});

describe('a reload in the middle', () => {
  it('goes on with the next read and repeats none', async () => {
    const made = good();
    const tools = bench(engineFor(made));
    const proofId = await start(tools, { files: made.files, args: ['1'] });
    const three = async () => [await runStep(tools, ANNA, { proofId, which: 'old' }), await runStep(tools, ANNA, { proofId, which: 'swap' }), await runStep(tools, ANNA, { proofId, which: 'new' })];
    const first = await three();
    const asked = tools.jira.log.length;
    expect(await three()).toEqual(first);
    expect(tools.jira.log).toHaveLength(asked);
    const { order, verdict } = await carryOn(tools, proofId);
    expect([order[0], verdict.result]).toEqual(['old2', 'SAME']);
  });

  it('two windows that ask for the same read at once get the same result', async () => {
    const made = good();
    const tools = bench(engineFor(made));
    const proofId = await start(tools, { files: made.files, args: ['1'] });
    const [one, two] = await Promise.all([runStep(tools, ANNA, { proofId, which: 'old' }), runStep(tools, ANNA, { proofId, which: 'old' })]);
    expect(one).toEqual(two);
    expect((await carryOn(tools, proofId)).verdict.result).toBe('SAME');
  });

  it('after 30 minutes a check has to start again', async () => {
    const made = good();
    const tools = bench(engineFor(made));
    const proofId = await start(tools, { files: made.files, args: ['1'] });
    await runStep(tools, ANNA, { proofId, which: 'old' });
    tools.later(30 * 60_000 + 1);
    await expect(runStep(tools, ANNA, { proofId, which: 'swap' })).rejects.toThrow('more than 30 minutes old');
    await expect(walkStep(tools, ANNA, { proofId })).rejects.toThrow('more than 30 minutes old');
  });

  it('a finished check stays as it ended', async () => {
    const made = good();
    const { tools, proofId, verdict } = await check(made);
    await expect(runStep(tools, ANNA, { proofId, which: 'new2' })).rejects.toThrow('This check is finished');
    expect((await finishProof(tools, ANNA, { proofId })).verdict).toEqual(verdict);
    expect(tools.kv.keys().filter((key) => key.startsWith('answer:'))).toEqual([]);
  });

  it('does not let a read jump ahead, and an unfinished check proves nothing', async () => {
    const made = good();
    const tools = bench(engineFor(made));
    const proofId = await start(tools, { files: made.files, args: ['1'] });
    for (const which of ['swap', 'new', 'old2', 'old3', 'swap2', 'new2', 'control'] as const) await expect(runStep(tools, ANNA, { proofId, which })).rejects.toThrow('comes later');
    await expect(walkStep(tools, ANNA, { proofId })).rejects.toThrow('comes later');
    expect((await finishProof(tools, ANNA, { proofId })).verdict).toMatchObject({ result: 'NOT PROVEN', reason: 'read-missing' });
  });
});

describe('what was written down first', () => {
  it('the box runs the patched clean copy, and one other byte anywhere ends the check', async () => {
    const made = good();
    const whole = engineFor(made);
    const tools = bench(whole);
    const proofId = await start(tools, { files: made.files, args: ['1'] });
    await runStep(tools, ANNA, { proofId, which: 'old' });
    const asked = tools.jira.log.length;
    const spaced = (files: typeof made.files) => files.map(({ path, text }) => ({ path, text: `${text} ` }));
    const changes: [string, typeof whole][] = [
      ['another repair', engineFor({ ...made, repairs: { cheap: spaced(made.repairs.cheap!) } })],
      ['another way to take the types out', engineFor(made, { toJs: (files) => spaced(whole.toJs(files)) })],
      ['another address-only copy', engineFor({ ...made, swap: spaced(made.swap) })],
      ['a repair that is refused now', engineFor({ ...made, repairs: {} })],
    ];
    for (const [name, engine] of changes) await expect(runStep({ ...tools, engine }, ANNA, { proofId, which: 'new' }), name).rejects.toThrow('Something changed since this check started');
    expect(tools.jira.log).toHaveLength(asked);
    expect((await runStep(tools, ANNA, { proofId, which: 'new' })).run.executedSha256).toBe(filesSha256(whole.toJs(made.repairs.cheap!)));
  });

  it('a patch that does not give the files that were shown never starts', async () => {
    const made = good();
    const repair: ReturnType<typeof engineFor>['repair'] = (files, callId, level) => {
      const found = engineFor(made).repair(files, callId, level);
      return found.kind === 'patched' ? { ...found, files: [{ path: 'src/a.js', text: '// nicer' }] } : found;
    };
    const tools = bench(engineFor(made, { repair }));
    await expect(start(tools, { files: made.files, args: ['1'] })).rejects.toThrow('does not give the files');
    expect(tools.jira.log).toEqual([]);
  });

  it('a result is out of date when the code, the patch, the input or the person is another one, each alone', () => {
    const { files } = good();
    const now = { files, patchSha256: 'patch', args: ['1'], who: 'anna' };
    const proof = { pins: { sourceSha256: filesSha256(files), patchSha256: 'patch', argsSha256: argsSha256(['1']), who: 'anna' } } as unknown as Parameters<typeof outOfDate>[0];
    expect(outOfDate(proof, now)).toBeNull();
    expect(outOfDate(proof, { ...now, files: [{ path: 'src/a.js', text: `${files[0]?.text} ` }] })).toBe('code');
    expect(outOfDate(proof, { ...now, patchSha256: 'other' })).toBe('patch');
    expect(outOfDate(proof, { ...now, args: [1] })).toBe('input');
    expect(outOfDate(proof, { ...now, who: 'ben' })).toBe('person');
  });

  it('a DIFFERENT does nothing by itself, and the other repair is a new check with its own patch', async () => {
    const wrong = GOOD_NEW.replace('total: count', 'total: count - 1');
    const pages = `const page = await ask(${NEW}); let total = 0, token; do { const more = await ask(token ? route\`/rest/software/1.0/board/\${boardId}/backlog?fields=status&maxResults=5000&nextPageToken=\${token}\` : route\`/rest/software/1.0/board/\${boardId}/backlog?fields=status&maxResults=5000\`); total += more.issues.length; token = more.isLast ? undefined : more.nextPageToken; } while (token); return { total, keys: page.issues.map((issue) => issue.key) };`;
    const made = good();
    const two = { ...made, repairs: { cheap: app(GOOD_OLD, wrong).repairs.cheap!, fallback: app(GOOD_OLD, pages).repairs.cheap! }, mustCatch: { cheap: ['item', 'count'] as ('item' | 'count')[], fallback: ['item'] as ('item' | 'count')[] } };
    const tools = bench(engineFor(two));
    const first = await prove(tools, { files: made.files, args: ['1'], level: 'cheap' });
    const asked = tools.jira.log.length;
    expect(told(first)).toEqual(['DIFFERENT', 'different-twice']);
    expect(tools.jira.log).toHaveLength(asked);
    const second = await prove(tools, { files: made.files, args: ['1'], level: 'fallback' });
    expect(told(second)).toEqual(['SAME', 'same']);
    expect(second.steps.new?.run.patchSha256).not.toBe(first.steps.new?.run.patchSha256);
    expect(second.steps.new?.run.attemptId).not.toBe(first.steps.new?.run.attemptId);
  });
});

describe('the receipt', () => {
  it('is made once, from the pins, the verdict and the hashes, and no answer is in it', async () => {
    const made = good();
    const tools = bench(engineFor(made));
    const given: object[] = [];
    const signing = { ...tools, receipt: async (ended: object) => `receipt ${given.push(ended)}` };
    const done = await prove(signing, { files: made.files, args: ['1'] });
    expect(done).toMatchObject({ receipt: 'receipt 1', verdict: { result: 'SAME' } });
    expect(await finishProof(signing, ANNA, { proofId: done.proofId })).toMatchObject({ receipt: 'receipt 1' });
    expect(given).toHaveLength(1);
    expect(given[0]).toMatchObject({ app: 'a test', shown: { old: 4641, new: 4641, counted: 4641 }, verdict: { result: 'SAME', control: 'caught' }, pins: { targetSha256: done.steps.old?.run.targetsSha256[0] } });
    const hash = expect.stringMatching(/^[0-9a-f]{64}$/);
    expect(given[0]).toMatchObject({ callEnds: '2027-01-30', siteHash: hash, accountHash: hash });
    expect(JSON.stringify(given[0])).not.toMatch(/answerText|DEMO-|anna|site-1/);
  });

  it('that can not be signed leaves the result as it is', async () => {
    const made = good();
    const tools = bench(engineFor(made));
    const broken = { ...tools, receipt: async () => { throw new RangeError('the key is abc'); } };
    const done = await prove(broken, { files: made.files, args: ['1'] });
    expect(done.verdict.result).toBe('SAME');
    expect(done).not.toHaveProperty('receipt');
    expect(tools.lines).toContainEqual({ step: 'receipt', failed: true, kind: 'RangeError' });
    expect(JSON.stringify(tools.lines)).not.toContain('abc');
  });
});

describe('what a check costs', () => {
  it('above the limit it does not start: Jira is asked for a name and a count, and for nothing else', async () => {
    const made = good();
    const tools = bench(engineFor(made), { items: 9_900 });
    const { scanId, callId } = await saveApp(tools, ANNA, made.files);
    const started = await startProof(tools, ANNA, { scanId, callId, args: ['1'], level: 'cheap', app: '' });
    expect(started).toEqual({ refused: 'too-many-points', pointsEstimate: 10_210, limit: 10_000 });
    expect(tools.jira.log.map(({ path }) => path)).toEqual(['/rest/api/3/myself', '/rest/software/1.0/board/1/backlog/approximate-count']);
    expect(tools.kv.keys().filter((key) => key.startsWith('proof:'))).toEqual([]);
  });

  it('the estimate is what the reads then cost', async () => {
    const { tools, proofId, steps } = await check(good());
    const proof = await tools.store.openProof(ownerOf(await tools.store.salt(), ANNA), proofId);
    const reads = Object.values(await tools.store.openReads(proofId));
    expect(reads.reduce((sum, { run }) => sum + run.pointsEstimate, 0) + 4642).toBe(proof?.pointsEstimate);
    expect(steps.new?.run).toMatchObject({ requests: 2, pointsEstimate: 53, ms: expect.any(Number) });
  });

  it('the live demonstration is counted, and ends when the check has asked enough', async () => {
    const { tools, proofId } = await check(good());
    expect(await tools.store.takeShow(proofId, 15_000)).toBe(1);
    await expect(runStep(tools, ANNA, { proofId, which: 'control' })).resolves.toHaveProperty('controls');
    const asked = tools.jira.log.length;
    await expect(runStep(tools, ANNA, { proofId, which: 'control' })).rejects.toThrow('asked Jira enough');
    expect(tools.jira.log).toHaveLength(asked);
  });
});

describe('what stays behind', () => {
  it('no line of the log, and nothing in storage after the end, holds a person, a key or a title', async () => {
    const me = "const me = await ask(route`/rest/api/3/myself`); console.log(me.emailAddress, 'token-abc123');";
    const made = app(
      `${me} const page = await ask(${OLD}); return { total: page.total, who: me.emailAddress, rows: page.issues };`,
      `${me} const page = await ask(${NEW}); const { count } = await ask(${COUNT}); return { total: count, who: me.emailAddress, rows: page.issues };`,
    );
    const secrets = ['person@example.invalid', 'A Person', 'DEMO-1', 'Item 1', 'anna'];
    const tools = bench(engineFor(made));
    let during: string[] = [];
    const { verdict } = await prove(tools, { files: made.files, args: ['1'], before: (step) => void (step === 'finish' && (during = openedTexts(tools.kv.dump()))) });
    expect(verdict.result).toBe('SAME');
    // The positive control: before the end the answers are there, so this search can find them.
    expect(during.join('\n')).toContain('person@example.invalid');
    const left = openedTexts(tools.kv.dump()).filter((text) => !text.startsWith('scan:'));
    expect(left.length).toBeGreaterThan(8);
    expect(tools.lines.length).toBeGreaterThan(8);
    for (const secret of [...secrets, 'token-abc123']) expect([secret, ...left, JSON.stringify(tools.lines)].slice(1).filter((text) => text.includes(secret))).toEqual([]);
  });

  it('a timer of the maker asks Jira nothing after the read is over', async () => {
    const made = app(`setTimeout(() => ask(${OLD}), 300); ${GOOD_OLD}`, GOOD_NEW);
    const tools = bench(engineFor(made));
    const proofId = await start(tools, { files: made.files, args: ['1'] });
    const { run } = await runStep(tools, ANNA, { proofId, which: 'old' });
    const asked = tools.jira.log.length;
    await new Promise((done) => setTimeout(done, 700));
    expect([run.state, tools.jira.log.length]).toEqual(['ok', asked]);
  });
});
