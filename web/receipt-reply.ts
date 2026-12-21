import { CHECKER_URL, MAX_RECEIPT_LENGTH } from '../packages/contracts/src/index.ts';
import { approximate, type checker, longDay, readReceipt } from './verify.ts';

/** The global id of our receipt link on a work item. */
export const RECEIPT_GLOBAL_ID = 'before-it-breaks:receipt';
export const NO_RECEIPT = 'This work item has no signed Before It Breaks receipt. Open Before It Breaks on it and run the check.';

/**
 * The signed result on a work item's receipt link, in plain lines. The receipt agent and the Rovo agent both answer
 * with these words. A link that is not ours, not signed by one of our keys, or unreadable reads as no receipt.
 */
export function receiptReply(check: ReturnType<typeof checker>, links: unknown): string {
  const link = (Array.isArray(links) ? links : [links]).find(row => row?.globalId === RECEIPT_GLOBAL_ID);
  const url = link?.object?.url;
  if (link?.relationship !== 'Before It Breaks receipt' || typeof url !== 'string' || !url.startsWith(CHECKER_URL)) return NO_RECEIPT;
  const receipt = url.slice(CHECKER_URL.length);
  if (receipt.length > MAX_RECEIPT_LENGTH || !/^[A-Za-z0-9_-]+$/.test(receipt)) return NO_RECEIPT;

  const { record, fields } = readReceipt(check, receipt);
  const { word, madeAt, shown, scope, cautions } = record;
  // Rust also says NOT PROVEN for unreadable data. Only a signed result has a date and counts.
  if (!fields || !shown || madeAt === undefined || !['SAME ANSWER', 'DIFFERENT ANSWER', 'NOT PROVEN'].includes(word)) return NO_RECEIPT;
  const count = (n: number | null) => n?.toLocaleString('en-US') ?? 'no count';
  const callOnly = scope === 'call' || cautions.includes('call-only');
  const asPerson = cautions.includes('asked-as-you-not-as-the-app');
  const about = approximate(record) && shown.new !== null ? 'about ' : '';
  return [
    word,
    'App today ' + count(shown.old) + '. Repaired ' + about + count(shown.new) + '. Counted one by one ' + count(shown.counted) + '.',
    'Checked on ' + longDay(madeAt) + '.',
    fields.callEnds !== null && 'The call stops on ' + longDay(fields.callEnds) + '.',
    callOnly && 'This check covers one call. Your code was not run.',
    asPerson && 'The check used the access of the person who ran it. The result as the app is not proven.',
    callOnly && 'Run a live check on your actual code.',
    asPerson && "Test the repair with the app's own access.",
    word === 'SAME ANSWER' && scope === 'code' && !callOnly && !asPerson &&
      'Open this work item. Run a fresh live check of the same repair on your code. If it passes, check the commit you shipped before closing.',
    word !== 'SAME ANSWER' && 'Open Before It Breaks on this work item and check the fix again.',
    url,
  ].filter(Boolean).join('\n');
}
