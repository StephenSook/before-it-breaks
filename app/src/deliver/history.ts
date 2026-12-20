import { CHECKER_URL, MAX_RECEIPT_LENGTH, type CautionId, type ReasonId, type Result } from '@bib/contracts';
import { Plain } from '../plain.ts';
import { ownerOf, type Person, type Tools } from '../proof/check.ts';
import { nextStep } from '../proof/choose.ts';
import { finishedCount } from '../proof/walk.ts';
import { argsSha256, hashParts } from '../proof/hash.ts';
import { ANSWER_MS, runsOf } from '../store/index.ts';
import type { Kv } from '../store/kv.ts';

const reasons: Record<ReasonId, Result> = {
  same: 'SAME', 'different-twice': 'DIFFERENT',
  'not-pinned': 'NOT PROVEN', 'read-missing': 'NOT PROVEN', 'read-failed': 'NOT PROVEN',
  'tried-to-change-jira': 'NOT PROVEN', 'reads-saved-settings': 'NOT PROVEN',
  'old-call-gone': 'NOT PROVEN', 'wrong-question': 'NOT PROVEN', 'not-comparable': 'NOT PROVEN',
  'data-moved': 'NOT PROVEN', 'our-count-failed': 'NOT PROVEN', 'our-count-disagrees': 'NOT PROVEN',
  'need-not-tested': 'NOT PROVEN', 'control-not-caught': 'NOT PROVEN', 'difference-not-repeated': 'NOT PROVEN',
};
const cautions: CautionId[] = ['asked-as-you-not-as-the-app', 'count-is-approximate', 'call-only'];
export const changed = () => new Plain('This check changed. Start a new check.');

/**
 * The four counts in the words the result page uses, for an agent to repeat word for word. `row` is the page's own
 * order and format: app today, new address only, repaired, counted one by one.
 */
export function countsLine(saved: { row: string[]; approximate: boolean; totals: { new: unknown } }): string {
  const [today, addressOnly, repaired, oneByOne] = saved.row;
  const about = saved.approximate && typeof saved.totals.new === 'number' ? 'about ' : '';
  return `App today ${today}. New address only: ${addressOnly}. Repaired ${about}${repaired}. Counted one by one ${oneByOne}.`;
}

export const who = (salt: string, person: Person) =>
  hashParts(['who', salt, person.site, person.account, ...[...person.scopes].sort()]);

/** This path is also a GET tool. Even the first read on a new install must not create a salt. */
export async function historyOf({ kv, tools, person }: { kv: Kv; tools: Tools; person: Person }, id: string) {
  const salt = await kv.get('salt');
  if (typeof salt !== 'string') return;
  const { store } = tools;
  const proof = await store.openProof(ownerOf(salt, person), id);
  if (!proof) return;
  const { pins } = proof;
  if (proof.id !== id || pins.attemptId !== id || pins.who !== who(salt, person) || pins.argsSha256 !== argsSha256(proof.args)) throw changed();
  const [end, kept, walk, asked] = await Promise.all([store.openEnd(id), store.openReads(id, true), store.openWalk(id), store.openAsked(id)]);
  if (!end) return {
    proof, running: true as const, expired: tools.clock() - proof.madeAt >= ANSWER_MS,
    step: nextStep(runsOf(kept), !!walk, pins),
  };
  const { result, reason, control, scope, cautions: flags } = end.verdict;
  if (typeof reason !== 'string' || !Object.hasOwn(reasons, reason) || reasons[reason] !== result || !['code', 'call'].includes(scope) ||
      !['not-run', 'not-caught', 'caught'].includes(control) || !flags.every(c => cautions.includes(c)) ||
      (result === 'SAME' && (control !== 'caught' || !asked || !kept.new || !kept.old))) throw changed();
  const receipt = end.receipt;
  if (receipt !== undefined && (typeof receipt !== 'string' || receipt.length > (proof.pullRequest ? MAX_RECEIPT_LENGTH : 540) ||
      !/^[A-Za-z0-9_-]{390,}$/.test(receipt) || Buffer.from(receipt, 'base64url')[0] !== 1)) throw changed();
  const approximate = flags.includes('count-is-approximate') || kept.new?.run.usedCount === true;
  const word = result === 'NOT PROVEN' ? result : result + ' ANSWER';
  const counts = { old: kept.old?.shown ?? null, new: kept.new?.shown ?? null, counted: kept.old?.shown == null ? null : finishedCount(walk) };
  if (!Number.isSafeInteger(end.at) || Object.values(counts).some(n => n !== null && (!Number.isSafeInteger(n) || n < 0))) throw changed();
  const held = end.held === true;
  // The work item also needs the address-only read. Never send a failed read as a missing total.
  const cell = (name: 'old' | 'swap' | 'new') => {
    const read = kept[name];
    if (!read) return 'not checked';
    if (read.run.state !== 'ok' || read.run.failures.length) return 'read failed';
    if (read.shown == null) return 'no total';
    if (!Number.isSafeInteger(read.shown) || read.shown < 0) throw changed();
    return read.shown;
  };
  const counted = !walk ? 'not counted' : walk.failures || walk.uniqueIds !== walk.items ||
    !['isLast', 'empty-page'].includes(walk.ended) ? 'incomplete' : walk.uniqueIds;
  const totals = { old: cell('old'), swap: cell('swap'), new: cell('new'), counted };
  const notesOf = (numbers: typeof counts) => [
    flags.includes('asked-as-you-not-as-the-app') && 'Asked as you: ' + word + '\nAsked as the app: NOT PROVEN',
    scope === 'call' && 'Only the call was checked. Your code was not run.',
    approximate && 'The Jira count is approximate.',
    numbers.old !== null && 'Before: ' + numbers.old + '. After: ' + (numbers.new ?? 'missing') + '.',
    numbers.counted !== null && 'Counted one by one: ' + numbers.counted + '.',
  ].filter(Boolean).join('\n');
  // A number that our own count was not held against is the maker's own. It never goes where a stranger can read it.
  const open = held ? counts : { old: null, new: null, counted: null };
  // Project into a small public record. In particular, never spread a verdict or a read into a reply.
  return {
    proof, running: false as const, approximate, target: asked?.targetSha256, board: asked?.board ?? undefined,
    totals,
    row: Object.values(totals).map(value => typeof value === 'number' ? value.toLocaleString('en-US') : value),
    forAll: { shown: open, notes: notesOf(open) },
    summary: { proofId: id, result, word, reason, control, scope, cautions: flags, counts, notes: notesOf(counts), at: end.at, receipt: receipt ? CHECKER_URL + receipt : null },
  };
}
