import { spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll, beforeEach, describe, expect, test } from 'vitest';

const SCRIPT = fileURLToPath(new URL('./import.mjs', import.meta.url));
const folder = mkdtempSync(path.join(tmpdir(), 'import-test-'));
const at = (name) => path.join(folder, name);
afterAll(() => rmSync(folder, { recursive: true, force: true }));

const record = () => ({
  id: 'GET /rest/agile/1.0/board/{boardId}/backlog',
  method: 'GET',
  path: '/rest/agile/1.0/board/{boardId}/backlog',
  product: 'jira-software',
  internal: false,
  block: 'our own grouping',
  current_date: '2027-01-30',
  announced_dates: [{ date: '2026-11-01', where: 'CHANGE-3193', published: '2026-05-01' }],
  words: { spec: 'stops working from 30 January 2027 \u2013 use the new call' },
  live: { status: 200, tested_path: '/rest/agile/1.0/board/1/backlog', headers: { sunset: 'Sat, 30 Jan 2027 00:00:00 GMT' } },
  compare: null,
  replacement: ['GET /rest/software/1.0/board/{boardId}/backlog'],
});

/** Runs the script on a small catalogue. `change` may break it first. */
function run(change = () => {}, names = 'secret-owner\n# a note\n') {
  const catalogue = { built_at: '2026-12-13', recipe_cover: { calls: 8 }, records: [record(), { ...record(), id: 'hidden', internal: true }] };
  change(catalogue);
  writeFileSync(at('catalogue.json'), JSON.stringify(catalogue));
  if (names === null) rmSync(at('names.txt'), { force: true });
  else writeFileSync(at('names.txt'), names);
  const { status, stdout, stderr } = spawnSync(process.execPath, [SCRIPT, at('catalogue.json'), '--out', at('out.json'), '--names', at('names.txt')], { encoding: 'utf8' });
  return { status, stdout, stderr };
}

describe('import.mjs', () => {
  beforeEach(() => rmSync(at('out.json'), { force: true }));

  test('copies the public fields, word for word, and leaves the private ones out', () => {
    expect(run()).toEqual({ status: 0, stdout: 'Copied 1 public records. Left out 1 that are not public.\n', stderr: '' });
    const text = readFileSync(at('out.json'), 'utf8');
    const { internal, block, ...open } = record();
    expect([internal, block]).toEqual([false, 'our own grouping']);
    delete open.live.tested_path;
    expect(JSON.parse(text)).toEqual({ built_at: '2026-12-13', records: [open] });
    expect(text).toMatch(/^[\0-\x7f]+$/);
  });

  test.each([
    ['a new field in a record', (it) => (it.records[0].owner = 'somebody'), 'The field records.owner is on no list.'],
    ['a new field deeper down', (it) => (it.records[0].live.cookie = 'x'), 'The field records.live.cookie is on no list.'],
    ['a new field at the top', (it) => (it.notes = 'x'), 'The field notes is on no list.'],
    ['fields inside a plain value', (it) => (it.records[0].current_date = { site: 'x' }), 'The field records.current_date holds more fields.'],
    ['a private word in a public field', (it) => (it.records[0].words.spec = 'seen at Secret-Owner'), 'A private word is in result.records.0.words.spec.'],
    ['the address of a Jira site', (it) => (it.records[0].words.spec = 'see https://some-site.atlassian.net'), 'The address of a Jira site is in result.records.0.words.spec.'],
    ['a file with no records', (it) => (it.records = []), 'This file has no records.'],
  ])('stops at %s and writes nothing', (_, change, message) => {
    const { status, stderr } = run(change);
    expect(stderr).toContain(`Nothing was copied. ${message}`);
    expect(stderr.toLowerCase()).not.toContain('secret-owner');
    expect(status).toBe(1);
    expect(existsSync(at('out.json'))).toBe(false);
  });

  test.each([
    ['missing', null],
    ['empty', '# only a note\n\n'],
  ])('stops when the list of private words is %s', (word, names) => {
    const { status, stderr } = run(undefined, names);
    expect(stderr).toContain(`The list of private words is ${word}, so we could not check for them.`);
    expect(status).toBe(1);
    expect(existsSync(at('out.json'))).toBe(false);
  });
});
