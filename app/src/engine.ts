import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { openEngine, type Engine } from '@bib/engine';

declare const __BIB_COMMIT__: string | undefined;

/** The commit this build was made from. `scripts/build-app.mjs` fills it in. */
export const COMMIT = typeof __BIB_COMMIT__ === 'string' ? __BIB_COMMIT__ : 'unknown';

let started: Engine | undefined;

/** One engine for each running copy of our function. It keeps nothing about the person or the site. */
export function engine(): Engine {
  // Forge starts our code in the app's own folder, and `extraFiles` in the manifest puts the module there.
  started ??= openEngine(new Uint8Array(readFileSync(join(process.cwd(), 'assets', 'bib.wasm'))));
  return started;
}
