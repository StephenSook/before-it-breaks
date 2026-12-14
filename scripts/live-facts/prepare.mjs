// Makes a folder that `forge deploy` can use. The app id and the board numbers come from you, never from this repo.
// LIVE_FACTS_APP_ID=... LIVE_FACTS_BACKLOG_BOARD=1 LIVE_FACTS_SECOND_BOARD=2 LIVE_FACTS_SPRINT=1 LIVE_FACTS_EPIC_BOARDS=1,2 node scripts/live-facts/prepare.mjs <folder>
import { cpSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';

const from = join(dirname(fileURLToPath(import.meta.url)), 'app');
const need = (name, shape) => { const v = process.env[name] ?? ''; if (!shape.test(v)) throw new Error(`Set ${name}. It is missing or has the wrong shape.`); return v; };
const id = need('LIVE_FACTS_APP_ID', /^ari:cloud:ecosystem::app\/[0-9a-f-]{36}$/);
const backlog = need('LIVE_FACTS_BACKLOG_BOARD', /^\d+$/);
const second = need('LIVE_FACTS_SECOND_BOARD', /^\d+$/);
const sprint = need('LIVE_FACTS_SPRINT', /^\d+$/);
const epics = need('LIVE_FACTS_EPIC_BOARDS', /^\d+(,\d+)*$/).split(',').map(Number);
if (!process.argv[2]) throw new Error('Name a folder to write to.');
const to = resolve(process.argv[2]);

const { dependencies } = JSON.parse(readFileSync(join(from, '../../../app/package.json'), 'utf8'));
for (const d of ['src', 'assets', 'static']) mkdirSync(join(to, d), { recursive: true });
for (const f of ['index.js', 'facts.js', 'jira.js', 'door.js', 'measure.js', 'box.js']) cpSync(join(from, 'src', f), join(to, 'src', f));
writeFileSync(join(to, 'src/config.js'), `export const BACKLOG_BOARD = ${backlog};\nexport const SECOND_BOARD = ${second};\nexport const SPRINT = ${sprint};\nexport const EPIC_BOARDS = ${JSON.stringify(epics)};\n`);
writeFileSync(join(to, 'manifest.yml'), readFileSync(join(from, 'manifest.yml'), 'utf8').replace('APP_ID', id));
writeFileSync(join(to, 'package.json'), JSON.stringify({ name: 'live-facts', private: true, dependencies: { '@forge/api': dependencies['@forge/api'], '@forge/resolver': dependencies['@forge/resolver'] } }, null, 2) + '\n');
await build({ entryPoints: [join(from, 'src/box-worker.js')], bundle: true, platform: 'node', format: 'cjs', target: 'node24', outfile: join(to, 'assets/box-worker.cjs') });
cpSync(createRequire(import.meta.url).resolve('quickjs-wasi/quickjs.wasm'), join(to, 'assets/quickjs.wasm'));
await build({ entryPoints: [join(from, 'page/main.js')], bundle: true, format: 'iife', target: 'chrome120', outfile: join(to, 'static/main.js'), define: { 'process.env.NODE_ENV': '"production"' } });
cpSync(join(from, 'page/index.html'), join(to, 'static/index.html'));
console.log(`Ready in ${to}. Next: npm install, forge lint, forge deploy -e development.`);
