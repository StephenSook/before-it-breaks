// What one use of the app costs. It starts the built app the way Forge does and counts everything that goes out of it.
// Jira, storage and Atlassian's public pages are pretend, so it needs no account and gives the same numbers every time.
//
//   node scripts/build-app.mjs        first, because this reads the built app
//   node scripts/cost.mjs             prints the rows of the table in docs/cost.md
//   node scripts/cost.mjs --calls     prints every single call of our function too
//   node scripts/cost.mjs --write     puts the rows into docs/cost.md, and the times on this computer into docs/numbers/cost.json
//   node scripts/cost.mjs --check     stops with code 1 when the page says something else. --page <file> takes another page
//
// A run measures requests and storage. Points are an estimate: Jira prints no number, so we use Atlassian's published
// price. A pretend Jira answers at once, so the time of a check comes from the checks on a real Jira in docs/runs.

import { execFileSync } from 'node:child_process';
import { readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { cpus, release, totalmem } from 'node:os';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { gunzipSync, gzipSync } from 'node:zlib';
import { drive } from '../app/test/help/drive.ts';
import { feedUrl, specifications } from '../app/src/watch/sources.ts';

const SITE = 'ari:cloud:jira::site/c';
const PAGE = new URL('../docs/cost.md', import.meta.url);
const TIMES = new URL('../docs/numbers/cost.json', import.meta.url);
const json = (path) => JSON.parse(readFileSync(new URL(path, import.meta.url), 'utf8'));

/** Free in one month for one app: https://developer.atlassian.com/platform/forge/forge-platform-pricing/ */
const FREE = { gbSeconds: 200_000, readBytes: 1e8, writtenBytes: 1e8 };
/** Shared by everybody who uses the app: https://developer.atlassian.com/cloud/jira/platform/rate-limiting/ */
const POINTS_HOUR = 65_000;
/** The memory of the function behind the page, in GB. `app/manifest.yml` gives it 1,024 MB. */
const PAGE_GB = 1;
/** Forge counts a read that finds nothing as 1 KB. */
const EMPTY_READ = 1_000;

const nothing = () => ({ points: 0, requests: 0, outside: 0, reads: 0, readBytes: 0, writes: 0, writtenBytes: 0, logLines: 0, logBytes: 0, ms: 0 });

/** The counters of everything so far. `during` gives what one piece of work added. */
const total = nothing();
async function during(run) {
  const before = { ...total };
  const started = performance.now();
  const value = await run();
  const cost = Object.fromEntries(Object.entries(total).map(([name, n]) => [name, n - before[name]]));
  return { value, cost: { ...cost, ms: Math.round(performance.now() - started) } };
}

// --- what Forge puts around us -----------------------------------------------------------------------------------------

const values = new Map();
const answer = (status, body) => new Response(body === undefined ? null : JSON.stringify(body), { status });
/** The pretend notices are shorter than the real ones. So the size of that one value comes from a real read that we saved. */
const WATCHED = json('../docs/numbers/c.json').numbers;
const REAL_STATE = WATCHED.find(({ id }) => id === 'watch-state-bytes').value;
const bytes = (key, value) => (key === 'watch:state' ? REAL_STATE : Buffer.byteLength(JSON.stringify(value)));

function storage(path, { key, value, options }) {
  if (path === '/api/v1/get') {
    total.reads += 1;
    total.readBytes += values.has(key) ? bytes(key, values.get(key)) : EMPTY_READ;
    return values.has(key) ? answer(200, { key, value: values.get(key) }) : answer(404, { code: 'KEY_NOT_FOUND', message: 'no' });
  }
  if (path === '/api/v1/delete') {
    values.delete(key);
    return answer(204);
  }
  if (path !== '/api/v1/set') throw new Error(`This run does not know what ${path} costs.`);
  if (options?.keyPolicy === 'FAIL_IF_EXISTS' && values.has(key)) return answer(409, { code: 'KEY_ALREADY_EXISTS', message: 'there already' });
  total.writes += 1;
  total.writtenBytes += bytes(key, value);
  values.set(key, value);
  return answer(204);
}

// Forge's package keeps the `fetch` that it finds when it is loaded. So ours is in place before anything that loads it.
globalThis.fetch = async (url) => publicPage(String(url));
const { pretendJira } = await import('../app/test/help/jira.ts');
const { WHO_AM_I } = await import('../app/src/jira/ask.ts');
const { pointsOf } = await import('../app/src/jira/door.ts');
const { PERSON_HOUR } = await import('../app/src/proof/budget.ts');

const jira = pretendJira({ boards: [{ id: 1, name: 'Board one', items: 4641 }, { id: 2, name: 'Board two', items: 7 }, { id: 3, name: 'Board three', items: 'none' }] });

async function askJira(path, init) {
  const said = await jira.ask({ method: init?.method ?? 'GET', path, ...(init?.body === undefined ? {} : { body: init.body }) });
  total.requests += 1;
  // A person costs 2 points. An item, a board and a count cost 1, and every call 1 more.
  total.points += path === WHO_AM_I ? 3 : pointsOf(said);
  return new Response(said.body, { status: said.status, headers: said.headers });
}

// --- Atlassian's public pages on a day with no news --------------------------------------------------------------------

const first = json('../app/src/watch/baseline.json');
/** The notices of our first look, as the feed sends them: the same number, and the words that we kept of each one. */
const notices = Object.entries(first.feed.index.items).map(([key, { words, retiring }]) => ({
  key,
  summary: words.split('\n')[0] || key,
  type: retiring ? 'Deprecation Notice' : 'Added',
  description: { type: 'doc', content: [{ type: 'paragraph', content: [{ type: 'text', text: words || key }] }] },
}));

if (!notices.length) throw new Error('The list of notices is empty.');

function publicPage(url) {
  total.outside += 1;
  if (url.startsWith(feedUrl)) {
    const offset = Number(url.slice(feedUrl.length));
    return Response.json({ offset, totalCount: notices.length, changes: notices.slice(offset, offset + 50) });
  }
  const name = Object.keys(specifications).find((one) => specifications[one] === url);
  if (!name) throw new Error(`The daily read asked for a page that this run does not have: ${url}`);
  const { count, items } = first[name].index;
  const paths = Object.fromEntries(Object.entries(items).map(([id, { words }]) => [id.split(' ')[1], { [id.split(' ')[0].toLowerCase()]: { deprecated: true, description: words } }]));
  for (let n = Object.keys(items).length; n < count; n++) paths[`/made-up/${n}`] = { get: { summary: 'Nothing to report' } };
  return Response.json({ openapi: '3.0.1', paths });
}

const meter = { incr() {}, incrBy() {}, decr() {}, decrBy() {}, measure: () => ({ stop() {} }), set() {} };
Object.assign(globalThis, {
  __forge_runtime__: {
    metrics: { counter: () => meter, timing: () => meter, gauge: () => meter },
    tracing: { traceId: '', spanId: '' },
    lambdaContext: { getRemainingTimeInMillis: () => 25_000 },
    appContext: { appId: 'a', appVersion: '1.0.0', environmentId: 'e', environmentType: 'DEVELOPMENT', invocationId: 'i', installationId: 'n', moduleKey: 'main-page', permissions: { scopes: ['read:jira-work'], external: {} } },
  },
  __forge_fetch__: async (to, path, init) => (to.type === 'kvs' ? storage(path, JSON.parse(init.body ?? '{}')) : askJira(path, init)),
});

// --- the runs ----------------------------------------------------------------------------------------------------------

/** Our sample with real code of somebody else around it: 154 files of a package that is in our lock file. */
function largeApp() {
  const sample = json('../app/assets/sample.json');
  const folder = new URL('../node_modules/date-fns/', import.meta.url);
  const names = readdirSync(folder).filter((name) => /^(?:add|differ|end|start|format|is|set|get)\w+$/.test(name)).sort();
  if (!sample.length || !names.length) throw new Error('The sample and the package both need source files.');
  const files = [...sample, ...names.map((name) => ({ path: `src/dates/${name}.js`, text: readFileSync(new URL(`${name}/index.js`, folder), 'utf8') }))];
  if (files.some(({ text }) => !text.trim())) throw new Error('A source file is empty.');
  return files;
}

const sum = (parts) => parts.reduce((all, part) => Object.fromEntries(Object.keys(all).map((name) => [name, all[name] + part[name]])), nothing());

/** Runs everything once. Gives the five rows of the table, and every single call behind them. */
export async function measure() {
  const calls = [];
  const say = console.log;
  const warn = console.warn;
  const log = (...all) => {
    total.logLines += 1;
    total.logBytes += Buffer.byteLength(all.map(String).join(' '));
  };
  const here = process.cwd();
  Object.assign(console, { log, warn: log });
  process.chdir(new URL('../app/', import.meta.url).pathname.replace(/^\/(\w:)/, '$1'));
  try {
    const loaded = await import(new URL('../app/src/dist/index.js', import.meta.url).href);
    const app = loaded.default ?? loaded;
    const person = { principal: { accountId: 'anna' }, installContext: SITE };
    /** One check through the page calls. Gives the cost of each part. `files` is a folder that the person picked. */
    const check = async (files) => {
      const parts = [];
      await drive(async (name, payload) => {
        const input = name === 'startScan' && files ? { source: { kind: 'files', files } } : payload;
        const { value, cost } = await during(() => app.page({ call: { functionKey: name, payload: input }, context: { cloudId: 'c' } }, person));
        parts.push({ call: payload.which ? `${name} ${payload.which}` : name, ...cost });
        return value;
      });
      calls.push(...parts);
      const scan = parts.filter(({ call }) => call === 'startScan');
      // The last button, "hide one item", comes after the result and is not part of a check.
      const rest = parts.filter(({ call }) => call !== 'startScan' && call !== 'runStep control');
      if (scan.length !== 1 || !rest.some(({ call }) => call === 'finishProof')) throw new Error('This check did not run to its end.');
      return { scan: sum(scan), check: sum(rest) };
    };
    const small = await check();
    const code = largeApp();
    const large = await check(code);
    const agent = (await during(() => app.nextBreaks({}, { accountId: 'anna', installContext: SITE, cloudId: 'c' }))).cost;
    calls.push({ call: 'next-breaks', ...agent });

    const daily = () => app.watch({ context: { cloudId: 'c', moduleKey: 'daily-watch' } });
    await daily();
    quietFromHere();
    const watch = (await during(daily)).cost;
    calls.push({ call: 'daily read', ...watch });
    const size = { files: code.length, kb: Math.round(code.reduce((all, { text }) => all + Buffer.byteLength(text), 0) / 1000) };
    return { rows: { check: small.check, scan: small.scan, own: sum([large.scan, large.check]), daily: watch, agent }, calls, size };
  } finally {
    process.chdir(here);
    Object.assign(console, { log: say, warn });
  }
}

/** The first read compares our first look with pretend notices, so everything is news. The second day has none. */
function quietFromHere() {
  const state = JSON.parse(gunzipSync(Buffer.from(values.get('watch:state'), 'base64')).toString());
  const failed = Object.keys(state.sources).filter((name) => state.sources[name].failedAt);
  if (failed.length) throw new Error(`The daily read could not read ${failed.join(', ')}.`);
  values.set('watch:state', gzipSync(JSON.stringify({ ...state, changes: [], dropped: 0 })).toString('base64'));
}

// --- the page ----------------------------------------------------------------------------------------------------------

const number = (n) => n.toLocaleString('en-US');
const kb = (n) => (n === 0 ? '0' : `${number(Math.max(1, Math.round(n / 1000)))} KB`);
const seconds = (ms) => (ms < 100 ? 'under 0.1 s' : `${(ms / 1000).toFixed(1)} s`);
/** Two digits are enough for "how many can we do". */
const rough = (n) => number(Number(n.toPrecision(2)));

/** How often this can be done in one month for nothing, and what ends it. */
function free(row, gbSeconds = 0) {
  const limits = [['function time', FREE.gbSeconds / gbSeconds], ['storage reads', FREE.readBytes / row.readBytes], ['storage writes', FREE.writtenBytes / row.writtenBytes]];
  const [what, times] = limits.sort((a, b) => a[1] - b[1])[0];
  return `${rough(times)}, then ${what}`;
}

/** The part of docs/cost.md that comes from a run. The rest of the page is written by hand. */
function tableOf({ rows, size }, times) {
  const live = json('../docs/runs/2026-12-14.json').proofs.map((proof) => proof.seconds).sort((a, b) => a - b);
  if (!live.length || !live.every(Number.isFinite)) throw new Error('The saved run needs times for the checks.');
  const slowest = live.at(-1);
  const ms = (id, from = times) => from.find((one) => one.id === id).value;
  const line = (...cells) => `| ${cells.join(' | ')} |`;
  const row = (name, one, time, gbSeconds) => line(name, number(one.points), one.outside ? `${one.outside}, none to Jira` : number(one.requests), time, kb(one.readBytes), kb(one.writtenBytes), free(one, gbSeconds));
  return [
    line('One of these', 'Jira points', 'Requests', 'Function time', 'Storage read', 'Storage written', 'Free in a month'),
    line(...Array.from({ length: 7 }, () => '---')),
    row('A check of our sample, 4,641 items', rows.check, `${live[0]} to ${slowest} s`, slowest * PAGE_GB),
    row('A scan of our sample', rows.scan, `${seconds(ms('scan-ms'))} on our PC`),
    row(`A scan and a check of your own code, ${size.files} files, ${size.kb} KB`, rows.own, `the same, and ${seconds(ms('own-extra-ms'))} on our PC`, slowest * PAGE_GB),
    row('A daily read with no news', rows.daily, `${seconds(ms('watch-run-ms', WATCHED))} on our PC`),
    row('An agent asks what breaks next', rows.agent, `${seconds(ms('agent-ms'))} on our PC`),
    '',
    `So all sites together can run ${Math.floor(POINTS_HOUR / rows.check.points)} of these checks in an hour, and one person ${Math.floor(PERSON_HOUR / rows.check.points)}. The daily read alone stays free for ${Math.floor(FREE.readBytes / rows.daily.readBytes / 30)} sites.`,
  ].join('\n');
}

const START = '<!-- made by scripts/cost.mjs -->';
const END = '<!-- end of what scripts/cost.mjs makes -->';
const split = (page) => {
  const [from, to] = [page.indexOf(START), page.indexOf(END)];
  if (from < 0 || to < from) throw new Error('The page has no place for the table.');
  return { before: page.slice(0, from + START.length), table: page.slice(from + START.length, to).trim(), after: page.slice(to) };
};

/** Points and requests must be the same. Compressed text is a few bytes longer or shorter each time, so a size may be 5% off. */
export function differences(table, fresh) {
  const [had, has] = [table, fresh].map((text) => text.split(/\r?\n/));
  if (had.length !== has.length) return ['The page has another number of lines.'];
  return has.flatMap((line, n) => {
    const [was, is] = [had[n], line].map((text) => text.split('|').map((cell) => cell.trim().split(/(\d[\d,.]*\d|\d)/)));
    const same = was.length === is.length && is.every((cell, at) => cell.length === was[at].length && cell.every((part, i) => {
      if (part === was[at][i]) return true;
      const [a, b] = [part, was[at][i]].map((text) => Number(text.replaceAll(',', '')));
      return i % 2 === 1 && at >= 5 && Math.abs(a - b) <= Math.max(1, 0.05 * a);
    }));
    return same ? [] : [`The page: ${had[n]}`, `A run:    ${line}`];
  });
}

async function main() {
  const { values: asked } = parseArgs({ options: { calls: { type: 'boolean' }, write: { type: 'boolean' }, check: { type: 'boolean' }, page: { type: 'string' } } });
  const measured = await measure();
  const { rows, calls } = measured;
  if (asked.calls) console.table(calls);
  let times;
  if (asked.write) {
    const one = (id, value, how) => ({ id, value, unit: 'ms', runs: 1, how });
    const git = (...args) => execFileSync('git', args, { encoding: 'utf8', cwd: fileURLToPath(new URL('..', import.meta.url)) }).trim();
    times = {
      measuredAt: new Date().toISOString(), commit: git('rev-parse', 'HEAD'), script: 'node scripts/cost.mjs --write',
      machine: { processor: cpus()[0].model, threads: cpus().length, memoryGb: Math.round(totalmem() / 2 ** 30), system: `${process.platform} ${release()}`, node: process.version },
      note: 'One run on a desktop computer, not in Forge, with a Jira and a storage that answer at once. A Forge function has a slower processor.',
      numbers: [
        one('scan-ms', rows.scan.ms, 'One scan of our sample through the page call, with the engine starting.'),
        one('own-extra-ms', rows.own.ms - rows.check.ms, 'A scan and a check of the larger app, less a check of our sample.'),
        one('agent-ms', rows.agent.ms, 'One next-breaks call after a check.'),
      ],
    };
  } else {
    times = JSON.parse(readFileSync(TIMES, 'utf8'));
  }
  const fresh = tableOf(measured, times.numbers);
  const check = asked.check && asked.page !== undefined ? split(readFileSync(asked.page, 'utf8')) : undefined;
  if (asked.write) {
    const { before, after } = split(readFileSync(PAGE, 'utf8'));
    writeFileSync(TIMES, `${JSON.stringify(times, null, 2)}\n`);
    writeFileSync(PAGE, `${before}\n${fresh}\n${after}`);
  }
  if (!asked.check) return void console.log(fresh);
  const wrong = differences((check ?? split(readFileSync(PAGE, 'utf8'))).table, fresh);
  console.log(wrong.length ? `docs/cost.md is not what a run gives. node scripts/cost.mjs --write puts it right.\n${wrong.join('\n')}` : 'docs/cost.md says what a run gives.');
  if (wrong.length) process.exitCode = 1;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) await main();
