// Puts the app on one Forge environment, always from a commit, so we can always say which code is live.
//
// usage: node scripts/deploy.mjs --env development|staging|production [--as listing] [--approve-new-permissions] [--dry-run]
//
// Forge stops a deploy that asks for new permissions and says what changed, because every site then has to approve the
// app again. --approve-new-permissions lets it through on development. Anywhere else a person has to read the change.
//
// --as listing puts the same commit on a second app, the copy that is listed on the Atlassian Marketplace. A listed app
// can no longer be shared by an installation link, so the shared app and the listed app must be two apps. The manifest
// in git keeps the first app id. Only a copy of the built app gets the second id, and the copy is removed again, also
// when a step fails.
//
// --dry-run builds and checks everything, then prints the Forge commands instead of running them.

import { spawnSync } from 'node:child_process';
import { createHash, randomBytes } from 'node:crypto';
import { cpSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';

const ENVIRONMENTS = ['development', 'staging', 'production'];
const USAGE = `usage: node scripts/deploy.mjs --env ${ENVIRONMENTS.join('|')} [--as listing] [--approve-new-permissions] [--dry-run]`;
/** The second app, the one that is listed on the Marketplace. */
export const LISTING_APP = '097fb0b2-e261-4693-84cb-e2b9e42965f2';
/** The one line of a manifest that holds the app id. */
const ID_LINE = /^(\s+id:\s*ari:cloud:ecosystem::app\/)([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})(\s*)$/;
const root = fileURLToPath(new URL('..', import.meta.url));

/**
 * The tag of one upload: the short commit, the time of this run in UTC and four random hex digits, such as
 * cb2c2ae-20261216-053012-9f3a. Forge keeps a tag for good and lets it name only one build of an app, so every run
 * uploads its own build under its own tag. A build is never reused: an upload that went wrong never comes back under a
 * later run, and the second environment of one commit (or a second run in the same second) never stops on a taken tag.
 */
export function buildTag(short, now = new Date(), random = randomBytes(2).toString('hex')) {
  const stamp = now.toISOString().slice(0, 19).replace(/[-:]/g, '').replace('T', '-');
  return `${short}-${stamp}-${random}`;
}

/** Every file under a folder except inside node_modules, which forge itself fills while it builds. */
function ownFiles(folder, under = '') {
  const found = [];
  for (const entry of readdirSync(join(folder, under), { withFileTypes: true })) {
    const path = under ? `${under}/${entry.name}` : entry.name;
    if (entry.isDirectory()) {
      if (entry.name !== 'node_modules') found.push(...ownFiles(folder, path));
    } else if (entry.isFile()) found.push(path);
  }
  return found.sort();
}

/**
 * A fingerprint of the files that forge uploads from a folder: the committed ones and the built ones that git ignores
 * (node_modules aside, which forge installs itself). Taken after the build, before the upload and after it: a
 * difference means another process changed the app while it was checked or uploaded.
 */
export function folderPrint(folder) {
  const hash = createHash('sha256');
  for (const path of ownFiles(folder)) {
    const bytes = readFileSync(join(folder, path));
    const name = path.replaceAll('\\', '/');
    hash.update(`${name.length}:${name}${bytes.length}:`);
    hash.update(bytes);
  }
  return hash.digest('hex');
}

/** The app id in a manifest. Exactly one line may hold it. */
export function appIdOf(manifest) {
  const found = manifest
    .split('\n')
    .map((line) => ID_LINE.exec(line))
    .filter(Boolean);
  if (found.length !== 1) throw new Error(`app/manifest.yml must have exactly one app id line. It has ${found.length}.`);
  return found[0][2];
}

/** The same manifest with only its app id changed. */
export function withAppId(manifest, id) {
  return manifest
    .split('\n')
    .map((line) => line.replace(ID_LINE, (_, start, _old, end) => start + id + end))
    .join('\n');
}

/** True only when `copy` is `manifest` with its app id line changed to `id`, and every other line the same. */
export function onlyAppIdDiffers(manifest, copy, id) {
  const [before, after] = [manifest.split('\n'), copy.split('\n')];
  if (before.length !== after.length) return false;
  const changed = before.flatMap((line, at) => (line === after[at] ? [] : [at]));
  if (changed.length !== 1) return false;
  const [from, to] = [ID_LINE.exec(before[changed[0]]), ID_LINE.exec(after[changed[0]])];
  return Boolean(from && to && to[2] === id && from[1] === to[1] && from[3] === to[3]);
}

/** Every file under a folder, as paths from that folder. */
function filesIn(folder) {
  return readdirSync(folder, { recursive: true })
    .map(String)
    .filter((path) => statSync(join(folder, path)).isFile())
    .sort();
}

/** True when both folders hold the same files with the same bytes, apart from manifest.yml. */
export function sameFilesApartFromManifest(app, copy) {
  const [mine, theirs] = [filesIn(app), filesIn(copy)];
  if (mine.join('\n') !== theirs.join('\n')) return false;
  return mine.every((path) => path === 'manifest.yml' || readFileSync(join(app, path)).equals(readFileSync(join(copy, path))));
}

/** The folder of the listing copy while it is on disk. */
let copy;

/**
 * Removes a folder and says whether it is gone. On Windows a folder that forge or a virus scanner still holds makes
 * rmSync throw EBUSY even after its retries; that must reach the caller as "still there", never as a crash after a
 * deploy that already worked.
 */
export function removeFolder(folder, remove = rmSync) {
  try {
    remove(folder, { recursive: true, force: true, maxRetries: 10, retryDelay: 300 });
  } catch {
    // Checked below.
  }
  return !existsSync(folder);
}

/** Removes the listing copy, if there is one. Says so when it is still there afterwards. */
function removeCopy() {
  if (copy === undefined) return true;
  const folder = copy;
  copy = undefined;
  if (removeFolder(folder)) return true;
  console.error(`Could not remove the listing copy in ${relative(root, folder)}. Remove it by hand.`);
  return false;
}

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

function readCheckRuns(commit) {
  if (!/^[0-9a-f]{40}$/.test(commit)) throw new Error('Invalid commit');
  const path = `repos/StephenSook/before-it-breaks/commits/${commit}/check-runs`;
  const result = spawnSync(`gh api ${path} --paginate --slurp`, { cwd: root, shell: true, encoding: 'utf8', timeout: 60_000 });
  if (result.status !== 0) throw new Error('GitHub did not answer');
  const pages = JSON.parse(result.stdout);
  const runs = pages.flatMap(page => page.check_runs);
  if (!pages.length || pages.some(page => !Array.isArray(page.check_runs) || page.total_count !== runs.length)) {
    throw new Error('Incomplete check results');
  }
  return runs;
}

// These runs attach to whatever commit main points at when they start, so they say nothing about that commit's code:
// the daily public-page monitor and the phone simulator run started by hand.
const NOT_GATING = new Set(['public pages and links', 'read a printed square on the iPhone simulator']);

export function productionChecks(commit, read = readCheckRuns) {
  let runs;
  try {
    runs = read(commit);
  } catch {
    throw new Error(`Could not read GitHub checks for ${commit}. Check your connection and sign in with gh.`);
  }
  runs = runs.filter(run => !NOT_GATING.has(run?.name));
  if (runs.length < 4) throw new Error(`Expected at least 4 checks for ${commit}. Found ${runs.length}.`);
  if (runs.some(run => run?.head_sha !== commit)) throw new Error(`The checks do not all match commit ${commit}.`);
  for (const name of ['gate', 'heavy checks', 'browser tests']) {
    if (!runs.some(run => run.name === name)) throw new Error(`Missing check "${name}" for ${commit}.`);
  }
  for (const run of runs) {
    if (run.status !== 'completed' || run.conclusion !== 'success') {
      throw new Error(`Check "${run.name}" has not passed for ${commit}.`);
    }
  }
  return `${runs.length} checks passed for ${commit}.`;
}

function run(name, command, cwd) {
  const done = spawnSync(command, { cwd, stdio: 'inherit', shell: true });
  if (done.status !== 0) stop(`${name} ended with code ${done.status ?? done.error?.message}. Stopped.`);
}

/** The words after `--env <environment>`, each at most once. Anything else stops with the usage. */
function readWords(words) {
  const [flag, environment, ...rest] = words;
  if (flag !== '--env' || !ENVIRONMENTS.includes(environment)) stop(USAGE, 2);
  const options = { environment, approve: false, listing: false, dryRun: false };
  for (let at = 0; at < rest.length; at += 1) {
    if (rest[at] === '--as' && rest[at + 1] === 'listing' && !options.listing) {
      options.listing = true;
      at += 1;
    } else if (rest[at] === '--approve-new-permissions' && !options.approve) options.approve = true;
    else if (rest[at] === '--dry-run' && !options.dryRun) options.dryRun = true;
    else stop(USAGE, 2);
  }
  return options;
}

/**
 * Copies the built app into build/, where git, the type check and the tests do not look, and gives the copy the listing
 * app id. Stops when the copy is anything other than app/ with that one line changed.
 */
function listingCopy(app, manifest) {
  process.on('exit', removeCopy);
  for (const signal of ['SIGINT', 'SIGTERM', 'SIGHUP']) process.on(signal, () => stop('Stopped by hand. Nothing more was run.', 130));
  mkdirSync(join(root, 'build'), { recursive: true });
  copy = mkdtempSync(join(root, 'build', 'listing-app-'));
  cpSync(app, copy, { recursive: true });
  writeFileSync(join(copy, 'manifest.yml'), withAppId(manifest, LISTING_APP));
  if (!onlyAppIdDiffers(manifest, readFileSync(join(copy, 'manifest.yml'), 'utf8'), LISTING_APP) || !sameFilesApartFromManifest(app, copy)) {
    stop('The copy of the app is not app/ with only its id changed. Nothing was deployed.');
  }
  console.log(`Made a copy of app/ in ${relative(root, copy)}. Only its app id differs: ${appIdOf(manifest)} became ${LISTING_APP}.`);
  return copy;
}

function main(words) {
  const { environment, approve, listing, dryRun } = readWords(words);
  if (approve && environment !== 'development') {
    stop(`New permissions on ${environment} reach real sites. Run this without --approve-new-permissions to see what changed. A person then decides and deploys by hand.`);
  }

  const commit = cleanCommit('yet');
  const app = join(root, 'app');
  let manifest;
  if (listing) {
    manifest = readFileSync(join(app, 'manifest.yml'), 'utf8');
    let id;
    try {
      id = appIdOf(manifest);
    } catch (error) {
      stop(`${error.message} Nothing was deployed.`);
    }
    if (id === LISTING_APP) stop('app/manifest.yml already has the listing app id. Nothing was deployed.');
  }
  if (environment === 'production') {
    try {
      console.log(productionChecks(commit));
    } catch (error) {
      stop(`${error.message} Nothing was deployed.`);
    }
  }
  run('The build', 'node scripts/build-app.mjs', root);
  if (cleanCommit('after the build') !== commit) stop('The commit changed during the build. Nothing was deployed.');

  const short = git('rev-parse', '--short=7', commit);
  const folder = listing ? listingCopy(app, manifest) : app;
  // Only lint and deploy take the environment and its approvals: a new major version and the agent's system user change.
  const flags = `--non-interactive --environment ${environment}${approve ? ' --approve MAJOR_VERSION_RULE SYSTEM_USER_CHANGE_RULE' : ''}`;
  const tag = buildTag(short);
  const lint = `forge lint ${flags}`;
  const build = `forge build --tag ${tag} --non-interactive`;
  const deploy = `forge deploy --tag ${tag} ${flags}`;
  if (dryRun) {
    for (const command of [lint, build, deploy]) console.log(`Would run in ${relative(root, folder)}: ${command}`);
    removeCopy();
    console.log('Dry run. Nothing was deployed.');
    return;
  }
  // Git sees the committed files; the print also covers the built files that git ignores.
  const built = folderPrint(folder);
  run('forge lint', lint, folder);
  // Checked again just before the upload, so that nothing changed while lint ran, and once more after it.
  if (cleanCommit('before forge build') !== commit) stop('The commit changed during forge lint. Nothing was deployed.');
  if (folderPrint(folder) !== built) stop('The built app changed during forge lint. Nothing was deployed.');
  run('forge build', build, folder);
  if (cleanCommit('after forge build') !== commit) stop(`The commit changed during forge build. Nothing was deployed. Build ${tag} is never used again.`);
  if (folderPrint(folder) !== built) stop(`The built app changed during forge build. Nothing was deployed. Build ${tag} is never used again.`);
  run('forge deploy', deploy, folder);
  if (!listing) {
    console.log(`Deployed ${short} to ${environment} as build ${tag}.`);
    return;
  }
  if (!removeCopy()) stop(`Deployed ${short} to ${environment} as the listing copy, but its folder is still there.`);
  console.log(`Deployed ${short} to ${environment} as the listing copy, app ${LISTING_APP}, build ${tag}.`);
}

/** True when node started this file, false when a test imports it. */
function startedHere() {
  try {
    return process.argv[1] !== undefined && realpathSync.native(process.argv[1]) === realpathSync.native(fileURLToPath(import.meta.url));
  } catch {
    return false;
  }
}

if (startedHere()) main(process.argv.slice(2));
