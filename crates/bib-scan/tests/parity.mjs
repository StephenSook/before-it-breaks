// Run after building the native debug tool and the release WebAssembly module.
import { readFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import assert from 'node:assert/strict';

import { openTransport } from '../../../packages/engine/src/open.ts';

const read = path => JSON.parse(readFileSync(path, 'utf8'));
const catalogue = read('packages/catalogue/data/core.json');
const binary = readFileSync('packages/engine/dist/bib.wasm');
const exe = process.platform === 'win32' ? 'target/debug/bib.exe' : 'target/debug/bib';
const start = performance.now();
const send = openTransport(binary);
const loadMs = performance.now() - start;
let comparisons = 0;

function compare(op, args) {
  const input = Buffer.from(JSON.stringify(args));
  const output = Buffer.from(send(op, args));
  const { stdout: native, status } = spawnSync(exe, [op, '-'], { input });
  const result = JSON.parse(output);
  // Complete scans of the golden fixtures still obey the CLI deadline.
  const stops = op === 'scan' && [...result.calls, ...result.reportOnly].some(row => {
    const entry = catalogue.entries.find(e => e.id === (row.call?.entryId ?? row.entryId));
    const date = entry.planFor ?? entry.dates.map(d => d.date).sort().at(-1);
    const days = Math.floor(Date.parse(date) / 86400000) - Math.floor(Date.now() / 86400000);
    return entry.status === 'gone' || (date?.length === 10 && days < 60);
  });
  assert.equal(status, stops ? 1 : 0, op);
  assert.equal(native.at(-1), 10);
  assert.deepEqual(output, native.subarray(0, -1), op);
  comparisons++;
  return result;
}

const sites = catalogue.entries.map(({ product, path, method }, i) => {
  const caller = product === 'bitbucket' ? 'Bitbucket' : product === 'confluence' ? 'Confluence' : 'Jira';
  return { path: `${i}.js`, text: `request${caller}('${path.replace(/\{[^}]+\}/g, '42')}', {method:'${method}'});` };
});
const all = compare('scan', { files: sites, catalogue });
assert.equal(all.filesRead, sites.length);
assert.deepEqual(all.unreadable, []);
assert.equal(all.otherAtlassianCalls, catalogue.entries.filter(e => e.status === 'withdrawn').length);
assert.deepEqual([...all.calls.map(c => c.call.entryId), ...all.reportOnly.map(c => c.entryId)].sort(),
  catalogue.entries.filter(e => e.status !== 'withdrawn').map(e => e.id).sort());

for (let i = 1; i <= 17; ++i) {
  const id = 'S' + String(i).padStart(2, '0');
  const row = read('tests/golden/shapes/' + id + '.json');
  const { files } = row;
  const scan = compare('scan', { files, catalogue });
  assert.deepEqual(scan.readPaths, files.map(file => file.path).sort(), id);
  assert.deepEqual(scan.skipped, [], id);
  assert.equal(scan.calls.length, 1, id);
  assert.deepEqual(scan.reportOnly, [], id);
  const callId = scan.calls[0].id;
  assert.deepEqual(scan.entries[callId], row.entry);
  assert.deepEqual(compare('swapOnly', { files, callId }), row.swap);
  const js = compare('toJs', { files });
  assert.ok(js.some(f => f.path === row.entry.file && f.text.includes(row.entry.fn)), id);
  assert.deepEqual(compare('offer', { files, callId, catalogue }), row.offer, id);
  for (const level of ['cheap', 'fallback']) {
    const outcome = compare('repair', { files, callId, level, catalogue });
    if (row.offer.includes(level)) {
      assert.equal(outcome.kind, 'patched');
      assert.deepEqual(outcome.files, row[level]);
    } else {
      assert.equal(outcome.kind, 'refused');
    }
  }
}
const verdicts = read('tests/golden/verdicts.json');
assert.ok(verdicts.length > 0);
for (const row of verdicts) assert.equal(compare('verdict', row).reason, row.want.reason);
for (const tagged of ['["o",[["\uD83D\uDE00",["z"]],["\uFF5E",["u"]]]]', '["n","1"]', '["n","1e-12"]', '["n","1.0"]', '["n","1e21"]', 'bad']) {
  compare('canonical', { tagged });
}
console.log({ runtime: process.version, bytes: binary.length, loadMs, comparisons });
