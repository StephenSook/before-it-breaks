import { MAX_RECEIPT_LENGTH, type Check, type PullRequest } from '../packages/contracts/src/index.ts';

export type Report = Check & { message?: string };
interface Checker {
  memory: WebAssembly.Memory;
  bib_alloc(size: number): number;
  bib_free(ptr: number, size: number): void;
  check(ptr: number, size: number): bigint;
}

export function checker(instance: WebAssembly.Instance, keys: Record<string, string>) {
  const rust = instance.exports as unknown as Checker;
  const decoder = new TextDecoder('utf-8', { fatal: true });
  const check = (receipt: string, changeNumber: boolean): Report => {
    const input = new TextEncoder().encode(JSON.stringify({ receipt: receipt.length > MAX_RECEIPT_LENGTH ? '' : receipt, keys, now: Date.now(), changeNumber }));
    const ptr = rust.bib_alloc(input.byteLength);
    try {
      new Uint8Array(rust.memory.buffer, ptr, input.byteLength).set(input);
      const result = BigInt.asUintN(64, rust.check(ptr, input.byteLength));
      const start = Number(result >> 32n);
      const length = Number(result & 0xffffffffn);
      try {
        return JSON.parse(decoder.decode(new Uint8Array(rust.memory.buffer, start, length)));
      } finally {
        rust.bib_free(start, length);
      }
    } finally {
      rust.bib_free(ptr, input.byteLength);
    }
  };
  return check;
}

/** The three counts that a receipt signs. */
export type Field = 'old' | 'new' | 'counted';

export const pullLabel = ({ url, headSha }: PullRequest) => '#' + url.split('/').at(-1) + ' at ' + headSha.slice(0, 8);

/**
 * A copy of a checked receipt with one number changed, for "Change one number". Rust edits the copy and checks it
 * again, and it gives back no data for a bad signature. So the changed number is laid over the checked original,
 * never over a bad receipt that came in. Nothing to change means no answer.
 */
export function changeOne(check: ReturnType<typeof checker>, receipt: string, original: Report): { record: Report, edit: Field } | undefined {
  const shown = original.shown;
  const edit = shown && (['new', 'old', 'counted'] as const).find(key => shown[key] !== null);
  if (!shown || !edit) return undefined;
  const changed = check(receipt, true);
  if (changed.word !== 'CHANGED AFTER SIGNING') throw Error();
  const count = shown[edit]!;
  return { record: { ...original, word: changed.word, shown: { ...shown, [edit]: count === 0 ? 1 : count - 1 } }, edit };
}

/**
 * The line for the repaired count of a checked receipt that carries the caution "count-is-approximate", or nothing.
 * The receipt page and the home page say it in these words, and only for a receipt whose signature was checked.
 */
export function approximate(record: Report) {
  if (!record.cautions.includes('count-is-approximate')) return '';
  return record.pullRequest ? 'Atlassian calls the count in the pull request approximate.' : 'Atlassian calls the repaired count approximate.';
}

export function countedNote(record: Report) {
  return approximate(record) && record.word === 'SAME ANSWER' && record.shown?.counted != null
    ? 'The one-by-one count settles SAME.' : '';
}

/** How much of its picture a count fills, on one scale for all the counts. Any count above nothing keeps one square. */
export const filled = (value: number | null, top: number) => (value ? 'max(2px, ' + (value / top) * 100 + '%)' : '0%');

/** A day the way the app writes it, such as 30 January 2027. A receipt holds a moment, and its day is the day in UTC. */
export function longDay(time: number | string) {
  return new Date(time).toLocaleDateString('en-GB', { dateStyle: 'long', timeZone: 'UTC' });
}

export function retirementLine(group: { date: string; count: number } | null): string {
  if (!group) return '';
  return `Atlassian switches off ${group.count} Jira ${group.count === 1 ? 'call' : 'calls'} on ${noticeDay(group.date)}. The new call answers 200 OK and leaves the total out.`;
}

/** A date in Atlassian's own words. When they name only a month, it stays a month: no day is made up. */
export function noticeDay(date: string) {
  return /^\d{4}-\d{2}$/.test(date)
    ? new Date(date + '-01T00:00:00Z').toLocaleDateString('en-GB', { month: 'long', year: 'numeric', timeZone: 'UTC' })
    : longDay(date);
}

/**
 * The lines of a checked receipt's Details, only from fields the signature covers. A check of the calls alone hashes
 * our own code with a salt before signing, so those two values match no code and are not shown.
 */
export function detailLines(fields: NonNullable<CheckedReceipt['fields']>, madeAt: number, scope: Report['scope']) {
  const lines = ['The app checked it ' + longDay(madeAt) + ' ' + new Date(madeAt).toISOString().slice(11, 23) + ' UTC'];
  if (fields.callEnds !== null) lines.push('Call ends ' + longDay(fields.callEnds));
  for (const [label, bytes] of [['Code', fields.source], ['Patch', fields.patch]] as const) {
    // An all-zero hash marks a missing fingerprint. Shorten only for display.
    if (scope === 'call' || !/[^\0]/.test(bytes)) continue;
    lines.push(label + ' fingerprint ' + Array.from(bytes.slice(0, 6), c => c.charCodeAt(0).toString(16).padStart(2, '0')).join(''));
  }
  lines.push('Signing key ' + fields.keyName);
  return lines;
}

// Only read the name after Rust verified the signature and accepted the record. The app's receipt card uses this.
// In version 1 the two flag bytes follow the key name. Text lengths count bytes.
export function appName(receipt: string) {
  const bytes = Uint8Array.from(atob(receipt.replaceAll('-', '+').replaceAll('_', '/')), c => c.charCodeAt(0));
  const offset = 2 + bytes[1]! + 2;
  if (bytes[0] !== 1) throw Error();
  return new TextDecoder('utf-8', { fatal: true }).decode(bytes.subarray(offset + 1, offset + 1 + bytes[offset]!));
}

/** Rust returns counts and a date only after it accepts the signature and the record. */
export function readReceipt(check: ReturnType<typeof checker>, receipt: string) {
  const record = check(receipt, false);
  if (!record?.word) throw Error();
  if (!record.shown || record.madeAt === undefined) return { record };

  // Version 1 stores two flags after the key name, then the app name. Text lengths count bytes.
  const bytes = atob(receipt.replaceAll('-', '+').replaceAll('_', '/'));
  if (bytes.charCodeAt(0) !== 1) throw Error();
  const keyName = bytes.slice(2, 2 + bytes.charCodeAt(1));
  const offset = 2 + keyName.length + 2;
  const start = offset + 1 + bytes.charCodeAt(offset);
  const name = Uint8Array.from(bytes.slice(offset + 1, start), c => c.charCodeAt(0));
  const app = new TextDecoder('utf-8', { fatal: true }).decode(name);
  // Compare all 32 bytes of each hash. The order is source, patch, inputs, site, account.
  const hash = (index: number) => bytes.slice(start + 32 * index, start + 32 * (index + 1));
  // V1 puts the retirement day just before the optional pull request. See bib-core's receipt.rs.
  // Five hashes, three answers, three counts, two executed hashes and the timestamp precede it.
  const end = start + 5 * 32 + 3 * 12 + 3 * 3 + 2 * 8 + 6;
  const day = (bytes.charCodeAt(end) << 8) | bytes.charCodeAt(end + 1);
  const callEnds = day ? Date.UTC(2000 + (day >> 9), ((day >> 5) & 15) - 1, day & 31) : null;
  return { record, fields: { app, keyName, callEnds, source: hash(0), patch: hash(1), site: hash(3) } };
}

export type CheckedReceipt = ReturnType<typeof readReceipt>;

/** Compare with the first verified receipt. A rejected receipt supplies no fields to compare. */
export function setProblems(rows: CheckedReceipt[]) {
  const first = rows.find(row => row.fields);
  const pull = first?.record.pullRequest;
  const sites = new Map<string, number>();
  return rows.map(({ record, fields }, index) => {
    const label = 'Receipt ' + (index + 1);
    if (!fields) {
      if (record.word === 'CHANGED AFTER SIGNING') return [label + ' has an invalid signature.'];
      if (record.word === 'NOT SIGNED BY US') return [label + ' uses an unknown signing key.'];
      return [label + ' could not be verified. ' + (record.message ?? '')];
    }
    const problems: string[] = [];
    if (record.word !== 'SAME ANSWER') problems.push(label + ' did not confirm a match.');
    if (fields.source !== first?.fields?.source) problems.push(label + ' has a different source.');
    if (fields.patch !== first?.fields?.patch) problems.push(label + ' has a different patch.');
    if (record.pullRequest?.url !== pull?.url || record.pullRequest?.headSha !== pull?.headSha) {
      problems.push(label + ' has a different pull request.');
    }
    const previous = sites.get(fields.site);
    if (previous) problems.push(label + ' repeats the site in receipt ' + previous + '.');
    else sites.set(fields.site, index + 1);
    return problems;
  });
}
