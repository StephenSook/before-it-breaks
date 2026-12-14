import { catalogue } from '@bib/catalogue';
import { describe, expect, it } from 'vitest';
import { daysLeft, hasPassed, nextRetirement } from '../src/schedule.ts';

describe('the date a call stops', () => {
  const january = Date.parse('2027-01-30T00:00:00Z');

  it('passes at the first moment of the day in UTC, wherever the person is', () => {
    expect(hasPassed('2027-01-30', january - 1000)).toBe(false);
    expect(hasPassed('2027-01-30', january)).toBe(true);
    expect(hasPassed('2027-01-30', january + 1000)).toBe(true);
    // 4 PM on 29 January in California is that same moment.
    expect(hasPassed('2027-01-30', Date.parse('2027-01-29T16:00:00-08:00'))).toBe(true);
    expect(hasPassed('2027-01-30', Date.parse('2027-01-29T18:59:59-05:00'))).toBe(false);
    expect(hasPassed(null, january)).toBe(false);
  });

  it('never counts the days left below zero', () => {
    expect(daysLeft('2027-01-30', Date.parse('2027-01-29T00:00:00Z'))).toBe(1);
    expect(daysLeft('2027-01-30', january - 1000)).toBe(1);
    expect(daysLeft('2027-01-30', january)).toBe(0);
    expect(daysLeft('2027-01-30', Date.parse('2027-02-03T00:00:00Z'))).toBe(0);
  });

  it('comes from the catalogue: the eight board calls of 30 January 2027', () => {
    expect(nextRetirement(catalogue.entries, Date.parse('2026-12-14T00:00:00Z'))).toEqual({ count: 8, date: '2027-01-30', passed: false });
    expect(nextRetirement(catalogue.entries, january)).toEqual({ count: 8, date: '2027-01-30', passed: true });
    expect(nextRetirement([], january)).toBeNull();
  });
});
