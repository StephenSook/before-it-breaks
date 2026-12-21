// Build the static pages and self-contained Vercel functions. No credentials are needed.
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { gzipSync } from 'node:zlib';
import { favicon, icon } from './icons.mjs';
import { retirementLine } from './verify.ts';
import { mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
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
execFileSync('cargo', ['build', '--release', '--locked', '--target', 'wasm32-unknown-unknown', '-p', 'bib-check', '-p', 'bib-wasm'], {
  cwd: root, stdio: 'inherit',
  env: {
    ...process.env,
    CARGO_TARGET_DIR: join(root, 'target'),
    CARGO_ENCODED_RUSTFLAGS: names.map(([from, to]) => `--remap-path-prefix=${from}=${to}`).join('\x1f'),
  },
});
const modules = join(root, 'target', 'wasm32-unknown-unknown', 'release');
const wasm = readFileSync(join(modules, 'bib_check.wasm'));
const engine = gzipSync(readFileSync(join(modules, 'bib_wasm.wasm')), { level: 9 });
async function bundle(file, define = {}) {
  const built = await build({
    entryPoints: [join(web, file)], bundle: true, format: 'iife', target: 'es2022', write: false, minify: true, define,
  });
  return built.outputFiles[0].contents;
}
const sample = ['manifest.yml', 'src/backlog.js'].map(path => ({
  path, text: readFileSync(join(root, 'sample', path), 'utf8'),
}));
const scan = await bundle('scan.ts', { SAMPLE: JSON.stringify(sample) });
// Pass only the backlog retirement group to the home page. The full catalogue stays in the worker.
const { entries } = JSON.parse(readFileSync(join(root, 'packages/catalogue/data/core.json'), 'utf8'));
const retiring = entries.filter(entry => entry.product === 'jira-software' && entry.status === 'retiring');
const date = retiring.find(entry => entry.id === 'GET /rest/agile/1.0/board/{boardId}/backlog')?.planFor;
const retirement = date ? { date, count: retiring.filter(entry => entry.planFor === date).length } : null;
// Put the notice in the first layout. Loading home.js later must not push the receipt down.
const home = readFileSync(join(web, 'index.html'), 'utf8');
const slot = '<p id="retirement"></p>';
if (home.split(slot).length !== 2) throw Error('Expected one retirement paragraph.');
const line = retirementLine(retirement).replaceAll('&', '&amp;').replaceAll('<', '&lt;');
const css = await build({
  entryPoints: [join(web, 'style.css')], bundle: true, write: false, minify: true,
  // The shared stylesheet masks one small icon. Inline it, so the site makes no new request and works offline.
  loader: { '.woff2': 'file', '.svg': 'dataurl' }, assetNames: '[name]', outdir: out,
});
const assets = {
  ...Object.fromEntries(css.outputFiles.map(file => [file.path.slice(out.length + 1), file.contents])),
  'check.wasm': wasm,
  'check.js': await bundle('check.ts'),
  'first.js': await bundle('first.ts'),
  'fonts.js': await bundle('fonts.ts'),
  'home.js': await bundle('home.ts', {
    ENGINE_BYTES: String(engine.length), SCAN_BYTES: String(scan.length), BACKLOG_STOP: JSON.stringify(date ?? null),
  }),
  'scan.js': scan,
  'engine.bin': engine,
  'app.webmanifest': readFileSync(join(web, 'app.webmanifest')),
  'icon.svg': readFileSync(join(root, 'app', 'icons', 'icon.svg')),
  'favicon.ico': favicon(),
  'robots.txt': readFileSync(join(web, 'robots.txt')),
  'icon-192.png': icon(192),
  'icon-512.png': icon(512),
  // The picture for link previews. web/preview.ts draws it from the recorded receipt, and it is kept in the repository.
  'preview.png': readFileSync(join(web, 'preview.png')),
  'index.html': Buffer.from(home.replace(slot, () => `<p id="retirement">${line}</p>`)),
  'receipt.html': readFileSync(join(web, 'receipt.html')),
  'privacy.html': readFileSync(join(web, 'privacy.html')),
  'terms.html': readFileSync(join(web, 'terms.html')),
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
// The offline copy only needs files used by the pages.
const pages = Object.keys(assets).filter(name => !['vercel.json', 'preview.png', 'robots.txt', 'favicon.ico'].includes(name))
  .map(name => ({ 'index.html': '/', 'receipt.html': '/r', 'privacy.html': '/privacy', 'terms.html': '/terms' })[name] ?? '/' + name);
assets['sw.js'] = await bundle('sw.js', {
  VERSION: JSON.stringify(release.digest('hex')), PAGES: JSON.stringify(pages),
});
// Vercel discovers every function in this folder, including any left by an older build.
const api = join(out, 'api');
rmSync(api, { recursive: true, force: true });
for (const name of ['badge', 'p', 'old-call', 'agent', 'installed']) {
  const file = name === 'badge' || name === 'p' ? 'share.ts' : name + '.ts';
  await build({
    entryPoints: [join(web, file)], outfile: join(api, name + '.mjs'),
    bundle: true, platform: 'node', format: 'esm', target: 'node22', minify: true,
    define: name === 'old-call' || name === 'installed' ? {} : {
      CHECK_WASM: JSON.stringify(wasm.toString('base64')), PUBLIC_KEYS: JSON.stringify(keys),
      PREVIEW: String(name === 'p'),
    },
  });
}
mkdirSync(out, { recursive: true });
for (const [name, data] of Object.entries(assets)) writeFileSync(join(out, name), data);
for (const [name, data] of Object.entries(assets)) console.log(name, data.length, 'bytes');
