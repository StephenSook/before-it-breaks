import { describe, expect, it } from 'vitest';
import type { RunRecord } from '@bib/contracts';
import { oldCallIn, sayOldCall, timeOf } from '../src/proof/retired.ts';

// What we may say about a retiring call, and when. The answers decide. The date never does.

const AT = '2027-01-30T15:04:05.000Z';
const read = (which: RunRecord['which'], more: Partial<RunRecord> = {}) =>
  ({ which, state: 'ok', usedOld: which.startsWith('old'), usedNew: !which.startsWith('old'), failures: [], items: 50, startedAt: AT, ...more }) as RunRecord;
const failed = (which: RunRecord['which'], ...statuses: number[]) =>
  read(which, { state: 'error', items: 0, failures: statuses.map((status) => ({ role: which.startsWith('old') ? 'old-call' : 'new-call', path: '/x', status, kind: 'status' })) });
const says = (...reads: RunRecord[]) => oldCallIn(reads, 'retiring').says;

describe('what the answers say about the old call', () => {
  it('a 410 says that this site has switched it off, also when another old read went through', () => {
    expect(oldCallIn([failed('old', 410), read('new')], 'retiring')).toEqual({ says: 'switched-off', at: AT });
    expect(says(read('old'), read('new'), failed('old2', 410))).toBe('switched-off');
    // The code can hide it. The record of the read does not.
    expect(says({ ...failed('old', 410), state: 'ok' }, read('new'))).toBe('switched-off');
  });

  it('a good answer says that it still answers', () => {
    expect(says(read('old'), read('new'))).toBe('answers');
    expect(says(failed('old', 404), read('new'), read('old2'))).toBe('answers');
  });

  it.each([404, 401])('%i says that it no longer answers, when the new call gives this person the same list', (status) => {
    expect(says(failed('old', status), read('new'), failed('old2', status), failed('old3', status))).toBe('no-longer-answers');
  });

  it.each([
    ['this person can not open the board: the new call says 404 too', [failed('old', 404), failed('new', 404)]],
    ['the new call gives an empty list, as it may for a board that stays closed', [failed('old', 404), read('new', { items: 0 })]],
    ['the new call was never read', [failed('old', 404)]],
    ['no permission', [failed('old', 403), read('new')]],
    ['the app lacks a permission', [failed('old', 0), read('new')]],
    ['Jira broke', [failed('old', 500), read('new')]],
    ['Jira said slow down', [failed('old', 429), read('new')]],
    ['one of the old reads failed in another way', [failed('old', 404), read('new'), failed('old2', 500)]],
    ['the read timed out', [read('old', { state: 'cut', usedOld: false, items: 0 }), read('new')]],
    ['nothing was read', []],
  ])('says nothing about it when %s', (_, reads) => {
    expect(says(...reads)).toBe('unknown');
    expect(sayOldCall(oldCallIn(reads, 'retiring'))).toBeNull();
  });

  it('a retirement that Atlassian has withdrawn is never called gone without a 410', () => {
    const reads = [failed('old', 404), read('new')];
    expect([oldCallIn(reads, 'withdrawn').says, oldCallIn(reads, 'retiring').says]).toEqual(['unknown', 'no-longer-answers']);
    expect(oldCallIn([failed('old', 410), read('new')], 'withdrawn').says).toBe('switched-off');
  });

  it('only a 410 names Atlassian, with the time and the day in UTC', () => {
    expect(sayOldCall({ says: 'switched-off', at: AT })).toBe('This site answered 410 at 15:04 UTC on 30 January 2027. Atlassian has switched this call off here.');
    expect(sayOldCall({ says: 'no-longer-answers', at: AT })).toBe('This old call no longer answers.');
    expect(sayOldCall({ says: 'answers' })).toBeNull();
    expect(timeOf('2027-01-29T19:30:00-05:00')).toBe('00:30 UTC on 30 January 2027');
  });
});
