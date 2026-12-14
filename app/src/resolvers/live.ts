import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { getAppContext } from '@forge/api';
import type { SourceFile } from '@bib/contracts';
import { useBoxFolder } from '@bib/sandbox';
import { catalogue } from '../../../packages/catalogue/src/index.ts';
import { askAsUser } from '../jira/ask.ts';
import { Plain } from '../plain.ts';
import type { Person, Tools } from '../proof/check.ts';
import type { ProofEngine } from '../proof/engine.ts';
import { standInFor } from '../proof/stand-in/index.ts';
import { forgeKv } from '../store/forge.ts';
import { makeStore } from '../store/index.ts';

// The real things behind the page calls: Jira, storage, the clock, the engine and the files that go along with the app.

/** Forge starts our code in the app's own folder. `extraFiles` in the manifest puts `assets` there. */
const ASSETS = join(process.cwd(), 'assets');

let files: SourceFile[] | undefined;
/** Our sample app, as `scripts/build-app.mjs` wrote it from the folder `sample/`. */
export const sample = (): SourceFile[] => structuredClone((files ??= JSON.parse(readFileSync(join(ASSETS, 'sample.json'), 'utf8')) as SourceFile[]));

let engine: ProofEngine | undefined;
/** The one line to change when the Rust engine can do all of this. */
const openEngine = (): ProofEngine => (engine ??= standInFor(sample()));

let boxIsSet = false;

export function liveTools(): Tools {
  if (!boxIsSet) useBoxFolder(ASSETS);
  boxIsSet = true;
  const clock = () => Date.now();
  return {
    store: makeStore(forgeKv, clock),
    engine: openEngine(),
    catalogue,
    ask: askAsUser,
    clock,
    wait: (ms) => new Promise((done) => setTimeout(done, ms)),
    log: (line) => console.log(JSON.stringify(line)),
  };
}

interface Context {
  accountId?: unknown;
  installContext?: unknown;
}

/** Who is signed in, from Forge and never from the page. */
export function personOf({ accountId, installContext }: Context): Person {
  if (typeof accountId !== 'string' || accountId === '') throw new Plain('Sign in to Jira first. We ask Jira as you.');
  const scopes = getAppContext().permissions?.scopes ?? [];
  return { account: accountId, site: typeof installContext === 'string' ? installContext : '', scopes: [JSON.stringify(scopes)] };
}
