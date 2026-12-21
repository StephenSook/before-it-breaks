// How good is it on code we did not write? The finder, the repair and the box, measured on a private set of files.
//
//   node --experimental-transform-types scripts/study.mjs --corpus <folder> --stage sample
//   node --experimental-transform-types scripts/study.mjs --corpus <folder>
//
// The folder is private and stays private. It holds index.json (one row for each file: repo, path, sha), files/<sha>,
// known.json (the repositories of the known cases our own tests are built on) and known/ (their files).
// "sample" draws the files a reader reads and writes them to <folder>/study/recall/. Nothing in them says how the finder did.
// A reader writes <folder>/study/recall/labels.json and refusal-labels.json, and their SHA-256 goes into the file named by
// --frozen before anything is scored. The second run scores the labels, runs every repair it can in the box against
// the pretend Jira of tests/mock-jira, and writes counts to docs/numbers/study.json, or to --out.
// No name, path or line of the private files is ever written outside the folder, and the script checks that.
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { extname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { leaveOutKnown, verifySplit } from './study-set.mjs';
import { catalogue } from '@bib/catalogue';
import { loadEngine } from '@bib/engine';
import { useBoxFolder } from '@bib/sandbox';
import { buildBox } from '../packages/sandbox/build.mjs';
import { firstAsked, makeDescriber, NO_TARGET } from '../app/src/proof/describe.ts';
import { argsSha256, filesSha256, sha256 } from '../app/src/proof/hash.ts';
import { applyPatch } from '../app/src/proof/patch.ts';
import { playedArgs } from '../app/src/proof/retired.ts';
import { hideAndRead, readOnce } from '../app/src/proof/run.ts';
import { showedAll, unreadFor } from '../app/src/proof/unread.ts';
import { countOn, startCounting, walkOf } from '../app/src/proof/walk.ts';
import { mockDoor } from '../tests/mock-jira/index.ts';

const root = fileURLToPath(new URL('..', import.meta.url));
const SEED = 20261216;
const SAMPLE = { finder: 40, text: 40, refusals: 20 };
/** List sizes for the box: empty, one short page, more than two pages of 50, and more than one page of 1,000. */
const SIZES = [0, 7, 123, 1234];
const SCRIPT = 'node --experimental-transform-types scripts/study.mjs --corpus <private folder>';

const { values } = parseArgs({ options: {
  corpus: { type: 'string' }, stage: { type: 'string', default: 'score' }, out: { type: 'string' },
  seal: { type: 'string' }, frozen: { type: 'string', default: join(root, 'eval', 'recall.sha256') },
} });
if (!values.corpus) {
  console.error('Give the private folder: --corpus <folder>. This study runs only on that folder.');
  process.exit(2);
}
if (!['check', 'sample', 'box', 'score'].includes(values.stage)) {
  console.error('--stage is check, sample, box or score.');
  process.exit(2);
}
const corpus = resolve(values.corpus);
for (const part of ['index.json', 'files', 'known.json', 'known']) {
  if (!existsSync(join(corpus, part))) {
    console.error(`The private folder has no ${part}.`);
    process.exit(2);
  }
}
// Preserve the original reader's keys, labels and exact SAME records.
const baseline = join(corpus, 'study');
const study = join(baseline, 'recall');

// ---- the private files ----------------------------------------------------------------------------------------------

const index = JSON.parse(readFileSync(join(corpus, 'index.json'), 'utf8'));
const textOf = (row) => readFileSync(join(corpus, 'files', row.sha), 'utf8');

// ---- finding ------------------------------------------------------------------------------------------------------------

const { rows, left } = leaveOutKnown(corpus, index);
if (values.seal && !values.out && values.stage === 'score') throw new Error('A custom seal needs a private output.');
const holdout = verifySplit(corpus, rows, values.seal);
const partOf = (sha) => holdout.has(sha) ? 'holdout' : 'dev';
if (values.stage === 'check') {
  console.log('Seal matches. Dev ' + (rows.length - holdout.size) + ', held out ' + holdout.size + '.');
  process.exit(0);
}
const engine = await loadEngine();
/** The eight retiring board, sprint and epic lists and the old search, as the catalogue writes them. */
const WATCHED = catalogue.entries.filter(({ family }) => family === 'board-issues' || family === 'search');
const watchedIds = new Set(WATCHED.map(({ id }) => id));
const templates = [...new Set(WATCHED.map(({ path }) => path))];
const SEGMENT = '[^/\\s]+';
const patternOf = (path) => path.replace(/^\//, '').replace(/\./g, '\\.').replace(/\{[^}]+\}/g, SEGMENT) + '(?![\\w/-])';
const plainSearch = templates.map((path) => ({ path, test: new RegExp(patternOf(path)) }));
/** The address as the catalogue writes it. A card shows this form only, so it never tells which side drew it. */
const pathOf = (entry) => WATCHED.find(({ id }) => id === entry)?.path;

/** The path a file is read under. The name is ours, only the ending is the file's. */
function asSource(row) {
  let ending = extname(row.path).toLowerCase();
  if (ending === '.gs') ending = '.js';
  return [{ path: 'src/file' + ending, text: textOf(row) }];
}

/** Line numbers from the start and end byte in a call id. */
function linesOf(id, text) {
  const [, start, end] = /:(\d+):(\d+):[0-9a-f]+$/.exec(id) ?? [];
  const bytes = Buffer.from(text, 'utf8');
  const lineAt = (at) => bytes.subarray(0, Number(at)).toString('utf8').split('\n').length;
  return start === undefined ? null : [lineAt(start), lineAt(end)];
}

function readAll(rows) {
  const files = [];
  const counts = { files: rows.length, notRead: 0, unresolved: 0, finderHits: 0, finderCalls: 0, finderReportOnly: 0, otherRetiring: 0, textLines: 0,
    textOnACall: 0, textSameAddressElsewhere: 0, textNotReported: 0, finderWithText: 0, finderWithoutText: 0 };
  for (const row of rows) {
    const source = asSource(row);
    const text = source[0].text;
    const report = engine.scan(source);
    if (report.skipped.length) counts.notRead++;
    counts.unresolved += report.unreadable.length;
    const hits = [];
    for (const call of report.calls) {
      if (call.alreadyMoved) continue;
      if (!watchedIds.has(call.call.entryId)) { counts.otherRetiring++; continue; }
      hits.push({ id: call.id, line: call.line, entry: call.call.entryId, path: pathOf(call.call.entryId), kind: 'call' });
    }
    for (const call of report.reportOnly) {
      if (!watchedIds.has(call.entryId)) { counts.otherRetiring++; continue; }
      hits.push({ id: call.id, line: call.line, entry: call.entryId, path: pathOf(call.entryId), kind: 'report-only', why: call.reason?.message ?? '' });
    }
    for (const hit of hits) hit.span = linesOf(hit.id, text) ?? [hit.line, hit.line];
    const textLines = [];
    text.split(/\r?\n/).forEach((line, at) => {
      const paths = plainSearch.filter(({ test }) => test.test(line)).map(({ path }) => path);
      if (!paths.length) return;
      const number = at + 1;
      const on = hits.some(({ span }) => span[0] <= number && number <= span[1]);
      const elsewhere = !on && hits.some((hit) => paths.includes(hit.path));
      textLines.push({ line: number, path: paths[0], on, elsewhere });
    });
    counts.finderHits += hits.length;
    counts.finderCalls += hits.filter(({ kind }) => kind === 'call').length;
    counts.finderReportOnly += hits.filter(({ kind }) => kind === 'report-only').length;
    counts.textLines += textLines.length;
    counts.textOnACall += textLines.filter(({ on }) => on).length;
    counts.textSameAddressElsewhere += textLines.filter(({ elsewhere }) => elsewhere).length;
    counts.textNotReported += textLines.filter(({ on, elsewhere }) => !on && !elsewhere).length;
    const withText = hits.filter(({ span }) => textLines.some(({ line }) => span[0] <= line && line <= span[1])).length;
    counts.finderWithText += withText;
    counts.finderWithoutText += hits.length - withText;
    files.push({ row, source, report, hits, textLines });
  }
  return { files, counts };
}

// ---- a fixed random draw ------------------------------------------------------------------------------------------------

function random(seed) {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
function shuffle(items, next) {
  const out = [...items];
  for (let i = out.length - 1; i > 0; i--) {
    const j = Math.floor(next() * (i + 1));
    [out[i], out[j]] = [out[j], out[i]];
  }
  return out;
}
const draw = (items, size, next) => shuffle(items, next).slice(0, size);
const order = (a, b) => (a.sha < b.sha ? -1 : a.sha > b.sha ? 1 : a.line - b.line);

/** The two pools of the finding test, each in a fixed order before the draw. */
function pools(files) {
  const finder = [];
  const text = [];
  for (const { row, hits, textLines } of files) {
    for (const hit of hits) finder.push({ sha: row.sha, line: hit.line, path: hit.path, group: 'finder' });
    for (const one of textLines) if (!one.on && !one.elsewhere) text.push({ sha: row.sha, line: one.line, path: one.path, group: 'text' });
  }
  const unique = (list) => [...new Map(list.map((item) => [`${item.sha}:${item.line}`, item])).values()];
  return { finder: unique(finder).sort(order), text: unique(text).sort(order) };
}

// ---- repairs and refusals -----------------------------------------------------------------------------------------------

function repairsOf(files) {
  const repaired = [];
  const refused = [];
  for (const file of files) {
    for (const hit of file.hits) {
      if (hit.kind !== 'call') continue;
      const levels = engine.offer(file.source, hit.id);
      const outcome = engine.repair(file.source, hit.id, levels[0] ?? 'cheap');
      const item = { file, hit, level: levels[0] ?? 'cheap', outcome };
      (outcome.kind === 'patched' ? repaired : refused).push(item);
    }
  }
  return { repaired, refused };
}

/** A refusal in words that the engine itself writes: places and numbers made general. */
const general = (message) => message.replace(/\bsrc\/file\.\w+:\d+/g, '(place)').replace(/\d+/g, 'N');

function cardText(number, file, line, what) {
  const lines = file.source[0].text.split(/\r?\n/);
  const from = Math.max(1, line - 12);
  const to = Math.min(lines.length, line + 12);
  const shown = [];
  for (let at = from; at <= to; at++) shown.push(`${at === line ? '>>' : '  '}${String(at).padStart(5)} | ${lines[at - 1].slice(0, 220)}`);
  return [`=== Card ${number} ===`, what, `Line ${line} is marked with >>. The file has ${lines.length} lines.`, ...shown, ''].join('\n');
}

// ---- the box ------------------------------------------------------------------------------------------------------------

/** One repaired call, run as the product's check runs it, on one list size of the pretend Jira. */
async function checkOnce(item, size) {
  const { file, hit, level } = item;
  const files = file.source;
  const report = file.report;
  const facts = report.calls.find(({ id }) => id === hit.id);
  const entry = report.entries[hit.id];
  const known = catalogue.entries.find(({ id }) => id === facts.call.entryId);
  const describer = makeDescriber(known, facts.reads.fieldPaths);
  const repair = engine.repair(files, hit.id, level);
  const patched = applyPatch(files, repair.diff);
  if (filesSha256(patched) !== filesSha256(repair.files)) throw new Error('The patch does not give the files that the engine showed.');
  const args = playedArgs(entry);
  const old = engine.toJs(files);
  const fresh = engine.toJs(patched);
  const unread = unreadFor(entry, facts, report, files, repair.recipe);
  const pins = {
    attemptId: 'study', who: sha256('study'), argsSha256: argsSha256(args), now: Date.UTC(2026, 11, 14, 12), seed: 3,
    unread: unread.always + unread.untilRun, scope: 'code',
    oldExecutedSha256: filesSha256(old), swapExecutedSha256: filesSha256(engine.toJs(engine.swapOnly(files, hit.id))),
    newExecutedSha256: filesSha256(fresh), sourceSha256: filesSha256(files), patchSha256: repair.patchSha256,
    holdsTotal: repair.holdsTotal || repair.usesApproximate,
    mustCatch: repair.usesApproximate && !repair.mustCatch.includes('count') ? [...repair.mustCatch, 'count'] : repair.mustCatch,
  };
  const family = facts.call.family;
  const jira = mockDoor({ items: size, dataset: family === 'workflow-search' ? 'workflows' : family === 'search' ? 'search-mixed' : 'sprint-231' });
  // The two answers to a page size of zero that Jira gives, and a page of 5,000 held to 50, as in the engine's own tests.
  const ask = async (request) => {
    const url = new URL(request.path, 'https://jira.invalid');
    const body = request.body ? JSON.parse(request.body) : null;
    const limit = body ? body.maxResults : Number(url.searchParams.get('maxResults') ?? -1);
    if (limit === 0 && url.pathname === '/rest/api/3/search/jql') return { status: 400, headers: {}, body: JSON.stringify({ errorMessages: ['Invalid page size'] }) };
    if (limit === 5000 || (limit === 0 && url.pathname.startsWith('/rest/software/'))) {
      if (body) body.maxResults = 50;
      else url.searchParams.set('maxResults', '50');
    }
    return jira({ ...request, as: 'user', path: url.pathname + url.search, ...(body && { body: JSON.stringify(body) }) });
  };
  const input = (which, source, hash) => ({
    files: source, entry, args, facts, pins, which, engine, describer, ask, ...(hash ? { patchSha256: hash } : {}),
    points: 20_000, endsAt: Date.now() + 22_000, clock: Date.now, wait: async () => {},
  });
  const first = await readOnce(input('old', old));
  const newer = input('new', fresh, repair.patchSha256);
  const read = await readOnce(newer);
  const controls = await hideAndRead(newer, read);
  const second = await readOnce(input('old2', old));
  const asked = firstAsked(first.tape);
  const target = asked?.targetSha256 ?? NO_TARGET;
  let walk = null;
  if (pins.holdsTotal && asked) {
    const path = describer.walkPath(describer.about({ method: asked.method, path: asked.path, as: 'user' }));
    if (path) walk = walkOf(await countOn(startCounting({ ...pins, path, targetSha256: target }), { ...newer, endsAt: Date.now() + 22_000 }));
  }
  const third = await readOnce(input('old3', old));
  const again = await readOnce(input('new2', fresh, repair.patchSha256));
  const reads = [first, read, second, third, again];
  // As the product does: when every read showed all of its addresses, the parts made while the code runs are not unread.
  const clear = reads.every(({ run, tape }) => showedAll(run.state, tape));
  const settled = clear ? { ...pins, unread: unread.always } : pins;
  const runs = [first.run, read.run, second.run, third.run, ...controls, again.run];
  const verdict = engine.verdict({ ...settled, targetSha256: target }, repair.needs, runs, walk);
  const refusals = runs.flatMap((run) => [...run.refusals.map(({ reason }) => reason), ...run.wantedWrites.map(() => 'write')]);
  const how = ({ run }) => `${run.state}${run.error ? ' ' + run.error.split(':')[0] : ''}${run.failures.map(({ status, kind }) => ' ' + kind + status).join('')}`;
  return { result: verdict.result, reason: verdict.reason, refusals, old: how(first), new: how(read), unread: settled.unread };
}

/** All sizes for one call, then one result: SAME, DIFFERENT, NOT PROVEN, refused by the box, or not run. */
async function checkAll(item) {
  const { file, hit } = item;
  const entry = file.report.entries[hit.id];
  try {
    playedArgs(entry);
  } catch {
    return { outcome: 'not run', why: 'needs inputs that only the maker knows', sizes: [] };
  }
  const sizes = [];
  for (const size of SIZES) {
    try {
      sizes.push({ size, ...(await checkOnce(item, size)) });
    } catch (error) {
      return { outcome: 'not run', why: 'the box could not start: ' + (error instanceof Error ? error.name : 'unknown'), sizes };
    }
  }
  const refused = sizes.find(({ refusals }) => refusals.length);
  if (refused) return { outcome: 'refused by the box', why: refused.refusals[0], sizes };
  if (sizes.some(({ result }) => result === 'DIFFERENT')) return { outcome: 'DIFFERENT', why: 'different-twice', sizes };
  const fine = ({ result, reason }) => result === 'SAME' || reason === 'need-not-tested';
  if (sizes.some(({ result }) => result === 'SAME') && sizes.every(fine)) return { outcome: 'SAME', why: 'same', sizes };
  const first = sizes.find((one) => !fine(one)) ?? sizes[0];
  return { outcome: 'NOT PROVEN', why: `${first.reason}, ${causeOf(first)}`, sizes };
}

/** What stopped a read, in plain words. Only error names and status numbers, never text from the code. */
function causeOf({ old, new: fresh, unread, reason }) {
  if (reason === 'control-not-caught') return 'the item we hid on purpose was not noticed';
  const stopped = /^error (\w+)/.exec(old)?.[1];
  if (stopped && fresh.startsWith('error ' + stopped)) {
    if (stopped === 'NotInTheBox') return 'the box found no function it can call';
    if (stopped === 'SyntaxError') return 'the box could not load the function from its file';
    return `both versions stopped with ${stopped}`;
  }
  if (/status404/.test(old + fresh)) return 'the pretend Jira has no answer for another call in the code';
  if (unread) return 'part of the code could not be read';
  return 'see the reason';
}

// ---- counting helpers ---------------------------------------------------------------------------------------------------

const bump = (table, key, by = 1) => { table[key] = (table[key] ?? 0) + by; };
const percent = (part, whole) => (whole ? Math.round((1000 * part) / whole) / 10 : null);
/** The 95% Wilson interval, in percent. */
function wilson(part, whole) {
  if (!whole) return null;
  const z = 1.96;
  const p = part / whole;
  const middle = (p + (z * z) / (2 * whole)) / (1 + (z * z) / whole);
  const half = (z * Math.sqrt((p * (1 - p)) / whole + (z * z) / (4 * whole * whole))) / (1 + (z * z) / whole);
  return [Math.round(1000 * Math.max(0, middle - half)) / 10, Math.round(1000 * Math.min(1, middle + half)) / 10];
}
const fileHash = (path) => createHash('sha256').update(readFileSync(path)).digest('hex');

/** Refuses to let anything of the private folder out: names, owners, paths, and any long line of its files. */
function mustHoldNoPrivateText(output) {
  const words = new Set();
  for (const row of index) {
    const [owner, name] = row.repo.split('/');
    for (const word of [row.repo, row.path, owner, name, row.path.split('/').at(-1)]) if (word && word.length >= 6) words.add(word);
  }
  for (const name of JSON.parse(readFileSync(join(corpus, 'known.json'), 'utf8')).repos) words.add(name);
  const lower = output.toLowerCase();
  for (const word of words) if (lower.includes(word.toLowerCase())) throw new Error('The output holds a name from the private folder. Nothing was written.');
  for (const row of index) {
    for (const line of textOf(row).split(/\r?\n/)) {
      const plain = line.trim();
      if (plain.length >= 24 && output.includes(plain)) throw new Error('The output holds a line from the private folder. Nothing was written.');
    }
  }
}

// ---- the stages ---------------------------------------------------------------------------------------------------------

const parts = {};
const files = [];
const counts = {};
const previous = join(baseline, 'key.json');
if (!values.seal && !existsSync(previous)) throw new Error('The previous draw is required to select fresh lines.');
const location = ({ sha, line }) => JSON.stringify([sha, line]);
const prior = existsSync(previous) ? JSON.parse(readFileSync(previous, 'utf8')) : undefined;
if (prior !== undefined && !prior.length) throw new Error('The previous draw is empty.');
const seen = new Set(prior?.map(location));
const selected = [];
for (const part of ['dev', 'holdout']) {
  const read = readAll(rows.filter(({ sha }) => partOf(sha) === part));
  // Independent random streams keep the held-out draw independent of dev changes.
  const pool = pools(read.files);
  const next = random(part === 'holdout' ? SEED : SEED + 1);
  const fresh = (card) => !seen.has(location(card));
  const text = pool.text.filter(fresh);
  const finder = pool.finder.filter(fresh);
  if (!values.seal && (text.length < SAMPLE.text || finder.length < SAMPLE.finder)) throw new Error('Too few fresh lines to draw.');
  selected.push(...draw(text, SAMPLE.text, next), ...draw(finder, SAMPLE.finder, next));
  parts[part] = { ...read.counts, repaired: 0, refused: 0, box: {},
    freshText: text.length, freshFinder: finder.length, finderDraw: 0, real: 0, finderUnsure: 0,
    textDraw: 0, missed: 0, missedWithWarning: 0, missedInCleanFiles: 0, unsure: 0 };
  for (const [key, value] of Object.entries(read.counts)) bump(counts, key, value);
  files.push(...read.files);
}
const next = random(SEED + 2);
const cards = shuffle(selected, next);
const { repaired, refused } = repairsOf(files);
for (const { file } of repaired) parts[partOf(file.row.sha)].repaired++;
for (const { file } of refused) parts[partOf(file.row.sha)].refused++;
const refusalDraw = draw(refused, SAMPLE.refusals, next);
const fileOf = new Map(files.map((file) => [file.row.sha, file]));

if (values.stage === 'sample') {
  const blind = cards.map((card, at) => cardText(at + 1, fileOf.get(card.sha), card.line, `Address: ${card.path}\nQuestion: does this line make, or lead to, a real request to this address in code that runs?`));
  const shown = refusalDraw.map(({ file, hit, outcome }, at) => cardText(at + 1, file, hit.line, `Address: ${hit.path}\nRefused ${outcome.code}: ${outcome.message}\nQuestion: was it right to refuse, or should we have repaired it?`));
  mkdirSync(study, { recursive: true });
  writeFileSync(join(study, 'cards.txt'), blind.join('\n'));
  writeFileSync(join(study, 'key.json'), JSON.stringify(cards.map((card, at) => ({ card: at + 1, ...card })), null, 1));
  writeFileSync(join(study, 'refusal-cards.txt'), shown.join('\n'));
  writeFileSync(join(study, 'refusal-key.json'), JSON.stringify(refusalDraw.map(({ file, hit, outcome }, at) => ({ card: at + 1, sha: file.row.sha, line: hit.line, code: outcome.code })), null, 1));
  console.log(`${cards.length} finding cards and ${refusalDraw.length} refusal cards are in the private folder. Label them, then freeze the hash.`);
  process.exit(0);
}

/** The box. One worker, one run at a time, with the box built as the app builds it. */
async function runBox() {
  const folder = mkdtempSync(join(tmpdir(), 'study-box-'));
  const same = [];
  const outcomes = [];
  const box = { outcomes: {}, reasons: {}, perSize: {}, ms: 0 };
  try {
    await buildBox(folder);
    useBoxFolder(folder);
    const started = performance.now();
    for (const item of repaired) {
      const result = await checkAll(item);
      if (values.stage === 'box') {
        const first = result.sizes[0];
        console.error(`${item.outcome.recipe} ${result.outcome} ${result.why}${first ? ` | old ${first.old} | new ${first.new} | unread ${first.unread}` : ''}`);
      }
      bump(parts[partOf(item.file.row.sha)].box, result.outcome);
      outcomes.push([item.file.row.sha, item.hit.line, item.outcome.recipe, result.outcome, result.sizes.map(({ size, result, reason }) => [size, result, reason])]);
      if (result.outcome === 'SAME') same.push([item.file.row.sha, item.hit.id, item.outcome.patchSha256]);
      bump(box.outcomes, result.outcome);
      bump(box.reasons, `${result.outcome}: ${result.why}`);
      for (const one of result.sizes) bump(box.perSize, `${one.size}: ${one.result}${one.result === 'NOT PROVEN' ? ' (' + one.reason + ')' : ''}`);
    }
    box.ms = Math.round(performance.now() - started);
  } finally {
    rmSync(folder, { recursive: true, force: true });
  }
  return { box, same, outcomes };
}

// Keep the previous results until the whole draw has passed its checks.
function saveBox({ same, outcomes }) {
  mkdirSync(study, { recursive: true });
  writeFileSync(join(study, 'same.json'), JSON.stringify(same));
  writeFileSync(join(study, 'outcomes.json'), JSON.stringify(outcomes));
}

if (values.stage === 'box') {
  // The box alone. It does not read the labels and writes nothing outside the private folder.
  const result = await runBox();
  saveBox(result);
  console.log(JSON.stringify({ repaired: repaired.length, ...result.box }, null, 1));
  process.exit(0);
}

// Score. The labels must be the ones that were frozen, and they must cover exactly the cards of this draw.
const labelsPath = join(study, 'labels.json');
const refusalLabelsPath = join(study, 'refusal-labels.json');
if (!existsSync(labelsPath) || !existsSync(refusalLabelsPath) || !existsSync(values.frozen)) {
  console.error('Label the cards and freeze their hash first.');
  process.exit(2);
}
// One line each: "<sha256>  labels" and "<sha256>  refusal labels".
const frozen = new Map(readFileSync(values.frozen, 'utf8').split(/\r?\n/).map((line) => /^([0-9a-f]{64}) {2}(.+)$/.exec(line.trim())).filter(Boolean).map(([, sha, name]) => [name, sha]));
const labelsSha256 = fileHash(labelsPath);
const refusalLabelsSha256 = fileHash(refusalLabelsPath);
if (frozen.get('labels') !== labelsSha256 || frozen.get('refusal labels') !== refusalLabelsSha256) {
  console.error('The labels are not the ones that were frozen. Nothing was scored.');
  process.exit(2);
}
const labels = JSON.parse(readFileSync(labelsPath, 'utf8'));
const refusalLabels = JSON.parse(readFileSync(refusalLabelsPath, 'utf8'));
// The draw must be the one that was read: same files, same lines, same sides, in the same order.
const key = JSON.parse(readFileSync(join(study, 'key.json'), 'utf8'));
const refusalKey = JSON.parse(readFileSync(join(study, 'refusal-key.json'), 'utf8'));
const sameDraw = key.length === cards.length && cards.every((card, at) => key[at].sha === card.sha && key[at].line === card.line && key[at].group === card.group && key[at].path === card.path)
  && refusalKey.length === refusalDraw.length && refusalDraw.every(({ file, hit }, at) => refusalKey[at].sha === file.row.sha && refusalKey[at].line === hit.line && refusalKey[at].code === refusalDraw[at].outcome.code);
if (!sameDraw || Object.keys(labels).length !== cards.length || Object.keys(refusalLabels).length !== refusalDraw.length) {
  console.error('The labels do not cover this draw. Nothing was scored.');
  process.exit(2);
}

// Why the finder missed each real call: read after the labels were frozen and the key was opened. It is
// optional, and its hash goes into the numbers. Without it, the engine's own view is used.
const missedPath = join(study, 'missed-why.json');
const missedRead = existsSync(missedPath) ? JSON.parse(readFileSync(missedPath, 'utf8')) : null;
const finding = { notReal: {}, missedWhy: {} };
cards.forEach((card, at) => {
  const label = labels[String(at + 1)];
  const part = parts[partOf(card.sha)];
  if (card.group === 'text') {
    part.textDraw++;
    if (label.real === true) part.missed++;
    else if (label.real !== false) part.unsure++;
  } else {
    part.finderDraw++;
    if (label.real === true) part.real++;
    else if (label.real !== false) part.finderUnsure++;
  }
  if (label.real === false) bump(finding.notReal, `${card.group}: ${label.why}`);
  if (card.group === 'text' && label.real === true) {
    const file = fileOf.get(card.sha);
    const { unreadable, skipped, calls, reportOnly } = file.report;
    const warned = unreadable.some(({ line }) => line === card.line);
    if (warned) part.missedWithWarning++;
    if (!unreadable.length && !skipped.length && !calls.length && !reportOnly.length) part.missedInCleanFiles++;
    const seen = skipped.length ? 'the finder could not read the file'
      : warned ? 'warning on the text line'
        : 'no matching call reported at the text line or elsewhere in the file';
    bump(finding.missedWhy, missedRead?.[String(at + 1)] ?? seen);
  }
});


const refusalReasons = {};
for (const { outcome } of refused) bump(refusalReasons, `${outcome.code}: ${general(outcome.message)}`);
const reportOnlyReasons = {};
for (const file of files) for (const hit of file.hits) if (hit.kind === 'report-only') bump(reportOnlyReasons, general(hit.why || 'no reason given'));
const refusalJudged = { right: 0, shouldRepair: 0, unsure: 0 };
refusalDraw.forEach((_, at) => {
  const label = refusalLabels[String(at + 1)];
  if (label.right === true) refusalJudged.right++;
  else if (label.right === false) refusalJudged.shouldRepair++;
  else refusalJudged.unsure++;
});

const result = await runBox();
const { box } = result;

// ---- the numbers --------------------------------------------------------------------------------------------------------

const git = (...args) => execFileSync('git', args, { cwd: root, encoding: 'utf8' }).trim();
const changed = git('status', '--porcelain', '--', 'app/src', 'crates', 'packages', 'tests/mock-jira') !== '';
const commit = git('rev-parse', 'HEAD') + (changed ? ' with local changes' : '');
const date = new Date().toISOString().slice(0, 10);
const numbers = [];
const number = (id, value, unit, how) => numbers.push({ id, value, unit, how, script: SCRIPT, commit, date });

number('files-studied', counts.files, 'files', 'JavaScript and TypeScript files from public repositories that ask Jira, after the known cases were left out.');
number('known-cases-left-out', left.byRepository + left.byCopy + left.ofOurExamples, 'files', `Files from the repositories of the 12 known cases our tests are built on (${left.byRepository}), copies of their files (${left.byCopy}) and copies of our own golden examples (${left.ofOurExamples}). A copy shares at least half the lines of the smaller file, and at least 10.`);
number('files-not-read', counts.notRead, 'files', 'Files the finder could not read, each read alone under its own ending.');
number('finder-hits', counts.finderHits, 'calls', 'Calls the finder reports to the eight retiring board, sprint and epic lists or the old search.');
number('finder-hits-forge', counts.finderCalls, 'calls', 'Of those, calls through Forge, which the engine tries to repair.');
number('finder-hits-report-only', counts.finderReportOnly, 'calls', 'Of those, calls the finder only reports, mostly because they do not go through Forge.');
number('text-lines', counts.textLines, 'lines', 'Lines a plain text search finds for the same nine addresses. A search for a part like {boardId} takes any text without a slash or a space.');
number('text-lines-on-a-finder-call', counts.textOnACall, 'lines', 'Text lines inside a call the finder reports.');
number('text-lines-same-address-elsewhere', counts.textSameAddressElsewhere, 'lines', 'Text lines outside any reported call, in a file where the finder reports a call to the same address, for example an address kept in a constant.');
number('text-lines-not-reported', counts.textNotReported, 'lines', 'Text lines in files where the finder reports no call to that address.');
number('finder-hits-without-text', counts.finderWithoutText, 'calls', 'Finder calls with no text search line inside them, for example an address put together from parts.');
// Only the held-out files contribute to the score.
const score = parts.holdout;
const requests = score.finderDraw - score.finderUnsure;
const lines = score.textDraw - score.unsure;
number('finder-precision', percent(score.real, requests), '%', `Real requests among ${requests} judged held-out finder lines. Seed ${SEED}. Excludes the first study's cards. Unsure: ${score.finderUnsure}.`);
number('finder-precision-interval', wilson(score.real, requests), '%', '95% Wilson interval for judged held-out finder lines.');
number('text-not-reported-real', percent(score.missed, lines), '%', `Real requests among ${lines} judged held-out text lines with no reported match. Excludes the first study's cards. Unsure: ${score.unsure}.`);
number('text-not-reported-real-interval', wilson(score.missed, lines), '%', '95% Wilson interval for judged held-out text lines without a match.');
if (missedRead) number('missed-why-sha256', fileHash(missedPath), 'sha256', 'Hash of the private file that says why each missed call was missed. Written after the labels were frozen.');
number('hand-labels', cards.length, 'labels', 'Finding cards from both parts with labels frozen by SHA-256 before scoring.');
number('hand-labels-sha256', labelsSha256, 'sha256', 'Hash of the private label file, checked against the frozen hash before scoring.');
number('forge-calls-repaired', repaired.length, 'calls', 'Finder calls through Forge that the engine repairs, at the first level it offers.');
number('forge-calls-refused', refused.length, 'calls', 'Finder calls through Forge that the engine refuses to repair.');
number('refusals-judged-right', refusalJudged.right, 'refusals', `Of ${refusalDraw.length} refusals drawn at random and read, the ones where refusing was right. ${refusalJudged.shouldRepair} should have been repaired, ${refusalJudged.unsure} could not be told.`);
number('refusal-labels-sha256', refusalLabelsSha256, 'sha256', 'Hash of the private refusal label file, frozen with the finding labels.');
for (const outcome of ['SAME', 'DIFFERENT', 'NOT PROVEN', 'refused by the box', 'not run']) {
  number('box-' + outcome.toLowerCase().replace(/ /g, '-'), box.outcomes[outcome] ?? 0, 'calls', `Repaired calls whose result is ${outcome}. A differential test on a pretend Jira (tests/mock-jira), never real Jira: the old code against its old answers, the repair against its new answers, with the same data at ${SIZES.join(', ')} items.`);
}
number('box-minutes', Math.round(box.ms / 6000) / 10, 'minutes', 'Time for every box run above, one at a time.');

// Only this frozen draw has the labelling history below.
const decemberDraw = !values.seal && fileHash(values.frozen) === fileHash(join(root, 'eval', 'recall.sha256'));
const record = {
  measuredAt: new Date().toISOString(), commit, script: SCRIPT,
  studySha256: fileHash(fileURLToPath(import.meta.url)),
  seal: readFileSync(values.seal ?? join(root, 'eval', 'holdout.sha256'), 'utf8').trim(),
  what: 'A quality study on code we did not write: public JavaScript and TypeScript files that ask Jira, each read alone. Counts only. No name of any repository, person or file.',
  rules: {
    draw: 'The first fifth by file content hash is held out. Each draw excludes the original finding cards. Only the held-out part is scored.',
    ...(decemberDraw && { labels: 'One automated reader labelled the shuffled cards in a single pass. For a separate draw with a different finder, we carried over 52 finding labels unchanged from 16 December. The file hash, line, address and group matched in each case. One automated reader labelled the 108 new cards in a single pass.' }),
    same: 'SAME needs the product verdict SAME at one size or more, and at every other size SAME or "this size did not test what the repair needs".',
    different: 'DIFFERENT means the product verdict was DIFFERENT, twice in a row, at one size or more.',
    refusedByTheBox: 'The box would not send a request, for example the old search by POST, which reads like a change to Jira.',
    notRun: 'The function needs inputs only its maker knows, or brings in another file of its app.',
  },
  limits: [
    'Each file is read alone, not as part of its app, so calls that cross files can be missed or refused.',
    'The box results come from a pretend Jira. They are not results on real Jira.',
    'Nobody checked any label a second time.',
    ...(decemberDraw ? [
      'We looked at earlier held-out results while changing the finder. We scored the same held-out fifth more than once. This run repeats the 16 December draw.',
      'That separate draw reused 39 of the 80 scored held-out labels, including 19 finder labels and 20 text labels.',
      'We carried over all 20 refusal labels unchanged from 16 December. One refusal card still showed the old X5 explanation when the reader labelled it.',
    ] : []),
    'A text line counts as reported when the finder reports the same address in that file, so a second, missed call in the same file is not seen.',
  ],
  numbers, parts,
  groups: {
    notRealBy: finding.notReal, missedBy: finding.missedWhy, refusalReasons, reportOnlyReasons,
    boxReasons: box.reasons, boxPerSize: box.perSize, otherRetiringCallsSeen: counts.otherRetiring,
  },
};
const output = JSON.stringify(record, null, 2) + '\n';
mustHoldNoPrivateText(output);
const target = values.out ?? join(root, 'docs', 'numbers', 'study.json');
saveBox(result);
writeFileSync(target, output);
console.log(`${counts.files} files, ${counts.finderHits} finder calls, ${counts.textLines} text lines. Held-out precision ${percent(score.real, requests)}%. Box: ${JSON.stringify(box.outcomes)}.`);
