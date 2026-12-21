// The checks, in the order they run. Each one gives back how many things it
// looked at and a list of problems. No problems and a count at or over the
// floor means ok. A check that throws could not run, and that is a failure.
import fs from 'node:fs';
import path from 'node:path';
import { unallowed } from './audit.mjs';
import { checkClaims } from './claims.mjs';
import { SHOW_ALL } from './repo.mjs';
import { forgeScript, git, npmScript, packageScript } from './run.mjs';
import { findBanned, helperMarks, readPrivateList } from './text.mjs';

const PROPERTY_TS = '**/*.prop.test.*';
const short = (sha) => sha.slice(0, 7);
const slashes = (file) => file.replaceAll('\\', '/');
const plural = (count, one, many = `${one}s`) => `${count} ${count === 1 ? one : many}`;
const readJson = (file) => JSON.parse(fs.readFileSync(file, 'utf8'));
const skips = (count) => `${count} skipped, and a skipped test proves nothing`;

/** Shows the first few of a long list. The log holds all of them. */
function some(items, max = 5) {
  const rest = items.length - max;
  return items.slice(0, max).join(', ') + (rest > 0 ? `, and ${rest} more` : '');
}

/** Says why a program's exit code is a failure, or nothing. */
function exitProblem(result) {
  if (result.problem) return [result.problem];
  return result.exitCode === 0 ? [] : [`exit code ${result.exitCode}`];
}

const called = (item) => `${item.kind} ${short(item.sha)}`;
const unitOf = (items) => (items.some((item) => item.kind === 'tag') ? 'commits and tags' : 'commits');

const absent = (note) => ({ absent: note });
const has = (ctx, file) => fs.existsSync(path.join(ctx.root, file));
const namesUnder = async (ctx, pattern) => (await ctx.repo.files()).filter((file) => pattern.test(file.name));

// ---- Text ----

/** Refuses text that the other checks could read past. */
async function plainText(ctx) {
  const files = await ctx.repo.files();
  const found = files.filter((file) => file.hides).map((file) => file.name);
  for (const file of await ctx.repo.history()) if (file.hides) found.push(`commit ${short(file.sha)} ${file.name}`);
  ctx.note(found.join('\n'));
  const problems = found.length ? [`text with zero bytes in it, save it as UTF-8: ${some(found, 8)}`] : [];
  return { count: files.length, unit: 'files', problems };
}

async function bannedCharacters(ctx) {
  const files = (await ctx.repo.files()).filter((file) => !file.binary);
  const found = files.flatMap((file) => [
    ...(findBanned(file.name).length ? [`${file.name} (its name)`] : []),
    ...findBanned(file.text).map((line) => `${file.name}:${line}`),
  ]);
  ctx.note(found.join('\n'));
  return { count: files.length, unit: 'files', problems: found.length ? [`long dash or curly quote at ${some(found)}`] : [] };
}

function readLists(ctx) {
  return ['quiet', 'names'].map((name) => {
    const file = path.join(ctx.root, '.private', `${name}.txt`);
    if (!fs.existsSync(file)) throw new Error(`.private/${name}.txt is missing, so nobody looked for private words`);
    const list = readPrivateList(name, fs.readFileSync(file, 'utf8'));
    if (list.size === 0) throw new Error(`.private/${name}.txt is empty, so nobody looked for private words`);
    return list;
  });
}

/** Private words and their lists never leave this computer. This says where one is, not which. */
async function privateWords(ctx) {
  if (ctx.hosted) return { notHere: 'needs the private list' };
  if (ctx.publicCopy) return { notHere: 'needs the private list, which is not in the public repository' };
  const lists = readLists(ctx);
  const files = await ctx.repo.files();
  const messages = await ctx.repo.messages();
  const names = [ctx.repo.branch, ...ctx.refs, ...(await ctx.repo.tagNames())];
  const history = await ctx.repo.history();
  const found = new Set();
  for (const list of lists) {
    const add = (place) => found.add(`${place} (${list.name} list)`);
    const in_ = (text) => list.find(text).length > 0;
    if (names.some(in_)) add('a branch or tag name');
    for (const file of files) {
      if (in_(file.name)) add(`the name of ${file.name}`);
      for (const line of list.find(file.text)) add(`${file.name}:${line}`);
    }
    for (const item of messages) if (in_(item.message)) add(`${called(item)} message`);
    for (const file of history) if (in_(file.name) || in_(file.text)) add(`commit ${short(file.sha)} ${file.name}`);
  }
  const places = [...found];
  ctx.note(places.join('\n'));
  return { count: files.length, unit: 'files', problems: places.length ? [`private text at ${some(places, 8)}`] : [] };
}

const CLAIMS = 'docs/numbers/claims.json';

/** Every number on a public page comes from a file. The map says which, and this works each one out again. */
async function numbers(ctx) {
  const files = new Map((await ctx.repo.files()).map((file) => [file.name, file]));
  if (!files.has(CLAIMS)) return absent(`no ${CLAIMS} yet`);
  const { count, problems } = checkClaims(JSON.parse(files.get(CLAIMS).text), (name) => files.get(name)?.text);
  ctx.note(problems.join('\n'));
  return { count, unit: 'numbers', problems: problems.length ? [some(problems, 3)] : [] };
}

// ---- Commits ----

async function commitMessages(ctx) {
  const items = await ctx.repo.messages();
  const found = items.flatMap((item) => {
    const what = helperMarks(item.message);
    if (findBanned(item.message).length) what.push('a long dash or curly quote');
    return what.map((text) => `${called(item)} has ${text}`);
  });
  ctx.note(found.join('\n'));
  return { count: items.length, unit: unitOf(items), problems: found.length ? [some(found)] : [] };
}

/** Says which commit or tag has a person on it who is not on the list. Never shows the name or the address. */
async function commitPeople(ctx) {
  const items = await ctx.repo.messages();
  const problems = [];
  for (const [kind, role] of [['commit', 'author'], ['commit', 'committer'], ['tag', 'author']]) {
    const found = items.filter((item) => item.kind === kind && !ctx.config.commitPeople[role].includes(item[role]));
    if (found.length) problems.push(`${plural(found.length, kind)} with another ${role}: ${some(found.map((item) => short(item.sha)))}`);
  }
  ctx.note(problems.join('\n'));
  return { count: items.length, unit: unitOf(items), problems };
}

/** Runs the key finder once and reads its report. It never writes a key down. */
async function findKeys(ctx, kind, name, args) {
  const report = ctx.file(`${name}.json`);
  const quiet = ['--no-banner', '--no-color', '--redact', '--ignore-gitleaks-allow'];
  const result = await ctx.program('gitleaks', [kind, ...quiet, '--report-format', 'json', '--report-path', report, ...args]);
  const keys = fs.existsSync(report) ? readJson(report) : [];
  return { keys, problems: keys.length ? [] : exitProblem(result) };
}

/** Looks at the text each commit added, so a key that was taken out again is still found. */
async function keysInFiles(ctx) {
  const { range } = await ctx.repo.commits();
  const scope = [...SHOW_ALL, ...range];
  const { keys, problems } = await findKeys(ctx, 'git', 'secrets', [`--log-opts=${scope.join(' ')}`, '.']);
  // A commit that only takes lines away has nothing to look at. Every other one must have been read.
  const numbers = await git(ctx.root, ['log', '--numstat', '--format=%x00', ...scope]);
  const withText = numbers.split('\0').filter((part) => /^[1-9]\d*\t/m.test(part)).length;
  const read = Number(/(\d+) commits scanned/.exec(ctx.readLog())?.[1] ?? 0);
  if (read < withText && !problems.length) problems.push(`could not run to the end: read ${read} of ${withText} commits`);
  return { problems, places: keys.map((key) => `${key.File}:${key.StartLine} in commit ${short(key.Commit)} (${key.RuleID})`) };
}

/** A message is as public as a file, and the key finder skips it. So hand it over as a file. */
async function keysInMessages(ctx) {
  const items = await ctx.repo.messages();
  const folder = path.join(ctx.folder, 'messages');
  fs.rmSync(folder, { recursive: true, force: true });
  fs.mkdirSync(folder);
  for (const { sha, message } of items) fs.writeFileSync(path.join(folder, `${sha}.txt`), message);
  const { keys, problems } = await findKeys(ctx, 'dir', 'messages', [folder]);
  const written = items.reduce((total, { message }) => total + Buffer.byteLength(message), 0);
  const read = Number(Array.from(ctx.readLog().matchAll(/scanned ~(\d+) bytes/g)).at(-1)?.[1] ?? 0);
  if (read < written && !problems.length) problems.push(`could not run to the end: read ${read} of ${written} bytes of messages`);
  const name = new Map(items.map((item) => [item.sha, called(item)]));
  return { problems, places: keys.map((key) => `the message of ${name.get(path.basename(key.File, '.txt'))} (${key.RuleID})`) };
}

async function secrets(ctx) {
  const found = [await keysInFiles(ctx), await keysInMessages(ctx)];
  const places = found.flatMap((part) => part.places);
  const problems = [...new Set(found.flatMap((part) => part.problems))];
  ctx.note(places.join('\n'));
  if (places.length) problems.unshift(`${plural(places.length, 'key')} at ${some(places)}`);
  const items = await ctx.repo.messages();
  return { count: items.length, unit: unitOf(items), problems };
}

// ---- TypeScript ----

async function types(ctx) {
  const tsc = packageScript(ctx.root, 'typescript/bin/tsc');
  const result = await ctx.node(tsc, ['-p', 'tsconfig.json', '--noEmit', '--listFiles', '--pretty', 'false']);
  const lines = ctx.readLog().split(/\r?\n/).map(slashes);
  const mistakes = lines.filter((line) => /error TS\d+:/.test(line)).map((line) => line.split(': error')[0]);
  const root = `${slashes(ctx.root).toLowerCase()}/`;
  const own = lines.filter((line) => line.toLowerCase().startsWith(root) && !line.includes('/node_modules/'));
  const problems = mistakes.length ? [`${plural(mistakes.length, 'mistake')}: ${some(mistakes)}`] : exitProblem(result);
  return { count: own.length, unit: 'files', problems };
}

async function lint(ctx) {
  const report = ctx.file('lint.json');
  const eslint = packageScript(ctx.root, 'eslint/bin/eslint.js');
  const result = await ctx.node(eslint, ['.', '--max-warnings', '0', '--format', 'json', '--output-file', report]);
  if (!fs.existsSync(report)) return { count: 0, unit: 'files', problems: [...exitProblem(result), 'no report was written'] };
  const files = readJson(report);
  const found = files.flatMap((file) => {
    const name = slashes(path.relative(ctx.root, file.filePath));
    return file.messages.map((message) => `${name}:${message.line ?? 1} ${message.ruleId ?? 'could not be read'}`);
  });
  ctx.note(found.join('\n'));
  const problems = found.length ? [`${plural(found.length, 'problem')}: ${some(found)}`] : exitProblem(result);
  return { count: files.length, unit: 'files', problems };
}

/** Runs Vitest and reads its own report. A test that did not run is a problem. */
async function vitest(ctx, args) {
  const report = ctx.file(`${ctx.name}.json`);
  const strict = ['--allowOnly=false', '--passWithNoTests=false'];
  const save = ['--reporter=default', '--reporter=json', `--outputFile.json=${report}`];
  const script = packageScript(ctx.root, 'vitest/vitest.mjs');
  const result = await ctx.node(script, ['run', ...strict, ...save, ...args], { env: { CI: 'true' } });
  const files = fs.existsSync(report) ? readJson(report).testResults : [];
  const tests = files.flatMap((file) => file.assertionResults);
  const broken = files.filter((file) => file.status === 'failed' && !file.assertionResults.some((test) => test.status === 'failed'));
  const failed = tests.filter((test) => test.status === 'failed').map((test) => test.title);
  const passed = tests.filter((test) => test.status === 'passed').length;
  const count = passed + failed.length;
  const problems = [];
  if (/unexpected \.only/i.test(ctx.readLog())) problems.push('a test is marked only');
  if (failed.length) problems.push(`${failed.length} failed: ${some(failed, 3)}`);
  if (tests.length > count) problems.push(skips(tests.length - count));
  if (broken.length && !problems.length) problems.push(`could not run: ${some(broken.map((file) => slashes(path.relative(ctx.root, file.name))))}`);
  if (count === 0) problems.push('0 tests ran');
  if (!problems.length || result.problem) problems.push(...exitProblem(result));
  return { count, unit: 'tests', problems };
}

const unit = (ctx) => vitest(ctx, ['--exclude', PROPERTY_TS]);

async function propertyTests(ctx) {
  const files = await namesUnder(ctx, /\.prop\.test\.\w+$/);
  return files.length ? vitest(ctx, ['.prop.test.']) : absent('no *.prop.test.* file yet');
}

// ---- Rust ----

const NO_RUST = 'no Cargo.toml here';
const RUST_TEST = /#\[(?:\w+::)?test\]|\bproptest!/;
const RUST_PROPERTY = /\bfn prop_\w+/;
const rustFiles = (ctx) => namesUnder(ctx, /\.rs$/);

async function rustStyle(ctx) {
  if (!has(ctx, 'Cargo.toml')) return absent(NO_RUST);
  const result = await ctx.program('cargo', ['fmt', '--all', '--check']);
  const problems = result.exitCode === 1 ? ['run cargo fmt --all'] : exitProblem(result);
  return { count: (await rustFiles(ctx)).length, unit: 'files', problems };
}

async function rustLint(ctx) {
  if (!has(ctx, 'Cargo.toml')) return absent(NO_RUST);
  const result = await ctx.program('cargo', ['clippy', '--workspace', '--all-targets', '--locked', '--', '-D', 'warnings']);
  const found = Array.from(ctx.readLog().matchAll(/^\s+--> (\S+?):(\d+):\d+$/gm), (match) => `${slashes(match[1])}:${match[2]}`);
  const problems = exitProblem(result);
  if (problems.length && found.length) problems.push(some([...new Set(found)]));
  return { count: (await rustFiles(ctx)).length, unit: 'files', problems };
}

async function cargoTests(ctx, args, env = {}) {
  const result = await ctx.program('cargo', args, { env });
  const log = ctx.readLog();
  const total = { passed: 0, failed: 0, ignored: 0 };
  for (const [, passed, failed, ignored] of log.matchAll(/^test result: \w+\. (\d+) passed; (\d+) failed; (\d+) ignored;/gm)) {
    total.passed += Number(passed);
    total.failed += Number(failed);
    total.ignored += Number(ignored);
  }
  const problems = [];
  const names = Array.from(log.matchAll(/^test (.+?) \.\.\. FAILED$/gm), (match) => match[1]);
  if (total.failed) problems.push(`${total.failed} failed: ${some(names, 3)}`);
  if (total.ignored) problems.push(skips(total.ignored));
  if (!problems.length || result.problem) problems.push(...exitProblem(result));
  return { count: total.passed + total.failed, unit: 'tests', problems };
}

async function rustTests(ctx) {
  if (!has(ctx, 'Cargo.toml')) return absent(NO_RUST);
  const outcome = await cargoTests(ctx, ['test', '--workspace', '--locked', '--no-fail-fast']);
  if (outcome.count > 0) return outcome;
  // Nothing ran. That is fine only while no Rust test is written, and it is not a pass.
  if ((await rustFiles(ctx)).some((file) => RUST_TEST.test(file.text))) outcome.problems.push('0 tests ran');
  return outcome.problems.length ? outcome : absent('the crates build, and no Rust test is written yet');
}

async function rustPropertyTests(ctx) {
  if (!(await rustFiles(ctx)).some((file) => RUST_PROPERTY.test(file.text))) return absent('no Rust test named prop_* yet');
  const outcome = await cargoTests(ctx, ['test', '--workspace', '--locked', '--release', 'prop_'], { PROPTEST_CASES: '20000' });
  if (outcome.count === 0) outcome.problems.push('0 tests ran');
  return outcome;
}

// ---- Forge, builds and the rest ----

/** Forge needs a sign-in even to lint. Windows keeps it for the person, and an older window may not have it yet. */
async function forgeSignIn(ctx) {
  const env = {};
  for (const name of ['FORGE_EMAIL', 'FORGE_API_TOKEN']) {
    if (process.env[name] || process.platform !== 'win32') continue;
    const value = await ctx.windowsSetting(name);
    if (value) env[name] = value;
  }
  return env;
}

async function forgeLint(ctx) {
  if (!has(ctx, 'app/manifest.yml')) return absent('no app/manifest.yml yet');
  if (ctx.hosted) return { notHere: 'needs a Forge sign-in, so it runs before each push instead' };
  if (ctx.publicCopy) return { notHere: 'needs a Forge sign-in to our app' };
  // Forge lints the built code that the manifest names, so on a fresh clone it needs a build first.
  if (!has(ctx, 'app/src/dist/index.js')) return { count: 1, unit: 'manifest', problems: ['the app is not built yet: run npm run build first'] };
  const where = { cwd: path.join(ctx.root, 'app'), env: await forgeSignIn(ctx) };
  // A changed permission or the agent's system user change needs a yes at deploy time, not here.
  const result = await ctx.node(forgeScript(), ['lint', '--non-interactive', '--approve', 'MAJOR_VERSION_RULE', 'SYSTEM_USER_CHANGE_RULE'], where);
  const log = ctx.readLog();
  const found = Array.from(log.matchAll(/^\d+:\d+\s+(?:error|warning|approval)\s+(.*)$/gm), (match) => match[1].trim());
  const problems = [];
  if (/not logged in/i.test(log)) problems.push('Forge is not signed in');
  if (found.length) problems.push(some(found, 2));
  if (!problems.length || result.problem) problems.push(...exitProblem(result));
  if (!problems.length && !/^No issues found/m.test(log)) problems.push('Forge did not say "No issues found"');
  return { count: 1, unit: 'manifest', problems };
}

async function build(ctx) {
  const builds = [];
  if (has(ctx, 'crates/bib-wasm/Cargo.toml')) {
    const args = ['build', '--release', '--locked', '--target', 'wasm32-unknown-unknown', '-p', 'bib-wasm'];
    builds.push(['bib-wasm', () => ctx.program('cargo', args)]);
  }
  const lock = readJson(path.join(ctx.root, 'package-lock.json'));
  for (const place of Object.keys(lock.packages).filter((name) => name && !name.includes('node_modules/'))) {
    if (!readJson(path.join(ctx.root, place, 'package.json')).scripts?.build) continue;
    builds.push([place, () => ctx.node(npmScript(), ['run', 'build', '--workspace', place])]);
  }
  // The root build makes the app's Forge bundle, which forge-lint reads next.
  if (readJson(path.join(ctx.root, 'package.json')).scripts?.build) builds.push(['root', () => ctx.node(npmScript(), ['run', 'build'])]);
  if (!builds.length) return absent('nothing to build yet');
  const problems = [];
  for (const [name, start] of builds) problems.push(...exitProblem(await start()).map((text) => `${name}: ${text}`));
  return { count: builds.length, unit: 'builds', problems };
}

async function secondChecker(ctx) {
  if (!has(ctx, 'tests/oracle')) return absent('no tests/oracle yet');
  const python = process.platform === 'win32' ? 'python' : 'python3';
  const result = await ctx.program(python, ['-I', '-B', '-m', 'unittest', 'discover', '-v', '-s', 'tests/oracle', '-p', 'test_*.py']);
  const log = ctx.readLog();
  const count = Number(/^Ran (\d+) tests?/m.exec(log)?.[1] ?? 0);
  const skipped = Number(/\bskipped=(\d+)/.exec(log)?.[1] ?? 0);
  const problems = exitProblem(result);
  if (skipped) problems.push(skips(skipped));
  if (count === 0) problems.push('0 tests ran');
  return { count, unit: 'tests', problems };
}

/** Looks for the settings file in every folder. Looking in one place only once hid all of these tests behind "none yet". */
async function browser(ctx) {
  const configs = (await namesUnder(ctx, /(^|\/)playwright\.config\.\w+$/)).map((file) => file.name);
  if (!configs.length) return absent('no playwright.config file in any folder yet');
  const script = packageScript(ctx.root, '@playwright/test/cli.js');
  const problems = [];
  let count = 0;
  for (const [at, config] of configs.entries()) {
    const report = ctx.file(`browser-${at}.json`);
    const env = { CI: 'true', PLAYWRIGHT_JSON_OUTPUT_FILE: report };
    const result = await ctx.node(script, ['test', '--config', config, '--forbid-only', '--reporter=list,json'], { env });
    const found = [];
    if (!fs.existsSync(report)) found.push(...exitProblem(result), 'no report was written');
    else {
      const { expected, unexpected, flaky, skipped } = readJson(report).stats;
      const ran = expected + unexpected + flaky;
      count += ran;
      if (unexpected) found.push(`${unexpected} failed`);
      if (flaky) found.push(`${flaky} passed only on a second try`);
      if (skipped) found.push(skips(skipped));
      if (ran === 0) found.push('0 tests ran');
      if (!found.length || result.problem) found.push(...exitProblem(result));
    }
    problems.push(...found.map((problem) => `${config}: ${problem}`));
  }
  return { count, unit: 'tests', problems };
}

async function audit(ctx) {
  const allow = ctx.config.auditAllow;
  const whole = (entry) => entry.package && entry.reason && /^\d{4}-\d{2}-\d{2}$/.test(entry.date ?? '');
  if (!allow.every(whole)) throw new Error('each auditAllow entry needs a package, a reason and a date');
  const report = ctx.file('audit.json');
  const result = await ctx.node(npmScript(), ['audit', '--json'], { out: report });
  if (result.problem) return { count: 0, unit: 'packages', problems: [result.problem] };
  const found = readJson(report);
  if (!found.vulnerabilities || !found.metadata) throw new Error(`could not run: npm audit gave no report, exit code ${result.exitCode}`);
  const names = allow.map((entry) => entry.package);
  const open = unallowed(found, readJson(path.join(ctx.root, 'package-lock.json')), names);
  const all = Object.keys(found.vulnerabilities).length;
  return {
    count: found.metadata.dependencies.total,
    unit: 'packages',
    problems: open.length ? [`${plural(open.length, 'package')} with a new advisory: ${some(open)}`] : [],
    ...(all ? { note: `${all} known, all through ${names.join(', ')}` } : {}),
  };
}

/**
 * True when a licence expression is on the list: some branch joined by OR whose parts joined by AND are all allowed.
 * "Apache-2.0/MIT" is the old way to write OR. A missing licence is never allowed.
 */
export function licenceAllowed(expression, allowed) {
  const tokens = String(expression ?? '').replaceAll('/', ' OR ').match(/\(|\)|[^\s()]+/g) ?? [];
  let at = 0;
  const word = (text) => tokens[at]?.toUpperCase() === text;
  // Brackets first, then AND, then OR, as in SPDX. Anything left over or out of place is not allowed.
  const either = () => {
    let ok = both();
    while (word('OR')) { at += 1; ok = both() || ok; }
    return ok;
  };
  const both = () => {
    let ok = one();
    while (word('AND')) { at += 1; ok = one() && ok; }
    return ok;
  };
  const one = () => {
    const token = tokens[at++];
    if (token === '(') {
      const ok = either();
      return tokens[at++] === ')' && ok;
    }
    return token !== undefined && token !== ')' && !['AND', 'OR'].includes(token.toUpperCase()) && allowed.includes(token);
  };
  if (!tokens.length) return false;
  const ok = either();
  return at === tokens.length && ok;
}

/** The Rust crates that end up inside the engine we ship, read from Cargo's own resolve. Our own crates are left out. */
async function shippedCrates(ctx) {
  const report = ctx.file('cargo-metadata.json');
  const result = await ctx.program('cargo', ['metadata', '--format-version', '1', '--locked', '--filter-platform', 'wasm32-unknown-unknown'], { out: report });
  if (result.problem || result.exitCode !== 0 || !fs.existsSync(report)) throw new Error(`could not run: cargo metadata, ${exitProblem(result).join(', ') || 'no report'}`);
  const { packages, resolve } = readJson(report);
  const byId = new Map(packages.map((entry) => [entry.id, entry]));
  const nodes = new Map(resolve.nodes.map((node) => [node.id, node]));
  const start = packages.find((entry) => entry.name === 'bib-wasm' && !entry.source);
  if (!start) throw new Error('cargo metadata has no bib-wasm package');
  const seen = new Set();
  const queue = [start.id];
  while (queue.length) {
    const id = queue.pop();
    if (seen.has(id)) continue;
    seen.add(id);
    for (const dep of nodes.get(id)?.deps ?? []) {
      if (dep.dep_kinds.some((kind) => kind.kind === null || kind.kind === 'normal')) queue.push(dep.pkg);
    }
  }
  return [...seen].map((id) => byId.get(id)).filter((entry) => entry.source).map((entry) => ({ name: entry.name, licence: entry.license }));
}

/** Every package we ship must carry a licence on the list, or a written exception for exactly that licence. */
async function licences(ctx) {
  const { licenceAllow: allowed, licenceExceptions: exceptions } = ctx.config;
  if (!Array.isArray(allowed) || !allowed.length || !Array.isArray(exceptions)) throw new Error('gate.config.json needs licenceAllow and licenceExceptions');
  const whole = (entry) => entry.package && entry.licence && entry.reason && /^\d{4}-\d{2}-\d{2}$/.test(entry.date ?? '');
  if (!exceptions.every(whole)) throw new Error('each licenceExceptions entry needs a package, a licence, a reason and a date');
  if (!has(ctx, 'package-lock.json')) return absent('no package-lock.json yet');
  const named = (rule, name) => (rule.endsWith('/*') ? name.startsWith(rule.slice(0, -1)) : rule === name);
  const excepted = (name, licence) => exceptions.some((entry) => named(entry.package, name) && entry.licence === licence);
  const shipped = [];
  // Only what an install for use brings in: dev packages and our own linked workspaces stay out.
  for (const [place, entry] of Object.entries(readJson(path.join(ctx.root, 'package-lock.json')).packages)) {
    if (!place.includes('node_modules/') || entry.dev || entry.devOptional || entry.link) continue;
    shipped.push({ name: place.split('node_modules/').pop(), licence: entry.license });
  }
  if (has(ctx, 'crates/bib-wasm/Cargo.toml')) shipped.push(...(await shippedCrates(ctx)));
  const wrong = shipped.filter(({ name, licence }) => !licenceAllowed(licence, allowed) && !excepted(name, licence ?? ''));
  ctx.note(shipped.map(({ name, licence }) => `${name}: ${licence ?? 'none'}`).join('\n'));
  return {
    count: shipped.length,
    unit: 'packages',
    problems: wrong.length ? [`${plural(wrong.length, 'package')} with a licence not on the list: ${some(wrong.map(({ name, licence }) => `${name} (${licence ?? 'none'})`))}`] : [],
  };
}

/** Last on purpose: it also catches a file that the checks or a build changed. */
async function cleanTree(ctx) {
  const changed = (await ctx.repo.changed()).map((entry) => entry.slice(3));
  ctx.note(changed.join('\n'));
  return { count: 1, unit: 'tree', problems: changed.length ? [`${plural(changed.length, 'file')} not committed: ${some(changed)}`] : [] };
}

/** Quick ones first. Light runs the plain ones. Heavy runs them all. `exact` is for one exact commit. */
export const CHECKS = [
  { name: 'plain-text', run: plainText },
  { name: 'banned-characters', run: bannedCharacters },
  { name: 'private-words', run: privateWords },
  { name: 'numbers', run: numbers },
  { name: 'commit-messages', run: commitMessages },
  { name: 'commit-people', run: commitPeople },
  { name: 'secrets', run: secrets },
  { name: 'types', run: types },
  { name: 'lint', run: lint },
  { name: 'rust-style', run: rustStyle },
  { name: 'rust-lint', run: rustLint },
  { name: 'rust-tests', run: rustTests },
  { name: 'unit', run: unit },
  { name: 'build', run: build, heavy: true },
  // After the build, so a heavy run on a fresh clone lints the code it just built.
  { name: 'forge-lint', run: forgeLint },
  { name: 'property', run: propertyTests, heavy: true },
  { name: 'rust-property', run: rustPropertyTests, heavy: true },
  { name: 'second-checker', run: secondChecker, heavy: true },
  { name: 'browser', run: browser, heavy: true },
  { name: 'npm-audit', run: audit, heavy: true },
  { name: 'licences', run: licences, heavy: true },
  { name: 'clean-tree', run: cleanTree, exact: true },
];
