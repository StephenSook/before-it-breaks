import { spawnSync } from 'node:child_process';
import { chmodSync, copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { delimiter, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

// The real deploy script runs here in a small throwaway repo. Only `forge` and the build are stand-ins that write down each call.
let box, repo, calls;
const said = () => (existsSync(calls) ? readFileSync(calls, 'utf8').trim().split('\n') : []);
const git = (...args) => {
  const run = spawnSync('git', ['-c', 'user.name=test', '-c', 'user.email=test@example.invalid', ...args], { cwd: repo, encoding: 'utf8' });
  if (run.status !== 0) throw new Error(run.stderr);
  return run.stdout.trim();
};
const standIn = (body = '') => `import { appendFileSync, writeFileSync } from 'node:fs';
const args = process.argv.slice(2).join(' ');
${body}
`;

function deploy(...args) {
  const env = Object.fromEntries(Object.entries(process.env).filter(([name]) => name.toUpperCase() !== 'PATH'));
  env.PATH = join(box, 'bin') + delimiter + process.env.PATH;
  const run = spawnSync(process.execPath, ['scripts/deploy.mjs', ...args], { cwd: repo, encoding: 'utf8', env });
  return { code: run.status, text: run.stdout + run.stderr };
}

beforeEach(() => {
  box = mkdtempSync(join(tmpdir(), 'bib-deploy-'));
  repo = join(box, 'repo');
  calls = join(box, 'calls.txt');
  const log = `appendFileSync(${JSON.stringify(calls)}, `;
  mkdirSync(join(box, 'bin'));
  mkdirSync(join(repo, 'scripts'), { recursive: true });
  mkdirSync(join(repo, 'app'));
  writeFileSync(join(box, 'bin', 'forge.mjs'), standIn(`${log}'forge ' + args + '\\n'); process.exit(args.startsWith(process.env.FORGE_FAILS ?? 'never') ? 1 : 0);`));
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
  rmSync(box, { recursive: true, force: true });
});

vi.setConfig({ testTimeout: 60_000, hookTimeout: 60_000 });

describe('scripts/deploy.mjs', () => {
  it('builds, lints, deploys and names the commit, when everything is committed', () => {
    const { code, text } = deploy('--env', 'development');
    expect(text).toContain(`Deployed ${git('rev-parse', '--short=7', 'HEAD')} to development.`);
    expect(said()).toEqual(['build', 'forge lint --non-interactive --environment development', 'forge deploy --non-interactive --environment development']);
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

  it.each([
    ['lint', ['build', 'forge lint --non-interactive --environment development']],
    ['deploy', ['build', 'forge lint --non-interactive --environment development', 'forge deploy --non-interactive --environment development']],
  ])('stops and never says "Deployed" when forge %s fails', (step, expected) => {
    process.env.FORGE_FAILS = step;
    const { code, text } = deploy('--env', 'development');
    expect(said()).toEqual(expected);
    expect(text).not.toContain('Deployed');
    expect(code).toBe(1);
  });

  it('approves new permissions only when told to', () => {
    expect(deploy('--env', 'development', '--approve-new-permissions').code).toBe(0);
    expect(said()).toEqual([
      'build',
      'forge lint --non-interactive --environment development --approve MAJOR_VERSION_RULE',
      'forge deploy --non-interactive --environment development --approve MAJOR_VERSION_RULE',
    ]);
  });

  it.each(['staging', 'production'])('never approves new permissions on %s, because a person has to read them first', (environment) => {
    const { code, text } = deploy('--env', environment, '--approve-new-permissions');
    expect(text).toContain('A person');
    expect(said()).toEqual([]);
    expect(code).toBe(1);
    expect(deploy('--env', environment).code).toBe(0);
    expect(said().at(-1)).toBe(`forge deploy --non-interactive --environment ${environment}`);
  });

  it.each([[[]], [['--env']], [['--env', 'somewhere; echo']], [['--env', 'development', '--force']], [['--env', 'production', '--dry-run', '--dry-run']]])(
    'refuses the words %j',
    (args) => {
      expect(deploy(...args).code).toBe(2);
      expect(said()).toEqual([]);
    },
  );

  it('prints the commands on a dry run and runs no forge', () => {
    const { code, text } = deploy('--env', 'development', '--dry-run');
    expect(said()).toEqual(['build']);
    expect(text).toContain('Would run in app: forge lint --non-interactive --environment development');
    expect(text).toContain('Would run in app: forge deploy --non-interactive --environment development');
    expect(text).toContain('Nothing was deployed');
    expect(text).not.toContain('Deployed ');
    expect(code).toBe(0);
  });
});
