import { execFileSync } from 'node:child_process';
import { beforeAll, expect, test } from 'vitest';
import { samples } from './samples.ts';
import type { Check } from '../../packages/contracts/src/index.ts';

let data: ReturnType<typeof samples>;
beforeAll(() => {
  execFileSync(process.execPath, ['scripts/build-app.mjs', '--only', 'engine'], { stdio: 'inherit' });
  data = samples();
}, 240_000);

test('signs the exact exported body with a host key', () => {
  const { call, cases, original } = data;
  const short = cases[0][1];
  expect(Buffer.from(short, 'base64url')).toHaveLength(400);
  expect(call('short_decode', short)).toEqual(original);
  expect(call('build_body', original)).toEqual([...Buffer.from(short, 'base64url').subarray(0, -64)]);
});

test('checks good, edited, unknown, dated and conflicting receipts', () => {
  const { call, cases, keys, now } = data;
  for (const [label, receipt, word] of cases) {
    const result = call<Check & { message?: string }>('check', { receipt, keys, now });
    expect(result.word, label).toBe(word);
    if (label === 'conflict') expect(result.message).toBe('this receipt does not add up');
    if (label === 'old') expect(result.madeAt).toBe(Date.UTC(2024, 1, 29));
  }
});

test('refuses alternative base64 spellings and malformed inputs', () => {
  const { call, cases, original, keys, now } = data;
  const good = cases[0][1];
  expect(call<Check>('check', { receipt: good, keys, now }).word).toBe('SAME ANSWER');
  const alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_';
  const alias = good.slice(0, -1) + alphabet[alphabet.indexOf(good.at(-1)!) + 1];
  expect(Buffer.from(alias, 'base64url')).toEqual(Buffer.from(good, 'base64url'));
  for (const receipt of [alias, good + '=', good + '==', good + '\n', good.slice(0, -1), 'a'.repeat(535), '']) {
    expect(call('short_decode', receipt)).toHaveProperty('error');
    expect(call('check', { receipt, keys, now })).toMatchObject({ word: 'NOT PROVEN', message: expect.stringContaining('broken') });
  }
  for (const change of [{ v: 2 }, { reason: '?' }, { result: '?' }, { cautions: ['?'] }, { title: 'private title' }]) {
    expect(call('sign_text', { ...original, ...change })).toHaveProperty('error');
  }
});
