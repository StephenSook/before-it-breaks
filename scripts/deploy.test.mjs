import { spawnSync } from 'node:child_process';
import { chmodSync, copyFileSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, delimiter, dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { appIdOf, buildTag, folderPrint, LISTING_APP, onlyAppIdDiffers, removeFolder, sameFilesApartFromManifest, withAppId } from './deploy.mjs';

describe('buildTag', () => {
  it('is the short commit and the time of the run in UTC, in the characters forge allows', () => {
    const tag = buildTag('cb2c2ae', new Date('2026-12-16T05:30:12.345Z'), '9f3a');
    expect(tag).toBe('cb2c2ae-20261216-053012-9f3a');
    expect(tag).toMatch(/^[0-9a-z][0-9a-z._-]{0,63}$/i);
  });
  it('differs between two runs of one commit in the same second', () => {
    const at = new Date('2026-12-16T05:30:12Z');
    expect(new Set(Array.from({ length: 20 }, () => buildTag('cb2c2ae', at))).size).toBeGreaterThan(1);
  });
});

describe('folderPrint', () => {
  it('changes with any uploaded file, ignored built files included, and not with node_modules', () => {
    const folder = mkdtempSync(join(tmpdir(), 'bib-print-'));
    mkdirSync(join(folder, 'src', 'dist'), { recursive: true });
    writeFileSync(join(folder, 'manifest.yml'), 'modules: {}\n');
    writeFileSync(join(folder, 'src', 'dist', 'index.js'), 'export const a = 1;\n');
    const first = folderPrint(folder);
    mkdirSync(join(folder, 'node_modules', 'x'), { recursive: true });
    writeFileSync(join(folder, 'node_modules', 'x', 'index.js'), 'forge installs this');
    expect(folderPrint(folder)).toBe(first);
    writeFileSync(join(folder, 'src', 'dist', 'index.js'), 'export const a = 2;\n');
    expect(folderPrint(folder)).not.toBe(first);
    rmSync(folder, { recursive: true, force: true });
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

// The real deploy script runs here in a small throwaway repo. The build, forge and gh are local stand-ins.
const green = ['gate', 'heavy checks', 'browser tests', 'report'].map(name => ({ name, status: 'completed', conclusion: 'success' }));
let box, repo, calls, seen, log, checks;
const raw = () => (existsSync(calls) ? readFileSync(calls, 'utf8').trim().split('\n') : []);
/** A line with the time part of its build tag written as <time>, so that expected lines do not depend on the clock. */
const timeless = (line) => line.replace(/(--tag [0-9a-f]{7})-\d{8}-\d{6}-[0-9a-f]{4}/g, '$1-<time>');
const said = () => raw().map(timeless);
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
  env.TEST_CHECKS = JSON.stringify(checks);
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
  writeFileSync(join(box, 'bin', 'forge.mjs'), standIn(`${log}'forge ' + args + '\\n'); ${look} process.exit(args.startsWith(process.env.FORGE_FAILS ?? 'never') ? 1 : 0);`));
  writeFileSync(join(box, 'bin', 'forge.cmd'), '@node "%~dp0forge.mjs" %*\r\n');
  writeFileSync(join(box, 'bin', 'forge'), '#!/bin/sh\nexec node "$(dirname "$0")/forge.mjs" "$@"\n');
  chmodSync(join(box, 'bin', 'forge'), 0o755);
  checks = green;
  writeFileSync(join(box, 'bin', 'gh.mjs'), standIn(`
    import { execFileSync } from 'node:child_process';
    writeFileSync(${JSON.stringify(join(box, 'github.txt'))}, args);
    const runs = JSON.parse(process.env.TEST_CHECKS);
    if (!runs) process.exit(1);
    const head_sha = execFileSync('git', ['rev-parse', 'HEAD'], { encoding: 'utf8' }).trim();
    const rows = runs.map(run => ({ head_sha, ...run }));
    const page = check_runs => ({ total_count: rows.length, check_runs });
    console.log(JSON.stringify([page(rows.slice(0, 4)), page(rows.slice(4))]));
  `));
  writeFileSync(join(box, 'bin', 'gh.cmd'), '@node "%~dp0gh.mjs" %*\r\n');
  writeFileSync(join(box, 'bin', 'gh'), '#!/bin/sh\nexec node "$(dirname "$0")/gh.mjs" "$@"\n');
  chmodSync(join(box, 'bin', 'gh'), 0o755);
  copyFileSync(fileURLToPath(new URL('./deploy.mjs', import.meta.url)), join(repo, 'scripts', 'deploy.mjs'));
  writeFileSync(join(repo, 'scripts', 'build-app.mjs'), standIn(`${log}'build\\n');`));
  writeFileSync(join(repo, 'app', 'manifest.yml'), 'modules: {}\n');
  spawnSync('git', ['init', '-q', repo]);
  git('add', '.');
  git('commit', '-q', '-m', 'first');
});
afterEach(() => {
  delete process.env.FORGE_FAILS;
  rmSync(box, { recursive: true, force: true });
});

vi.setConfig({ testTimeout: 60_000, hookTimeout: 60_000 });

function expectedCalls(environment, approval = '') {
  const tag = git('rev-parse', '--short=7', 'HEAD');
  return [
    'build',
    `forge lint --non-interactive --environment ${environment}${approval}`,
    `forge build --tag ${tag}-<time> --non-interactive`,
    `forge deploy --tag ${tag}-<time> --non-interactive --environment ${environment}${approval}`,
  ];
}

describe('production checks', () => {
  const request = () => `api repos/StephenSook/before-it-breaks/commits/${git('rev-parse', 'HEAD')}/check-runs --paginate --slurp`;

  it.each([
    ['missing heavy checks', green.map(run => run.name === 'heavy checks' ? { ...run, name: 'light checks' } : run), 'heavy checks'],
    ['a failed extra check', [...green, { name: 'extra', status: 'completed', conclusion: 'failure' }], 'extra'],
    ['a check in progress', green.map(run => run.name === 'gate' ? { ...run, status: 'in_progress' } : run), 'gate'],
    ['only three checks', green.slice(0, 3), 'at least 4'],
    ['a different commit', green.map(run => ({ ...run, head_sha: 'a'.repeat(40) })), 'commit'],
    ['a read error', null, 'Could not read'],
  ])('stops before lint for %s', (_, runs, reason) => {
    checks = runs;
    const { code, text } = deploy('--env', 'production');
    expect(code).toBe(1);
    expect(text).toContain(reason);
    expect(text).toContain('Nothing was deployed');
    expect(forgeSaw()).toEqual([]);
  });

  it('also stops the listing copy on a read error', () => {
    appWithId();
    checks = null;
    expect(deploy('--env', 'production', '--as', 'listing').code).toBe(1);
    expect(forgeSaw()).toEqual([]);
    expect(leftovers()).toEqual([]);
  });

  it('continues after four successful checks on the full commit', () => {
    expect(deploy('--env', 'production').code).toBe(0);
    expect(readFileSync(join(box, 'github.txt'), 'utf8')).toBe(request());
    expect(said()).toEqual(expectedCalls('production'));
  });

  it('ignores the daily monitor and the phone simulator run, which do not gate a deploy', () => {
    checks = [
      ...green,
      { name: 'public pages and links', status: 'completed', conclusion: 'failure' },
      { name: 'read a printed square on the iPhone simulator', status: 'in_progress', conclusion: null },
    ];
    const { code, text } = deploy('--env', 'production', '--dry-run');
    expect(code).toBe(0);
    expect(text).toContain(`4 checks passed for ${git('rev-parse', 'HEAD')}`);
  });

  it('does not count the daily monitor toward the four checks', () => {
    checks = [...green.slice(0, 3), { name: 'public pages and links', status: 'completed', conclusion: 'success' }];
    const { code, text } = deploy('--env', 'production');
    expect(code).toBe(1);
    expect(text).toContain('at least 4');
    expect(forgeSaw()).toEqual([]);
  });

  it('skips the read in development', () => {
    checks = null;
    expect(deploy('--env', 'development').code).toBe(0);
    expect(existsSync(join(box, 'github.txt'))).toBe(false);
  });

  it('prints the check result on a dry run without running Forge', () => {
    const { code, text } = deploy('--env', 'production', '--dry-run');
    expect(code).toBe(0);
    expect(text).toContain(`4 checks passed for ${git('rev-parse', 'HEAD')}`);
    expect(forgeSaw()).toEqual([]);
  });
});

describe('scripts/deploy.mjs', () => {
  it('builds, lints, deploys and names the commit, when everything is committed', () => {
    const { code, text } = deploy('--env', 'development');
    expect(text).toContain(`Deployed ${git('rev-parse', '--short=7', 'HEAD')} to development as build ${git('rev-parse', '--short=7', 'HEAD')}-`);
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
      if (args.startsWith('build --tag')) writeFileSync('manifest.yml', 'changed');
    `));
    const { code, text } = deploy('--env', 'production');
    expect(text).toContain('not committed after forge build');
    expect(text).toContain('app/manifest.yml');
    expect(said()).toEqual(expectedCalls('production').slice(0, 3));
    expect(code).toBe(1);
  });

  it('stops if the commit changes during forge build even when the tree stays clean', () => {
    const before = git('rev-parse', 'HEAD');
    writeFileSync(join(box, 'bin', 'forge.mjs'), standIn(`
      import { execFileSync } from 'node:child_process';
      ${log}'forge ' + args + '\\n');
      if (args.startsWith('build --tag')) {
        execFileSync('git', ['-c', 'user.name=test', '-c', 'user.email=test@example.invalid', 'commit', '-q', '--allow-empty', '-m', 'new head']);
      }
    `));
    const expected = expectedCalls('development');
    const { code, text } = deploy('--env', 'development');
    expect(git('rev-parse', 'HEAD')).not.toBe(before);
    expect(text).toContain('The commit changed during forge build');
    expect(said()).toEqual(expected.slice(0, 3));
    expect(code).toBe(1);
  });

  it.each([
    ['lint', 2],
    ['build --tag', 3],
    ['deploy', 4],
  ])('stops and never says "Deployed" when forge %s fails', (step, count) => {
    process.env.FORGE_FAILS = step;
    const { code, text } = deploy('--env', 'development');
    expect(said()).toEqual(expectedCalls('development').slice(0, count));
    expect(text).not.toContain('Deployed');
    expect(code).toBe(1);
  });

  it('uploads its own build under a new tag each run, and deploys exactly the tag it built', () => {
    expect(deploy('--env', 'development').code).toBe(0);
    const [, , build, ship] = raw();
    const tag = build.match(/--tag (\S+)/)[1];
    expect(tag).toMatch(new RegExp(`^${git('rev-parse', '--short=7', 'HEAD')}-\\d{8}-\\d{6}-[0-9a-f]{4}$`));
    expect(ship).toContain(`--tag ${tag} `);
  });

  it('stops before the upload when a file changes while forge lint runs', () => {
    writeFileSync(join(box, 'bin', 'forge.mjs'), standIn(`
      ${log}'forge ' + args + '\\n');
      if (args.startsWith('lint')) writeFileSync('manifest.yml', 'changed');
    `));
    const { code, text } = deploy('--env', 'production');
    expect(text).toContain('not committed before forge build');
    expect(said()).toEqual(expectedCalls('production').slice(0, 2));
    expect(text).not.toContain('Deployed');
    expect(code).toBe(1);
  });

  it.each([
    ['lint', 'during forge lint', 2],
    ['build --tag', 'during forge build', 3],
  ])('stops when a built file that git ignores changes while forge %s runs', (step, words, count) => {
    appWithId();
    writeFileSync(join(box, 'bin', 'forge.mjs'), standIn(`
      ${log}'forge ' + args + '\\n');
      if (args.startsWith(${JSON.stringify(step)})) writeFileSync('src/dist/index.js', 'export const page = 2;');
    `));
    const { code, text } = deploy('--env', 'production');
    expect(text).toContain(`The built app changed ${words}`);
    expect(said()).toEqual(expectedCalls('production').slice(0, count));
    expect(text).not.toContain('Deployed');
    expect(code).toBe(1);
  });

  it('approves new permissions only when told to', () => {
    expect(deploy('--env', 'development', '--approve-new-permissions').code).toBe(0);
    expect(said()).toEqual(expectedCalls('development', ' --approve MAJOR_VERSION_RULE SYSTEM_USER_CHANGE_RULE'));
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
    expect(text.split(/\r?\n/).filter((line) => line.startsWith('Would run')).map(timeless)).toEqual(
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
    const [lint, build, ship] = forgeSaw();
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
    expect(out).toContain(`Deployed ${git('rev-parse', '--short=7', 'HEAD')} to production as the listing copy, app ${LISTING_APP}, build ${git('rev-parse', '--short=7', 'HEAD')}-`);
    expect(code).toBe(0);
  });

  it('leaves a plain deploy in app/ with the id from git', () => {
    const text = appWithId();
    expect(deploy('--env', 'production').code).toBe(0);
    const [lint, build, ship] = forgeSaw();
    expect(realpathSync.native(ship.cwd)).toBe(realpathSync.native(join(repo, 'app')));
    expect([lint.manifest, build.manifest, ship.manifest]).toEqual([text, text, text]);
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
    expect(text.split(/\r?\n/).filter((line) => line.startsWith('Would run')).map(timeless)).toEqual(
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
