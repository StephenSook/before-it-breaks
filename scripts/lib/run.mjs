// Starts other programs. No shell and no pipe: every exit code is the program's own.
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

const MINUTE = 60_000;
const windows = process.platform === 'win32';

/**
 * This process's settings without the ones Git gives to its hooks. With those
 * left in, a Git command in another folder would work on the wrong repo.
 */
export function cleanEnv() {
  const env = { ...process.env };
  for (const name of Object.keys(env)) {
    if (/^GIT_(DIR|WORK_TREE|INDEX_FILE|PREFIX|COMMON_DIR|OBJECT_DIRECTORY|QUARANTINE_PATH|NAMESPACE)$/.test(name)) delete env[name];
    if (/^(VITEST|JEST|NODE_V8_COVERAGE|NODE_ENV$|NODE_TEST)/.test(name)) delete env[name];
  }
  env.GIT_NO_REPLACE_OBJECTS = '1'; // read what a push would really send
  env.NO_COLOR = '1';
  env.FORCE_COLOR = '0';
  return env;
}

function stop(child) {
  if (windows) spawn('taskkill', ['/pid', String(child.pid), '/t', '/f'], { stdio: 'ignore', windowsHide: true });
  else child.kill('SIGKILL');
}

/**
 * Runs one program and waits for it. Its output goes straight to the log file,
 * or standard output to `out` when a program prints its report there.
 * A program that never started, was killed or ran out of time has no exit code
 * and gets a `problem` instead, so it can never look like a pass.
 */
export function runProgram(command, args, { cwd, log, out, env = {}, minutes = 20 }) {
  const name = [path.basename(command), ...args].join(' ');
  fs.mkdirSync(path.dirname(log), { recursive: true });
  const logFile = fs.openSync(log, 'a');
  fs.writeSync(logFile, `$ ${name}\n`);
  const outFile = out ? fs.openSync(out, 'w') : logFile;
  return new Promise((resolve) => {
    let late = false;
    let settled = false;
    const finish = (exitCode, problem) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      fs.writeSync(logFile, `\n[exit ${exitCode ?? 'none'}${problem ? `, ${problem}` : ''}]\n`);
      fs.closeSync(logFile);
      if (out) fs.closeSync(outFile);
      resolve({ command: name, exitCode, ...(problem ? { problem } : {}) });
    };
    const child = spawn(command, args, {
      cwd,
      env: { ...cleanEnv(), ...env },
      stdio: ['ignore', outFile, logFile],
      windowsHide: true,
    });
    const timer = setTimeout(() => {
      late = true;
      stop(child);
    }, minutes * MINUTE);
    child.on('error', (error) => finish(null, `could not run: ${error.code ?? error.message}`));
    child.on('close', (code, signal) => {
      if (late) finish(null, `could not run to the end: stopped after ${minutes} minutes`);
      else if (code === null) finish(null, `could not run to the end: ${signal}`);
      else finish(code);
    });
  });
}

/** Runs a Git command and gives back its bytes. Throws when Git says no. */
export function gitBytes(cwd, args, input) {
  return new Promise((resolve, reject) => {
    const stdin = input === undefined ? 'ignore' : 'pipe';
    const child = spawn('git', args, { cwd, env: cleanEnv(), stdio: [stdin, 'pipe', 'pipe'], windowsHide: true });
    const out = [];
    const err = [];
    child.stdout.on('data', (part) => out.push(part));
    child.stderr.on('data', (part) => err.push(part));
    child.stdin?.on('error', () => {}); // Git closed early. Its exit code says why
    child.stdin?.end(input);
    child.on('error', (error) => reject(new Error(`could not run git: ${error.code ?? error.message}`)));
    child.on('close', (code) => {
      if (code === 0) resolve(Buffer.concat(out));
      else reject(new Error(`git ${args[0]} gave ${code}: ${Buffer.concat(err).toString('utf8').trim().slice(0, 300)}`));
    });
  });
}

/** The same, as text. */
export const git = async (cwd, args, input) => (await gitBytes(cwd, args, input)).toString('utf8');

/** A script that ships inside an installed package, run with this Node. */
export function packageScript(root, file) {
  const full = path.join(root, 'node_modules', file);
  if (!fs.existsSync(full)) throw new Error(`could not run: node_modules/${file} is missing. Run npm ci first`);
  return full;
}

function onPath(names) {
  for (const folder of (process.env.PATH ?? process.env.Path ?? '').split(path.delimiter)) {
    for (const name of names) {
      const full = path.join(folder.replaceAll('"', ''), name);
      if (folder && fs.existsSync(full)) return full;
    }
  }
  return undefined;
}

/**
 * Programs that npm installs are small `.cmd` files on Windows, and Node won't
 * start those without a shell. So find the JavaScript file behind them.
 */
function scriptBehind(name, inside) {
  const found = onPath(windows ? [`${name}.cmd`] : [name]);
  if (!found) throw new Error(`could not run: ${name} is not installed`);
  if (!windows) return fs.realpathSync(found);
  const script = path.join(path.dirname(found), 'node_modules', inside);
  if (!fs.existsSync(script)) throw new Error(`could not run: no ${name} script next to ${found}`);
  return script;
}

export const npmScript = () => scriptBehind('npm', 'npm/bin/npm-cli.js');
export const forgeScript = () => scriptBehind('forge', '@forge/cli/out/bin/cli.js');
