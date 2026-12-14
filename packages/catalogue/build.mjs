// node packages/catalogue/build.mjs <catalogue.json> [--check]
// Input sits beside raw/spec-*.json and raw/notices.json. Only the importer's public fields leave here.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { readFileSync, unlinkSync, writeFileSync } from 'node:fs';
import { randomUUID } from 'node:crypto';
import { dirname, join } from 'node:path';
import { headerDates, calendarDay } from './src/dates.ts';
import recipes from './data/recipes.json' with { type: 'json' };

const input = process.argv[2];
const read = path => JSON.parse(readFileSync(path, 'utf8'));
const temporary = join(import.meta.dirname, randomUUID() + '.json');
execFileSync(process.execPath, [join(import.meta.dirname, '../../scripts/import.mjs'), input, '--out', temporary], { stdio: 'inherit' });
const snapshot = read(temporary);
unlinkSync(temporary);
const raw = name => read(join(dirname(input), 'raw', name + '.json'));
const specs = new Map();
const operations = new Set();
const route = path => path.replace(/\{[^}]+\}/g, '{}').replace(/\/$/, '');
for (const source of snapshot.sources.specs) {
  if (['bitbucket-live', 'jira-platform-v2'].includes(source.name)) continue;
  const { paths } = raw('spec-' + source.name);
  specs.set(source.name, { ...source, paths });
  for (const [path, methods] of Object.entries(paths)) {
    for (const method of Object.keys(methods)) operations.add(method.toUpperCase() + ' ' + route(path));
  }
}
function replacement(id) {
  const [, method, product, path] = /^([A-Z]+) (?:([A-Z]+) )?(\/\S+)$/.exec(id);
  const inSpec = operations.has(method + ' ' + route(path));
  // Assets and administration have no spec in this snapshot.
  assert(inSpec || path === '/object/aql' || product === 'ADMIN', 'Missing replacement in specs: ' + id);
  return { method, path, product, inSpec };
}

const plain = s => s.replace(/ <http[^>]*>/g, '').replace(/\[([^\]]*)\]\([^)]*\)/g, '$1')
  .replace(/[*\x60]/g, '').replace(/\s+/g, ' ').trim();
const notices = new Map(raw('notices').map(n => [n.key, plain(n.text)]));
const keys = s => s.match(/CHANGE-\d+/g) ?? [];
const feedRead = snapshot.sources.changelog.ended_utc;
const link = key => 'https://developer.atlassian.com/changelog/#' + key;

function entry(row) {
  const { id, method, path, product, live, spec, words, compare } = row;
  const file = specs.get(spec.spec);
  const recipe = recipes[id];
  const dates = [], undated = [], missing = [];
  const allKeys = [...new Set([...row.changes, ...row.announced_dates.map(d => d.where)].flatMap(keys))];
  const cited = words.changelog && allKeys.find(k => notices.get(k)?.includes(plain(words.changelog)));
  if (words.changelog) assert(cited, 'Unverified notice: ' + id);
  const observed = live?.headers.link?.match(/<(https:\/\/developer\.atlassian\.com\/[^>]+)>/)?.[1];
  const noticeUrl = k => observed?.endsWith('#' + k) ? observed : link(k);
  const monthOnly = allKeys.some(k => ['CHANGE-3019', 'CHANGE-3071', 'CHANGE-3543'].includes(k));
  function add(source, date, words, url, readAt) {
    const evidence = { source, words: words ?? '', url, readAt };
    if (!date) undated.push(evidence);
    else {
      assert(calendarDay(date), 'Invalid date: ' + id);
      dates.push({ ...evidence, date: monthOnly || (source === 'changelog' && url.endsWith('#CHANGE-1315')) ? date.slice(0, 7) : date });
    }
  }
  const announced = row.announced_dates.filter(d => d.where.startsWith('CHANGE'));
  for (const d of announced) {
    const refs = keys(d.where);
    const key = refs.includes(cited) ? cited : refs[0];
    const quote = key === cited && d === announced.at(-1) ? words.changelog : '';
    add('changelog', d.date, quote, noticeUrl(key), feedRead);
  }
  if (cited && !dates.some(d => d.words)) {
    add('changelog', row.removal_notice_date, words.changelog, noticeUrl(cited), feedRead);
  } else if (!announced.length && !cited && allKeys[0]) {
    add('changelog', null, '', noticeUrl(allKeys[0]), feedRead);
  }
  if (file && (spec.documented_today || !dates.length)) {
    const quote = words.spec?.replace(/ \(no date given\)$/, '');
    if (quote) {
      const description = file.paths[path]?.[method.toLowerCase()]?.description;
      assert(description && plain(description).includes(plain(quote)), 'Unverified spec: ' + id);
    }
    add('spec', spec.date, quote, file.url, file.fetched_at_utc);
  }
  const headers = live?.headers ?? {};
  const { sunset } = headerDates(headers);
  assert.equal(sunset, live?.header_date ?? null, id);
  if (sunset) add('header', sunset, headers.sunset ?? headers.warning, observed ?? file.url, live.checked_at);

  const planFor = sunset ?? (monthOnly ? null : spec.date ?? null);
  const current = [announced.at(-1)?.date, spec.date, sunset].filter(Boolean).map(s => Date.parse(s));
  const datesDisagree = Math.max(...current) - Math.min(...current) > 3 * 86400000;
  const replacements = row.replacement.map(replacement);
  const first = replacements[0];
  const status = row.status.includes('withdrawn') ? 'withdrawn'
    : live?.status === 410 || (row.removal_notice_date && live?.status !== 200) ? 'gone'
    : row.current_date ? ((planFor ?? row.current_date) < snapshot.built_at ? 'overdue' : 'retiring') : 'unknown';
  if (!dates.length) missing.push('Date unknown.');
  if (!words.changelog && !words.spec) missing.push('Words unavailable.');
  if (!first) missing.push('No known replacement.');
  return {
    id, method, path, product, ...recipe,
    replacement: first && { method: first.method, path: first.path }, replacements,
    dates, undated, notices: allKeys, planFor, datesDisagree, status,
    lost: recipe?.lost ?? (compare?.query_params_lost.includes('startAt') ? ['startAt'] : []),
    parameters: compare ? { lost: compare.query_params_lost, added: compare.query_params_added } : undefined,
    notesOnly: !words.spec && !words.changelog && Object.keys(words).length > 0, missing,
  };
}

const entries = snapshot.records.map(entry);
assert(entries.length && new Set(entries.map(e => e.id)).size === entries.length);
for (const id of Object.keys(recipes)) assert(entries.some(e => e.id === id), 'Missing recipe call: ' + id);
const counted = predicate => snapshot.records.filter(predicate).length;
const coverage = {
  calls: entries.length, dated: counted(r => r.current_date),
  words: counted(r => Object.keys(r.words).length), replacement: counted(r => r.replacement.length),
};
const text = JSON.stringify({ builtAt: snapshot.built_at, coverage, entries }, null, 2)
  .replace(/[\u007f-\uffff]/g, c => '\\u' + c.charCodeAt(0).toString(16).padStart(4, '0')) + '\n';
const out = join(import.meta.dirname, 'data/core.json');
if (process.argv.includes('--check')) assert(readFileSync(out, 'utf8') === text, 'Rebuild the catalogue.');
else writeFileSync(out, text);
console.info('Source coverage (words includes notes)', coverage);
