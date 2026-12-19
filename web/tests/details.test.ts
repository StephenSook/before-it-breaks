import { expect, test } from 'vitest';
import { unsignedCaption } from '../recorded.ts';
import { detailLines, noticeDay } from '../verify.ts';

test('the unsigned page compares the recorded rows with the checked total only when it falls short', () => {
  expect(unsignedCaption(2345)).toBe('Your app would show 50 of 2,345. Not in the receipt');
  expect(unsignedCaption(12)).toBe('Not in the receipt');
  expect(unsignedCaption(null)).toBe('Not in the receipt');
});

test('a date Atlassian gives as a month stays a month', () => {
  expect(noticeDay('2027-07')).toBe('July 2027');
  expect(noticeDay('2026-10')).toBe('October 2026');
  expect(noticeDay('2027-01-30')).toBe('30 January 2027');
});

const hash = (start: number[]) => String.fromCharCode(...start) + '\0'.repeat(32 - start.length);
const fields = {
  app: 'sample app',
  keyName: 'bib1',
  callEnds: Date.UTC(2027, 0, 30),
  source: hash([0x88, 0x15, 0xa7, 0x5f, 0x20, 0xb4]),
  patch: hash([0x82, 0x1b, 0x8c, 0x7e, 0x69, 0x06]),
  site: hash([]),
};
const at = Date.UTC(2026, 11, 16, 3, 1, 59, 724);

test('the details say that the app made the check, and when', () => {
  expect(detailLines(fields, at, 'code')).toEqual([
    'The app checked it 16 December 2026 03:01:59.724 UTC',
    'Call ends 30 January 2027',
    'Code fingerprint 8815a75f20b4',
    'Patch fingerprint 821b8c7e6906',
    'Signing key bib1',
  ]);
});

test('a check of the calls alone shows no code or patch fingerprint', () => {
  const lines = detailLines(fields, at, 'call');
  expect(lines.some(line => line.includes('fingerprint'))).toBe(false);
  expect(lines).toContain('Signing key bib1');
});
