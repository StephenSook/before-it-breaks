import { spawnSync } from 'node:child_process';
import { chmodSync, copyFileSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, delimiter, dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { appIdOf, BUILD_LIST, hasBuildTag, LISTING_APP, onlyAppIdDiffers, removeFolder, sameFilesApartFromManifest, withAppId } from './deploy.mjs';

describe('hasBuildTag', () => {
  it('finds a tag in forge\'s JSON list, in any case, after a line of other text', () => {
    expect(hasBuildTag('Showing builds\n[{"tag":"ABC1234","created":"x"}]', 'abc1234')).toBe(true);
  });
  it('says no for an empty list and for a value that is not under a tag key', () => {
    expect(hasBuildTag('[]', 'abc1234')).toBe(false);
    expect(hasBuildTag('[{"id":"abc1234"}]', 'abc1234')).toBe(false);
  });
  it('gives no answer when the list is not JSON, so the deploy stops instead of guessing', () => {
    expect(hasBuildTag('No builds found.', 'abc1234')).toBe(undefined);
    expect(hasBuildTag('[{"tag": ', 'abc1234')).toBe(undefined);
  });
});

describe('removeFolder', () => {
  it('reports a folder that could not be removed instead of throwing', () => {
    const folder = mkdtempSync(join(tmpdir(), 'bib-busy-'));
    const busy = () => { throw Object.assign(new Error('resource busy or locked'), { code: 'EBUSY' }); };
    expect(removeFolder(folder, busy)).toBe(false);
    expect(existsSync(folder)).toBe(true);
    expect(removeFolder(folder)).toBe(true);
    expect(existsSync(folder)).toBe(false);
  });
});

// The real deploy script runs here in a small throwaway repo. Only `forge` and the build are stand-ins that write down each call.
let box, repo, calls, seen, log;
const said = () => (existsSync(calls) ? readFileSync(calls, 'utf8').trim().split('\n') : []);
/** What the stand-in forge found in the folder it was started in, once for each call. */
const forgeSaw = () => (existsSync(seen) ? readFileSync(seen, 'utf8').trim().split('\n').map((line) => JSON.parse(line)) : []);
/** Copies of the app that are still on disk. */
const leftovers = () => (existsSync(join(repo, 'build')) ? readdirSync(join(repo, 'build')) : []);
const git = (...args) => {
  const run = spawnSync('git', ['-c', 'user.name=test', '-c', 'user.email=test@example.invalid', ...args], { cwd: repo, encoding: 'utf8' });
  if (run.status !== 0) throw new Error(run.stderr);
  return run.stdout.trim();
};
const standIn = (body = '') => `import { appendFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
const args = process.argv.slice(2).join(' ');
${body}
`;

function deploy(...args) {
  const env = Object.fromEntries(Object.entries(process.env).filter(([name]) => name.toUpperCase() !== 'PATH'));
  env.PATH = join(box, 'bin') + delimiter + process.env.PATH;
  const run = spawnSync(process.execPath, ['scripts/deploy.mjs', ...args], { cwd: repo, encoding: 'utf8', env });
  return { code: run.status, text: run.stdout + run.stderr };
}

const JUDGES = '19d68ee0-6bcf-4267-b66d-f8e806285716';
const manifest = (id, more = '') => `# every module\nmodules: {}\napp:\n  id: ari:cloud:ecosystem::app/${id}\n  runtime:\n    name: nodejs24.x\n${more}`;

/** An app with an id, whose build writes a file that git ignores, like the real build does. */
function appWithId(text = manifest(JUDGES)) {
  writeFileSync(join(repo, '.gitignore'), 'app/src/dist/\nbuild/\n');
  writeFileSync(join(repo, 'app', 'manifest.yml'), text);
  writeFileSync(
    join(repo, 'scripts', 'build-app.mjs'),
    standIn(`${log}'build\\n'); mkdirSync('app/src/dist', { recursive: true }); writeFileSync('app/src/dist/index.js', 'export const page = 1;\\n');`),
  );
  git('add', '.');
  git('commit', '-q', '-m', 'an app with an id');
  return text;
}

beforeEach(() => {
  box = mkdtempSync(join(tmpdir(), 'bib-deploy-'));
  repo = join(box, 'repo');
  calls = join(box, 'calls.txt');
  seen = join(box, 'seen.txt');
  log = `appendFileSync(${JSON.stringify(calls)}, `;
  const look = `appendFileSync(${JSON.stringify(seen)}, JSON.stringify({ args, cwd: process.cwd(), manifest: existsSync('manifest.yml') ? readFileSync('manifest.yml', 'utf8') : null, built: existsSync('src/dist/index.js') }) + '\\n');`;
  mkdirSync(join(box, 'bin'));
  mkdirSync(join(repo, 'scripts'), { recursive: true });
  mkdirSync(join(repo, 'app'));
  writeFileSync(join(box, 'bin', 'forge.mjs'), standIn(`${log}'forge ' + args + '\\n'); ${look} if (args.startsWith('build list')) process.stdout.write(process.env.FORGE_BUILDS ?? '[]'); process.exit(args.startsWith(process.env.FORGE_FAILS ?? 'never') ? 1 : 0);`));
  writeFileSync(join(box, 'bin', 'forge.cmd'), '@node "%~dp0forge.mjs" %*\r\n');
  writeFileSync(join(box, 'bin', 'forge'), '#!/bin/sh\nexec node "$(dirname "$0")/forge.mjs" "$@"\n');
  chmodSync(join(box, 'bin', 'forge'), 0o755);
  copyFileSync(fileURLToPath(new URL('./deploy.mjs', import.meta.url)), join(repo, 'scripts', 'deploy.mjs'));
  writeFileSync(join(repo, 'scripts', 'build-app.mjs'), standIn(`${log}'build\\n');`));
  writeFileSync(join(repo, 'app', 'manifest.yml'), 'modules: {}\n');
  spawnSync('git', ['init', '-q', repo]);
  git('add', '.');
  git('commit', '-q', '-m', 'first');
});
afterEach(() => {
  delete process.env.FORGE_FAILS;
  delete process.env.FORGE_BUILDS;
  rmSync(box, { recursive: true, force: true });
});

vi.setConfig({ testTimeout: 60_000, hookTimeout: 60_000 });

function expectedCalls(environment, approval = '') {
  const tag = git('rev-parse', '--short=7', 'HEAD');
  return [
    'build',
    `forge lint --non-interactive --environment ${environment}${approval}`,
    BUILD_LIST,
    `forge build --tag ${tag} --non-interactive`,
    `forge deploy --tag ${tag} --non-interactive --environment ${environment}${approval}`,
  ];
}

describe('scripts/deploy.mjs', () => {
  it('builds, lints, deploys and names the commit, when everything is committed', () => {
    const { code, text } = deploy('--env', 'development');
    expect(text).toContain(`Deployed ${git('rev-parse', '--short=7', 'HEAD')} to development.`);
    expect(said()).toEqual(expectedCalls('development'));
    expect(code).toBe(0);
  });

  it.each([
    ['a changed file', () => writeFileSync(join(repo, 'app', 'manifest.yml'), 'modules: { a: 1 }\n'), 'app/manifest.yml'],
    ['a new file', () => writeFileSync(join(repo, 'app', 'new.ts'), ''), 'app/new.ts'],
    ['a deleted file', () => rmSync(join(repo, 'app', 'manifest.yml')), 'app/manifest.yml'],
    ['a change that is only staged', () => (writeFileSync(join(repo, 'app', 'new.ts'), ''), git('add', '.')), 'app/new.ts'],
  ])('refuses %s and starts nothing', (_, change, file) => {
    change();
    const { code, text } = deploy('--env', 'development');
    expect(text).toContain('not committed');
    expect(text).toContain(file);
    expect(said()).toEqual([]);
    expect(code).toBe(1);
  });

  it('refuses when the build itself changed a tracked file', () => {
    writeFileSync(join(repo, 'scripts', 'build-app.mjs'), standIn(`writeFileSync('app/manifest.yml', 'changed');`));
    git('commit', '-q', '-am', 'a build that changes the repo');
    const { code, text } = deploy('--env', 'development');
    expect(text).toContain('app/manifest.yml');
    expect(said()).toEqual([]);
    expect(code).toBe(1);
  });

  it('stops when forge build leaves an uncommitted change', () => {
    writeFileSync(join(box, 'bin', 'forge.mjs'), standIn(`
      ${log}'forge ' + args + '\\n');
      if (args.startsWith('build list')) process.stdout.write('[]');
      if (args.startsWith('build --tag')) writeFileSync('manifest.yml', 'changed');
    `));
    const { code, text } = deploy('--env', 'production');
    expect(text).toContain('not committed after forge build');
    expect(text).toContain('app/manifest.yml');
    expect(said()).toEqual(expectedCalls('production').slice(0, 4));
    expect(code).toBe(1);
  });

  it('stops if the commit changes during forge build even when the tree stays clean', () => {
    const before = git('rev-parse', 'HEAD');
    writeFileSync(join(box, 'bin', 'forge.mjs'), standIn(`
      import { execFileSync } from 'node:child_process';
      ${log}'forge ' + args + '\\n');
      if (args.startsWith('build list')) process.stdout.write('[]');
      if (args.startsWith('build --tag')) {
        execFileSync('git', ['-c', 'user.name=test', '-c', 'user.email=test@example.invalid', 'commit', '-q', '--allow-empty', '-m', 'new head']);
      }
    `));
    const expected = expectedCalls('development');
    const { code, text } = deploy('--env', 'development');
    expect(git('rev-parse', 'HEAD')).not.toBe(before);
    expect(text).toContain('The commit changed during forge build');
    expect(said()).toEqual(expected.slice(0, 4));
    expect(code).toBe(1);
  });

  it.each([
    ['lint', 2],
    ['build list', 3],
    ['build --tag', 4],
    ['deploy', 5],
  ])('stops and never says "Deployed" when forge %s fails', (step, count) => {
    process.env.FORGE_FAILS = step;
    const { code, text } = deploy('--env', 'development');
    expect(said()).toEqual(expectedCalls('development').slice(0, count));
    expect(text).not.toContain('Deployed');
    expect(code).toBe(1);
  });

  it('deploys the build this commit already has, without building it again (the second environment of one commit)', () => {
    process.env.FORGE_BUILDS = JSON.stringify([{ tag: git('rev-parse', '--short=7', 'HEAD').toUpperCase() }]);
    const { code, text } = deploy('--env', 'production');
    const calls = expectedCalls('production');
    expect(said()).toEqual([calls[0], calls[1], calls[2], calls[4]]);
    expect(text).toContain('already uploaded for this app');
    expect(text).toContain(`Deployed ${git('rev-parse', '--short=7', 'HEAD')} to production.`);
    expect(code).toBe(0);
  });

  it('stops before building or deploying when the list of builds cannot be read', () => {
    process.env.FORGE_BUILDS = 'No builds found.';
    const { code, text } = deploy('--env', 'production');
    expect(said()).toEqual(expectedCalls('production').slice(0, 3));
    expect(text).toContain('Could not read the list of builds');
    expect(text).not.toContain('Deployed');
    expect(code).toBe(1);
  });

  it('approves new permissions only when told to', () => {
    expect(deploy('--env', 'development', '--approve-new-permissions').code).toBe(0);
    expect(said()).toEqual(expectedCalls('development', ' --approve MAJOR_VERSION_RULE'));
  });

  it.each(['staging', 'production'])('never approves new permissions on %s, because a person has to read them first', (environment) => {
    const { code, text } = deploy('--env', environment, '--approve-new-permissions');
    expect(text).toContain('A person');
    expect(said()).toEqual([]);
    expect(code).toBe(1);
    expect(deploy('--env', environment).code).toBe(0);
    expect(said()).toEqual(expectedCalls(environment));
  });

  it.each([
    [[]],
    [['--env']],
    [['--env', 'somewhere; echo']],
    [['--env', 'development', '--force']],
    [['--env', 'production', '--as']],
    [['--env', 'production', '--as', 'judges']],
    [['--env', 'production', '--as', 'listing', '--as', 'listing']],
    [['--env', 'production', '--dry-run', '--dry-run']],
    [['--as', 'listing', '--env', 'production']],
  ])('refuses the words %j', (args) => {
    expect(deploy(...args).code).toBe(2);
    expect(said()).toEqual([]);
  });

  it('prints the commands on a dry run and runs no forge', () => {
    const { code, text } = deploy('--env', 'development', '--dry-run');
    expect(said()).toEqual(['build']);
    expect(text.split(/\r?\n/).filter((line) => line.startsWith('Would run'))).toEqual(
      expectedCalls('development').slice(1).map((command) => `Would run in app: ${command}`),
    );
    expect(text).toContain('Nothing was deployed');
    expect(text).not.toContain('Deployed ');
    expect(code).toBe(0);
  });
});

describe('scripts/deploy.mjs --as listing', () => {
  it('deploys the same build under the listing app id, from a copy that it removes', () => {
    const text = appWithId();
    const { code, text: out } = deploy('--env', 'production', '--as', 'listing');
    expect(said()).toEqual(expectedCalls('production'));
    const [lint, list, build, ship] = forgeSaw();
    // The list of builds is read in the copy, so it is the listing app's list.
    expect(list.cwd).toBe(lint.cwd);
    expect(list.manifest).toBe(text.replace(JUDGES, LISTING_APP));
    expect(build.cwd).toBe(lint.cwd);
    expect(build.manifest).toBe(text.replace(JUDGES, LISTING_APP));
    expect(build.built).toBe(true);
    expect(ship.cwd).toBe(lint.cwd);
    expect([basename(dirname(ship.cwd)), basename(ship.cwd).startsWith('listing-app-')]).toEqual(['build', true]);
    expect(ship.manifest).toBe(text.replace(JUDGES, LISTING_APP));
    expect(ship.built).toBe(true);
    expect(existsSync(ship.cwd)).toBe(false);
    expect(leftovers()).toEqual([]);
    expect(readFileSync(join(repo, 'app', 'manifest.yml'), 'utf8')).toBe(text);
    expect(git('status', '--porcelain', '--untracked-files=all')).toBe('');
    expect(out).toContain(`Deployed ${git('rev-parse', '--short=7', 'HEAD')} to production as the listing copy, app ${LISTING_APP}.`);
    expect(code).toBe(0);
  });

  it('leaves a plain deploy in app/ with the id from git', () => {
    const text = appWithId();
    expect(deploy('--env', 'production').code).toBe(0);
    const [lint, list, build, ship] = forgeSaw();
    expect(realpathSync.native(ship.cwd)).toBe(realpathSync.native(join(repo, 'app')));
    expect([lint.manifest, list.manifest, build.manifest, ship.manifest]).toEqual([text, text, text, text]);
  });

  it.each(['lint', 'build', 'deploy'])('removes the copy and never says "Deployed" when forge %s fails', (step) => {
    appWithId();
    process.env.FORGE_FAILS = step;
    const { code, text } = deploy('--env', 'production', '--as', 'listing');
    const last = forgeSaw().at(-1);
    expect(last.args.startsWith(step)).toBe(true);
    expect(last.manifest).toContain(LISTING_APP);
    expect(existsSync(last.cwd)).toBe(false);
    expect(leftovers()).toEqual([]);
    expect(text).not.toContain('Deployed');
    expect(code).toBe(1);
  });

  it('builds and checks the copy on a dry run, prints the commands, runs no forge and removes the copy', () => {
    appWithId();
    const { code, text } = deploy('--env', 'production', '--as', 'listing', '--dry-run');
    expect(said()).toEqual(['build']);
    const folder = text.match(/Made a copy of app\/ in (build[\\/]listing-app-\w+)/)[1];
    expect(text.split(/\r?\n/).filter((line) => line.startsWith('Would run'))).toEqual(
      expectedCalls('production').slice(1).map((command) => `Would run in ${folder}: ${command}`),
    );
    expect(text).toContain(`${JUDGES} became ${LISTING_APP}`);
    expect(text).toContain('Nothing was deployed');
    expect(text).not.toContain('Deployed ');
    expect(leftovers()).toEqual([]);
    expect(code).toBe(0);
  });

  it.each([
    ['no app id', 'modules: {}\n'],
    ['two app id lines', manifest(JUDGES, `  id: ari:cloud:ecosystem::app/${JUDGES}\n`)],
    ['the listing id already', manifest(LISTING_APP)],
  ])('refuses a manifest with %s and starts nothing', (_, text) => {
    appWithId(text);
    const { code, text: out } = deploy('--env', 'production', '--as', 'listing');
    expect(out).toContain('app/manifest.yml');
    expect(said()).toEqual([]);
    expect(leftovers()).toEqual([]);
    expect(code).toBe(1);
  });
});

describe('the app id swap', () => {
  const text = manifest(JUDGES);

  it('changes the app id line and nothing else, also with Windows line ends', () => {
    const copy = withAppId(text, LISTING_APP);
    expect([appIdOf(text), appIdOf(copy)]).toEqual([JUDGES, LISTING_APP]);
    expect(onlyAppIdDiffers(text, copy, LISTING_APP)).toBe(true);
    const windows = text.replaceAll('\n', '\r\n');
    expect(withAppId(windows, LISTING_APP)).toBe(copy.replaceAll('\n', '\r\n'));
    expect(onlyAppIdDiffers(windows, withAppId(windows, LISTING_APP), LISTING_APP)).toBe(true);
  });

  it.each([
    ['nothing changed', text],
    ['another line changed too', withAppId(text, LISTING_APP).replace('nodejs24.x', 'nodejs22.x')],
    ['a third app id', withAppId(text, '00000000-0000-4000-8000-000000000000')],
    ['a line added', withAppId(text, LISTING_APP) + 'extra: 1\n'],
    ['the id line moved in', withAppId(text, LISTING_APP).replace('  id:', '   id:')],
  ])('says no when the copy has %s', (_, copy) => {
    expect(onlyAppIdDiffers(text, copy, LISTING_APP)).toBe(false);
  });

  it('refuses a manifest without exactly one app id line', () => {
    expect(() => appIdOf('modules: {}\n')).toThrow(/exactly one/);
    expect(() => appIdOf(text + text)).toThrow(/exactly one/);
  });
});

describe('the check of the copied files', () => {
  let a, b;
  beforeEach(() => {
    a = join(box, 'a');
    b = join(box, 'b');
    for (const folder of [a, b]) {
      mkdirSync(join(folder, 'src', 'dist'), { recursive: true });
      writeFileSync(join(folder, 'src', 'dist', 'index.js'), 'export const page = 1;\n');
      writeFileSync(join(folder, 'manifest.yml'), manifest(JUDGES));
    }
    writeFileSync(join(b, 'manifest.yml'), manifest(LISTING_APP));
  });

  it('takes two folders that differ only in manifest.yml', () => {
    expect(sameFilesApartFromManifest(a, b)).toBe(true);
  });

  it.each([
    ['a missing file', () => rmSync(join(b, 'src', 'dist', 'index.js'))],
    ['an extra file', () => writeFileSync(join(b, 'src', 'extra.js'), '')],
    ['one changed byte', () => writeFileSync(join(b, 'src', 'dist', 'index.js'), 'export const page = 2;\n')],
  ])('says no to %s', (_, change) => {
    change();
    expect(sameFilesApartFromManifest(a, b)).toBe(false);
  });
});
