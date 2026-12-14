import { generateKeyPairSync } from 'node:crypto';
import { describe, expect, it, vi } from 'vitest';
import type { Check } from '@bib/contracts';
import { engine as checker } from '../../web/tests/samples.ts';
import type { ForReceipt } from '../src/proof/check.ts';
import { factsOf, receiptWriter } from '../src/receipt.ts';
import { ANNA, bench, prove, rust, sample } from './help/app.ts';
import { openedTexts } from './help/open.ts';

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

describe('the receipt of a check', () => {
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
