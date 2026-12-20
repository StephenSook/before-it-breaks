import { readFileSync } from 'node:fs';
import { CHECKER_URL } from '@bib/contracts';
import { expect, it, vi } from 'vitest';
import { parse } from 'yaml';
import { samples } from '../../web/tests/samples.ts';
import { makeResolver, makeWordCheck } from '../src/deliver/receipt-card.ts';

const wasm = readFileSync(new URL('../assets/bib.wasm', import.meta.url));
const { signed, cases, keys } = samples();
const resolve = makeResolver(wasm, keys);
const madeAt = Date.UTC(2026, 11, 14);
const original = signed({ madeAt });
const base = CHECKER_URL.slice(0, -1);
const changed = original.slice(0, 100) + (original[100] === 'A' ? 'B' : 'A') + original.slice(101);
const request = (urls: string[]) => ({ type: 'resolve', payload: { urls } });

it('names the pull request and checked commit only when the signature matches', () => {
  const pullRequest = { url: 'https://github.com/acme/board/pull/17', headSha: 'abcdef12'.repeat(5) };
  const token = signed({ madeAt, pullRequest, app: '\u{1f600}'.repeat(24) });
  expect(token.length).toBeGreaterThan(534);
  const bytes = Buffer.from(token, 'base64url');
  bytes[bytes.length - 65] = bytes[bytes.length - 65]! ^ 1;
  const [good, bad] = resolve(request([CHECKER_URL + token, CHECKER_URL + bytes.toString('base64url')])).entities;
  expect(good?.entity?.displayName).toBe('SAME ANSWER, PR #17 at abcdef12');
  expect(good?.entity?.description).toContain('Pull request #17 at abcdef12');
  expect(bad?.entity?.displayName).toBe('CHANGED AFTER SIGNING');
  expect(bad?.entity?.description).not.toContain('Pull request');
});

it('checks six links in order, putting only the result and counts in the title', () => {
  const forgedName = signed({ madeAt, app: '\u202eNOT\u200b PROVEN\u2028' });
  const urls = [original, changed, signed({ keyName: 'test-2' }), 'garbage', forgedName].map(s => CHECKER_URL + s);
  urls.push(base);
  const log = vi.spyOn(console, 'log').mockImplementation(() => {});
  try {
    const cards = resolve(request(urls)).entities;
    expect(cards.map(c => c.identifier.url)).toEqual(urls);
    const titles = cards.map(c => c.entity?.displayName);
    expect(titles).toEqual([
      'SAME ANSWER: 4,641 = 4,641', 'CHANGED AFTER SIGNING', 'NOT SIGNED BY US',
      'NOT PROVEN', 'SAME ANSWER: 4,641 = 4,641', 'Open the receipt to check it',
    ]);
    for (const [i, card] of cards.entries()) {
      expect(card.meta).toEqual({ access: 'granted', visibility: 'public' });
      expect(card.entity).toMatchObject({ url: urls[i], 'atlassian:remote-link': { type: 'test' } });
      expect(card.entity!.description).not.toMatch(/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/u);
      expect(card.entity!.displayName.length).toBeLessThan(50);
    }
    expect(cards[0]!.entity!.description).toBe('Checked 14 Dec 2026. App name: "Backlog Brief".');
    expect(cards[4]!.entity!.description).toBe('Checked 14 Dec 2026.');
    expect(cards[3]!.entity!.description).toMatch(/broken/);
    expect(new Set(cards.map(c => c.entity!.id)).size).toBe(6);
    expect(JSON.stringify(log.mock.calls)).not.toContain(original.slice(0, 20));
  } finally {
    log.mockRestore();
  }
});

it('uses every Rust word, preserves limits and never cuts a number in half', () => {
  const urls = cases.map(([, text]) => CHECKER_URL + text);
  const cards = resolve(request(urls)).entities;
  for (const [i, [, , word]] of cases.entries()) expect(cards[i]!.entity!.displayName.startsWith(word)).toBe(true);
  const caution = cards[cases.findIndex(([name]) => name === 'cautions')]!.entity!;
  expect(caution.description).toMatch(/Asked as the app: NOT PROVEN/);
  expect(caution.description).toMatch(/call only/i);
  expect(caution.description).toMatch(/approximate/);
  const count = 12_345_678;
  const huge = signed({ madeAt, result: 'DIFFERENT', reason: 'different-twice', new: 'cc'.repeat(12),
    shown: { old: count, new: count, counted: count } });
  const card = resolve(request([CHECKER_URL + huge])).entities[0]!.entity!;
  expect(card.displayName.length).toBeLessThan(50);
  expect(card.description).toContain('12,345,678 before, 12,345,678 after.');
});

it('uses the receipt mark on the Jira panel', () => {
  const icon = readFileSync(new URL('../icons/icon.svg', import.meta.url), 'utf8');
  const receipt = readFileSync(new URL('../../web/receipt.html', import.meta.url), 'utf8');
  const mark = /<svg class="stamp"[^>]*>\s*<path d="([^"]+)"/.exec(receipt)?.[1];
  expect(mark).toBeTruthy();
  expect(icon).toContain('d="' + mark + '"');
});

it('names the icon resource on the Jira global page', () => {
  const { modules } = parse(readFileSync(new URL('../manifest.yml', import.meta.url), 'utf8'));
  expect(modules['jira:globalPage'][0].icon).toBe('resource:icons;icon.svg');
});

it('matches only the public receipt route, including a missing fragment', () => {
  const { modules } = parse(readFileSync(new URL('../manifest.yml', import.meta.url), 'utf8'));
  const [module] = modules['graph:smartLink'];
  expect(module).toMatchObject({ key: 'receipt-card', domains: [new URL(base).hostname], icon: new URL('/icon.svg', base).href });
  const pattern = new RegExp(module.patterns[0]);
  const url = CHECKER_URL + original;
  for (const own of [url, base, CHECKER_URL]) expect(pattern.test(own)).toBe(true);
  const others = [url.replace('https:', 'http:'), url.replace('.app/', '.app.invalid/'), base + 'ogus', base + '?url=' + url];
  for (const other of others) expect(pattern.test(other)).toBe(false);
  expect(resolve(request(others)).entities.every(c => !c.entity && c.meta.access === 'not_found')).toBe(true);
  expect(resolve({ type: 'wrong', payload: { urls: [url] } }).entities).toEqual([]);
});

it('gives the list only the result word of a receipt that our key signed', () => {
  const word = makeWordCheck(wasm, keys);
  // A receipt that fails its own checks (edited, another key, a conflict) gives no word, so it shows no row.
  const expected: Record<string, string | undefined> = {
    good: 'SAME ANSWER', edited: undefined, other: undefined, old: 'SAME ANSWER', conflict: undefined,
    different: 'DIFFERENT ANSWER', partial: 'NOT PROVEN', cautions: 'SAME ANSWER', call: 'SAME ANSWER',
  };
  expect(Object.fromEntries(cases.map(([name, receipt]) => [name, word(CHECKER_URL + receipt)]))).toEqual(expected);
  expect(word(CHECKER_URL + original)).toBe('SAME ANSWER');
  expect(word(CHECKER_URL + changed)).toBeUndefined();
  for (const other of [CHECKER_URL, CHECKER_URL + 'garbage', 'https://example.com/r#' + original, base]) {
    expect(word(other)).toBeUndefined();
  }
});
