import { generateKeyPairSync } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { CHECKER_URL, type Check, type Receipt } from '@bib/contracts';
import { useBoxFolder } from '@bib/sandbox';
import { engine as checker } from '../../web/tests/samples.ts';
import { makeResolver } from '../src/deliver/receipt-card.ts';
import type { ForReceipt } from '../src/proof/check.ts';
import { receiptWriter } from '../src/receipt.ts';
import { bench, prove, rust, sample } from './help/app.ts';

// Two copies of the app run the same code: the one that is shared and the one that is listed. Each signs with its own
// key. The key id travels inside the Forge variable RECEIPT_KEY, never in the code. These are test keys made here.

vi.setConfig({ testTimeout: 120_000 });

function testKey(name: string) {
  const { publicKey, privateKey } = generateKeyPairSync('ed25519');
  const secret = JSON.stringify({ name, pkcs8: privateKey.export({ type: 'pkcs8', format: 'der' }).toString('base64') });
  return { name, secret, publicHalf: publicKey.export({ format: 'jwk' }).x! };
}

const shared = testKey('bib1');
const listed = testKey('bib2');
const both = { bib1: shared.publicHalf, bib2: listed.publicHalf };
const call = checker();
const wordFor = (receipt: string, keys: Record<string, string>) => call<Check>('check', { receipt, keys, now: Date.now() }).word;
const keyIdOf = (receipt: string) => call<Receipt>('short_decode', receipt).keyName;

let ended: ForReceipt | undefined;
/** One finished check of the sample app, with the real engine and box. Both keys sign the same one. */
async function finished(): Promise<ForReceipt> {
  if (ended) return ended;
  const tools = { ...bench(rust), receipt: async (facts: ForReceipt) => ((ended = facts), 'r') };
  const { verdict } = await prove(tools, { files: sample, args: ['1'] });
  expect(verdict.result).toBe('SAME');
  return ended!;
}

afterEach(() => {
  delete process.env.RECEIPT_KEY;
});

describe('the key id in a receipt', () => {
  it('is the name inside RECEIPT_KEY, so each copy signs as itself and both receipts check out', async () => {
    const facts = await finished();
    const [one, two] = await Promise.all([shared, listed].map(({ secret }) => receiptWriter(rust, secret)!(facts)));
    expect([keyIdOf(one!), keyIdOf(two!)]).toEqual(['bib1', 'bib2']);
    expect([wordFor(one!, both), wordFor(two!, both)]).toEqual(['SAME ANSWER', 'SAME ANSWER']);
  });

  it('checks out only with the public half of its own key', async () => {
    const facts = await finished();
    const two = await receiptWriter(rust, listed.secret)!(facts);
    expect(wordFor(two, both)).toBe('SAME ANSWER');
    expect(wordFor(two, { bib1: shared.publicHalf })).toBe('NOT SIGNED BY US');
    expect(wordFor(two, { bib2: shared.publicHalf })).toBe('CHANGED AFTER SIGNING');
  });

  it('checks out on the Jira card for either key', async () => {
    const facts = await finished();
    const receipts = await Promise.all([shared, listed].map(({ secret }) => receiptWriter(rust, secret)!(facts)));
    const resolve = makeResolver(readFileSync(new URL('../assets/bib.wasm', import.meta.url)), both);
    const log = vi.spyOn(console, 'log').mockImplementation(() => {});
    try {
      const cards = resolve({ type: 'resolve', payload: { urls: receipts.map((receipt) => CHECKER_URL + receipt) } }).entities;
      expect(cards.map((card) => card.entity?.displayName.startsWith('SAME ANSWER'))).toEqual([true, true]);
      const onlyShared = makeResolver(readFileSync(new URL('../assets/bib.wasm', import.meta.url)), { bib1: shared.publicHalf });
      expect(onlyShared({ type: 'resolve', payload: { urls: [CHECKER_URL + receipts[1]] } }).entities[0]?.entity?.displayName).toBe('NOT SIGNED BY US');
    } finally {
      log.mockRestore();
    }
  });

  it('is read from the environment by the live app, the same code in both copies', async () => {
    const facts = await finished();
    // Forge starts the app in its own folder, where the built engine is. Here that folder is app/.
    const where = vi.spyOn(process, 'cwd').mockReturnValue(fileURLToPath(new URL('..', import.meta.url)));
    try {
      const { liveTools } = await import('../src/resolvers/live.ts');
      process.env.RECEIPT_KEY = listed.secret;
      expect(keyIdOf(await liveTools().receipt!(facts))).toBe('bib2');
      process.env.RECEIPT_KEY = shared.secret;
      expect(keyIdOf(await liveTools().receipt!(facts))).toBe('bib1');
      delete process.env.RECEIPT_KEY;
      expect(liveTools().receipt).toBeUndefined();
    } finally {
      where.mockRestore();
      useBoxFolder(undefined);
    }
  });
});
