// Run from the root with Node 22 or later. One pass through the public sources, without an account.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { cpus, totalmem, release } from 'node:os';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { daily } from './daily.ts';
import { initialState, pack, unpack } from './storage.ts';
import { feedUrl, specifications } from './sources.ts';

const git = (...args) => execFileSync('git', args, { encoding: 'utf8' }).trim();
const commit = git('rev-parse', 'HEAD');
assert(!git('status', '--porcelain', '--', 'app/src/watch', 'packages/catalogue',
  ':(exclude)app/src/watch/measure.mjs', ':(exclude)app/src/watch/measure.test.ts'),
  'Commit the watch sources before measuring.');
const out = new URL('../../../docs/numbers/c.json', import.meta.url);
if (existsSync(out)) {
  const previous = JSON.parse(readFileSync(out, 'utf8'));
  assert(previous.script === 'node app/src/watch/measure.mjs' && previous.numbers.every(n => n.id.startsWith('watch-')),
    'The file contains other measurements. Preserve them before updating this run.');
}
const measuredAt = new Date().toISOString();
const urls = [];
const start = performance.now();
const { requests, state } = await daily(initialState(), (url, options) => {
  urls.push(url);
  return fetch(url, options);
}, measuredAt);
const saved = pack(state);
const ms = Math.ceil(performance.now() - start);
const peak = Math.ceil(process.resourceUsage().maxRSS / 1024);
const failed = Object.entries(state.sources).filter(([, source]) => source.failedAt).map(([name]) => name);
assert.deepEqual(failed, [], 'Incomplete source read: ' + failed.join(', '));
assert.equal(state.lastScheduled, measuredAt);
assert.equal(requests, urls.length);
assert.deepEqual(urls.slice(0, Object.keys(specifications).length), Object.values(specifications));
assert(urls.includes(feedUrl + '0') && state.sources.feed.index.count > 0);
assert.equal(new Set(urls).size, requests);
assert.deepEqual(unpack(saved), state);
assert(ms < 300000 && peak < 512 && requests <= 90);
const measure = (id, value, unit, how) => ({ id, value, unit, runs: 1, how });
const report = {
  lane: 'c', measuredAt, commit, script: 'node app/src/watch/measure.mjs',
  machine: { processor: cpus()[0].model, threads: cpus().length, memoryGb: Math.round(totalmem() / 2 ** 30),
    system: process.platform + ' ' + release(), node: process.version },
  note: 'One local run from the packaged catalogue with public sources. Excludes Forge startup and storage calls.',
  numbers: [
    measure('watch-outside-requests', requests, 'requests', 'Counted fetch calls for all specs and every feed page. No Jira calls.'),
    measure('watch-run-ms', ms, 'ms', 'Elapsed time from loading the initial state through packing the result.'),
    measure('watch-peak-mib', peak, 'MiB', 'Peak resident memory of this Node process through the measured run.'),
    measure('watch-state-bytes', saved.length, 'bytes', 'Length of the compressed state after base64 encoding.'),
    measure('watch-notices', state.sources.feed.index.count, 'notices', 'Unique keys after the complete read of the five REST groups.'),
  ],
};
writeFileSync(out, JSON.stringify(report, null, 2) + '\n');
console.info({ requests, ms, peak, bytes: saved.length, notices: state.sources.feed.index.count });
