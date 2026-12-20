// Runs the checks that only help before a push, on the exact commit that goes out: once a private word, a key or a
// person's name is public, it stays public. It also runs the quick checks of the code. The tests run on the hosted
// runner for every pull request, and nothing merges before they pass.
// Git starts this in the worktree that pushes, and sends one line for each
// branch or tag: local name, local commit, remote name, remote commit.
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { cleanEnv, git } from './run.mjs';

const HERE = ['plain-text', 'banned-characters', 'private-words', 'commit-messages', 'commit-people', 'secrets', 'types', 'lint', 'rust-style', 'clean-tree'];

const gate = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'gate.mjs');

async function main() {
  const root = process.cwd();
  const pushed = fs
    .readFileSync(0, 'utf8')
    .split('\n')
    .filter(Boolean)
    .map((line) => line.split(' '))
    .filter(([, sha]) => !/^0+$/.test(sha)); // all zeros means a branch is being deleted
  if (pushed.length === 0) return 0;

  const head = (await git(root, ['rev-parse', 'HEAD'])).trim();
  const tags = [];
  for (const [name, sha] of pushed) {
    if ((await git(root, ['cat-file', '-t', sha])).trim() === 'tag') tags.push('--tag', sha);
    const commit = (await git(root, ['rev-parse', `${sha}^{commit}`])).trim();
    if (commit === head) continue;
    console.error(`Push stopped: ${name} is not the commit this folder has open. Push it from the folder that does.`);
    return 1;
  }

  const refs = pushed.flatMap(([name, , remote]) => ['--ref', name, '--ref', remote]);
  const env = cleanEnv();
  // This is never a hosted run, so no check may step aside. Windows reads names in any case, so drop every spelling.
  for (const name of Object.keys(env)) if (name.toUpperCase() === 'GITHUB_ACTIONS') delete env[name];
  env.BIB_PUSH_HOOK = '1'; // nor a public copy: a missing private list stops the push
  return new Promise((resolve) => {
    const child = spawn(process.execPath, [gate, 'light', '--exact', '--only', HERE.join(','), ...refs, ...tags], { cwd: root, env, stdio: ['ignore', 'inherit', 'inherit'] });
    child.on('error', () => resolve(1));
    child.on('close', (code) => resolve(code ?? 1));
  });
}

let code = 1;
try {
  code = await main();
} catch (error) {
  console.error(error.message);
}
if (code !== 0) console.error('Push stopped. Nothing left this computer.');
process.exitCode = code;
