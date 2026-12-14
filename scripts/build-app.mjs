// Builds everything the Forge app needs. Works from a clean clone after `npm ci`.
//
//   engine   the Rust engine      -> packages/engine/dist/bib.wasm and app/assets/bib.wasm
//   app      app/src, packages/*  -> app/src/dist/*.js, one file for each place Forge starts our code
//            packages/sandbox     -> app/assets/box-*, the sealed box
//            sample/              -> app/assets/sample.json, the app that "Show me on a sample app" reads
//   page     ui/                  -> app/static/page
//
// Forge's own bundler then only has to add its `@forge/*` packages. It never sees our TypeScript or our workspaces.
//
// usage: node scripts/build-app.mjs [--only engine|app|page]

import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('..', import.meta.url));
const at = (...parts) => join(root, ...parts);

/** The commit this build was made from. A build with changes that are not committed says so. */
function commit() {
  const git = (...args) => spawnSync('git', args, { cwd: root, encoding: 'utf8' });
  const head = git('rev-parse', '--short=7', 'HEAD');
  const changes = git('status', '--porcelain');
  if (head.status !== 0 || changes.status !== 0) return 'unknown';
  return head.stdout.trim() + (changes.stdout.trim() === '' ? '' : '+changes');
}

function buildEngine() {
  // Rust writes file names into the module for its error texts. Short names keep this computer's folders out of it.
  const home = homedir();
  const names = [
    [root.replace(/[\\/]$/, ''), 'bib'],
    [process.env.CARGO_HOME ?? join(home, '.cargo'), 'cargo'],
    [process.env.RUSTUP_HOME ?? join(home, '.rustup'), 'rustup'],
  ];
  const cargo = spawnSync('cargo', ['build', '--release', '--locked', '--target', 'wasm32-unknown-unknown', '-p', 'bib-wasm'], {
    cwd: root,
    stdio: 'inherit',
    env: {
      ...process.env,
      CARGO_TARGET_DIR: at('target'),
      CARGO_ENCODED_RUSTFLAGS: names.map(([from, to]) => `--remap-path-prefix=${from}=${to}`).join('\x1f'),
    },
  });
  if (cargo.error) throw new Error(`Could not start cargo. Is Rust installed? (${cargo.error.message})`);
  if (cargo.status !== 0) throw new Error(`cargo ended with code ${cargo.status}`);

  // Two builds can run side by side, for example in the tests. So a good copy is left alone and a new one appears whole.
  const wasm = readFileSync(at('target', 'wasm32-unknown-unknown', 'release', 'bib_wasm.wasm'));
  for (const copy of [at('packages', 'engine', 'dist', 'bib.wasm'), at('app', 'assets', 'bib.wasm')]) {
    if (existsSync(copy) && readFileSync(copy).equals(wasm)) continue;
    mkdirSync(dirname(copy), { recursive: true });
    writeFileSync(`${copy}.${process.pid}`, wasm);
    renameSync(`${copy}.${process.pid}`, copy);
  }
}

/** Our sample app as one file: its manifest and its code, the same list that a person's folder would give. */
function writeSample() {
  const paths = ['manifest.yml', ...readdirSync(at('sample', 'src')).sort().map((name) => `src/${name}`)];
  const files = paths.map((path) => ({ path, text: readFileSync(at('sample', path), 'utf8') }));
  writeFileSync(at('app', 'assets', 'sample.json'), JSON.stringify(files));
}

async function buildApp() {
  const { build } = await import('esbuild');
  const { buildBox } = await import('../packages/sandbox/build.mjs');
  await buildBox(at('app', 'assets'));
  writeSample();
  const outdir = at('app', 'src', 'dist');
  rmSync(outdir, { recursive: true, force: true });
  await build({
    absWorkingDir: root,
    entryPoints: { index: 'app/src/index.ts', panel: 'app/src/panel/index.tsx' },
    outdir,
    bundle: true,
    format: 'esm',
    platform: 'node',
    target: 'node22',
    jsx: 'automatic',
    external: ['@forge/*', 'react', 'react/jsx-runtime'],
    // Only code that runs from the sources asks where it stands. Forge's bundler would go and look for those files.
    define: { __BIB_COMMIT__: JSON.stringify(commit()), 'import.meta.url': 'undefined' },
    logLevel: 'warning',
  });
}

async function buildPage() {
  const { build } = await import('vite');
  await build({ root: at('ui'), logLevel: 'warn' });
}

const steps = { engine: buildEngine, app: buildApp, page: buildPage };
const [flag, only, ...rest] = process.argv.slice(2);
if ((flag !== undefined && (flag !== '--only' || !Object.hasOwn(steps, only ?? ''))) || rest.length > 0) {
  console.error('usage: node scripts/build-app.mjs [--only engine|app|page]');
  process.exit(2);
}
for (const [name, step] of Object.entries(steps)) {
  if (only !== undefined && only !== name) continue;
  await step();
  console.log(`built ${name}`);
}
