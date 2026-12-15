// Our sample app keeps two old calls on purpose. This runs our own command line on it, the way a maker runs it on an app,
// and stops when it finds one call more or one call less. The file it leaves behind is the one a maker would get.
//
// usage: node scripts/check-sample.mjs <file.sarif>, a file outside the tracked ones, such as .gate/sample.sarif

import { deepStrictEqual } from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdirSync, readFileSync, rmSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const ON_PURPOSE = [
  ['sample/src/backlog.js', 5, 'GET /rest/agile/1.0/board/{boardId}/backlog'],
  ['sample/src/no-epic.js', 5, 'GET /rest/agile/1.0/board/{boardId}/epic/none/issue'],
];

const [out, ...rest] = process.argv.slice(2);
if (!out || rest.length) {
  console.error('usage: node scripts/check-sample.mjs <file.sarif>');
  process.exit(2);
}
const cwd = fileURLToPath(new URL('..', import.meta.url));
const file = resolve(out);
// A file from an earlier run must never be read as the new one.
rmSync(file, { force: true });
mkdirSync(dirname(file), { recursive: true });
const { status } = spawnSync('cargo', ['run', '--quiet', '--locked', '-p', 'bib-cli', '--', 'scan', 'sample', '--sarif', file], { cwd, stdio: 'inherit' });

const [run] = JSON.parse(readFileSync(file, 'utf8')).runs;
const found = run.results.map(({ ruleId, locations: [{ physicalLocation: { artifactLocation, region } }] }) => [artifactLocation.uri, region.startLine, ruleId]);
deepStrictEqual(found, ON_PURPOSE, 'The sample has other old calls than the two that we put there.');
deepStrictEqual(run.invocations[0].executionSuccessful, true, 'A file of the sample was not read.');
// Both calls stop on 30 January 2027, and from 60 days before that day on such a call is an error.
deepStrictEqual(status, run.results.some(({ level }) => level === 'error') ? 1 : 0, 'The exit code does not fit what was found.');
console.log(`The sample has the ${found.length} old calls that we put there, and no other.`);
