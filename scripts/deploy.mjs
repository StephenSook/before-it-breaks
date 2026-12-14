// Puts the app on one Forge environment, always from a commit, so we can always say which code is live.
//
// usage: node scripts/deploy.mjs --env development|staging|production [--approve-new-permissions]
//
// Forge stops a deploy that asks for new permissions and says what changed, because every site then has to approve the
// app again. --approve-new-permissions lets it through on development. Anywhere else a person has to read the change.

import { spawnSync } from 'node:child_process';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const ENVIRONMENTS = ['development', 'staging', 'production'];
const root = fileURLToPath(new URL('..', import.meta.url));

function stop(message, code = 1) {
  console.error(message);
  process.exit(code);
}

function git(...args) {
  const run = spawnSync('git', args, { cwd: root, encoding: 'utf8' });
  if (run.status !== 0) stop(`git ${args[0]} did not work, so nothing was deployed.\n${run.stderr ?? run.error?.message ?? ''}`);
  return run.stdout.trim();
}

/** The commit we are on. Stops when any file is different from it, also a new one that git does not know yet. */
function cleanCommit(when) {
  const changes = git('status', '--porcelain', '--untracked-files=all');
  if (changes !== '') stop(`These files are not committed ${when}. Nothing was deployed.\n${changes}`);
  return git('rev-parse', 'HEAD');
}

function run(name, command, cwd) {
  const done = spawnSync(command, { cwd, stdio: 'inherit', shell: true });
  if (done.status !== 0) stop(`${name} ended with code ${done.status ?? done.error?.message}. Stopped.`);
}

const [flag, environment, approve, ...rest] = process.argv.slice(2);
if (flag !== '--env' || !ENVIRONMENTS.includes(environment) || ![undefined, '--approve-new-permissions'].includes(approve) || rest.length > 0) {
  stop(`usage: node scripts/deploy.mjs --env ${ENVIRONMENTS.join('|')} [--approve-new-permissions]`, 2);
}

if (approve && environment !== 'development') {
  stop(`New permissions on ${environment} reach real sites. Run this without --approve-new-permissions to see what changed. A person then decides and deploys by hand.`);
}

const commit = cleanCommit('yet');
run('The build', 'node scripts/build-app.mjs', root);
if (cleanCommit('after the build') !== commit) stop('The commit changed during the build. Nothing was deployed.');

const app = join(root, 'app');
// Forge's lint also fails on new permissions, so both commands get the same words.
const words = `--non-interactive --environment ${environment}${approve ? ' --approve MAJOR_VERSION_RULE' : ''}`;
run('forge lint', `forge lint ${words}`, app);
run('forge deploy', `forge deploy ${words}`, app);
console.log(`Deployed ${git('rev-parse', '--short=7', commit)} to ${environment}.`);
