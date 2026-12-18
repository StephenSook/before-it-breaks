import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('../../', import.meta.url)).replace(/[\\/]$/, '');
const folder = join(root, 'mobile', 'checker');
const compare = process.argv[2] === '--check';
if (process.argv.length !== (compare ? 3 : 2)) throw Error('Expected --check or no options');

// Match web/build.mjs, including the path remaps in Rust panic messages.
const names = [
  [root, 'bib'],
  [process.env.CARGO_HOME ?? join(homedir(), '.cargo'), 'cargo'],
  [process.env.RUSTUP_HOME ?? join(homedir(), '.rustup'), 'rustup'],
];
const target = 'wasm32-unknown-unknown';
execFileSync('cargo', ['build', '--release', '--locked', '--target', target, '-p', 'bib-check', '-p', 'bib-wasm'], {
  cwd: root, stdio: 'inherit',
  env: {
    ...process.env,
    CARGO_BUILD_JOBS: '1',
    CARGO_TARGET_DIR: join(root, 'target'),
    CARGO_ENCODED_RUSTFLAGS: names.map(([from, to]) => `--remap-path-prefix=${from}=${to}`).join('\x1f'),
  },
});

const wasm = readFileSync(join(root, 'target', target, 'release', 'bib_check.wasm'));
const keys = readFileSync(join(root, 'web', 'keys.json'));
const module = new WebAssembly.Module(wasm);
if (WebAssembly.Module.imports(module).length) throw Error('Checker requires imports');
const entries = Object.entries(JSON.parse(keys));
if (!entries.length || entries.some(([id, key]) =>
  !/^[a-zA-Z0-9_-]{1,6}$/.test(id) || typeof key !== 'string' || key.length !== 43 ||
  Buffer.from(key, 'base64url').toString('base64url') !== key)) throw Error('Invalid public keys');

const files = { 'check.wasm': wasm, 'keys.json': keys };
const hashes = Object.fromEntries(Object.entries(files).map(([name, bytes]) =>
  [name, createHash('sha256').update(bytes).digest('hex')]));
files['manifest.json'] = Buffer.from(JSON.stringify(hashes, null, 2) + '\n');

if (!compare) mkdirSync(folder, { recursive: true });
for (const [name, bytes] of Object.entries(files)) {
  const path = join(folder, name);
  if (compare) {
    if (!bytes.equals(readFileSync(path))) throw Error(name + ' differs. Run npm run sync-checker.');
  } else {
    writeFileSync(path, bytes);
  }
  console.log(compare ? 'Matched' : 'Wrote', name, bytes.length, 'bytes');
}
