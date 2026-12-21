// How many public Jira apps still use a call that Atlassian is retiring?
//
//   GITHUB_TOKEN=... node --experimental-transform-types scripts/public-apps.mjs
//
// It asks GitHub's code search for Forge manifests that name a Jira module or a Jira permission, downloads each
// repository into memory, and reads every app in it with the same reader and the same engine as the app itself.
// It writes counts to docs/numbers/public-apps.json. It never writes or prints the name of a repository.
// Use --save-list <file> to keep a search result. Use --list <file> to read it and skip the search.
// With --places <file> every call that was counted goes into that file with its repository, file and line, so a person
// can check the count by hand. Keep both files to yourself: a maker did not ask to be named.
import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { readFileSync, writeFileSync } from 'node:fs';
import { parseArgs } from 'node:util';
import { catalogue } from '@bib/catalogue';
import { loadEngine } from '@bib/engine';
import { movedCounts } from './lib/moved-counts.mjs';
import { unpack } from '../app/src/input/archive.ts';
import { InputError } from '../app/src/input/errors.ts';
import { FileList, manifestFolders, selectApp } from '../app/src/input/folder.ts';

const MODULES = ['adminPage', 'backlogAction', 'boardAction', 'command', 'customField', 'customFieldType',
  'dashboardBackgroundScript', 'dashboardGadget', 'entityProperty', 'globalBackgroundScript', 'globalPage', 'issueAction',
  'issueActivity', 'issueContext', 'issueGlance', 'issueNavigatorAction', 'issuePanel', 'issueViewBackgroundScript',
  'jqlFunction', 'personalSettingsPage', 'projectPage', 'projectSettingsPage', 'sprintAction', 'timeTrackingProvider',
  'uiModifications', 'workflowCondition', 'workflowPostFunction', 'workflowValidator'];
const QUERIES = [
  ...MODULES.map(name => `"jira:${name}" filename:manifest.yml`),
  ...['jira-work', 'board-scope:jira-software', 'sprint:jira-software', 'issue-details:jira', 'jql:jira'].map(scope => `"read:${scope}" filename:manifest.yml`),
];
/** Ours. They hold retiring calls on purpose. */
const OURS = /^StephenSook\//i;
const JIRA_APP = /^\s*-?\s*['"]?jira:\w+|\b(?:read|write|manage|delete):(?:jira-|[\w-]+:jira)/m;
const STOPS = '2027-01-30';
const pause = ms => new Promise(done => setTimeout(done, ms));

async function github(path, token) {
  for (let attempt = 0; attempt < 8; attempt++) {
    const answer = await fetch('https://api.github.com' + path, {
      headers: { authorization: 'Bearer ' + token, accept: 'application/vnd.github+json', 'user-agent': 'before-it-breaks' },
    }).catch(() => undefined);
    if (answer?.ok) return answer.json();
    if (answer && ![403, 429, 500, 502, 503].includes(answer.status)) throw new Error('GitHub answered ' + answer.status);
    const reset = Number(answer?.headers.get('x-ratelimit-reset')) * 1000 - Date.now();
    await pause(Math.min(Math.max(reset || 0, 15_000), 70_000));
  }
  throw new Error('GitHub stayed busy');
}

/** Code search gives at most 1,000 results for one question and allows about ten questions a minute. */
async function search(token) {
  const repos = new Set();
  const asked = [];
  for (const query of QUERIES) {
    let total = 0;
    let seen = 0;
    for (let page = 1; page <= 10; page++) {
      const found = await github(`/search/code?per_page=100&page=${page}&q=${encodeURIComponent(query)}`, token);
      total = Math.max(total, found.total_count);
      seen += found.items.length;
      for (const item of found.items) if (!item.repository.fork) repos.add(item.repository.full_name);
      await pause(6_500);
      if (found.items.length < 100) break;
    }
    asked.push({ query, found: total, read: seen });
    console.error(`${repos.size} repositories after "${query}"`);
  }
  return { searchedAt: new Date().toISOString(), asked, repos: [...repos].sort() };
}

async function download(repo) {
  const signal = AbortSignal.timeout(60_000);
  const answer = await fetch(`https://codeload.github.com/${repo}/tar.gz/HEAD`, { signal, headers: { 'user-agent': 'before-it-breaks' } });
  if (!answer.ok) throw new InputError(answer.status === 404 ? 'not-found' : 'github-busy');
  const packed = [];
  let size = 0;
  for await (const part of answer.body) {
    size += part.length;
    if (size > 10_000_000) throw new InputError('too-big');
    packed.push(part);
  }
  const list = new FileList();
  await unpack(packed, list.add.bind(list), signal);
  const selected = list.narrow('https://github.com/' + repo + '/tree/HEAD/');
  if (selected) await unpack(packed, selected.visit, signal, selected.include);
  return list.finish();
}

const { values } = parseArgs({ options: { list: { type: 'string' }, 'save-list': { type: 'string' }, places: { type: 'string' }, limit: { type: 'string' } } });
const token = process.env.GITHUB_TOKEN;
const today = new Date().toISOString().slice(0, 10);
/** Past its day, with a day to come, or marked as old without a day. */
const kinds = new Map(catalogue.entries.map(({ id, planFor }) => [id, !planFor ? 'noDay' : planFor <= today ? 'past' : 'toCome']));
const dates = new Map(catalogue.entries.map(entry => [entry.id, entry.planFor ?? null]));

let list;
if (values.list !== undefined) {
  list = JSON.parse(readFileSync(values.list, 'utf8'));
} else {
  if (!token) throw new Error('Set GITHUB_TOKEN. The search needs a signed-in account, and no permission.');
  list = await search(token);
}
if (!Array.isArray(list?.repos) || list.repos.some(repo => typeof repo !== 'string' || !repo.trim())) {
  throw new Error('The repository list is invalid.');
}
const queue = list.repos.filter(repo => !OURS.test(repo)).slice(0, values.limit ? Number(values.limit) : undefined);
if (!queue.length) throw new Error('There are no repositories to read.');
if (values['save-list']) writeFileSync(values['save-list'], JSON.stringify(list));
execFileSync(process.execPath, ['scripts/build-app.mjs', '--only', 'engine'], { stdio: ['ignore', 'ignore', 'inherit'] });
const engine = await loadEngine();

const count = {
  repositories: 0, notRead: {}, apps: 0, copies: 0, notReadApps: 0,
  appsUsingNewCall: 0, appsWithMissingTotal: 0, missingTotalPlaces: 0,
  appsThatUseOne: 0, appsPastTheDay: 0, appsWithADayToCome: 0, appsWithNoDayOnly: 0, appsThatStop: 0, appsWithSearch: 0, appsWithHiddenAddress: 0,
  calls: 0, callsThatStop: 0, callsWithRepair: 0, callsThatStopWithRepair: 0, byCall: {},
};
const bump = (table, name) => { table[name] = (table[name] ?? 0) + 1; };
const known = new Set();
const places = [];

function readApp(repo, loaded, folder) {
  const app = selectApp(loaded, folder);
  const manifest = app.files.find(file => /(^|\/)manifest\.ya?ml$/i.test(file.path));
  if (!manifest || !JIRA_APP.test(manifest.text)) return;
  // The same app often lies in more than one repository. Count its code once.
  const print = createHash('sha256').update(JSON.stringify(app.files.map(file => file.text).sort())).digest('hex');
  if (known.has(print)) { count.copies++; return; }
  known.add(print);

  const report = engine.scan(app.files);
  count.apps++;
  const { moved, retiring } = movedCounts(count, report);
  for (const { file, line, call } of moved) places.push({ repo, file, line, entry: call.entryId, alreadyMoved: true });
  const found = retiring.map(call => ({ id: call.id, entry: call.entryId ?? call.call.entryId, file: call.file, line: call.line }));
  let stops = false;
  for (const { id, entry, file, line } of found) {
    const ends = dates.get(entry) === STOPS;
    const repaired = report.calls.some(call => call.id === id) && engine.offer(app.files, id).length > 0;
    count.calls++;
    places.push({ repo, file, line, entry });
    bump(count.byCall, entry);
    if (repaired) count.callsWithRepair++;
    if (!ends) continue;
    stops = true;
    count.callsThatStop++;
    if (repaired) count.callsThatStopWithRepair++;
  }
  if (found.length) count.appsThatUseOne++;
  const has = kind => found.some(({ entry }) => kinds.get(entry) === kind);
  if (has('past')) count.appsPastTheDay++;
  if (has('toCome')) count.appsWithADayToCome++;
  if (found.length && !has('past') && !has('toCome')) count.appsWithNoDayOnly++;
  if (stops) count.appsThatStop++;
  if (found.some(({ entry }) => /\/rest\/api\/3\/search$/.test(entry))) count.appsWithSearch++;
  if (report.unreadable.length) count.appsWithHiddenAddress++;
}

const total = queue.length;
async function worker() {
  for (let repo = queue.shift(); repo; repo = queue.shift()) {
    count.repositories++;
    if (count.repositories % 50 === 0) console.error(`${count.repositories} of ${total} repositories, ${count.apps} apps`);
    let loaded;
    try {
      loaded = await download(repo).catch(error => {
        if (error instanceof InputError && error.code === 'github-busy') return pause(20_000).then(() => download(repo));
        throw error;
      });
    } catch (error) {
      bump(count.notRead, error instanceof InputError ? error.code : 'timeout');
      continue;
    }
    for (const folder of manifestFolders(loaded.files)) {
      try { readApp(repo, loaded, folder); }
      catch (error) { if (!(error instanceof InputError && error.code === 'no-code')) count.notReadApps++; }
    }
  }
}
await worker();
if (!count.apps || count.appsWithMissingTotal > count.appsUsingNewCall) throw new Error('The app count is incomplete.');

if (values.places) writeFileSync(values.places, JSON.stringify(places, null, 1));

// A number is only worth something when the script that made it is known.
const commit = execFileSync('git', ['rev-parse', 'HEAD']).toString().trim();
const changed = execFileSync('git', ['status', '--porcelain', '--', 'app/src', 'crates', 'packages', 'scripts', 'ui/src']).toString().trim() !== '';
const result = {
  measuredAt: new Date().toISOString(), searchedAt: list.searchedAt, commit: commit + (changed ? ' with local changes' : ''),
  script: 'node --experimental-transform-types scripts/public-apps.mjs',
  what: 'Forge apps in public GitHub repositories whose manifest names a Jira module or a Jira permission. Forks and exact copies are left out.',
  limits: [
    'GitHub code search gives at most 1,000 results for one question. The table "searches" says how many it found and how many we could read.',
    'Most Jira apps that people buy are not public. These are the apps whose code anybody can read.',
    'An app can build an address while it runs. We count those apps apart, because we cannot tell which call it is. So the counts are a floor.',
    'An app can be old and no longer in use. We do not know who uses it.',
  ],
  words: {
    appsPastTheDay: 'Apps with at least one call whose last day is already behind us. The old search is one of them.',
    appsWithADayToCome: 'Apps with at least one call whose last day is still to come.',
    appsWithNoDayOnly: 'Apps whose only hits are calls that Atlassian marks as old without naming a day.',
    appsThatStop: 'Apps with at least one call that stops on the day in "stops".',
    appsUsingNewCall: 'Apps where the finder read a new search, board, sprint or epic call.',
    appsWithMissingTotal: 'Of those apps, how many read a missing total or give one page as the whole count.',
    missingTotalPlaces: 'Calls with that pattern. Reading the code does not tell us how many answers were wrong.',
  },
  stops: STOPS, ...count, searches: list.asked,
};
if (values.limit) console.log(JSON.stringify(result, null, 2));
else writeFileSync('docs/numbers/public-apps.json', JSON.stringify(result, null, 2) + '\n');
console.error(`${count.appsThatStop} of ${count.apps} apps use a call that stops on ${STOPS}. ${count.appsThatUseOne} use a retiring call.`);
