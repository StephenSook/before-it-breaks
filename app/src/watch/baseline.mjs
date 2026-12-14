// node app/src/watch/baseline.mjs <folder of saved public sources> [--check]
import assert from 'node:assert/strict';
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { feedIndex, groups, specIndex, specifications } from './sources.ts';
import catalogue from '../../../packages/catalogue/data/core.json' with { type: 'json' };
import quiet from '../../../packages/catalogue/data/quiet.json' with { type: 'json' };

const read = name => JSON.parse(readFileSync(join(process.argv[2], name + '.json'), 'utf8'));
const sources = {};
const log = read('spec-fetch-log');
const entries = new Map(catalogue.entries.map(e => [e.id, e]));
// Keep fingerprints, not copies of the specs or the whole feed. Use the checked catalogue for excerpts.
function add(name, index, lastRead) {
  assert(index.count && Number.isFinite(Date.parse(lastRead)));
  for (const [key, fact] of Object.entries(index.items)) {
    delete fact.text;
    const candidates = name === 'feed' ? catalogue.entries.filter(e => e.notices.includes(key)) : [entries.get(key)];
    const quotes = candidates.flatMap(e => e ? [...e.dates, ...e.undated] : []);
    fact.words = quotes.find(q => q.words && (name === 'feed' ? q.url.endsWith('#' + key) : q.url === specifications[name]))?.words ?? '';
  }
  sources[name] = { index, lastRead };
}
for (const [name, url] of Object.entries(specifications)) {
  const source = log.find(s => s.name === name);
  assert.equal(source.url, url);
  add(name, specIndex(read('spec-' + name)), source.fetched_at_utc);
}
const feed = read('changelog-all');
const notices = read('notices');
for (const q of quiet) {
  const text = notices.find(n => n.key === q.id).text;
  assert(q.words.split('\n').every(line => text.includes(line)) && text.includes('January 11, 2027'));
}
const selected = feed.changes.filter(c => c.apiGroups.some(g => groups.includes(g)));
assert.equal(selected.length, notices.length);
add('feed', feedIndex(selected), feed.ended_utc);
const file = new URL('./baseline.json', import.meta.url);
const output = JSON.stringify(sources, null, 2).replace(/[\u007f-\uffff]/g, c => '\\u' + c.charCodeAt(0).toString(16).padStart(4, '0')) + '\n';
if (process.argv.includes('--check')) assert(readFileSync(file, 'utf8') === output, 'Rebuild the watch baseline.');
else writeFileSync(file, output);
console.info('Records by source', Object.fromEntries(Object.entries(sources).map(([k, v]) => [k, v.index.count])));
