import { readFile } from 'node:fs/promises';
import { openEngine, type Engine } from './open.ts';

export { openEngine, type Engine };

/** For Node: starts the engine from the file that `node scripts/build-app.mjs` leaves beside this package. */
export async function loadEngine(): Promise<Engine> {
  return openEngine(new Uint8Array(await readFile(new URL('../dist/bib.wasm', import.meta.url))));
}
