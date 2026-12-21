import { generateKeyPairSync } from 'node:crypto';
import { describe, expect, it, vi } from 'vitest';
import type { Check } from '@bib/contracts';
import { engine as checker } from '../../web/tests/samples.ts';
import type { ForReceipt } from '../src/proof/check.ts';
import { factsOf, receiptWriter } from '../src/receipt.ts';
import { callVersions, oneCallOf } from '../src/proof/call-only.ts';
import { argsSha256, filesSha256, hashParts, sha256 } from '../src/proof/hash.ts';
import { finishProof, startProof } from '../src/proof/check.ts';
import { historyOf } from '../src/deliver/history.ts';
import { ANNA, bench, carryOn, engineFor, prove, rust, sample, saveApp, start } from './help/app.ts';
import { openedTexts } from './help/open.ts';
import { app, COUNT, good, GOOD_NEW, GOOD_OLD, NEW, OLD, type Change } from './help/small.ts';

// The real engine, the real box and the real checker. Only Jira and storage are pretend.

vi.setConfig({ testTimeout: 120_000 });

const { publicKey, privateKey } = generateKeyPairSync('ed25519');
const secret = JSON.stringify({ name: 'test-1', pkcs8: privateKey.export({ type: 'pkcs8', format: 'der' }).toString('base64') });
const keys = { 'test-1': publicKey.export({ format: 'jwk' }).x! };
const check = (receipt: string): Check & { message?: string } => checker()('check', { receipt, keys, now: Date.now() });

/** A finished check with its receipt, and everything that the receipt was made from. */
async function checked(jira = {}) {
  const write = receiptWriter(rust, secret)!;
  let ended: ForReceipt | undefined;
  const tools = { ...bench(rust, jira), receipt: (facts: ForReceipt) => write((ended = facts)) };
  const done = await prove(tools, { files: sample, args: ['1'] });
  const kept = await tools.store.openEnd(done.proofId);
  return { ...done, tools, ended: ended!, receipt: kept?.receipt ?? '' };
}

/** A check of a small app, and what its receipt says. */
async function smallOne(old: string, fresh: string, more: Change = {}) {
  let ended: ForReceipt | undefined;
  const made = app(old, fresh, more);
  const tools = { ...bench(engineFor(made)), receipt: async (facts: ForReceipt) => ((ended = facts), 'r') };
  const done = await prove(tools, { files: made.files, args: ['1'] });
  return { ...done, tools, facts: factsOf(ended!, 'test-1') };
}
/** What somebody who reads a receipt can work out alone for an answer that they guess. */
const guess = (value: string): string => {
  const exact = rust.canonical(JSON.stringify(['s', value]));
  if (!exact.ok) throw new Error(exact.why);
  return sha256(exact.text);
};

describe('what a stranger can learn from a receipt', () => {
  const name = [`const page = await ask(${OLD}); return page.issues[6].fields.summary;`, `const page = await ask(${NEW}); await ask(${COUNT}); return page.issues[6].fields.summary;`] as const;

  it('is not a short answer, also when they try every likely one', async () => {
    const { facts, steps } = await smallOne(...name, { holdsTotal: false });
    const names = Array.from({ length: 500 }, (_, n) => `Item ${n}`);
    // The right one is among them: it is the answer that our own record has.
    const right = names.find((one) => guess(one) === steps.old?.run.answerSha256);
    expect(right).toMatch(/^Item \d+$/);
    expect(names.filter((one) => [facts.old, facts.new, facts.old2].some((hash) => guess(one).startsWith(hash)))).toEqual([]);
    expect(facts.old).toMatch(/^[0-9a-f]{24}$/);
  });

  it('is only whether the answers were the same', async () => {
    const same = await smallOne(GOOD_OLD, GOOD_NEW);
    expect([same.verdict.result, new Set([same.facts.old, same.facts.new, same.facts.old2]).size]).toEqual(['SAME', 1]);
    const other = await smallOne(GOOD_OLD, GOOD_NEW.replace('total: count', 'total: count - 1'));
    expect([other.verdict.result, other.facts.old === other.facts.old2, other.facts.old === other.facts.new]).toEqual(['DIFFERENT', true, false]);
    // The same answer in two checks does not look the same either.
    expect(other.steps.old?.run.answerSha256).toBe(same.steps.old?.run.answerSha256);
    expect(other.facts.old).not.toBe(same.facts.old);
    // Without an answer there are zeros, as before.
    const made = good();
    let ended: ForReceipt | undefined;
    const tools = { ...bench(engineFor(made)), receipt: async (facts: ForReceipt) => ((ended = facts), 'r') };
    await finishProof(tools, ANNA, { proofId: await start(tools, { files: made.files, args: ['1'] }) });
    expect(factsOf(ended!, 'test-1')).toMatchObject({ old: '0'.repeat(24), new: '0'.repeat(24), old2: '0'.repeat(24) });
  });

  it('is not which board or query was asked', async () => {
    const { facts, steps } = await smallOne(GOOD_OLD, GOOD_NEW);
    expect(facts.inputsSha256).toMatch(/^[0-9a-f]{64}$/);
    expect(facts.inputsSha256).not.toBe(hashParts(['inputs', argsSha256(['1']), steps.old!.run.targetsSha256[0]!]));
  });

  it('is not the board of a check of the calls alone, where our own function names it', async () => {
    let ended: ForReceipt | undefined;
    const tools = { ...bench(rust), receipt: async (facts: ForReceipt) => ((ended = facts), 'r') };
    const { scanId, callId } = await saveApp(tools, ANNA, sample);
    const started = await startProof(tools, ANNA, { scanId, callId, args: ['1'], level: 'cheap', app: '', scope: 'call' });
    if ('refused' in started) throw new Error('refused');
    const { verdict } = await carryOn(tools, started.proofId);
    expect([verdict.result, verdict.scope]).toEqual(['SAME', 'call']);
    const call = rust.scan(sample).calls[0]!;
    const known = tools.catalogue.entries.find(({ id }) => id === call.call.entryId)!;
    const { old, new: fresh, source, repair } = callVersions(oneCallOf(call, known), known, ['1'], 'cheap');
    const facts = JSON.stringify(factsOf(ended!, 'test-1'));
    expect(ended?.pins.holdsTotal).toBe(true);
    for (const hash of [filesSha256(source), repair.patchSha256, filesSha256(old), filesSha256(fresh)]) expect(facts).not.toContain(hash.slice(0, 16));
  });

  it('is not a number that the code just gives back', async () => {
    const pay = (call: string) => `const page = await ask(${call}); return { pay: 73500, keys: page.issues.map((issue) => issue.key) };`;
    const list = await smallOne(`const page = await ask(${OLD}); return page.issues;`, `const page = await ask(${NEW}); return page.issues;`, { holdsTotal: false, mustCatch: { cheap: ['item'] } });
    const none = { old: null, new: null, counted: null };
    expect([list.verdict.result, list.steps.old?.shown, list.facts.shown]).toEqual(['SAME', 50, none]);
    const bare = await smallOne(`await ask(${OLD}); return 73500;`, `await ask(${NEW}); await ask(${COUNT}); return 73500;`);
    expect([bare.steps.old?.shown, bare.facts.shown]).toEqual([73_500, none]);
    const inside = await smallOne(pay(OLD), pay(NEW), { holdsTotal: false, mustCatch: { cheap: ['item'] } });
    expect([inside.verdict.result, inside.facts.shown]).toEqual(['SAME', none]);
    // The total that we count ourselves does travel.
    expect((await smallOne(GOOD_OLD, GOOD_NEW)).facts.shown).toEqual({ old: 4641, new: 4641, counted: 4641 });
  });
});

describe('the receipt of a check', () => {
  it.each(['swap', 'new'] as const)('judges the A1 reads separately when both %s reads fail', async (failed) => {
    const files = [{ path: 'src/a.js', text: `import api, { route } from '@forge/api';
export async function backlog(boardId) {
  const response = await api.asUser().requestJira(${OLD});
  const page = await response.json();
  return page.issues.map(issue => issue.key);
}` }];
    const tools = { ...bench(rust), receipt: receiptWriter(rust, secret)! };
    const done = await prove(tools, {
      files, args: ['1'],
      before(step) {
        tools.jira.before = step === failed || step === `${failed}2` ? () => ({ status: 503, headers: {}, body: '{}' }) : undefined;
      },
    });
    expect(done.steps.swap?.run.executedSha256).toBe(done.steps.new?.run.executedSha256);
    for (const step of [failed, `${failed}2`] as const) expect(done.steps[step]?.run.failures).toMatchObject([{ status: 503 }]);
    const same = { result: 'SAME', reason: 'same' };
    const unproven = { result: 'NOT PROVEN', reason: 'read-failed' };
    expect(done.verdict).toMatchObject(failed === 'swap' ? same : unproven);
    expect(check(done.ended.receipt!).word).toBe(failed === 'swap' ? 'SAME ANSWER' : 'NOT PROVEN');
    expect(done.swap).toMatchObject(failed === 'swap' ? unproven : same);
  });

  it('signs the pull request and head, and still checks a receipt without them', async () => {
    const { receipt, ended } = await checked();
    expect(check(receipt)).toMatchObject({ word: 'SAME ANSWER' });
    expect(check(receipt).pullRequest).toBeUndefined();
    const pullRequest = { url: 'https://github.com/org/app/pull/42', headSha: 'a'.repeat(40) };
    const signed = await receiptWriter(rust, secret)!({ ...ended, pullRequest });
    expect(check(signed)).toMatchObject({ word: 'SAME ANSWER', pullRequest });
    const changed = Buffer.from(signed, 'base64url');
    changed[changed.length - 65] = 0;
    expect(check(changed.toString('base64url')).word).toBe('CHANGED AFTER SIGNING');
  });

  it('says SAME ANSWER with the numbers that were on the screen, and is saved with the result', async () => {
    const { receipt, verdict, tools } = await checked();
    expect(verdict.result).toBe('SAME');
    expect(check(receipt)).toMatchObject({ word: 'SAME ANSWER', shown: { old: 4641, new: 4641, counted: 4641 }, scope: verdict.scope, cautions: verdict.cautions });
    expect(tools.lines.filter(({ step }) => step === 'receipt')).toEqual([]);
  });

  it('breaks when one letter of it changes', async () => {
    const { receipt } = await checked();
    const at = Math.floor(receipt.length / 2);
    const other = receipt.slice(0, at) + (receipt[at] === 'A' ? 'B' : 'A') + receipt.slice(at + 1);
    expect(check(other).word).toBe('CHANGED AFTER SIGNING');
  });

  it('holds no site, no person and no key', async () => {
    const { receipt, ended, tools } = await checked();
    const { pkcs8 } = JSON.parse(secret) as { pkcs8: string };
    const everything = [Buffer.from(receipt, 'base64url').toString('latin1'), JSON.stringify(factsOf(ended, 'test-1')), JSON.stringify(tools.lines), ...openedTexts(tools.kv.dump())].join('\n');
    for (const word of [ANNA.account, ANNA.site, pkcs8, pkcs8.slice(-40)]) expect(everything).not.toContain(word);
    expect(everything).toContain(ended.siteHash);
  });

  it('signs and reports no count of ours when our own count did not finish', async () => {
    const write = receiptWriter(rust, secret)!;
    const tools = { ...bench(rust), receipt: (facts: ForReceipt) => write(facts) };
    // Jira refuses only the pages of our own count: the three versions read fine, our count stops on page one.
    const done = await prove(tools, { files: sample, args: ['1'], before: (now) => tools.jira.set(now === 'walk' ? 'forbidden' : 'normal') });
    const kept = await tools.store.openEnd(done.proofId);
    expect(done.verdict.result).toBe('NOT PROVEN');
    expect(check(kept!.receipt!).shown?.counted ?? null).toBeNull();
    const told = await historyOf({ kv: tools.kv, tools, person: ANNA }, done.proofId);
    expect(told?.running).toBe(false);
    if (told && !told.running) {
      expect(told.summary.counts.counted).toBeNull();
      expect(told.summary.notes).not.toContain('Counted one by one');
    }
  });

  it('shows no count of ours beside an answer that has no number', async () => {
    const { ended } = await checked();
    expect(factsOf({ ...ended, shown: { old: null, new: null, counted: 12 } }, 'test-1').shown).toEqual({ old: null, new: null, counted: null });
  });

  it('is never SAME when a read is missing', async () => {
    const { ended } = await checked();
    const reads = { ...ended.reads };
    delete reads.old2;
    const receipt = await receiptWriter(rust, secret)!({ ...ended, reads });
    expect(check(receipt)).toMatchObject({ word: 'NOT PROVEN', message: 'this receipt does not add up' });
  });

  it.each([
    ['two lines', 'one\ntwo', 'one two'],
    ['hidden direction letters', 'left\u202e\u2066right\u2028one\u2029two', 'left right one two'],
    ['many emoji', '\u{1f600}'.repeat(30), '\u{1f600}'.repeat(24)],
    ['a long name', 'x'.repeat(80), 'x'.repeat(24)],
  ])('takes a name with %s', async (_kind, app, short) => {
    const { ended } = await checked();
    expect(factsOf({ ...ended, app }, 'test-1').app).toBe(short);
    expect(check(await receiptWriter(rust, secret)!({ ...ended, app })).word).toBe('SAME ANSWER');
  });

  it('leaves the result alone when there is no key or a broken one', async () => {
    expect(receiptWriter(rust, undefined)).toBeUndefined();
    expect(receiptWriter(rust, '')).toBeUndefined();
    const tools = { ...bench(rust), receipt: receiptWriter(rust, '{"name":"x","pkcs8":"AAAA"}')! };
    const { verdict, proofId } = await prove(tools, { files: sample, args: ['1'] });
    expect(verdict.result).toBe('SAME');
    expect((await tools.store.openEnd(proofId))?.receipt).toBeUndefined();
    expect(tools.lines.find(({ step }) => step === 'receipt')).toMatchObject({ failed: true });
  });
});
