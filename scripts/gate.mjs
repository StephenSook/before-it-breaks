// The one check script. Builders, the push hook and the hosted checks all run it.
//
//   node scripts/gate.mjs light    on every pull request, and here before you hand work over
//   node scripts/gate.mjs heavy    on main and before a release
//
//   --only a,b    run some checks while you work. Never counts as a full run
//   --exact       also stop when something is not committed (the push hook uses this)
//   --ref name    another branch or tag name to check (the push hook uses this)
//   --tag id      a tag that goes out with this push (the push hook uses this)
//
// One line for each check. The evidence goes to .gate/<commit>.json, and each
// program's own output to .gate/<commit>/<check>.log. The exit code is 0 only
// when nothing failed, nothing was skipped and every floor in gate.config.json
// was reached. "not run here" and "none yet" are never counted as ok.
import { execFile } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { parseArgs } from 'node:util';
import { CHECKS } from './lib/checks.mjs';
import { failureLines } from './lib/failures.mjs';
import { readRepo } from './lib/repo.mjs';
import { git, runProgram } from './lib/run.mjs';

const isCheck = (name) => CHECKS.some((check) => check.name === name);

function readArguments() {
  const { values, positionals } = parseArgs({
    allowPositionals: true,
    options: {
      only: { type: 'string' },
      exact: { type: 'boolean', default: false },
      ref: { type: 'string', multiple: true, default: [] },
      tag: { type: 'string', multiple: true, default: [] },
    },
  });
  const [mode, ...rest] = positionals;
  if (!['light', 'heavy'].includes(mode) || rest.length) throw new Error('say light or heavy');
  const only = values.only?.split(',').map((name) => name.trim());
  for (const name of only ?? []) if (!isCheck(name)) throw new Error(`no check is called "${name}"`);
  return { mode, only, exact: values.exact || mode === 'heavy', refs: values.ref, tags: values.tag };
}

function readConfig(root) {
  const config = JSON.parse(fs.readFileSync(path.join(root, 'gate.config.json'), 'utf8'));
  const { floors, commitPeople, auditAllow } = config;
  if (!floors || !commitPeople?.author?.length || !commitPeople?.committer?.length || !Array.isArray(auditAllow)) {
    throw new Error('gate.config.json is not complete');
  }
  for (const [name, floor] of Object.entries(floors)) {
    if (!isCheck(name) || !Number.isInteger(floor) || floor < 0) throw new Error(`gate.config.json has a broken floor: "${name}"`);
  }
  return config;
}

/** Reads one of the person's own Windows settings. The value is handed on and never printed or saved. */
const windowsSetting = (name) =>
  new Promise((resolve) => {
    execFile('reg', ['query', 'HKCU\\Environment', '/v', name], { windowsHide: true }, (error, text) => {
      resolve(error ? undefined : /REG_(?:EXPAND_)?SZ\s+(.+?)\s*$/m.exec(text)?.[1]);
    });
  });

/** What one check can use. Every program it starts is written down with its exit code. */
function contextFor(check, shared) {
  const log = path.join(shared.folder, `${check.name}.log`);
  fs.writeFileSync(log, '');
  const commands = [];
  const program = async (command, args, options = {}) => {
    const result = await runProgram(command, args, { cwd: shared.root, log, ...options });
    commands.push(result);
    return result;
  };
  return {
    ...shared,
    name: check.name,
    commands,
    program,
    node: (script, args, options) => program(process.execPath, [script, ...args], options),
    file: (name) => {
      const full = path.join(shared.folder, name);
      fs.rmSync(full, { force: true }); // an old report must never be read as a new one
      return full;
    },
    note: (text) => text && fs.appendFileSync(log, `${text}\n`),
    readLog: () => fs.readFileSync(log, 'utf8'),
    windowsSetting,
  };
}

function judge(outcome, floor) {
  if (outcome.notHere) return { status: 'not run here', note: outcome.notHere };
  if (outcome.absent) {
    if (floor > 0) return { status: 'FAIL', count: 0, note: `${outcome.absent}, and the floor is ${floor}` };
    return { status: 'none yet', note: outcome.absent };
  }
  const { count, unit, note } = outcome;
  const problems = [...outcome.problems];
  if (count < floor) problems.push(`only ${count} ${unit}, the floor is ${floor}`);
  if (problems.length) return { status: 'FAIL', count, unit, note: problems.join('. ') };
  return { status: 'ok', count, unit, ...(note ? { note } : {}) };
}

async function runCheck(check, shared) {
  const started = performance.now();
  const ctx = contextFor(check, shared);
  const floor = shared.config.floors[check.name] ?? 0;
  let verdict;
  try {
    verdict = judge(await check.run(ctx), floor);
  } catch (error) {
    ctx.note(String(error.stack));
    verdict = { status: 'FAIL', count: 0, note: error.message };
  }
  const seconds = Number(((performance.now() - started) / 1000).toFixed(1));
  return { name: check.name, ...verdict, floor, seconds, commands: ctx.commands };
}

const WIDTH = Math.max(...CHECKS.map((check) => check.name.length));

function print(result) {
  const unit = result.count === 1 ? result.unit?.replace(/s$/, '') : result.unit;
  const count = result.count === undefined ? '-' : `${result.count} ${unit ?? ''}`.trim();
  const cells = [result.name.padEnd(WIDTH), result.status.padEnd(12), count.padEnd(13), `${result.seconds}s`.padEnd(6), result.note ?? ''];
  console.log(cells.join(' ').trimEnd());
}

/** Hosted checks throw their files away, so show which tests failed and the end of a failed log there. */
function printLog(result, folder) {
  const text = fs.readFileSync(path.join(folder, `${result.name}.log`), 'utf8');
  const failures = failureLines(text);
  const named = failures.length ? `Failed tests:\n${failures.join('\n')}\nEnd of the log:\n` : '';
  console.log(`::group::${result.name} log\n${named}${text.split('\n').slice(-80).join('\n')}\n::endgroup::`);
}

function choose({ mode, only, exact }) {
  if (only) return CHECKS.filter((check) => only.includes(check.name));
  return CHECKS.filter((check) => (check.exact ? exact : !check.heavy || mode === 'heavy'));
}

/**
 * The maker keeps .private in the first clone. Every worktree of that clone shares its git folder, so a worktree
 * made without a copy of .private is still the maker's, and its checks still need the list.
 */
async function makerClone(root) {
  if (fs.existsSync(path.join(root, '.private'))) return true;
  const shared = (await git(root, ['rev-parse', '--path-format=absolute', '--git-common-dir'])).trim();
  return fs.existsSync(path.join(path.dirname(shared), '.private'));
}

async function main(asked) {
  // The push hook is never a hosted run, whatever its environment says.
  const pushHook = process.env.BIB_PUSH_HOOK === '1';
  const hosted = Boolean(process.env.GITHUB_ACTIONS) && !pushHook;
  const repo = await readRepo(process.cwd(), { heavy: asked.mode === 'heavy', base: 'origin/main', tags: asked.tags });
  const config = readConfig(repo.root);
  const folder = path.join(repo.root, '.gate', repo.sha);
  fs.mkdirSync(folder, { recursive: true });
  // A copy cloned from the public repository has no .private folder and no Forge sign-in to our app, so the two
  // checks that need them step aside there and say why. The push hook never counts as a copy.
  const publicCopy = !hosted && !pushHook && !(await makerClone(repo.root));
  const shared = { root: repo.root, repo, folder, hosted, publicCopy, refs: asked.refs, config };
  const before = await repo.changed();
  const startedAt = new Date().toISOString();

  console.log(`${asked.mode} checks, commit ${repo.sha.slice(0, 7)}${before.length ? `, changed or new files: ${before.length}` : ''}`);
  const checks = [];
  for (const check of choose(asked)) {
    const result = await runCheck(check, shared);
    checks.push(result);
    print(result);
    if (hosted && result.status === 'FAIL') printLog(result, folder);
  }

  const moved = (await git(repo.root, ['rev-parse', 'HEAD'])).trim() !== repo.sha;
  const failed = checks.filter((check) => check.status === 'FAIL').map((check) => check.name);
  const good = checks.filter((check) => check.status === 'ok').length;
  const partial = Boolean(asked.only);
  const clean = before.length === 0 && (await repo.changed()).length === 0;
  // A part run may hold only checks that don't run here. A full run must have passed something.
  const passed = failed.length === 0 && !moved && (good > 0 || partial);

  if (!partial) {
    const file = path.join(repo.root, '.gate', `${repo.sha}.json`);
    const saved = fs.existsSync(file) ? JSON.parse(fs.readFileSync(file, 'utf8')) : {};
    const run = { passed, clean, partial, hosted, branch: repo.branch, startedAt, node: process.version, checks };
    fs.writeFileSync(file, `${JSON.stringify({ ...saved, sha: repo.sha, [asked.mode]: run }, null, 2)}\n`);
  }

  const commit = repo.sha.slice(0, 7);
  if (moved) console.log('FAILED: the commit changed while the checks ran. Run them again.');
  else if (!passed) console.log(`FAILED: ${failed.join(', ') || 'no check ran'}. Logs are in .gate/${repo.sha}/`);
  else if (partial) console.log(`PART RUN: ${good} of ${checks.length} asked checks are ok. This is not a full run.`);
  else if (!clean) console.log(`PASSED: ${good} checks, but some files are not committed, so commit ${commit} is not proven yet.`);
  else console.log(`PASSED: ${good} checks on commit ${commit}.`);
  return passed ? 0 : 1;
}

let asked;
try {
  asked = readArguments();
} catch (error) {
  console.error(`The check script stopped: ${error.message}. The top of scripts/gate.mjs says how to use it.`);
  process.exitCode = 2;
}
if (asked) {
  try {
    process.exitCode = await main(asked);
  } catch (error) {
    console.error(`The check script stopped: ${error.message}`);
    process.exitCode = 1;
  }
}
