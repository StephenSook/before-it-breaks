// Build a static folder. No app code, credentials or server are needed.
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { icon } from './icons.mjs';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';

const root = fileURLToPath(new URL('..', import.meta.url));
const web = join(root, 'web');
const out = join(web, 'dist');
const require = createRequire(import.meta.url);
execFileSync(process.execPath, [require.resolve('typescript/bin/tsc'), '-p', web], { stdio: 'inherit' });
const names = [
  [root.replace(/[\\/]$/, ''), 'bib'],
  [process.env.CARGO_HOME ?? join(homedir(), '.cargo'), 'cargo'],
  [process.env.RUSTUP_HOME ?? join(homedir(), '.rustup'), 'rustup'],
];
execFileSync('cargo', ['build', '--release', '--locked', '--target', 'wasm32-unknown-unknown', '-p', 'bib-check'], {
  cwd: root, stdio: 'inherit',
  env: {
    ...process.env,
    CARGO_TARGET_DIR: join(root, 'target'),
    CARGO_ENCODED_RUSTFLAGS: names.map(([from, to]) => `--remap-path-prefix=${from}=${to}`).join('\x1f'),
  },
});
const wasm = readFileSync(join(root, 'target', 'wasm32-unknown-unknown', 'release', 'bib_check.wasm'));
const js = await build({
  entryPoints: [join(web, 'check.ts')], bundle: true, format: 'esm', target: 'es2022', write: false, minify: true,
});
const css = await build({
  entryPoints: [join(web, 'style.css')], bundle: true, write: false, minify: true,
  loader: { '.woff2': 'file' }, assetNames: '[name]', outdir: out,
});
const assets = {
  ...Object.fromEntries(css.outputFiles.map(file => [file.path.slice(out.length + 1), file.contents])),
  'check.wasm': wasm,
  'check.js': js.outputFiles[0].contents,
  'app.webmanifest': readFileSync(join(web, 'app.webmanifest')),
  'icon-192.png': icon(192),
  'icon-512.png': icon(512),
  'index.html': readFileSync(join(web, 'index.html')),
  'keys.json': readFileSync(join(web, 'keys.json')),
  'vercel.json': readFileSync(join(web, 'vercel.json')),
};
const keys = JSON.parse(assets['keys.json']);
if (!keys || typeof keys !== 'object' || Array.isArray(keys)) throw Error('Invalid public key list.');
for (const [name, key] of Object.entries(keys)) {
  if (!/^[a-zA-Z0-9_-]{1,6}$/.test(name) || typeof key !== 'string' || key.length !== 43 ||
      Buffer.from(key, 'base64url').toString('base64url') !== key) throw Error('Invalid public key.');
}
if (!Object.keys(keys).length) console.warn('No public keys yet. Add the app public keys before publishing.');
const release = createHash('sha256');
for (const [name, data] of Object.entries(assets)) release.update(name).update(data);
const pages = Object.keys(assets).filter(name => name !== 'vercel.json')
  .map(name => name === 'index.html' ? '/r' : '/' + name);
const worker = await build({
  entryPoints: [join(web, 'sw.js')], bundle: true, minify: true, write: false,
  define: { VERSION: JSON.stringify(release.digest('hex')), PAGES: JSON.stringify(pages) },
});
assets['sw.js'] = worker.outputFiles[0].contents;
mkdirSync(out, { recursive: true });
for (const [name, data] of Object.entries(assets)) writeFileSync(join(out, name), data);
console.log(`Built web/dist with ${wasm.length} bytes of WebAssembly.`);
