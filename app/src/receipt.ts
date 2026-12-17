import { createPrivateKey, sign } from 'node:crypto';
import type { Receipt } from '@bib/contracts';
import type { ForReceipt } from './proof/check.ts';

// Writes and signs the receipt of a finished check. The engine owns the bytes. Only this file touches the key.

export interface ReceiptEngine {
  signText(receipt: Receipt): string;
  receiptText(receipt: Receipt): string;
}

/** The first bytes of a hash, which is salted by now. A read that gave no answer has no hash and becomes zeros, which the checker never takes for an answer. */
const firstBytes = (hash: string | undefined, bytes: number): string => (hash ?? '').slice(0, bytes * 2).padEnd(bytes * 2, '0');

/** One line of at most 24 characters, whatever the maker typed. An emoji counts as one and is never cut in half. */
const shortName = (name: string): string => [...name.replace(/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]+/gu, ' ').trim()].slice(0, 24).join('');

/** No Jira answer, site or account is included. The optional pull request names a public repository. */
export function factsOf(ended: ForReceipt, keyName: string): Receipt {
  const { pins, verdict, reads, shown } = ended;
  return {
    v: 1,
    ...(ended.pullRequest && { pullRequest: ended.pullRequest }),
    keyName,
    scope: verdict.scope,
    control: verdict.control,
    result: verdict.result,
    reason: verdict.reason,
    cautions: verdict.cautions,
    app: shortName(ended.app),
    sourceSha256: pins.sourceSha256,
    patchSha256: pins.patchSha256,
    inputsSha256: ended.inputsSha256,
    siteHash: ended.siteHash,
    accountHash: ended.accountHash,
    old: firstBytes(reads.old?.answerSha256, 12),
    new: firstBytes(reads.new?.answerSha256, 12),
    old2: firstBytes(reads.old2?.answerSha256, 12),
    // Our own count belongs beside the number that the code gives. Without that number there is nothing to hold it against.
    shown: { old: shown.old, new: shown.new, counted: shown.old === null ? null : shown.counted },
    executed: { old: firstBytes(pins.oldExecutedSha256, 8), new: firstBytes(pins.newExecutedSha256, 8) },
    madeAt: ended.madeAt,
    callEnds: ended.callEnds,
    signature: '',
  };
}

/**
 * `secret` is the value of the encrypted variable RECEIPT_KEY: `{"name": "dev1", "pkcs8": "<base64>"}`. It is read again
 * for each receipt, so no copy of the key stays in our own variables. Without it a check ends without a receipt.
 * `name` is the key id that the receipt carries. Each copy of the app has its own key in its own variable, so every copy
 * runs this same code. The public half of each key is listed under its id in web/keys.json.
 */
export function receiptWriter(engine: ReceiptEngine, secret: string | undefined): ((ended: ForReceipt) => Promise<string>) | undefined {
  if (!secret) return undefined;
  return async (ended) => {
    const { name, pkcs8 } = JSON.parse(secret) as { name: string; pkcs8: string };
    const facts = factsOf(ended, name);
    const key = createPrivateKey({ key: Buffer.from(pkcs8, 'base64'), format: 'der', type: 'pkcs8' });
    const signature = sign(null, Buffer.from(engine.signText(facts), 'base64url'), key).toString('base64url');
    return engine.receiptText({ ...facts, signature });
  };
}
