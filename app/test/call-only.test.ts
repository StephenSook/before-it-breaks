import { generateKeyPairSync } from 'node:crypto';
import { describe, expect, it, vi } from 'vitest';
import type { CallFacts, Entry, Verdict } from '@bib/contracts';
import { catalogue } from '../../packages/catalogue/src/index.ts';
import { refusals, verdicts } from '../../tests/reference/golden-files.ts';
import { approveWork, proposeWork } from '../src/deliver/work-item.ts';
import { callVersions, NOT_RUN, oneCallOf } from '../src/proof/call-only.ts';
import { finishProof, startProof, tell, type ForReceipt } from '../src/proof/check.ts';
import { filesSha256 } from '../src/proof/hash.ts';
import { receiptWriter } from '../src/receipt.ts';
import { makeCalls } from '../src/resolvers/calls.ts';
import { desk, key } from './deliver-help.ts';
import { ANNA, bench, carryOn, prove, rust, sample, saveApp, type Bench, type Walked } from './help/app.ts';
import type { Pretend } from './help/jira.ts';
import { openedTexts } from './help/open.ts';
import { told } from './help/small.ts';

// The calls alone: our own small function makes the call the old way and the new way, and the same verdict reads both.

vi.setConfig({ testTimeout: 120_000 });

/** Code that the box can not run, because it needs a package that we do not have. The call in it is an ordinary one. */
const app = (line: string, more = '') => [
  { path: 'manifest.yml', text: `app:\n  id: a\n${more}permissions:\n  scopes:\n    - read:jira-work\n` },
  { path: 'src/a.js', text: `import api, { route } from '@forge/api';\nimport { format } from 'a-package-we-do-not-have';\n\nexport async function run(boardId, size, more) {\n  ${line}\n  const page = await res.json();\n  return format(page.total, page.issues.map((issue) => issue.key));\n}\n` },
];
const call = (address: string, as = 'asUser') => `const res = await api.${as}().requestJira(route\`${address}\`);`;
const BACKLOG = '/rest/agile/1.0/board/${boardId}/backlog';

interface Plan {
  files?: typeof sample;
  args?: unknown[];
  level?: 'cheap' | 'fallback';
  play410?: boolean;
  before?: Parameters<typeof carryOn>[2] extends infer Options ? (Options extends { before?: infer Before } ? Before : never) : never;
}

async function compare(tools: Bench, { files = app(call(`${BACKLOG}?fields=summary`)), args = ['1'], level = 'cheap', play410 = false, before }: Plan = {}): Promise<Walked> {
  const { scanId, callId } = await saveApp(tools, ANNA, files);
  const started = await startProof(tools, ANNA, { scanId, callId, args, level, app: 'a test', scope: 'call', play410 });
  if ('refused' in started) throw new Error(started.refused);
  return carryOn(tools, started.proofId, before ? { before } : {});
}
const on = (jira: Pretend = {}): Bench => bench(rust, jira);

describe('the three lines', () => {
  it('the calls agree, for code that we can not run', async () => {
    const files = app(call(`${BACKLOG}?fields=summary`));
    // The code itself can not be checked. This is who the calls-only check is for.
    const whole = await prove(on(), { files, args: ['1'] });
    expect(whole.verdict.result).toBe('NOT PROVEN');
    expect(whole.steps.old?.run.refusals.length).toBeGreaterThan(0);

    const done = await compare(on(), { files });
    expect(told(done)).toEqual(['SAME', 'same']);
    expect(done.verdict).toMatchObject({ scope: 'call', control: 'caught', say: 'The calls agree. Your code was not run.' });
    expect(done.verdict.cautions).toContain('call-only');
    expect([done.steps.old?.shown, done.steps.swap?.shown, done.steps.new?.shown, done.counted]).toEqual([4641, null, 4641, 4641]);
    // With only the address changed the total is gone, twice.
    expect(done.swap).toMatchObject({ result: 'DIFFERENT', say: 'The calls differ. Your code was not run.', firstDifference: { path: 'total' } });
  });

  it('the calls differ, when the new call gives a short page, and the exact way fills it', async () => {
    const short = { mode: 'short-page' as const, items: 200 };
    expect((await compare(on(short))).verdict).toMatchObject({ result: 'DIFFERENT', reason: 'different-twice', say: 'The calls differ. Your code was not run.' });
    expect((await compare(on(short), { level: 'fallback' })).verdict).toMatchObject({ result: 'SAME', say: 'The calls agree. Your code was not run.' });
  });

  it.each([
    ['the old call is gone', { mode: 'gone' }, 'old-call-gone', /^The calls are not proven\. This site answered 410 at .+ Your code was not run\.$/],
    ['this person may not read the list', { mode: 'forbidden' }, 'read-failed', /^The calls are not proven\. .+ Your code was not run\.$/],
    ['the list fits on one page', { items: 7 }, 'need-not-tested', /^The calls are not proven\. .+ Your code was not run\.$/],
    ['the list is empty', { items: 0 }, 'need-not-tested', /^The calls are not proven\. .+ Your code was not run\.$/],
    ['an item is missing from the new call', { mode: 'lost-item' }, 'our-count-disagrees', /^The calls are not proven\. .+ Your code was not run\.$/],
  ] as const)('the calls are not proven, when %s', async (_, jira, reason, line) => {
    const { verdict } = await compare(on(jira));
    expect([verdict.result, verdict.reason]).toEqual(['NOT PROVEN', reason]);
    expect(verdict.say).toMatch(line);
  });

  it('the exact way is held against our own count too, so a lost item is never called another answer', async () => {
    const { verdict, counted } = await compare(on({ mode: 'lost-item' }), { level: 'fallback' });
    expect([verdict.result, verdict.reason, counted]).toEqual(['NOT PROVEN', 'our-count-disagrees', 4640]);
  });

  it('a board that somebody is editing proves nothing here either', async () => {
    const tools = on();
    const done = await compare(tools, { before: (step) => void (step === 'old2' && tools.jira.set({ mode: 'moving', afterCalls: 0 })) });
    expect(told(done)).toEqual(['NOT PROVEN', 'data-moved']);
  });

  it('every sentence about the calls ends the same way, and no sentence of ours ever changes a result', () => {
    const at = { says: 'switched-off', at: '2027-01-30T00:00:01.000Z' } as const;
    let calls = 0;
    for (const { pins, needs, runs, walk } of verdicts) {
      const verdict: Verdict = rust.verdict(pins, needs, runs, walk ?? undefined);
      for (const scope of ['code', 'call'] as const) for (const origin of ['live', 'simulated'] as const) for (const oldCall of [at, { says: 'answers' }, { says: 'unknown' }, { says: 'no-longer-answers', at: at.at }] as const) {
        const before = { ...verdict, scope };
        const after = tell(before, { oldCall, origin });
        expect({ ...after, say: '' }).toEqual({ ...before, say: '' });
        expect(after.say.endsWith(NOT_RUN)).toBe(scope === 'call');
        // Only a check that ended because a call failed may speak about the old call.
        if (origin === 'live' && !['old-call-gone', 'read-failed'].includes(verdict.reason) && scope === 'code') expect(after.say).toBe(verdict.say);
        expect(after.say.startsWith('Simulated. No live request.')).toBe(origin === 'simulated');
        calls += Number(scope === 'call');
      }
    }
    expect(calls).toBeGreaterThan(500);
  });
});

describe('the hidden item', () => {
  it('must be noticed here too: without that test nothing is proven', async () => {
    const tools = on();
    const { scanId, callId } = await saveApp(tools, ANNA, app(call(BACKLOG)));
    const started = await startProof(tools, ANNA, { scanId, callId, args: ['1'], level: 'cheap', app: '', scope: 'call' });
    if ('refused' in started) throw new Error('refused');
    const done = await carryOn(tools, started.proofId);
    expect(done.steps.new?.controls?.map(({ run, shown }) => [run.hid?.what, shown])).toEqual([['item', 4641], ['count', 4640]]);
    expect(told(done)).toEqual(['SAME', 'same']);

    // The same check with the test taken out of the record.
    const blind = { ...tools, engine: { ...rust, verdict: (...[pins, needs, runs, walk]: Parameters<typeof rust.verdict>) => rust.verdict(pins, needs, runs.filter(({ which }) => which !== 'control'), walk) } };
    expect(told(await compare(blind as Bench))).toEqual(['NOT PROVEN', 'control-not-caught']);
  });

  it('is caught by the exact way through the items, because it has no count call', async () => {
    const done = await compare(on(), { level: 'fallback' });
    expect(done.steps.new?.controls?.map(({ run, shown }) => [run.hid?.what, shown])).toEqual([['item', 4640]]);
    expect(done.verdict).toMatchObject({ result: 'SAME', control: 'caught', cautions: ['call-only'] });
    expect(done.steps.new?.run.usedCount).toBe(false);
  });
});

describe('what is written down', () => {
  it('holds hashes of our own function and not one of the maker\'s code', async () => {
    const files = app(call(`${BACKLOG}?fields=summary`));
    const { id } = rust.scan(files).calls[0]!;
    const repair = rust.repair(files, id, 'cheap');
    if (repair.kind !== 'patched') throw new Error('This code has a repair.');
    const theirs = [files, rust.toJs(files), repair.files, rust.toJs(repair.files), rust.swapOnly(files, id), rust.toJs(rust.swapOnly(files, id)), ...files.map((one) => [one])].map(filesSha256);
    theirs.push(repair.patchSha256);

    const given: ForReceipt[] = [];
    const signing = (tools: Bench): Bench => ({ ...tools, receipt: async (ended) => `receipt ${given.push(ended)}` });
    const ours = await compare(signing(on()), { files });
    const text = JSON.stringify([given[0], ours.steps, ours.ended]);
    expect(given[0]?.pins.scope).toBe('call');
    for (const hash of theirs) expect(text).not.toContain(hash);
    // A check of the code itself does hold them, so this search can find them.
    const whole = await prove(signing(on()), { files: sample, args: ['1'] });
    expect(JSON.stringify([given[1], whole.steps])).toContain(filesSha256(sample));
  });

  it('is the exact function that the box ran, and another board is another function', () => {
    const { facts, known } = factsOf(app(call(BACKLOG)));
    const one = oneCallOf(facts, known);
    const [first, second] = [callVersions(one, known, ['1'], 'cheap'), callVersions(one, known, ['2'], 'cheap')];
    const all = [first, second].flatMap(({ old, swap, new: fresh }) => [old, swap, fresh]).map(filesSha256);
    expect(new Set(all).size).toBe(6);
    expect(new Set([first.repair.patchSha256, first.swapPatchSha256, second.repair.patchSha256, second.swapPatchSha256]).size).toBe(4);
    expect(first.source).toEqual(first.old);
    for (const files of [first.old, first.swap, first.new]) expect(files[0]?.text).not.toContain('a-package-we-do-not-have');
  });

  it('takes a name from the maker\'s code only as a word, never as code', async () => {
    const { facts, known } = factsOf(app(call(`${BACKLOG}?fields=summary`)));
    const nasty = ['summary"}; throw new Error("x"); ({"a":"', '`${process.exit()}`', ' ', "'); import('node:fs'); ('"];
    const one = oneCallOf({ ...facts, params: { ...facts.params, fields: { kind: 'fixed', names: nasty } } }, known);
    const { old } = callVersions(one, known, ['1'], 'cheap');
    const plan = /const CALL = (\{[\s\S]*?\n\});\n/.exec(old[0]?.text ?? '')?.[1] ?? '';
    expect((JSON.parse(plan) as { params: { fields: string } }).params.fields).toBe(nasty.join(','));
    const plain = callVersions(oneCallOf({ ...facts, params: { ...facts.params, fields: { kind: 'fixed', names: ['x'] } } }, known), known, ['1'], 'cheap').old[0]?.text ?? '';
    const around = (text: string) => text.replace(/const CALL = \{[\s\S]*?\n\};\n/, '');
    expect(around(old[0]?.text ?? '')).toBe(around(plain));
  });
});

function factsOf(files: typeof sample): { facts: CallFacts; known: Entry } {
  const facts = rust.scan(files).calls[0] as CallFacts;
  return { facts, known: catalogue.entries.find(({ id }) => id === facts.call.entryId) as Entry };
}

describe('when it is not offered', () => {
  const CONNECT = '  connect:\n    key: a\n    remote: server\nconnectModules:\n  jira:webPanels:\n    - key: p\n      url: /p\n';
  const said = (files: typeof sample, args: unknown[] = ['1']): Promise<string> => compare(on({ items: 60 }), { files, args }).then(({ verdict }) => verdict.say, (error: Error) => `${error.name}: ${error.message}`);

  it('never for an app that signs in the Connect way, also when the call itself goes through requestJira', async () => {
    const files = app(call(BACKLOG), CONNECT);
    expect(rust.repair(files, rust.scan(files).calls[0]!.id, 'cheap')).toMatchObject({ kind: 'refused', code: 'X11' });
    const no = 'Plain: This app signs in the Connect way, and the new call may refuse it there. So we can not compare the calls.';
    expect(await said(files)).toBe(no);
    expect(await said(refusals.find(({ id }) => id === 'X11')!.files)).toBe(no);
    // Another refusal comes first for this one. The Connect way still ends it.
    const jump = app(call(`${BACKLOG}?startAt=10`), CONNECT);
    expect(rust.repair(jump, rust.scan(jump).calls[0]!.id, 'cheap')).toMatchObject({ kind: 'refused', code: 'X2' });
    expect(await said(jump)).toBe(no);
    // The same code in an app without the Connect parts is compared.
    expect(await said(app(call(BACKLOG)))).toBe('The calls agree. Your code was not run.');
  });

  it.each([
    ['it starts in the middle', `${BACKLOG}?startAt=10`, 'starts in the middle of the list'],
    ['the start comes from outside', `${BACKLOG}?startAt=\${more}`, 'starts in the middle of the list'],
    ['the page size comes from outside', `${BACKLOG}?maxResults=\${size}`, 'gets its page size while it runs'],
    ['the fields come from outside', `${BACKLOG}?fields=\${more}`, 'picks its fields while it runs'],
    ['the search has no filter', '/rest/api/3/search?maxResults=10', 'This search has no filter'],
  ])('not when %s, because we would have to guess', async (_, address, why) => {
    expect(await said(app(call(address)))).toContain(why);
  });

  it('not for a POST, a call outside the two families, or a call with no new address', () => {
    const { facts, known } = factsOf(app(call(BACKLOG)));
    expect(() => oneCallOf({ ...facts, call: { ...facts.call, method: 'POST' } }, known)).toThrow('sends a POST');
    expect(() => oneCallOf(facts, { ...known, family: 'workflow-search' })).toThrow('do not know how');
    const bare = { ...known };
    delete bare.replacement;
    expect(() => oneCallOf(facts, bare)).toThrow('do not know how');
    expect(oneCallOf(facts, known).entry.params).toEqual([{ name: 'boardId', kind: 'board' }]);
  });

  it('asks Jira nothing and keeps nothing when it says no', async () => {
    const tools = on();
    const { scanId, callId } = await saveApp(tools, ANNA, app(call(BACKLOG), CONNECT));
    const before = tools.kv.keys();
    await expect(startProof(tools, ANNA, { scanId, callId, args: ['1'], level: 'cheap', app: '', scope: 'call' })).rejects.toThrow('Connect');
    expect([tools.jira.log, tools.kv.keys()]).toEqual([[], before]);
  });

  it.each([[['../../myself']], [['1?jql=x']], [[{}]], [[]], [['']], [['a'.repeat(51)]]])('takes only a plain id: %j', async (args) => {
    expect(await said(app(call(BACKLOG)), args)).toMatch(/^Plain: Give us the number of the board/);
  });
});

describe('code that asks as the app', () => {
  it('always carries the line that says who was asked', async () => {
    const asApp = await compare(on(), { files: app(call(BACKLOG, 'asApp')) });
    expect(asApp.verdict).toMatchObject({ result: 'SAME', cautions: ['asked-as-you-not-as-the-app', 'count-is-approximate', 'call-only'] });
    expect(asApp.steps.old?.run.codeAskedAs).toBe('app');
    const asUser = await compare(on(), { files: app(call(BACKLOG)) });
    expect(asUser.verdict.cautions).toEqual(['count-is-approximate', 'call-only']);
  });

  it('counts as that when we can not tell', () => {
    const { facts, known } = factsOf(app(call(BACKLOG)));
    const textOf = (as: CallFacts['as']) => callVersions(oneCallOf({ ...facts, as }, known), known, ['1'], 'cheap').old[0]?.text ?? '';
    expect([textOf('unknown').includes('"asApp"'), textOf('app').includes('"asApp"'), textOf('user').includes('"asApp"')]).toEqual([true, true, false]);
  });
});

describe('other forms of the call', () => {
  const loop = (path: string, cap = '') =>
    `let startAt = 0; const keys = []; let page; do { const res = await api.asUser().requestJira(route\`${path}?maxResults=50&startAt=\${startAt}\`); page = await res.json(); keys.push(...page.issues); startAt += page.issues.length; } while (startAt < page.total${cap});`;
  const looped = (body: string) => [{ path: 'src/a.js', text: `import api, { route } from '@forge/api';\nimport { format } from 'a-package-we-do-not-have';\nexport async function run(id, jql) {\n  ${body}\n  return format(keys);\n}\n` }];

  it('a loop is compared to its end', async () => {
    const files = looped(loop('/rest/agile/1.0/sprint/${id}/issue'));
    expect(rust.scan(files).calls[0]?.loop.kind).toBe('do');
    const done = await compare(on({ dataset: 'sprint-231' }), { files, args: ['5'] });
    expect(done.verdict).toMatchObject({ result: 'SAME', say: 'The calls agree. Your code was not run.' });
    expect(done.steps.old?.run).toMatchObject({ requests: 5, items: 231 });
    expect(done.steps.old?.run.covers).toContain('two-pages');
    // Only the address changed: it stops after the first page, without a word.
    expect([done.steps.swap?.run.items, done.swap.result]).toEqual([50, 'DIFFERENT']);
    const full = await compare(on({ dataset: 'sprint-231', items: 200 }), { files, args: ['5'], level: 'fallback' });
    expect(full.verdict.result).toBe('SAME');
  });

  it('a query is typed by the person, and is the same question for our own count', async () => {
    const files = app(call('/rest/agile/1.0/board/${boardId}/issue?jql=${more}&fields=summary'));
    const missing = await compare(on(), { files, args: ['1'] }).catch((error: Error) => error.message);
    expect(missing).toBe('Type the query that your code sends. We can not see it in your code.');
    const done = await compare(on(), { files, args: ['1', 'status = Done ORDER BY rank'] });
    expect(done.verdict.result).toBe('SAME');
    expect(new Set(Object.values(done.steps).flatMap(({ run }) => run.targetsSha256)).size).toBe(1);
    expect(done.counted).toBe(4641);
  });

  it('a search without named fields asks the new call for the same ones', async () => {
    const files = app(call('/rest/api/3/search?jql=${more}'));
    const done = await compare(on({ dataset: 'search-mixed' }), { files, args: ['project = DEMO'] });
    expect(done.verdict.result).toBe('SAME');
    expect(done.steps.swap?.run.state).toBe('ok');
    expect(done.swap).toMatchObject({ result: 'DIFFERENT' });
  });

  it('a page size of nothing is sent as it is, and what comes back decides', async () => {
    // On live Jira the new board call does not know a page of nothing and sends 50 items.
    const tools = on();
    tools.jira.before = ({ path }) => (path.startsWith('/rest/software/1.0/board/1/backlog?') && path.includes('maxResults=0') ? tools.jira.ask({ method: 'GET', path: path.replace('maxResults=0', 'maxResults=50') }) as never : undefined);
    const done = await compare(tools, { files: app(call(`${BACKLOG}?maxResults=0`)) });
    expect([done.steps.old?.run.items, done.steps.new?.run.items, done.verdict.result]).toEqual([0, 50, 'DIFFERENT']);
  });
});

describe('through the page calls', () => {
  it('makes a work item from a signed call-only check and keeps its limits', async () => {
    const { env, tools, input, owner, posts } = await desk(app(call(`${BACKLOG}?fields=summary`)));
    const pkcs8 = generateKeyPairSync('ed25519').privateKey.export({ type: 'pkcs8', format: 'der' }).toString('base64');
    tools.receipt = receiptWriter(rust, JSON.stringify({ name: 'local', pkcs8 }))!;
    const check = async (scope: 'code' | 'call') => {
      const started = await startProof(tools, ANNA, { ...input, scope, args: ['1'], level: 'cheap', app: 'Backlog' });
      if ('refused' in started) throw new Error(started.refused);
      return carryOn(tools, started.proofId);
    };
    const whole = await check('code');
    expect(whole.verdict.result).toBe('NOT PROVEN');
    expect(whole.steps.old?.run.refusals).toContainEqual(expect.objectContaining({ reason: 'missing-part' }));
    const { proofId, ended } = await check('call');
    expect(ended).toMatchObject({ receipt: expect.any(String), verdict: { scope: 'call', result: 'SAME' } });
    const { preview, proposalId } = await proposeWork(env, { ...input, proofId });
    expect(preview).toContain(ended.receipt!);
    expect(preview).toContain('The new call gives the same answer on this Jira.');
    expect(preview).toContain('Only the call was checked. Your code was not run.');

    const proof = (await tools.store.openProof(owner, proofId))!;
    for (const pin of ['sourceSha256', 'patchSha256', 'oldExecutedSha256', 'newExecutedSha256']) {
      vi.spyOn(tools.store, 'openProof').mockResolvedValueOnce({ ...proof, pins: { ...proof.pins, [pin]: 'changed' } });
      await expect(proposeWork(env, { ...input, proofId })).rejects.toThrow('This check changed.');
    }
    expect(posts).toHaveLength(0);
    expect(await approveWork(env, { proposalId })).toMatchObject({ key });
    expect(posts).toHaveLength(1);
  });

  it('picks a board for our own function, checks it, and gives back the last result later', async () => {
    const tools: Bench = { ...on({ boards: [{ id: 1, name: 'Board one', items: 4641 }, { id: 2, name: 'Board two', items: 7 }] }) };
    tools.receipt = async () => 'a receipt';
    const person = () => ANNA;
    // The whole code needs three inputs that nobody can pick.
    const calls = makeCalls({ tools: () => tools, sample: () => app(call(BACKLOG)) });
    const { scanId, report } = await calls.startScan(person, { source: { kind: 'sample' } });
    const callId = report.calls[0]!.id;
    await expect(calls.bestInput(person, { scanId, callId })).rejects.toThrow('only you know');
    expect(await calls.bestInput(person, { scanId, callId, scope: 'call' })).toMatchObject({ args: ['1'], items: 4641 });
    await expect(calls.startProof(person, { scanId, callId, args: ['1'], level: 'cheap', app: '', scope: 'all' })).rejects.toThrow('do not understand');

    const begin = async () => ((await calls.startProof(person, { scanId, callId, args: ['1'], level: 'cheap', app: '', scope: 'call' })) as { proofId: string }).proofId;
    const first = await carryOn(tools, await begin());
    expect(first.ended).toMatchObject({ receipt: 'a receipt', verdict: { scope: 'call', result: 'SAME' } });
    tools.jira.before = ({ path }) => (path.startsWith('/rest/agile/1.0/board/1/backlog') ? { status: 410, headers: {}, body: '{}' } : undefined);
    const proofId = await begin();
    await carryOn(tools, proofId);
    expect((await finishProof(tools, ANNA, { proofId })).before).toMatchObject({ receipt: 'a receipt', result: 'SAME' });
    // A check of the code never shows a result of the calls.
    expect((await prove(tools, { files: app(call(BACKLOG)), args: ['1'] })).ended.before).toBeUndefined();
    expect(openedTexts(tools.kv.dump()).filter((text) => text.startsWith('own:') && text.includes('a receipt'))).toHaveLength(1);
  });

  it('plays the day of the switch-off for the calls too', async () => {
    const tools = on();
    const done = await compare(tools, { args: [], play410: true });
    expect(tools.jira.log).toEqual([]);
    expect(done.verdict.say).toMatch(/^Simulated\. No live request\. The calls are not proven\. .+ Your code was not run\.$/);
  });
});
