/**
 * The engine: one WebAssembly module, written in Rust. Text goes in and text comes out.
 * This file uses nothing from Node, so a Forge function, a web page and a test can all use it.
 */
export interface Engine {
  version(): string;
}

interface Exports {
  memory: WebAssembly.Memory;
  bib_free(start: number, length: number): void;
  version(): bigint;
}

/** Starts the engine from the bytes of `bib.wasm`. */
export function openEngine(wasm: Uint8Array<ArrayBuffer>): Engine {
  const rust = new WebAssembly.Instance(new WebAssembly.Module(wasm)).exports as unknown as Exports;
  const utf8 = new TextDecoder('utf-8', { fatal: true });

  /** An answer is one number: where the text starts (high 32 bits) and how long it is (low 32 bits). */
  const read = (answer: bigint): string => {
    const where = BigInt.asUintN(64, answer);
    const start = Number(where >> 32n);
    const length = Number(where & 0xffff_ffffn);
    try {
      return utf8.decode(new Uint8Array(rust.memory.buffer, start, length));
    } finally {
      rust.bib_free(start, length);
    }
  };

  return { version: () => read(rust.version()) };
}
