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

/** Lists this app's uploaded builds as JSON. */
export const BUILD_LIST = 'forge build list --json --non-interactive --limit 100';

/**
 * Whether forge's list of builds holds a build with this tag (tags are case-insensitive). True or false only when the
 * list could be read as JSON; undefined when it could not, so that the caller stops instead of guessing.
 */
export function hasBuildTag(text, tag) {
  const start = text.search(/[[{]/);
  if (start < 0) return undefined;
  let list;
  try {
    list = JSON.parse(text.slice(start));
  } catch {
    return undefined;
  }
  const want = tag.toLowerCase();
  const holds = (value) => {
    if (Array.isArray(value)) return value.some(holds);
    if (!value || typeof value !== 'object') return false;
    return Object.entries(value).some(([key, inner]) =>
      (/tag/i.test(key) && typeof inner === 'string' && inner.toLowerCase() === want) || holds(inner));
  };
  return holds(list);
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
  run('The build', 'node scripts/build-app.mjs', root);
  if (cleanCommit('after the build') !== commit) stop('The commit changed during the build. Nothing was deployed.');

  const short = git('rev-parse', '--short=7', commit);
  const folder = listing ? listingCopy(app, manifest) : app;
  // Only lint and deploy take the environment and its permission approval.
  const flags = `--non-interactive --environment ${environment}${approve ? ' --approve MAJOR_VERSION_RULE' : ''}`;
  const lint = `forge lint ${flags}`;
  const builds = BUILD_LIST;
  const build = `forge build --tag ${short} --non-interactive`;
  const deploy = `forge deploy --tag ${short} ${flags}`;
  if (dryRun) {
    for (const command of [lint, builds, build, deploy]) console.log(`Would run in ${relative(root, folder)}: ${command}`);
    removeCopy();
    console.log('Dry run. Nothing was deployed.');
    return;
  }
  run('forge lint', lint, folder);
  // A tag names one build of this app, and a build works in every environment. So the second environment that gets the
  // same commit deploys the build the first one made: building again would stop on the tag that is already taken.
  const listed = spawnSync(builds, { cwd: folder, encoding: 'utf8', shell: true });
  if (listed.status !== 0) stop(`forge build list ended with code ${listed.status ?? listed.error?.message}. Nothing was deployed.`);
  const built = hasBuildTag(listed.stdout, short);
  if (built === undefined) stop('Could not read the list of builds that forge gave. Nothing was deployed.');
  if (built) console.log(`Build ${short} is already uploaded for this app. Deploying that build.`);
  else run('forge build', build, folder);
  if (cleanCommit('after forge build') !== commit) stop('The commit changed during forge build. Nothing was deployed.');
  run('forge deploy', deploy, folder);
  if (!listing) {
    console.log(`Deployed ${short} to ${environment}.`);
    return;
  }
  if (!removeCopy()) stop(`Deployed ${short} to ${environment} as the listing copy, but its folder is still there.`);
  console.log(`Deployed ${short} to ${environment} as the listing copy, app ${LISTING_APP}.`);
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
