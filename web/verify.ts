import type { Check } from '../packages/contracts/src/index.ts';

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
    const input = new TextEncoder().encode(JSON.stringify({ receipt, keys, now: Date.now(), changeNumber }));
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
export const approximate = (record: Report) => (record.cautions.includes('count-is-approximate') ? 'Atlassian calls the repaired count approximate.' : '');

/** How much of its picture a count fills, on one scale for all the counts. Any count above nothing keeps one square. */
export const filled = (value: number | null, top: number) => (value ? 'max(2px, ' + (value / top) * 100 + '%)' : '0%');

/** A day the way the app writes it, such as 30 January 2027. A receipt holds a moment, and its day is the day in UTC. */
export function longDay(time: number | string) {
  return new Date(time).toLocaleDateString('en-GB', { dateStyle: 'long', timeZone: 'UTC' });
}

// Only read the name after Rust verified the signature and accepted the record.
// In version 1 the two flag bytes follow the key name. Text lengths count bytes.
export function appName(receipt: string) {
  const bytes = Uint8Array.from(atob(receipt.replaceAll('-', '+').replaceAll('_', '/')), c => c.charCodeAt(0));
  const offset = 2 + bytes[1]! + 2;
  if (bytes[0] !== 1) throw Error();
  return new TextDecoder('utf-8', { fatal: true }).decode(bytes.subarray(offset + 1, offset + 1 + bytes[offset]!));
}
