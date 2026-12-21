// Run with --strict in CI. Use --sarif <file> for a local copy of the findings.
import { execFileSync } from 'node:child_process';
import { lstatSync, readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { catalogue } from '@bib/catalogue';
import { loadEngine } from '@bib/engine';

const roots = ['app/', 'sample/', 'scripts/live-facts/app/'];
const intended = ['sample/', 'scripts/live-facts/app/', 'app/test/', 'app/tests/'];
const byId = new Map(catalogue.entries.map(entry => [entry.id, entry]));

// Only these exact locations and catalogue entries have been checked by hand.
// A new address in the same file still needs review, even in the live probes.
const intentionalAddresses = new Map([
  ['app/src/jira/practice.ts:83 GET /rest/agile/1.0/board/{boardId}/backlog',
    'Practice fills in the board ID and asks Jira for the old backlog.'],
  ['app/src/proof/size.ts:40 GET /rest/agile/1.0/board/{boardId}/epic/none/issue',
    'The path comparison selects a sizing fallback for issues without an epic.'],
  ['scripts/live-facts/app/src/facts.js:84 GET /rest/api/3/search',
    'The live probe reads the old search headers with a zero page size.'],
  ['scripts/live-facts/app/src/facts.js:143 GET /rest/agile/1.0/epic/none/issue',
    'The live probe reads retirement headers for issues without an epic.'],
  ['scripts/live-facts/app/src/facts.js:167 GET /rest/api/3/workflow/search',
    'The live probe compares the old and new workflow search headers.'],
  ['app/src/deliver/document.ts:146 GET /wiki/rest/api/content/{id}',
    'The work item names the Confluence routes that our recorded answers cover. It sends no request.'],
  ['app/src/deliver/document.ts:147 GET /wiki/rest/api/space/{spaceKey}',
    'The work item names the Confluence routes that our recorded answers cover. It sends no request.'],
  ['app/src/deliver/document.ts:148 GET /wiki/rest/api/content',
    'The work item names the Confluence routes that our recorded answers cover. It sends no request.'],
]);

function onPurpose(file) {
  return intended.some(prefix => file.startsWith(prefix)) ||
    file.includes('/__tests__/') || /\.(test|spec)\.[cm]?[jt]sx?$/.test(file);
}

function sources(root) {
  const list = execFileSync('git', ['ls-files', '-z', '--cached', '--others', '--exclude-standard', '--', root]);
  const files = [];
  for (const path of new Set(list.toString().split('\0'))) {
    if (!/\.(?:[cm]?[jt]s|[jt]sx)$|\/manifest\.ya?ml$/.test(path)) continue;
    const info = lstatSync(path, { throwIfNoEntry: false });
    if (!info) continue; // Deleted in the working tree.
    if (!info.isFile()) throw new Error(`Cannot check ${path} as a source file.`);
    files.push({ path, text: new TextDecoder('utf-8', { fatal: true }).decode(readFileSync(path)) });
  }
  if (!files.length) throw new Error(`No source files found in ${root}`);
  return files;
}

/** The app reads up to 1 MB in one scan. We have more than that with our tests, so they go in parts, our own code first. */
function* parts(files) {
  let part = [];
  let size = 0;
  for (const file of files) {
    const bytes = Buffer.byteLength(file.path) + Buffer.byteLength(file.text);
    if (part.length && size + bytes > 900_000) {
      yield part;
      part = [];
      size = 0;
    }
    part.push(file);
    size += bytes;
  }
  yield part;
}

function sarif(findings) {
  const rules = [...new Set(findings.map(f => f.id))].map(id => id === 'untraced'
    ? { id, helpUri: 'https://github.com/StephenSook/before-it-breaks/blob/main/docs/use-in-ci.md#untraced-addresses' }
    : { id });
  const results = findings.map(({ file, line, id, message, level }) => ({
    ruleId: id, level, message: { text: message },
    locations: [{ physicalLocation: {
      artifactLocation: { uri: file.split('/').map(encodeURIComponent).join('/') },
      region: { startLine: line },
    } }],
  }));
  return {
    $schema: 'https://docs.oasis-open.org/sarif/sarif/v2.1.0/os/schemas/sarif-schema-2.1.0.json',
    version: '2.1.0',
    runs: [{ tool: { driver: { name: 'Before It Breaks', rules } }, results }],
  };
}

const { values } = parseArgs({ options: { sarif: { type: 'string' }, strict: { type: 'boolean' } } });
// Build on a clean checkout and refresh stale bytes after edits to the finder.
execFileSync(process.execPath, [fileURLToPath(new URL('build-app.mjs', import.meta.url)), '--only', 'engine'],
  { stdio: ['ignore', 'ignore', 'inherit'] });
const engine = await loadEngine();
const findings = [];
const intentional = [];
const unlisted = [];
let more = 0;
const manual = 'We could not trace this address to a request, so check it by hand.';
let checked = 0;
let unresolved = 0;
for (const files of roots.flatMap((root) => [...parts(sources(root))])) {
  const report = engine.scan(files);
  for (const { path, why } of report.skipped) console.error(`${path}: ${why}`);
  if (report.skipped.length || report.filesRead !== files.length) {
    throw new Error(`Checked only ${report.filesRead} of ${files.length} files from ${files[0].path}`);
  }
  checked += report.filesRead;
  for (const { file, line } of report.unreadable) {
    console.warn(`${file}:${line}  Cannot determine this call's address.`);
    unresolved++;
  }
  for (const { file, line, entryId } of report.untraced ?? []) {
    if (intentional.length + unlisted.length >= 500) {
      more++;
      continue;
    }
    const entry = byId.get(entryId);
    if (!entry) throw new Error(`Missing catalogue entry for ${file}:${line}`);
    const options = catalogue.entries.filter(e => e.path === entry.path && e.status !== 'withdrawn').map(e => {
      const date = e.planFor ?? e.dates.map(d => d.date).sort().at(-1) ?? 'date unknown';
      const next = e.replacements.map(r => '  -> ' + r.method + ' ' + r.path).join('');
      return `${e.method}  ${date}${next}`;
    });
    const reason = intentionalAddresses.get(`${file}:${line} ${entryId}`);
    const message = entry.path + '  ' + options.join('  ') + (reason ? `  intentional  ${reason}` : '');
    const group = reason ? intentional : unlisted;
    group.push({ file, line, id: 'untraced', message, level: 'note' });
  }
  for (const count of Object.values(report.untracedMore ?? {})) more += count;
  // Include calls the engine can identify even when it cannot repair them.
  for (const call of [...report.calls, ...report.reportOnly]) {
    const { file, line } = call;
    const id = call.call?.entryId ?? call.entryId;
    const entry = byId.get(id);
    if (!entry) throw new Error(`Missing catalogue entry for ${file}:${line}`);
    const allowed = onPurpose(file);
    const message = `${id}  ${entry.planFor ?? 'date unknown'}  ${allowed ? 'intentional' : 'unexpected'}`;
    findings.push({ file, line, id, message, level: allowed ? 'note' : 'warning' });
  }
}
findings.sort((a, b) => a.file.localeCompare(b.file) || a.line - b.line);
for (const { file, line, message } of findings) console.log(`${file}:${line}  ${message}`);
const unexpected = findings.filter(f => f.level === 'warning').length;
if (intentional.length) {
  console.log('Intentional untraced addresses');
  for (const { file, line, message } of intentional) console.log(`${file}:${line}  ${message}`);
}
// Rows beyond the cap have no locations to match against the list.
const unlistedCount = unlisted.length + more;
if (unlistedCount) {
  console.log(unlistedCount === 1 ? manual : 'We could not trace these addresses to requests, so check them by hand.');
  for (const { file, line, message } of unlisted) console.log(`${file}:${line}  ${message}`);
  if (more) console.log(`and ${more} more`);
}
console.log(
  `Checked ${checked} files. Retiring calls: ${findings.length}. Unexpected: ${unexpected}. Unresolved addresses: ${unresolved}. ` +
  `Untraced addresses: ${intentional.length + unlistedCount}. Intentional: ${intentional.length}. Unlisted: ${unlistedCount}.`,
);
if (values.sarif !== undefined) {
  const notes = unlisted.map(row => ({ ...row, message: row.message + '. ' + manual }));
  writeFileSync(values.sarif, JSON.stringify(sarif([...findings, ...intentional, ...notes]), null, 2) + '\n');
}
if (unexpected || (values.strict && unlistedCount)) process.exitCode = 1;
