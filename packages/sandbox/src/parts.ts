import { readFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import type { Machine } from './engine.ts';

// Where the box's own files are. In the repo they come from the sources and the engine's package. In the Forge app
// they are five files that `packages/sandbox/build.mjs` writes next to the app.

export const BOX_FILES = { worker: 'box-worker.mjs', engine: 'box-engine.wasm', url: 'box-url.wasm', encoding: 'box-encoding.wasm', structuredClone: 'box-clone.wasm' };

export interface Parts {
  worker: URL;
  machine: Machine;
}

// Node has this global. Its types have only the name.
const { Module } = (globalThis as unknown as { WebAssembly: { Module: new (bytes: Uint8Array) => WebAssembly.Module } }).WebAssembly;

let folder: string | undefined;
let parts: Promise<Parts> | undefined;

/** Says which folder holds the built files. Call it once, before the first run. Without a folder the sources are used again. */
export function useBoxFolder(path: string | undefined): void {
  folder = path;
  parts = undefined;
}

async function load(): Promise<Parts> {
  const from = folder;
  const need = from === undefined ? createRequire(import.meta.url) : undefined;
  const at = (built: string, name: string): string => (from === undefined ? need!.resolve(`quickjs-wasi/${name}`) : join(from, built));
  const compile = async (path: string) => new Module(await readFile(path));
  const [engine, url, encoding, structuredClone] = await Promise.all([
    compile(at(BOX_FILES.engine, 'quickjs.wasm')),
    compile(at(BOX_FILES.url, 'url.so')),
    compile(at(BOX_FILES.encoding, 'encoding.so')),
    compile(at(BOX_FILES.structuredClone, 'structured-clone.so')),
  ]);
  const worker = from === undefined ? new URL('./worker.ts', import.meta.url) : pathToFileURL(join(from, BOX_FILES.worker));
  return { worker, machine: { engine, url, encoding, structuredClone } };
}

/** The compiled engine is kept between runs. It is code only: every run makes a new machine from it, with memory of its own. */
export function loadParts(): Promise<Parts> {
  parts ??= load();
  parts.catch(() => {
    parts = undefined;
  });
  return parts;
}
