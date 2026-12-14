// Measures the box and writes docs/numbers/a.json. It uses the built files, as the app does, and a pretend Jira with no
// waiting in it, so these are the costs of the box alone. Run it on a quiet computer.
//
// usage: node packages/sandbox/measure.mjs            writes the file
//        node packages/sandbox/measure.mjs --first    one first run in a fresh process (the script calls itself with this)

import { execFileSync } from 'node:child_process';
import { mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { cpus, platform, release, tmpdir, totalmem } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import ts from 'typescript';
import { mockDoor } from '../../tests/mock-jira/index.ts';
import { buildBox } from './build.mjs';
import { describeNothing, recordingDoor, runControls, runInBox, useBoxFolder } from './src/index.ts';

const at = (path) => fileURLToPath(new URL(path, import.meta.url));
const git = (...args) => execFileSync('git', args, { cwd: at('../..'), encoding: 'utf8' }).trim();
const round = (value) => Math.round(value * 10) / 10;
const megabytes = (bytes) => Math.round(bytes / 1e6);
const middle = (all) => round(all.toSorted((a, b) => a - b)[Math.floor(all.length / 2)]);
const most = (all) => round(Math.max(...all));

const small = {
  files: [{ path: 'a.js', text: 'export const run = () => 1;' }],
  entry: { file: 'a.js', fn: 'run', exported: true, params: [] },
  args: [],
  now: 0,
  seed: 1,
  door: async () => ({ status: 200, headers: {}, body: '{}' }),
};
const timed = async (work) => {
  const started = performance.now();
  const result = await work();
  return { ms: performance.now() - started, result };
};
const must = ({ state, errorMessage }, wanted = 'ok') => {
  if (state !== wanted) throw new Error(`the run ended as ${state}: ${errorMessage}`);
};

if (process.argv[2] === '--first') {
  useBoxFolder(process.argv[3]);
  const { ms, result } = await timed(() => runInBox(small));
  must(result);
  console.log(ms);
  process.exit(0);
}

const folder = mkdtempSync(join(tmpdir(), 'box-measure-'));
try {
  await buildBox(folder);
  const first = Array.from({ length: 9 }, () => Number(execFileSync(process.execPath, [at('./measure.mjs'), '--first', folder], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] })));

  useBoxFolder(folder);
  must(await runInBox(small));
  const start = [];
  for (let i = 0; i < 30; i++) start.push((await timed(() => runInBox(small))).ms);

  // The repair of the backlog with a total: one page of 50 and the count call.
  const shape = JSON.parse(readFileSync(at('../../tests/golden/shapes/S02.json'), 'utf8'));
  const files = shape.cheap.filter(({ path }) => /\.(ts|js)$/.test(path)).map(({ path, text }) => ({
    path, text: ts.transpileModule(text, { fileName: path, compilerOptions: { target: ts.ScriptTarget.ES2023, module: ts.ModuleKind.ESNext } }).outputText,
  }));
  const repair = { files, entry: shape.entry, args: shape.args, now: 0, seed: 1 };
  const roles = () => (request, answer) => ({ ...describeNothing(request, answer), role: request.path.includes('approximate-count') ? 'count-call' : 'new-call' });
  const [runs, inside, boxBytes, controls] = [[], [], [], []];
  for (let i = 0; i < 20; i++) {
    const door = recordingDoor(mockDoor(shape.mock));
    const { ms, result } = await timed(() => runInBox({ ...repair, door }));
    must(result);
    runs.push(ms);
    inside.push(result.cpuMs);
    boxBytes.push(result.peakBytes);
    const found = await timed(() => runControls({ ...repair, recorded: door.recorded, tagged: result.tagged, kinds: ['item', 'count'], describe: roles }));
    if (!found.result.every(({ noticed }) => noticed)) throw new Error('a hidden item was not noticed');
    controls.push(found.ms);
  }

  const loop = { ...small, files: [{ path: 'a.js', text: 'export const run = () => { let n = 0; for (let i = 0; i < 2e6; i++) n += i % 7; return n; };' }] };
  const loops = [];
  for (let i = 0; i < 10; i++) {
    const result = await runInBox(loop);
    must(result);
    loops.push(result.cpuMs);
  }
  const many = megabytes(process.resourceUsage().maxRSS * 1024);
  const peak = JSON.parse(execFileSync(process.execPath, [at('./test/peak.child.ts')], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }));

  const script = 'node packages/sandbox/measure.mjs';
  const number = (id, value, unit, runsMeasured, how) => ({ id, value, unit, runs: runsMeasured, how });
  const numbers = [
    number('box-first-run-ms', middle(first), 'ms', first.length, 'Middle of 9 fresh Node processes. From the call to the answer of a function that returns 1: read and compile the engine, start the thread, make the machine, run.'),
    number('box-first-run-slowest-ms', most(first), 'ms', first.length, 'The slowest of the same 9.'),
    number('box-start-ms', middle(start), 'ms', start.length, 'Middle of 30 runs of the same function in one warm process. Every run starts a new thread and a new machine, so this is what each run costs before the code does anything.'),
    number('box-start-slowest-ms', most(start), 'ms', start.length, 'The slowest of the same 30.'),
    number('box-repair-run-ms', middle(runs), 'ms', runs.length, 'Middle of 20 runs of the repaired backlog function (golden shape S02) on the pretend Jira with 4,641 items, which answers at once.'),
    number('box-repair-run-inside-ms', middle(inside), 'ms', inside.length, 'Time inside the engine in the same 20 runs.'),
    number('box-controls-ms', middle(controls), 'ms', controls.length, 'Middle of 20. The same answers played back three times: nothing hidden, one item hidden, the count one less.'),
    number('box-loop-ms', middle(loops), 'ms', loops.length, 'Time inside the engine for a loop of 2,000,000 steps. Middle of 10.'),
    number('box-memory-mb', megabytes(Math.max(...boxBytes)), 'MB', boxBytes.length, 'The most memory the engine held in the 20 repair runs.'),
    number('process-memory-mb', many, 'MB', 1, 'The most memory the whole measuring process ever used, after about 140 runs. The TypeScript compiler is in that process too, and the app does not load it.'),
    number('process-memory-largest-answers-mb', peak.peak, 'MB', 1, `The most memory of a whole process that runs the box with the largest answers we allow: ${peak.tape} answers of 10 MB, asked together and all kept by the code. ${peak.before} MB before the run.`),
  ];
  const record = {
    lane: 'a',
    measuredAt: new Date().toISOString(),
    commit: git('rev-parse', 'HEAD') + (git('status', '--porcelain', '--', 'packages/sandbox') === '' ? '' : ' with changes'),
    script,
    machine: { processor: cpus()[0]?.model.trim(), threads: cpus().length, memoryGb: Math.round(totalmem() / 2 ** 30), system: `${platform()} ${release()}`, node: process.version },
    note: 'Measured on a desktop computer, not in Forge. Other work ran on it at the same time. Forge functions have a slower processor, so measure there again before any of these is shown.',
    numbers,
  };
  mkdirSync(at('../../docs/numbers'), { recursive: true });
  writeFileSync(at('../../docs/numbers/a.json'), `${JSON.stringify(record, null, 2)}\n`);
  for (const { id, value, unit } of numbers) console.log(`${id.padEnd(36)} ${value} ${unit}`);
} finally {
  rmSync(folder, { recursive: true, force: true });
}
