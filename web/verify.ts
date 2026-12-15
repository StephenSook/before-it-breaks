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
