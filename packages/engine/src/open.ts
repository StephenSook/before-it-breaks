import type { Catalogue, Level, Need, Pins, Receipt, RepairOutcome, RunRecord, ScanReport, SourceFile, Verdict, Walk } from '@bib/contracts';
import { catalogue as defaults } from '@bib/catalogue';

export interface Engine {
  version(): string;
  scan(files: SourceFile[], catalogue?: Catalogue): ScanReport;
  functionNames(file: SourceFile): { name: string; default: boolean; factory: boolean }[] | null;
  offer(files: SourceFile[], callId: string, catalogue?: Catalogue): Level[];
  repair(files: SourceFile[], callId: string, level?: Level, catalogue?: Catalogue): RepairOutcome;
  swapOnly(files: SourceFile[], callId: string): SourceFile[];
  toJs(files: SourceFile[]): SourceFile[];
  verdict(pins: Pins, needs: Need[], runs: RunRecord[], walk?: Walk | null): Verdict;
  canonical(tagged: string): { ok: true; text: string } | { ok: false; why: string };
  /** The exact bytes of a receipt to sign, as base64url. A signature that is already there is left out. */
  signText(receipt: Receipt): string;
  /** A signed receipt as the short text that goes into its link. */
  receiptText(receipt: Receipt): string;
}

type Operation = Exclude<keyof Engine, 'version' | 'signText' | 'receiptText'>;
type ReceiptOperation = 'sign_text' | 'short_encode';
type Exports = Record<Operation | ReceiptOperation, (start: number, length: number) => bigint> & {
  memory: WebAssembly.Memory;
  bib_alloc(length: number): number;
  bib_free(start: number, length: number): void;
  version(): bigint;
};

/** Keep the raw text available for byte comparisons with the native engine. */
export function openTransport(wasm: Uint8Array<ArrayBuffer>) {
  const module = new WebAssembly.Module(wasm);
  const imports: WebAssembly.Imports = Object.create(null);
  for (const { module: space, name, kind } of WebAssembly.Module.imports(module)) {
    if (kind !== 'function') throw new Error('Unexpected import ' + name);
    const links = imports[space] ??= Object.create(null);
    links[name] = () => { throw new Error('Unexpected host call ' + space + '.' + name); };
  }
  const start = () => new WebAssembly.Instance(module, imports).exports as unknown as Exports;
  let current: Exports | undefined = start();
  const encoder = new TextEncoder();
  const decoder = new TextDecoder('utf-8', { fatal: true });

  return (op: Operation | ReceiptOperation | 'version', request?: unknown): string => {
    const rust = current ??= start();
    try {
      let answer: bigint;
      if (op === 'version') {
        answer = rust.version();
      } else {
        const bytes = encoder.encode(JSON.stringify(request));
        const length = bytes.length;
        const ptr = rust.bib_alloc(length);
        new Uint8Array(rust.memory.buffer, ptr, length).set(bytes);
        answer = rust[op](ptr, length);
        rust.bib_free(ptr, length);
      }
      // Growth during a call can replace the buffer. Always take a fresh view.
      const address = Number(BigInt.asUintN(64, answer) >> 32n);
      const size = Number(answer & 0xffff_ffffn);
      const text = decoder.decode(new Uint8Array(rust.memory.buffer, address, size));
      rust.bib_free(address, size);
      return text;
    } catch (error) {
      // A panic can leave the allocator unusable. Never call back into it, even to free memory.
      current = undefined;
      throw error;
    }
  };
}

export function openEngine(wasm: Uint8Array<ArrayBuffer>): Engine {
  const send = openTransport(wasm);
  function call<K extends Operation>(op: K, request: object): ReturnType<Engine[K]> {
    const answer = JSON.parse(send(op, request));
    if (answer?.error) throw new Error(answer.error);
    return answer;
  }
  function receipt(op: ReceiptOperation, facts: Receipt): string {
    const answer: unknown = JSON.parse(send(op, facts));
    if (typeof answer !== 'string') throw new Error((answer as { error: string }).error);
    return answer;
  }
  return {
    version: () => send('version'),
    scan: (files, catalogue = defaults) => call('scan', { files, catalogue }),
    functionNames: file => call('functionNames', { files: [file] }),
    offer: (files, callId, catalogue = defaults) => call('offer', { files, callId, catalogue }),
    repair: (files, callId, level, catalogue = defaults) => call('repair', { files, callId, level, catalogue }),
    swapOnly: (files, callId) => call('swapOnly', { files, callId }),
    toJs: (files) => call('toJs', { files }),
    verdict: (pins, needs, runs, walk) => call('verdict', { pins, needs, runs, walk }),
    canonical: (tagged) => call('canonical', { tagged }),
    signText: (facts) => receipt('sign_text', facts),
    receiptText: (facts) => receipt('short_encode', facts),
  };
}
