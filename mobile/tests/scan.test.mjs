import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { CHECKER_URL, MAX_RECEIPT_LENGTH } from '../../packages/contracts/src/index.ts';
import { RECORDED, RECORDED_SET } from '../../web/recorded.ts';
import { approximate, checker, longDay, readReceipt, setProblems } from '../../web/verify.ts';
import { parseSquare } from '../src/square.ts';
import { scan } from './scan.mjs';

const keys = JSON.parse(readFileSync('../web/keys.json', 'utf8'));
const wasm = new WebAssembly.Module(readFileSync('checker/check.wasm'));
const web = checker(new WebAssembly.Instance(wasm), keys);

test('the printed link and bare receipt give the recorded counts and UTC day', () => {
  const { record } = readReceipt(web, RECORDED);
  for (const text of [RECORDED, CHECKER_URL + RECORDED]) {
    assert.equal(parseSquare(text).link, CHECKER_URL + RECORDED);
    const [site] = scan(text);
    assert.equal(site.record.word, 'SAME ANSWER');
    assert.deepEqual(site.record.shown, { old: 4641, new: 4641, counted: 4641 });
    assert.deepEqual(site.record.shown, record.shown);
    assert.equal(site.day, longDay(record.madeAt));
    assert.equal(site.day, '16 December 2026');
    assert.equal(site.caution, approximate(record));
  }
});

const changed = RECORDED.slice(0, -2) + (RECORDED.at(-2) === 'a' ? 'b' : 'a') + RECORDED.at(-1);
const other = Buffer.from(RECORDED, 'base64url');
other.write('test', 2);
const unknown = other.toString('base64url');

test('changed signature and unknown signer expose no signed details', () => {
  for (const [receipt, word] of [[changed, 'CHANGED AFTER SIGNING'], [unknown, 'NOT SIGNED BY US']]) {
    const [site] = scan(receipt);
    assert.equal(site.record.word, word);
    assert.equal(site.record.shown, undefined);
    assert.equal(site.day, undefined);
    assert.equal(site.app, undefined);
    assert.equal(site.pull, undefined);
  }
});

test('check each site in order, including duplicates, broken rows and refusals', () => {
  const recorded = scan(CHECKER_URL + RECORDED_SET);
  assert.equal(recorded.length, 3);
  assert.deepEqual(recorded.map(site => site.record.shown.old), [4641, 60, 63]);
  for (const row of recorded) {
    assert.equal(row.record.word, 'SAME ANSWER');
    assert.equal(row.app, 'sample app');
    assert.deepEqual(row.problems, []);
  }
  for (const text of [RECORDED_SET, [changed, RECORDED, '', unknown, RECORDED].join('~')]) {
    const rows = text.split('~').map(value => readReceipt(web, value));
    const sites = scan(CHECKER_URL + text);
    assert.equal(parseSquare(CHECKER_URL + text).link, CHECKER_URL + text);
    assert.deepEqual(sites.map(site => site.problems), setProblems(rows));
    assert.deepEqual(sites.map(site => site.record.word), rows.map(row => row.record.word));
    assert.deepEqual(sites.map(site => site.record.shown), rows.map(row => row.record.shown));
  }
});

test('reject unrelated text, wrong links, invalid characters and excess receipts', () => {
  const long = 'A'.repeat(MAX_RECEIPT_LENGTH + 1);
  const cases = [
    '', 'hello', 'some words', '~~~', CHECKER_URL, 'mailto:someone@example.com', '#' + RECORDED,
    'https://example.com/r#', 'https://beforeitbreaks.vercel.app.example.com/r#',
    'https://beforeitbreaks.vercel.app@example.com/r#', CHECKER_URL.replace('https:', 'http:'),
    CHECKER_URL.replace('/r#', '/R#'), CHECKER_URL.replace('before', 'Before'),
    CHECKER_URL.replace('/r#', '/r?#'), CHECKER_URL.replace('/r#', '/r/#'),
  ];
  for (const start of cases) {
    assert.equal(scan(start.includes('://') && start !== CHECKER_URL ? start + RECORDED : start), null);
  }
  for (const fragment of [long, RECORDED + '~' + long, Array(6).fill(RECORDED).join('~'),
    RECORDED + '~~~~~', RECORDED + '\n', RECORDED + '%20', RECORDED + '#', '</script>']) {
    assert.equal(parseSquare(CHECKER_URL + fragment), null);
  }
  assert.equal(parseSquare('A'.repeat(MAX_RECEIPT_LENGTH)).receipts.length, 1);
});
