import { describe, expect, it } from 'vitest';
import * as words from '../src/words.ts';
import { DETAILS, NEVER, WHY, clock, countWords, counted, day, found, schedule } from '../src/words.ts';

/** Every sentence under this value. A sentence that takes a number is made with one. */
function everyLine(value: unknown): string[] {
  if (typeof value === 'string') return [value];
  if (value === words.REPOSITORIES.date) return [words.REPOSITORIES.date('2025-05-01', true), words.REPOSITORIES.date('2027-01-30', false)];
  if (value === words.REPOSITORIES.limit) return [words.REPOSITORIES.limit(), words.REPOSITORIES.limit('2026-12-14T15:00:15.000Z')];
  if (typeof value === 'function') return everyLine((value as (...args: number[]) => unknown)(2, 3, 4));
  if (value instanceof RegExp || typeof value !== 'object' || value === null) return [];
  return Object.values(value).flatMap(everyLine);
}

/** Long dashes and curly quotes, named by their numbers so that none is written in this file. */
const LONG_DASH_OR_CURLY_QUOTE = new RegExp(`[${String.fromCharCode(0x2012)}-${String.fromCharCode(0x2015)}${String.fromCharCode(0x2018)}-${String.fromCharCode(0x201f)}]`);

describe('the words', () => {
  // The tables of sentences, then the sentences that are built from facts.
  const tables = Object.values(words).filter((value) => typeof value !== 'function');
  const built = [
    schedule({ count: 8, date: '2027-01-30', passed: false }),
    schedule({ count: 8, date: '2027-01-30', passed: true }),
    found(1, 3, '2027-01-30', false),
    found(2, 3, '2027-01-30', true),
    found(2, 3, null, false),
    counted(12, 3, 2),
    words.couldNotRead(2),
    words.tooManyPoints(12_400, 10_000),
    words.callOnly({ result: 'SAME' }),
    words.callOnly({ result: 'NOT PROVEN' }),
    words.callOnly({ result: 'DIFFERENT' }),
    words.before({ result: 'SAME', madeAt: 0 }),
    words.stopsOn('2027-01-30', false),
    words.stopsOn('2027-01-30', true),
    ...words.board('a board', 60, 70),
  ];
  const lines = [...everyLine(tables), ...built];

  it('are plain: no long dash, no curly quote, no promise we cannot keep', () => {
    expect(lines.length).toBeGreaterThan(100);
    expect(String.fromCharCode(0x2014)).toMatch(LONG_DASH_OR_CURLY_QUOTE);
    for (const line of lines) {
      expect(line).not.toMatch(LONG_DASH_OR_CURLY_QUOTE);
      expect(line).not.toMatch(NEVER);
      expect(line).not.toMatch(/\bdeleted after\b/i);
      // Forge can keep a value that has run out for up to 48 hours more, so no line may promise a day.
      expect(line).not.toMatch(/\b24 hours\b/i);
    }
  });

  it('say how long our copy of a folder can stay, with the two days that Forge may add', () => {
    expect(words.OPEN.folderSays).toBe('The files go to our app inside Atlassian. Our copy is gone within 3 days.');
  });

  it('names the box only when the function read Jira live', () => {
    expect(words.runDetails('code', 'live', true)).toBe('Your function ran in a read-only box inside Forge. It read Jira as you.');
    expect(words.runDetails('call', 'live', true)).toBe(words.PICK.asYou);
    expect(words.runDetails('code', 'live', false)).toBe(words.PICK.asYou);
    expect(words.runDetails('code', 'simulated', true)).toBe(words.PICK.asYou);
    expect(words.runDetails('code', 'recorded', true)).toBe(words.PICK.asYou);
  });

  it('keep every sentence short', () => {
    const long = lines.filter((line) => line.split(/[.?!] /).some((sentence) => countWords(sentence) > 16));
    expect(long).toEqual([]);
  });

  it('say work item and space, the way Jira does now', () => {
    for (const line of lines) expect(line).not.toMatch(/\b(issue|issues|ticket|tickets|project)\b/i);
  });

  it('keep the word approximate wherever the count call is named', () => {
    expect(words.PICK.fast).toContain('approximate');
    expect(words.DETAILS.approximate).toBe('Jira calls this count approximate.');
    expect(words.CHANGE.approximate).toContain('approximate');
  });

  it('points to the change when each page starts another walk', () => {
    const line = words.why('need-not-tested', [], ['two-pages', 'walk-request-count']);
    expect(line.say).toContain('requests');
    expect(line.next).toBe('change');
    expect(words.why('need-not-tested', [], ['two-pages'])).toEqual(WHY['need-not-tested']);
  });

  it('give every reason for NOT PROVEN its own line of at most 12 words and one next step', () => {
    expect(Object.keys(WHY)).toHaveLength(15);
    for (const [reason, { say, next }] of Object.entries(WHY)) {
      expect(countWords(say), reason).toBeLessThanOrEqual(12);
      expect(words.NEXT[next], reason).toBeTruthy();
    }
  });

  it('count words the way the screen rule does: a number alone is not a word', () => {
    expect(countWords('Counted one by one: 4,641.')).toBe(4);
    expect(countWords('  ')).toBe(0);
    expect(countWords('We hid one item from the repaired code. 4,640. Caught.')).toBe(9);
  });
});

describe('dates and times', () => {
  it('are written as a day, and a time is written in UTC', () => {
    expect(day('2027-01-30')).toBe('30 January 2027');
    expect(day('2026-12-13T22:25:05+00:00')).toBe('13 December 2026');
    expect(clock('2026-12-14T15:00:09.000Z')).toBe('15:00 UTC');
    expect(words.PROVE.checked(clock('2026-12-14T15:00:09.000Z'))).toBe('Checked 15:00 UTC');
  });

  it('never promise a date that has passed', () => {
    expect(schedule({ count: 8, date: '2027-01-30', passed: false })).toBe('8 Jira calls stop working on 30 January 2027.');
    expect(schedule({ count: 8, date: '2027-01-30', passed: true })).toBe('8 Jira calls are past their date.');
    expect(schedule({ count: 1, date: '2027-01-30', passed: true })).toBe('1 Jira call is past its date.');
    expect(schedule(null)).toBe('');
  });
});

describe('the scan result', () => {
  it.each([
    [1, 3, '1 of 3 Jira calls stops working on 30 January 2027.'],
    [2, 2, '2 of 2 Jira calls stop working on 30 January 2027.'],
    [12, 14, '12 of 14 Jira calls stop working on 30 January 2027.'],
    [1, 1, '1 of 1 Jira call stops working on 30 January 2027.'],
  ])('%i of %i reads right', (stops, all, line) => {
    expect(found(stops, all, '2027-01-30', false)).toBe(line);
  });

  it('gives no date when the calls do not share one', () => {
    expect(found(12, 14, null, false)).toBe('12 of 14 Jira calls are being retired.');
  });

  it('counts every file: read, skipped, and calls we could not read', () => {
    expect(counted(1, 0, 0)).toBe('1 file read.');
    expect(counted(12, 3, 0)).toBe('12 files read, 3 skipped.');
    expect(counted(1200, 3, 2)).toBe('1,200 files read, 3 skipped, 2 calls we could not read.');
    expect(counted(0, 2, 1)).toBe('0 files read, 2 skipped, 1 call we could not read.');
  });
});

describe('one read in Details', () => {
  it('counts one request and one item as one, and more as many', () => {
    expect(DETAILS.read('ok', 1, 1, 900, 1)).toBe('ok, 1 request, 1 item, 900 ms, 1');
    expect(DETAILS.read('ok', 2, 50, 900, 4641)).toBe('ok, 2 requests, 50 items, 900 ms, 4,641');
    expect(DETAILS.read('cut', 0, 0, 15000, null)).toBe('cut, 0 requests, 0 items, 15000 ms');
  });
});
