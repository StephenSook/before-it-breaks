// Tests for the check script. Each bad case has a clean twin in the same test,
// so a check that does nothing can't pass here.
import { execFile } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { unallowed } from './lib/audit.mjs';
import { licenceAllowed } from './lib/checks.mjs';
import { checkClaims, shown } from './lib/claims.mjs';
import { failureLines } from './lib/failures.mjs';
import { checkAllRead } from './lib/repo.mjs';
import { cleanEnv } from './lib/run.mjs';
import { findBanned, readPrivateList } from './lib/text.mjs';

const scripts = path.dirname(fileURLToPath(import.meta.url));
const gate = path.join(scripts, 'gate.mjs');
const modules = path.join(scripts, '..', 'node_modules');
const EMAIL = '1+tester@users.noreply.github.com';
const ME = `Tester <${EMAIL}>`;
const DASH = String.fromCodePoint(0x2014);
const ROOM = 120_000;

// Everything these tests plant is put together here, so this file holds no real match.
const fakeKey = ['ghp', 'A1b2C3d4E5f6G7h8I9j0K1l2M3n4O5p6Q7r8'].join('_');
const trailer = ['Co-Authored', 'By: Some Helper <helper@example.com>'].join('-');

let top;
let template;
let made = 0;

/** At most four child runs at once, so this stays quick without filling the memory. */
let free = 4;
const waiting = [];
async function slot(work) {
  if (free === 0) await new Promise((go) => waiting.push(go));
  else free -= 1;
  try {
    return await work();
  } finally {
    const next = waiting.shift();
    if (next) next();
    else free += 1;
  }
}

function run(command, args, cwd, env = {}) {
  return new Promise((resolve) => {
    const base = cleanEnv();
    delete base.GITHUB_ACTIONS; // these runs stand for a builder's computer, also when the tests run hosted
    delete base.BIB_PUSH_HOOK; // and not for the push hook, unless a test says so
    if (env.PATH) for (const name of Object.keys(base)) if (name.toUpperCase() === 'PATH') delete base[name];
    const full = { ...base, ...env };
    execFile(command, args, { cwd, env: full, windowsHide: true, maxBuffer: 1 << 26 }, (error, stdout, stderr) => {
      resolve({ code: error ? (error.code ?? 'signal') : 0, out: `${stdout}${stderr}` });
    });
  });
}

const runGate = (cwd, args, env) => slot(() => run(process.execPath, [gate, ...args], cwd, env));

async function git(cwd, ...args) {
  const result = await run('git', args, cwd);
  if (result.code !== 0) throw new Error(`git ${args.join(' ')} gave ${result.code}: ${result.out}`);
  return result.out.trim();
}

function write(root, file, text) {
  const full = path.join(root, file);
  fs.mkdirSync(path.dirname(full), { recursive: true });
  fs.writeFileSync(full, text);
}

const commit = async (root, message, settings = []) => {
  await git(root, 'add', '-A');
  await git(root, ...settings.flatMap((text) => ['-c', text]), 'commit', '-q', '--allow-empty', '-m', message);
};

const floors = { types: 1, lint: 1, unit: 1, 'banned-characters': 1, 'private-words': 1 };
const config = (more = {}) =>
  JSON.stringify({ commitPeople: { author: [ME], committer: [ME, 'GitHub <noreply@github.com>'] }, floors, auditAllow: [], ...more });

const passing = `import { expect, it } from 'vitest';
import { add } from './add.ts';
it('adds', () => expect(add(1, 2)).toBe(3));
`;

beforeAll(async () => {
  top = fs.mkdtempSync(path.join(os.tmpdir(), 'bib-gate-'));
  template = path.join(top, 'template');
  fs.mkdirSync(template);
  await git(template, 'init', '-q', '-b', 'main');
  await git(template, 'config', 'user.name', 'Tester');
  await git(template, 'config', 'user.email', EMAIL);
  await git(template, 'config', 'core.autocrlf', 'false');
  await git(template, 'config', 'commit.gpgsign', 'false');
  write(template, '.gitignore', 'node_modules\n.private/\n.gate/\n');
  write(template, '.gitattributes', '* text=auto eol=lf\n');
  write(template, 'package.json', '{ "name": "tiny", "private": true, "type": "module" }\n');
  write(template, 'gate.config.json', config());
  write(
    template,
    'tsconfig.json',
    '{ "compilerOptions": { "strict": true, "noEmit": true, "module": "esnext", "moduleResolution": "bundler", "target": "es2023", "skipLibCheck": true, "allowImportingTsExtensions": true, "types": [] }, "include": ["src/add.ts"] }\n',
  );
  write(template, 'eslint.config.js', "export default [{ files: ['src/*.js'], rules: { 'no-undef': 'error' } }];\n");
  write(template, 'vitest.config.js', "export default { test: { include: ['src/**/*.test.ts'] } };\n");
  write(template, 'src/add.ts', 'export const add = (a: number, b: number): number => a + b;\n');
  write(template, 'src/plain.js', 'export const one = 1;\n');
  write(template, 'src/add.test.ts', passing);
  write(template, '.private/quiet.txt', '~zebrafinch\n');
  write(template, '.private/names.txt', 'Quokka Works\n');
  await commit(template, 'Start');
  await git(template, 'update-ref', 'refs/remotes/origin/main', 'HEAD');
  await git(template, 'switch', '-q', '-c', 'work/one');
  write(template, 'notes.md', 'A plain note.\n');
  await commit(template, 'Add a note');
}, ROOM);

/** A fresh copy of the tiny repo, with this repo's installed packages linked in. */
function fixture() {
  made += 1;
  const root = path.join(top, `repo-${made}`);
  fs.cpSync(template, root, { recursive: true });
  fs.symlinkSync(modules, path.join(root, 'node_modules'), 'junction');
  return root;
}

afterAll(() => {
  // Take the links away first, so nothing can follow them into the real folder.
  for (const name of fs.readdirSync(top)) {
    const link = path.join(top, name, 'node_modules');
    if (fs.lstatSync(link, { throwIfNoEntry: false })?.isSymbolicLink()) fs.unlinkSync(link);
  }
  fs.rmSync(top, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
}, ROOM);

const line = (out, name) => out.split('\n').find((text) => text.startsWith(`${name} `)) ?? '';

describe.concurrent('the check script', () => {
  it('passes a clean repo, prints a line for each check and saves the evidence', { timeout: ROOM }, async () => {
    const root = fixture();
    const result = await runGate(root, ['light']);
    expect(result.out).toContain('PASSED');
    expect(result.code).toBe(0);
    const sha = await git(root, 'rev-parse', 'HEAD');
    const saved = JSON.parse(fs.readFileSync(path.join(root, '.gate', `${sha}.json`), 'utf8'));
    expect(saved.sha).toBe(sha);
    expect(saved.light).toMatchObject({ passed: true, clean: true, partial: false });
    const unit = saved.light.checks.find((check) => check.name === 'unit');
    expect(unit).toMatchObject({ status: 'ok', count: 1, floor: 1 });
    expect(unit.commands[0]).toMatchObject({ exitCode: 0 });
    expect(fs.existsSync(path.join(root, '.gate', sha, 'unit.log'))).toBe(true);
    for (const check of saved.light.checks) expect(line(result.out, check.name), check.name).not.toBe('');
    expect(saved.light.checks.map((check) => check.name)).toEqual(
      expect.arrayContaining(['types', 'lint', 'unit', 'plain-text', 'banned-characters', 'commit-messages', 'commit-people', 'secrets', 'private-words']),
    );
  });

  // The clean twin of these five is the test above: the same repo, with one passing test.
  const unitCases = [
    ['a failing unit test', passing.replace('toBe(3)', 'toBe(4)'), /1 failed.*adds/],
    ['a run with no tests', 'export {};\n', /0 tests ran/],
    ['a test file that breaks', `import './nowhere.ts';\n${passing}`, /could not run: src\/add\.test\.ts.*0 tests ran/],
    ['a test marked only', passing.replace('it(', 'it.only('), /marked only/],
    ['a skipped test', `${passing}it.skip('later', () => {});\n`, /1 skipped/],
  ];
  for (const [what, text, reason] of unitCases) {
    it(`stops on ${what}`, { timeout: ROOM }, async () => {
      const root = fixture();
      write(root, 'src/add.test.ts', text);
      const bad = await runGate(root, ['light', '--only', 'unit']);
      expect(line(bad.out, 'unit')).toContain('FAIL');
      expect(line(bad.out, 'unit')).toMatch(reason);
      expect(bad.code).toBe(1);
    });
  }

  it('stops when fewer tests ran than the floor says', { timeout: ROOM }, async () => {
    const root = fixture();
    write(root, 'gate.config.json', config({ floors: { ...floors, unit: 2 } }));
    const bad = await runGate(root, ['light', '--only', 'unit']);
    expect(line(bad.out, 'unit')).toMatch(/FAIL.*the floor is 2/);
    expect(bad.code).toBe(1);
  });

  it('stops on a type mistake and on a lint mistake', { timeout: ROOM }, async () => {
    const root = fixture();
    const good = await runGate(root, ['light', '--only', 'types,lint']);
    expect(good.code).toBe(0);
    write(root, 'src/add.ts', 'export const add = (a: number, b: number): string => a + b;\n');
    write(root, 'src/plain.js', 'export const one = nowhere;\n');
    const bad = await runGate(root, ['light', '--only', 'types,lint']);
    expect(line(bad.out, 'types')).toMatch(/FAIL.*src\/add\.ts/);
    expect(line(bad.out, 'lint')).toMatch(/FAIL.*src\/plain\.js/);
    expect(bad.code).toBe(1);
  });

  it('stops on a long dash in a tracked file and in a new file', { timeout: ROOM }, async () => {
    const root = fixture();
    const good = await runGate(root, ['light', '--only', 'banned-characters']);
    expect(good.code).toBe(0);
    write(root, 'notes.md', `One\nTwo ${DASH} three\n`);
    const tracked = await runGate(root, ['light', '--only', 'banned-characters']);
    expect(tracked.out).toMatch(/FAIL.*notes\.md:2/);
    expect(tracked.code).toBe(1);
    write(root, 'notes.md', 'One\n');
    write(root, 'new.md', `${DASH}\n`);
    const fresh = await runGate(root, ['light', '--only', 'banned-characters']);
    expect(fresh.out).toMatch(/FAIL.*new\.md:1/);
    expect(fresh.code).toBe(1);
  });

  it('stops on a planted key, in a push and in the full history', { timeout: ROOM }, async () => {
    // The clean twin is in the test of keys in commit messages: the same check, nothing planted.
    const root = fixture();
    write(root, 'src/key.txt', `token = "${fakeKey}"\n`);
    await commit(root, 'Add a file');
    fs.rmSync(path.join(root, 'src/key.txt'));
    await commit(root, 'Take it out again');
    for (const mode of ['light', 'heavy']) {
      const bad = await runGate(root, [mode, '--only', 'secrets']);
      expect(line(bad.out, 'secrets')).toMatch(/FAIL.*src\/key\.txt/);
      expect(bad.out).not.toContain(fakeKey);
      expect(bad.code).toBe(1);
    }
  });

  it('stops on a helper trailer in a commit message', { timeout: ROOM }, async () => {
    const root = fixture();
    const only = ['light', '--only', 'commit-messages'];
    const good = await runGate(root, only);
    expect(good.code).toBe(0);
    await commit(root, `Change one thing\n\n${trailer}`);
    const bad = await runGate(root, only);
    expect(line(bad.out, 'commit-messages')).toMatch(/FAIL.*co-author line/);
    expect(bad.code).toBe(1);
  });

  it('stops on a name or an email address that is not on the list', { timeout: ROOM }, async () => {
    const only = ['light', '--only', 'commit-people'];
    const clean = fixture();
    await commit(clean, 'Merge on the website', ['committer.name=GitHub', 'committer.email=noreply@github.com']);
    const good = await runGate(clean, only);
    expect(line(good.out, 'commit-people')).toMatch(/ ok /);
    expect(good.code).toBe(0);

    const root = fixture();
    const others = [
      ['author.email=real.person@example.com'],
      ['author.name=Real Person'],
      ['author.name=GitHub', 'author.email=noreply@github.com'],
      ['committer.name=Real Person'],
      ['committer.name=GitHub'],
    ];
    const ids = [];
    for (const settings of others) {
      await commit(root, 'Change one thing', settings);
      ids.unshift((await git(root, 'rev-parse', 'HEAD')).slice(0, 7));
    }
    for (const env of [{}, { GITHUB_ACTIONS: 'true' }]) {
      const bad = await runGate(root, only, env);
      expect(line(bad.out, 'commit-people')).toContain(`3 commits with another author: ${ids.slice(2).join(', ')}`);
      expect(line(bad.out, 'commit-people')).toContain(`2 commits with another committer: ${ids.slice(0, 2).join(', ')}`);
      expect(bad.out).not.toMatch(/real.person/i);
      expect(bad.code).toBe(1);
    }
  });

  it('stops on a private word in a file, a message, an old commit and a branch name', { timeout: ROOM }, async () => {
    const only = ['light', '--only', 'private-words'];
    const inFile = fixture();
    const good = await runGate(inFile, only);
    expect(line(good.out, 'private-words')).toMatch(/ ok /);
    expect(good.code).toBe(0);
    write(inFile, 'new.md', 'one\ntwo ZebraFinches\nquokka works\nsquokka worksheet\n');
    const bad = await runGate(inFile, only);
    expect(bad.out).toContain('new.md:2 (quiet list)');
    expect(bad.out).toContain('new.md:3 (names list)');
    expect(bad.out).not.toContain('new.md:4');
    expect(bad.out.toLowerCase()).not.toContain('zebrafinch');
    expect(bad.code).toBe(1);

    const inHistory = fixture();
    write(inHistory, 'old.md', 'zebrafinch\n');
    await commit(inHistory, 'Add a page');
    fs.rmSync(path.join(inHistory, 'old.md'));
    await commit(inHistory, 'Take out the zebrafinch page');
    await git(inHistory, 'switch', '-q', '-c', 'work/zebrafinch');
    const old = await runGate(inHistory, only);
    expect(old.out).toMatch(/commit [0-9a-f]{7} old\.md \(quiet list\)/);
    expect(old.out).toMatch(/commit [0-9a-f]{7} message \(quiet list\)/);
    expect(old.out).toContain('a branch or tag name (quiet list)');
    expect(old.code).toBe(1);
  });

  it('stops on a key in a commit message', { timeout: ROOM }, async () => {
    const root = fixture();
    const only = ['light', '--only', 'secrets'];
    await commit(root, 'Say why this is here');
    const good = await runGate(root, only);
    expect(line(good.out, 'secrets')).toMatch(/ ok /);
    expect(good.code).toBe(0);
    await commit(root, `Use the new key\n\ntoken = "${fakeKey}"`);
    const bad = await runGate(root, only);
    expect(line(bad.out, 'secrets')).toMatch(/FAIL.*message of commit [0-9a-f]{7}/);
    expect(bad.out).not.toContain(fakeKey);
    expect(bad.code).toBe(1);
  });

  it('reads every tag like a commit, also a tag behind another tag', { timeout: ROOM }, async () => {
    const only = ['heavy', '--only', 'private-words,commit-messages,commit-people,secrets'];
    const tag = (root, name, message, target = 'HEAD', settings = []) =>
      git(root, ...settings.flatMap((text) => ['-c', text]), 'tag', '-a', name, '-m', message, target);
    const clean = fixture();
    await tag(clean, 'inner', 'First one');
    await tag(clean, 'outer', 'Second one', 'inner');
    await git(clean, 'tag', 'light');
    const good = await runGate(clean, only);
    expect(good.out).not.toContain('FAIL');
    expect(line(good.out, 'commit-messages')).toContain('4 commits and tags');
    expect(good.code).toBe(0);

    const bad = fixture();
    await tag(bad, 'one', 'A zebrafinch');
    await tag(bad, 'two', `Done\n\n${trailer}`);
    await tag(bad, 'three', 'Done', 'HEAD', ['user.email=real.person@example.com']);
    await tag(bad, 'four', `token = "${fakeKey}"`);
    const found = await runGate(bad, only);
    expect(line(found.out, 'private-words')).toMatch(/FAIL.*tag [0-9a-f]{7} message \(quiet list\)/);
    expect(line(found.out, 'commit-messages')).toMatch(/FAIL.*tag [0-9a-f]{7} has a co-author line/);
    expect(line(found.out, 'commit-people')).toMatch(/FAIL.*1 tag with another author/);
    expect(line(found.out, 'secrets')).toMatch(/FAIL.*the message of tag [0-9a-f]{7}/);
    expect(found.out).not.toContain(fakeKey);
    expect(found.code).toBe(1);

    const behind = fixture();
    await tag(behind, 'inner', 'A zebrafinch');
    await tag(behind, 'outer', 'Fine', 'inner');
    await git(behind, 'tag', '-d', 'inner');
    await git(behind, 'tag', 'zebrafinch-1');
    const deep = await runGate(behind, ['heavy', '--only', 'private-words']);
    expect(line(deep.out, 'private-words')).toMatch(/FAIL.*tag [0-9a-f]{7} message \(quiet list\)/);
    expect(line(deep.out, 'private-words')).toContain('a branch or tag name (quiet list)');
    expect(deep.code).toBe(1);
  });

  it('reads the whole history whatever the Git settings and attributes say', { timeout: ROOM }, async () => {
    const only = ['light', '--only', 'private-words,secrets'];
    const hide = [['diff.noprefix', 'true'], ['diff.mnemonicPrefix', 'true'], ['log.showRoot', 'false'], ['diff.renames', 'copies']];
    const root = fixture();
    for (const [name, value] of hide) await git(root, 'config', name, value);
    write(root, '.gitattributes', '*.txt -diff\n');
    write(root, 'old.txt', 'a plain page\n');
    await commit(root, 'Add a page');
    fs.rmSync(path.join(root, 'old.txt'));
    await commit(root, 'Take the page out');
    const good = await runGate(root, only);
    expect(line(good.out, 'private-words')).toMatch(/ ok /);
    expect(line(good.out, 'secrets')).toMatch(/ ok /);
    expect(good.code).toBe(0);

    write(root, 'old.txt', `zebrafinch\ntoken = "${fakeKey}"\n`);
    await commit(root, 'Add another page');
    fs.rmSync(path.join(root, 'old.txt'));
    await commit(root, 'Take it out too');
    for (const prefix of ['true', 'false']) {
      await git(root, 'config', 'diff.noprefix', prefix);
      const bad = await runGate(root, only);
      expect(line(bad.out, 'private-words')).toMatch(/FAIL.*commit [0-9a-f]{7} old\.txt \(quiet list\)/);
      expect(line(bad.out, 'secrets')).toMatch(/FAIL.*old\.txt/);
      expect(bad.code).toBe(1);
    }
  });

  it('stops on a text file that hides its words between zero bytes', { timeout: ROOM }, async () => {
    const only = ['light', '--only', 'plain-text,private-words'];
    const root = fixture();
    // A real picture holds zero bytes too, and that is fine.
    write(root, 'dot.png', Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64'));
    await commit(root, 'Add a picture');
    const good = await runGate(root, only);
    expect(line(good.out, 'plain-text')).toMatch(/ ok /);
    expect(good.code).toBe(0);

    const hidden = Buffer.from('one zebrafinch here', 'utf16le');
    const cases = {
      'bare.txt': hidden,
      'marked.txt': Buffer.concat([Buffer.from([0xff, 0xfe]), hidden]),
      'turned.txt': Buffer.concat([Buffer.from([0xfe, 0xff]), Buffer.from(hidden).swap16()]),
      'one-zero.txt': Buffer.from('zebra\0finch'),
    };
    for (const [name, bytes] of Object.entries(cases)) write(root, name, bytes);
    const bad = await runGate(root, only);
    for (const name of Object.keys(cases)) {
      expect(line(bad.out, 'plain-text'), name).toContain(name);
      expect(line(bad.out, 'private-words'), name).toContain(`${name}:1 (quiet list)`);
    }
    expect(bad.code).toBe(1);

    await commit(root, 'Add some pages');
    for (const name of Object.keys(cases)) fs.rmSync(path.join(root, name));
    await commit(root, 'Take them out');
    const old = await runGate(root, only);
    expect(line(old.out, 'plain-text')).toMatch(/FAIL.*commit [0-9a-f]{7} bare\.txt/);
    expect(line(old.out, 'private-words')).toMatch(/FAIL.*commit [0-9a-f]{7} bare\.txt/);
    expect(old.code).toBe(1);
  });

  it('stops when a private list is missing here, and says so in hosted checks', { timeout: ROOM }, async () => {
    const root = fixture();
    fs.rmSync(path.join(root, '.private/names.txt'));
    const only = ['light', '--only', 'private-words'];
    const here = await runGate(root, only);
    expect(line(here.out, 'private-words')).toMatch(/FAIL.*names\.txt is missing/);
    expect(here.code).toBe(1);
    const hosted = await runGate(root, only, { GITHUB_ACTIONS: 'true' });
    expect(line(hosted.out, 'private-words')).toMatch(/not run here.*needs the private list/);
    expect(line(hosted.out, 'private-words')).not.toMatch(/ ok /);
    expect(hosted.code).toBe(0);
    write(root, '.private/names.txt', '# nothing yet\n');
    const empty = await runGate(root, only);
    expect(line(empty.out, 'private-words')).toMatch(/FAIL.*names\.txt is empty/);
    expect(empty.code).toBe(1);
  });

  it('steps aside on a public copy with no private folder, but never in the push hook', { timeout: ROOM }, async () => {
    const root = fixture();
    fs.rmSync(path.join(root, '.private'), { recursive: true, force: true });
    const only = ['light', '--only', 'private-words,forge-lint'];
    write(root, 'app/manifest.yml', 'app:\n  id: ari:cloud:ecosystem::app/tiny\n');
    const copy = await runGate(root, only);
    expect(line(copy.out, 'private-words')).toMatch(/not run here.*not in the public repository/);
    expect(line(copy.out, 'forge-lint')).toMatch(/not run here.*Forge sign-in to our app/);
    expect(line(copy.out, 'private-words')).not.toMatch(/ ok /);
    expect(copy.code).toBe(0);
    const push = await runGate(root, ['light', '--only', 'private-words'], { BIB_PUSH_HOOK: '1' });
    expect(line(push.out, 'private-words')).toMatch(/FAIL.*quiet\.txt is missing/);
    expect(push.code).toBe(1);
    // A hosted flag never lets the push hook step aside.
    const hostedPush = await runGate(root, ['light', '--only', 'private-words'], { BIB_PUSH_HOOK: '1', GITHUB_ACTIONS: 'true' });
    expect(line(hostedPush.out, 'private-words')).toMatch(/FAIL.*quiet\.txt is missing/);
    expect(hostedPush.code).toBe(1);
  });

  it('stops on a shipped package whose licence is not on the list, and leaves dev packages alone', { timeout: ROOM }, async () => {
    const root = fixture();
    const lock = (licence) => `${JSON.stringify({ lockfileVersion: 3, packages: {
      '': { name: 'tiny' },
      'node_modules/left-pad': { license: 'MIT' },
      'node_modules/copyleft': { license: licence },
      'node_modules/tooling': { license: 'GPL-3.0-only', dev: true },
      'node_modules/dual': { license: '(MIT OR GPL-2.0-only)' },
      'node_modules/@forge/api': { license: 'SEE LICENSE IN LICENSE.txt' },
      'node_modules/@bib/app': { link: true },
    } })}\n`;
    const exception = { package: '@forge/*', licence: 'SEE LICENSE IN LICENSE.txt', reason: 'The platform', date: '2026-12-21' };
    write(root, 'gate.config.json', config({ licenceAllow: ['MIT'], licenceExceptions: [exception] }));
    write(root, 'package-lock.json', lock('GPL-3.0-only'));
    const bad = await runGate(root, ['heavy', '--only', 'licences']);
    expect(line(bad.out, 'licences')).toMatch(/FAIL.*1 package with a licence not on the list: copyleft \(GPL-3\.0-only\)/);
    expect(bad.code).toBe(1);
    write(root, 'package-lock.json', lock('MIT'));
    const good = await runGate(root, ['heavy', '--only', 'licences']);
    expect(line(good.out, 'licences')).toMatch(/ ok +4 packages/);
    expect(good.code).toBe(0);
    // An exception needs its reason and date.
    write(root, 'gate.config.json', config({ licenceAllow: ['MIT'], licenceExceptions: [{ package: '@forge/*', licence: exception.licence }] }));
    const broken = await runGate(root, ['heavy', '--only', 'licences']);
    expect(line(broken.out, 'licences')).toMatch(/FAIL.*needs a package, a licence, a reason and a date/);
  });

  it("treats the maker's worktree without .private as the maker's, not a public copy", { timeout: ROOM }, async () => {
    const root = fixture();
    const side = path.join(top, `side-private-${made}`);
    await git(root, 'worktree', 'add', '-q', '-b', 'work/private', side);
    fs.symlinkSync(modules, path.join(side, 'node_modules'), 'junction');
    const run = await runGate(side, ['light', '--only', 'private-words']);
    expect(line(run.out, 'private-words')).toMatch(/FAIL.*quiet\.txt is missing/);
    expect(run.code).toBe(1);
  });

  it('builds the root package too, so the Forge bundle exists after a build', { timeout: ROOM }, async () => {
    const root = fixture();
    const build = "node -e \"require('node:fs').writeFileSync('built.txt', '')\"";
    write(root, 'package.json', `${JSON.stringify({ name: 'tiny', private: true, type: 'module', scripts: { build } })}\n`);
    write(root, 'package-lock.json', `${JSON.stringify({ lockfileVersion: 3, packages: { '': { name: 'tiny' } } })}\n`);
    const run = await runGate(root, ['heavy', '--only', 'build']);
    expect(line(run.out, 'build')).toMatch(/ ok /);
    expect(fs.existsSync(path.join(root, 'built.txt'))).toBe(true);
  });

  it('asks for a build before Forge lints a clone with no built app', { timeout: ROOM }, async () => {
    const root = fixture();
    write(root, 'app/manifest.yml', 'app:\n  id: ari:cloud:ecosystem::app/tiny\n');
    const run = await runGate(root, ['light', '--only', 'forge-lint']);
    expect(line(run.out, 'forge-lint')).toMatch(/FAIL.*not built yet: run npm run build first/);
    expect(run.code).toBe(1);
  });

  it('stops on a public number that its file does not give, and on one with no file', { timeout: ROOM }, async () => {
    const root = fixture();
    const only = ['light', '--only', 'numbers'];
    expect(line((await runGate(root, only)).out, 'numbers')).toMatch(/none yet/);
    const page = '# Tiny\n\n| 184 of 926, in 11.8 to 15.1 s |\n\nNode `22` or Node 22.12, see [step 3](a/b4.md).\n';
    const source = { apps: 926, past: 184, runs: [{ s: 12.3 }, { s: 11.8 }, { s: 15.1 }] };
    const map = {
      whole: ['README.md'],
      claims: [
        {
          file: 'README.md',
          from: 'docs/numbers/apps.json',
          text: '{past} of {apps}, in {fast} to {slow} s',
          numbers: {
            past: { key: 'past', as: 'count' },
            apps: { key: 'apps', as: 'count' },
            fast: { key: 'runs[].s', take: 'min', as: 'fixed1' },
            slow: { key: 'runs[].s', take: 'max', as: 'fixed1' },
          },
        },
      ],
      notMeasured: [
        { file: 'README.md', text: 'Node 22.12', why: 'a version' },
        { file: 'README.md', text: 'step 3', why: 'a name' },
      ],
    };
    write(root, 'docs/numbers/apps.json', JSON.stringify(source));
    write(root, 'docs/numbers/claims.json', JSON.stringify(map));
    write(root, 'README.md', page);
    const good = await runGate(root, only);
    expect(line(good.out, 'numbers')).toMatch(/ ok +4 numbers/);
    expect(good.code).toBe(0);

    write(root, 'README.md', page.replace('184', '185'));
    const changed = await runGate(root, only);
    expect(line(changed.out, 'numbers')).toMatch(/FAIL.*README\.md:3 says 185 where docs\/numbers\/apps\.json past gives 184/);
    expect(changed.code).toBe(1);

    write(root, 'README.md', `${page}We read 7 files.\n`);
    const bare = await runGate(root, only);
    expect(line(bare.out, 'numbers')).toMatch(/FAIL.*README\.md:6 shows 7 with no source/);
    expect(bare.code).toBe(1);

    write(root, 'README.md', page);
    write(root, 'docs/numbers/apps.json', JSON.stringify({ ...source, past: undefined }));
    const gone = await runGate(root, only);
    expect(line(gone.out, 'numbers')).toMatch(/FAIL.*\{past\}.*has no source: docs\/numbers\/apps\.json past has no "past"/);
    expect(gone.code).toBe(1);
  });

  it('stops when a tool or the main branch is missing, and on a mode it does not know', { timeout: ROOM }, async () => {
    const root = fixture();
    // A folder list that holds Git and nothing else, so the key finder can't be found.
    const where = await run(process.platform === 'win32' ? 'where' : 'which', ['git'], root);
    const folder = fs.mkdtempSync(path.join(top, 'tools-'));
    const real = where.out.split(/\r?\n/)[0];
    const gitFolder = process.platform === 'win32' ? path.dirname(real) : folder;
    if (gitFolder === folder) fs.symlinkSync(real, path.join(folder, 'git'));
    expect(fs.readdirSync(gitFolder).filter((name) => name.startsWith('gitleaks'))).toEqual([]);
    const noTool = await runGate(root, ['light', '--only', 'secrets'], { PATH: gitFolder });
    expect(line(noTool.out, 'secrets')).toMatch(/FAIL.*could not run: ENOENT/);
    expect(noTool.code).toBe(1);
    await git(root, 'update-ref', '-d', 'refs/remotes/origin/main');
    const noMain = await runGate(root, ['light', '--only', 'commit-messages']);
    expect(noMain.out).toMatch(/origin\/main/);
    expect(noMain.code).toBe(1);
    expect((await runGate(root, ['quick'])).code).toBe(2);
    expect((await runGate(root, ['light', '--only', 'nothing'])).code).toBe(2);
  });

  it('finds the browser tests in any folder and stops when one fails', { timeout: ROOM }, async () => {
    const root = fixture();
    const asked = ['heavy', '--only', 'browser'];
    expect(line((await runGate(root, asked)).out, 'browser')).toMatch(/none yet/);
    write(root, 'page/playwright.config.ts', "export default { testDir: './e2e' };\n");
    const spec = (sum) => `import { expect, test } from '@playwright/test';\ntest('adds', () => expect(1 + 1).toBe(${sum}));\n`;
    write(root, 'page/e2e/add.spec.ts', spec(2));
    await commit(root, 'Add a browser test');
    const good = await runGate(root, asked);
    expect(line(good.out, 'browser')).toMatch(/ok +1 test/);
    expect(good.code).toBe(0);
    write(root, 'page/e2e/add.spec.ts', spec(3));
    await commit(root, 'Break the browser test');
    const bad = await runGate(root, asked);
    expect(line(bad.out, 'browser')).toMatch(/FAIL.*1 failed/);
    expect(bad.code).toBe(1);
  });

  it('never saves a part run as a full one', { timeout: ROOM }, async () => {
    const root = fixture();
    const result = await runGate(root, ['light', '--only', 'lint']);
    expect(result.code).toBe(0);
    expect(result.out).toContain('PART RUN');
    const sha = await git(root, 'rev-parse', 'HEAD');
    expect(fs.existsSync(path.join(root, '.gate', `${sha}.json`))).toBe(false);
  });

  it('puts the hook only in our own folder, and the hook leaves other repos alone', { timeout: ROOM }, async () => {
    const install = (cwd) => run(process.execPath, [path.join(scripts, 'install-hooks.mjs')], cwd);
    const own = fixture();
    const shared = fs.mkdtempSync(path.join(top, 'hooks-'));
    await git(own, 'config', 'core.hooksPath', shared);
    const refused = await install(own);
    expect(refused.out).toMatch(/core\.hooksPath/);
    expect(refused.code).toBe(1);
    expect(fs.readdirSync(shared)).toEqual([]);

    await git(own, 'config', '--unset', 'core.hooksPath');
    expect((await install(own)).code).toBe(0);
    const hooks = path.join(own, '.git', 'hooks');
    const hook = fs.readFileSync(path.join(hooks, 'pre-push'));

    // Another repo that borrows this hook folder. Its own script must not run.
    const other = fixture();
    const ran = path.join(other, '.gate', 'ran');
    write(other, 'scripts/lib/pre-push.mjs', `import fs from 'node:fs';\nfs.mkdirSync('.gate', { recursive: true });\nfs.writeFileSync('.gate/ran', '');\n`);
    await commit(other, 'Add a script');
    const remote = fs.mkdtempSync(path.join(top, 'remote-'));
    await git(remote, 'init', '-q', '--bare');
    await git(other, 'config', 'core.hooksPath', hooks);
    expect((await run('git', ['push', '-q', remote, 'HEAD:refs/heads/a'], other)).code).toBe(0);
    expect(fs.existsSync(ran)).toBe(false);

    // The same hook copied along with a repo must not go quiet. It asks to be installed again.
    await git(other, 'config', '--unset', 'core.hooksPath');
    fs.mkdirSync(path.join(other, '.git', 'hooks'), { recursive: true });
    fs.writeFileSync(path.join(other, '.git', 'hooks', 'pre-push'), hook, { mode: 0o755 });
    const moved = await run('git', ['push', '-q', remote, 'HEAD:refs/heads/b'], other);
    expect(moved.out).toMatch(/install-hooks\.mjs again/);
    expect(moved.code).not.toBe(0);

    // And after that it runs the script of the repo it is in.
    expect((await install(other)).code).toBe(0);
    expect((await run('git', ['push', '-q', remote, 'HEAD:refs/heads/c'], other)).code).toBe(0);
    expect(fs.existsSync(ran)).toBe(true);
  });

  it('blocks a bad push from any worktree and lets the repaired one through', { timeout: ROOM }, async () => {
    const root = fixture();
    // The hook runs the pushed worktree's own script. Here that is a link to the real one.
    write(root, 'scripts/lib/pre-push.mjs', `import ${JSON.stringify(new URL('./lib/pre-push.mjs', import.meta.url).href)};\n`);
    await commit(root, 'Add the check script');
    const remote = path.join(top, `remote-${made}.git`);
    await git(root, 'init', '-q', '--bare', remote);
    await git(root, 'remote', 'add', 'origin', remote);
    const side = path.join(top, `side-${made}`);
    await git(root, 'worktree', 'add', '-q', '-b', 'work/two', side);
    fs.symlinkSync(modules, path.join(side, 'node_modules'), 'junction');
    fs.cpSync(path.join(root, '.private'), path.join(side, '.private'), { recursive: true });
    expect((await run(process.execPath, [path.join(scripts, 'install-hooks.mjs')], side)).code).toBe(0);

    write(side, 'side.md', `a ${DASH} b\n`);
    await commit(side, 'Add a side page');
    await git(side, 'tag', '-a', 'v1', '-m', `First\n\n${trailer}`);
    const blocked = await slot(() => run('git', ['push', '-q', 'origin', 'work/two', 'v1'], side));
    expect(blocked.out).toMatch(/banned-characters +FAIL.*side\.md:1/);
    expect(blocked.out).toMatch(/commit-messages +FAIL.*tag [0-9a-f]{7} has a co-author line/);
    expect(blocked.code).not.toBe(0);
    expect((await run('git', ['rev-parse', '--verify', '-q', 'work/two'], remote)).code).not.toBe(0);

    write(side, 'side.md', 'a, b\n');
    expect(line(blocked.out, 'clean-tree')).toMatch(/ ok /);
    const unsaved = await runGate(side, ['light', '--only', 'clean-tree']);
    expect(line(unsaved.out, 'clean-tree')).toMatch(/FAIL.*1 file not committed: side\.md/);
    expect(unsaved.code).toBe(1);

    await commit(side, 'Use a comma');
    await git(side, 'tag', '-a', 'v2', '-m', 'Second');
    const sent = await slot(() => run('git', ['push', '-q', 'origin', 'work/two', 'v2'], side));
    expect(sent.out).toContain('PART RUN: 9 of 10');
    expect(sent.code).toBe(0);
    for (const name of ['plain-text', 'banned-characters', 'private-words', 'commit-messages', 'commit-people', 'secrets', 'types', 'lint', 'rust-style', 'clean-tree']) {
      expect(line(sent.out, name), name).not.toBe('');
    }
    expect(line(sent.out, 'unit')).toBe('');
    expect(await git(remote, 'rev-parse', 'work/two')).toBe(await git(side, 'rev-parse', 'HEAD'));
  });

  it('blocks a push when no private list exists anywhere, even with a hosted flag in any spelling', { timeout: ROOM }, async () => {
    const root = fixture();
    write(root, 'scripts/lib/pre-push.mjs', `import ${JSON.stringify(new URL('./lib/pre-push.mjs', import.meta.url).href)};\n`);
    await commit(root, 'Add the check script');
    fs.rmSync(path.join(root, '.private'), { recursive: true, force: true });
    const remote = path.join(top, `remote-bare-${made}.git`);
    await git(root, 'init', '-q', '--bare', remote);
    await git(root, 'remote', 'add', 'origin', remote);
    const side = path.join(top, `side-bare-${made}`);
    await git(root, 'worktree', 'add', '-q', '-b', 'work/bare', side);
    fs.symlinkSync(modules, path.join(side, 'node_modules'), 'junction');
    expect((await run(process.execPath, [path.join(scripts, 'install-hooks.mjs')], side)).code).toBe(0);
    write(side, 'side.md', 'a, b\n');
    await commit(side, 'Add a side page');
    const pushed = await slot(() => run('git', ['push', '-q', 'origin', 'work/bare'], side, { Github_Actions: 'true' }));
    expect(pushed.out).toMatch(/private-words +FAIL.*quiet\.txt is missing/);
    expect(pushed.code).not.toBe(0);
    expect((await run('git', ['rev-parse', '--verify', '-q', 'work/bare'], remote)).code).not.toBe(0);
  });
});

describe('the parts', () => {
  it('reads licence expressions with brackets first, then AND, then OR', () => {
    const list = ['MIT', 'Apache-2.0', 'Unicode-3.0'];
    expect(licenceAllowed('MIT', list)).toBe(true);
    expect(licenceAllowed('Apache-2.0 OR GPL-2.0-only', list)).toBe(true);
    expect(licenceAllowed('(MIT OR Apache-2.0) AND Unicode-3.0', list)).toBe(true);
    expect(licenceAllowed('Apache-2.0/MIT', list)).toBe(true);
    // A bracket keeps a bad licence that every choice must also carry.
    expect(licenceAllowed('(MIT OR GPL-3.0-only) AND SSPL-1.0', list)).toBe(false);
    expect(licenceAllowed('MIT AND GPL-3.0-only', list)).toBe(false);
    expect(licenceAllowed('GPL-3.0-only', list)).toBe(false);
    expect(licenceAllowed('(MIT', list)).toBe(false);
    expect(licenceAllowed('MIT OR', list)).toBe(false);
    expect(licenceAllowed(undefined, list)).toBe(false);
    expect(licenceAllowed('', list)).toBe(false);
  });

  it('names the failed tests of a long log and nothing from a clean one', () => {
    const cross = String.fromCodePoint(0x2718);
    const tick = String.fromCodePoint(0x2713);
    const colour = '\u001b[31m';
    const failed = [
      `  ${tick}   1 [chromium] > e2e/a.spec.ts:3:1 > fine (1.0s)`,
      `${colour}  ${cross}   2 [chromium] > e2e/b.spec.ts:9:1 > too low (2.0s)\u001b[39m`,
      '  1) [chromium] > e2e/b.spec.ts:9:1 > too low',
      '    Error: expect(received).toBeLessThan(expected)',
      ...Array.from({ length: 60 }, (_, i) => `    detail ${i}`),
      ' FAIL  scripts/x.test.mjs > adds',
      '  1 failed',
      '  140 passed (1.5m)',
    ].join('\n');
    const lines = failureLines(failed);
    expect(lines[0]).toBe(`  ${cross}   2 [chromium] > e2e/b.spec.ts:9:1 > too low (2.0s)`);
    expect(lines).toContain('    Error: expect(received).toBeLessThan(expected)');
    expect(lines).toContain(' FAIL  scripts/x.test.mjs > adds');
    expect(lines).toContain('  1 failed');
    expect(lines).not.toContain('    detail 45');
    expect(lines.some((line) => line.includes('fine'))).toBe(false);
    expect(failureLines(`  ${tick}   1 [chromium] > e2e/a.spec.ts:3:1 > fine (1.0s)\n  140 passed (1.5m)\n`)).toEqual([]);
    const plain = failureLines('  1) ui/e2e/board.spec.ts:27:1 > fits\n    Error: expect(received).toBeLessThanOrEqual(expected)\n    Expected: <= 646\n');
    expect(plain).toContain('    Expected: <= 646');
  });

  it('never takes a history it could not read in full for a clean one', () => {
    expect(() => checkAllRead(['a1 x.md', 'b2 y.md'], ['a1 x.md', 'b2 y.md'])).not.toThrow();
    expect(() => checkAllRead(['a1 x.md'], ['a1 x.md', 'b2 y.md'])).toThrow(/1 file/);
    expect(() => checkAllRead([], ['a1 x.md'])).toThrow(/could not run/);
    expect(() => checkAllRead(['a1 x.md'], [])).toThrow(/could not run/);
  });

  it('finds each banned character and leaves plain text alone', () => {
    for (const code of [0x2013, 0x2014, 0x2018, 0x2019, 0x201c, 0x201d]) {
      expect(findBanned(`one\ntwo ${String.fromCodePoint(code)}`)).toEqual([2]);
    }
    expect(findBanned('a - b, "c" and \'d\'\n')).toEqual([]);
  });

  it('reads the three line forms of a private list and refuses a broken one', () => {
    const list = readPrivateList('quiet', '# note\n~part\nwhole word\nre:ab+c\n');
    expect(list.find('xPARTx').length).toBe(1);
    expect(list.find('a Whole Word.').length).toBe(1);
    expect(list.find('a whole wordy').length).toBe(0);
    expect(list.find('1\n2\nABBC')).toEqual([3]);
    expect(() => readPrivateList('quiet', 'fine\nre:(\n')).toThrow(/line 2/);
  });

  it('works a public number out of its file, and refuses a source that gives no single value', () => {
    const files = {
      'n.json': JSON.stringify({
        at: '2026-12-15T02:40:34Z',
        share: 42.5,
        range: [28.5, 57.8],
        rows: [
          { id: 'a', r: { x: 'SAME' }, s: 12.3, broken: 'lost' },
          { id: 'b', r: { x: 'SAME' }, s: 11.8 },
          { id: 'c', r: { x: 'DIFF' }, s: 15.1, broken: 'page', how: 'Of 40 lines drawn at random' },
          { id: 'd', r: { x: 'DIFF' }, s: 13, broken: 'page' },
        ],
      }),
      'p.md': 'It sends **50 items** back.\nconst LIMIT = 35_000;\n',
    };
    const read = (name) => files[name];
    const as = (source) => shown(source, read, 'n.json');
    expect(as({ key: 'rows[r.x=SAME]', take: 'count', as: 'word' })).toBe('two');
    expect(as({ key: 'rows[broken][r.x!=SAME]', take: 'count', as: 'count' })).toBe('2');
    expect(as({ key: 'rows[broken].broken', take: 'distinct', as: 'word' })).toBe('two');
    expect(as({ key: 'rows[].s', take: 'min', as: 'fixed1' })).toBe('11.8');
    expect(as({ key: 'rows[].s', take: 'max', as: 'fixed1' })).toBe('15.1');
    expect(as({ key: 'rows[].s', take: 'sum', round: 'near', as: 'count' })).toBe('52');
    expect(as({ key: 'range.0', round: 'near', as: 'count' })).toBe('29');
    expect(as({ key: 'share', times: { key: 'rows[id=c].how', find: 'Of (\\d+) lines' }, percent: true, as: 'count' })).toBe('17');
    expect(as({ from: 'p.md', find: '\\*\\*(\\d+) items\\*\\*', as: 'count' })).toBe('50');
    expect(as({ from: 'p.md', find: 'LIMIT = ([\\d_]+)', divide: { from: 'n.json', key: 'rows[id=c].s' }, round: 'down', as: 'count' })).toBe('2,317');
    expect(as({ key: 'at', as: 'day' })).toBe('15 December 2026');

    expect(() => as({ key: 'rows[].s', as: 'fixed1' })).toThrow(/more than one value: 12.3 and 11.8/);
    expect(() => as({ key: 'rows[id=z].s' })).toThrow(/finds nothing/);
    expect(() => as({ key: 'share', as: 'count' })).toThrow(/not a whole number/);
    expect(() => as({ key: 'shares' })).toThrow(/has no "shares"/);
    expect(() => as({ key: 'share', take: 'count' })).toThrow(/needs a list/);
    expect(() => as({ from: 'p.md', key: 'x' })).toThrow(/not JSON/);
    expect(() => as({ from: 'p.md', find: 'nothing (\\d+)' })).toThrow(/has no "nothing/);
    expect(() => as({ from: 'gone.json', key: 'x' })).toThrow(/gone\.json is not in the repository/);
  });

  it('reads past code and link targets, and names every number with no source', () => {
    const page = 'Plain 7 here.\n\n```\nnode 99\n```\n\nSee `v12`, [step 3](a/b4.md), https://x.io/5 and <!-- 6 -->.\nWe read 1,393 files in 11.8 s.\n';
    const read = (name) => (name === 'p.md' ? page : name === 'n.json' ? '{"files":1393}' : undefined);
    const claim = { file: 'p.md', from: 'n.json', text: 'read {files} files', numbers: { files: { key: 'files', as: 'count' } } };
    const keep = { file: 'p.md', text: 'in 11.8 s', why: 'a time we kept on purpose' };
    expect(checkClaims({ whole: ['p.md'], claims: [claim], notMeasured: [keep] }, read)).toEqual({
      count: 1,
      problems: ['p.md:1 shows 7 with no source. Add it to docs/numbers/claims.json', 'p.md:7 shows 3 with no source. Add it to docs/numbers/claims.json'],
    });
    const stale = (name) => (name === 'p.md' ? `${page}Last year we read 1,392 files.\n` : read(name));
    expect(checkClaims({ whole: [], claims: [claim], notMeasured: [] }, stale).problems).toEqual(['p.md:9 says 1,392 where n.json files gives 1,393']);
    const broken = checkClaims(
      {
        whole: [],
        claims: [{ ...claim, text: 'read {files} files in 9 s' }, { ...claim, text: 'read {files} files', numbers: {} }, { ...claim, text: 'saw {files} files' }],
        notMeasured: [{ file: 'p.md', text: 'in 12 s', why: 'gone' }, { file: 'p.md', text: 'Plain', why: 'no number' }],
      },
      read,
    );
    expect(broken.problems).toEqual([
      'docs/numbers/claims.json, "read {files} files in 9 s" in p.md has a number with no source',
      'docs/numbers/claims.json, "read {files} files" in p.md must name a source for each {name}, and only those: files',
      'p.md no longer says "saw {files} files". Put it back, or change docs/numbers/claims.json',
      'p.md no longer says "in 12 s". Take it out of notMeasured in docs/numbers/claims.json',
      'docs/numbers/claims.json: "Plain" in p.md needs a number and a reason why it is not measured',
    ]);
  });

  it('allows an advisory only when every way in goes through an allowed package', () => {
    const lock = {
      packages: {
        '': { workspaces: ['app'], devDependencies: { tool: '1' } },
        app: { dependencies: { vendor: '1' } },
        'node_modules/app': { resolved: 'app', link: true },
        'node_modules/vendor': { dependencies: { weak: '1' } },
        'node_modules/tool': { dependencies: {} },
        'node_modules/weak': {},
      },
    };
    const advisory = { url: 'https://example.com/advisory' };
    const weak = { name: 'weak', nodes: ['node_modules/weak'], via: [advisory] };
    const vendor = { name: 'vendor', nodes: ['node_modules/vendor'], via: ['weak'] };
    const report = { vulnerabilities: { weak, vendor } };
    expect(unallowed(report, lock, ['vendor'])).toEqual([]);
    expect(unallowed(report, lock, [])).toEqual(['weak']);
    vendor.via.push(advisory);
    expect(unallowed(report, lock, ['vendor'])).toEqual(['vendor']);
    vendor.via.pop();
    lock.packages['node_modules/tool'].dependencies.weak = '1';
    expect(unallowed(report, lock, ['vendor'])).toEqual(['weak']);
  });
});
