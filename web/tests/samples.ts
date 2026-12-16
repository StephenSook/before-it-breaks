import { generateKeyPairSync, sign } from 'node:crypto';
import { readFileSync } from 'node:fs';
import type { CheckWord, Receipt } from '../../packages/contracts/src/index.ts';

// Drive the same UTF-8 interface that the app uses. The key only lives in this process.
export function engine(bytes = readFileSync(new URL('../../app/assets/bib.wasm', import.meta.url))) {
  const module = new WebAssembly.Module(bytes);
  // The app's engine names host functions that it never calls. The small checker has none.
  const imports: WebAssembly.Imports = {};
  for (const { module: space, name } of WebAssembly.Module.imports(module)) {
    (imports[space] ??= {})[name] = () => { throw Error('Unexpected host call ' + name); };
  }
  const exports = new WebAssembly.Instance(module, imports).exports;
  const memory = exports.memory as WebAssembly.Memory;
  const alloc = exports.bib_alloc as (n: number) => number;
  const free = exports.bib_free as (p: number, n: number) => void;
  return function call<T>(name: string, value: unknown): T {
    const run = exports[name] as (p: number, n: number) => bigint;
    if (typeof run !== 'function') throw Error('Missing export ' + name);
    const input = Buffer.from(JSON.stringify(value));
    const ptr = alloc(input.length);
    try {
      new Uint8Array(memory.buffer, ptr, input.length).set(input);
      const packed = BigInt.asUintN(64, run(ptr, input.length));
      const start = Number(packed >> 32n);
      const length = Number(packed & 0xffffffffn);
      try {
        return JSON.parse(Buffer.from(memory.buffer, start, length).toString());
      } finally {
        free(start, length);
      }
    } finally {
      free(ptr, input.length);
    }
  };
}

export function samples() {
  const call = engine();
  const { publicKey, privateKey } = generateKeyPairSync('ed25519');
  const keys = { 'test-1': publicKey.export({ format: 'jwk' }).x! };
  const now = Date.now();
  const facts: Receipt = {
    v: 1, keyName: 'test-1', scope: 'code', control: 'caught', result: 'SAME', reason: 'same',
    cautions: [], app: '\u{1f600}'.repeat(24),
    sourceSha256: 'ab'.repeat(32), patchSha256: 'bc'.repeat(32), inputsSha256: 'cd'.repeat(32),
    siteHash: 'de'.repeat(32), accountHash: 'ef'.repeat(32),
    old: 'aa'.repeat(12), new: 'aa'.repeat(12), old2: 'aa'.repeat(12),
    shown: { old: 4641, new: 4641, counted: 4641 },
    executed: { old: 'aa'.repeat(8), new: 'bb'.repeat(8) },
    madeAt: now - 60_000, callEnds: null, signature: '',
  };
  const encode = (r: Receipt) => call<string>('short_encode', r);
  const seal = (patch: Partial<Receipt>) => {
    const r = { ...facts, ...patch };
    const body = Buffer.from(call<string>('sign_text', r), 'base64url');
    return { ...r, signature: sign(null, body, privateKey).toString('base64url') };
  };
  const original = seal({});
  const cases = [
    ['good', encode(original), 'SAME ANSWER'],
    ['edited', encode({ ...original, shown: { ...original.shown, new: 4640 } }), 'CHANGED AFTER SIGNING'],
    ['other', encode(seal({ keyName: 'test-2' })), 'NOT SIGNED BY US'],
    ['old', encode(seal({ madeAt: Date.UTC(2024, 1, 29) })), 'SAME ANSWER'],
    ['conflict', encode(seal({ control: 'not-run' })), 'NOT PROVEN'],
    ['different', encode(seal({ result: 'DIFFERENT', reason: 'different-twice', new: 'cc'.repeat(12) })), 'DIFFERENT ANSWER'],
    ['partial', encode(seal({ result: 'NOT PROVEN', reason: 'read-failed', control: 'not-run' })), 'NOT PROVEN'],
    ['cautions', encode(seal({ scope: 'call', cautions: ['asked-as-you-not-as-the-app', 'count-is-approximate', 'call-only'] })), 'SAME ANSWER'],
    ['call', encode(seal({ scope: 'call', cautions: ['call-only'] })), 'SAME ANSWER'],
  ] as const satisfies readonly (readonly [string, string, CheckWord])[];
  const signed = (fields: Partial<Receipt>) => encode(seal({ app: 'Backlog Brief', ...fields }));
  return { call, keys, now, original, cases, signed };
}
