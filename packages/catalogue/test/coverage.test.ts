import { expect, it } from 'vitest';
import core from '../data/core.json' with { type: 'json' };
import { catalogue, lookup, headerDates } from '../src/index.ts';

it('checks each public call and counts the evidence that survived the import', () => {
  const calls = catalogue.entries;
  const totals = { calls: calls.length, dated: 0, quoted: 0, notesOnly: 0, replacement: 0, planned: 0 };
  for (const call of calls) {
    const sources = [...call.dates, ...call.undated];
    expect(sources.length, call.id).toBeGreaterThan(0);
    for (const source of sources) {
      expect(new URL(source.url).origin).toBe('https://developer.atlassian.com');
      expect(Number.isFinite(Date.parse(source.readAt))).toBe(true);
    }
    const quoted = sources.some(s => s.source !== 'header' && s.words);
    expect(call.missing.includes('Words unavailable.'), call.id).toBe(!quoted);
    expect(call.missing.includes('Date unknown.')).toBe(!call.dates.length);
    expect(call.missing.includes('No known replacement.')).toBe(!call.replacement);
    expect(call.replacements.length > 0).toBe(!!call.replacement);
    if (call.dates.length) totals.dated++;
    if (quoted) totals.quoted++;
    if (call.notesOnly) totals.notesOnly++;
    if (call.replacement) totals.replacement++;
    if (call.planFor) {
      totals.planned++;
      expect(call.dates.some(d => d.source !== 'changelog' && d.date === call.planFor)).toBe(true);
      expect(call.planFor).toMatch(/^\d{4}-\d\d-\d\d$/);
    }
  }
  const words = totals.quoted + totals.notesOnly;
  console.info('Public catalogue', { ...totals, words });
  expect(core.coverage).toEqual({ calls: totals.calls, dated: totals.dated, words, replacement: totals.replacement });
  expect(totals.quoted).toBeGreaterThan(0);
  expect(totals.dated).toBeLessThan(totals.calls);
  expect(totals.replacement).toBeGreaterThan(totals.planned);
});

it('keeps alternative replacements, missing evidence and month precision', () => {
  expect(lookup('GET', '/rest/api/3/issue/createmeta')?.replacements.length).toBeGreaterThan(1);
  expect(lookup('GET', '/rest/agile/1.0/epic/search')?.missing)
    .toEqual(['Date unknown.', 'Words unavailable.', 'No known replacement.']);
  expect(lookup('GET', '/rest/api/3/field/customfield_11/context/defaultValue')?.planFor).toBeNull();
  expect(lookup('GET', '/repositories/team/sample/issues')?.dates[0]?.date).toBe('2026-08');
  expect(lookup('POST', '/rest/agile/1.0/sprint/31/issue')).toBeNull();
  expect(lookup('GET', '/rest/agile/1.0/sprint/31/issue')?.parameters)
    .toEqual({ lost: ['startAt'], added: ['nextPageToken', 'reconcileIssues'] });
  for (const e of catalogue.entries.filter(e => e.family === 'board-issues')) {
    expect(e.replacements[0]?.inSpec).toBe(true);
    expect(e.parameters?.lost).toContain('startAt');
  }
});

it('keeps the deprecation start apart from the day the call stops', () => {
  const sunset = 'Sat, 30 Jan 2027 00:00:00 GMT';
  expect(headerDates({ Sunset: sunset, Deprecation: '@1777593600' }))
    .toEqual({ sunset: '2027-01-30', deprecation: '2026-05-01' });
  expect(headerDates({ warning: '299 - "Deprecated API, will be removed on Mon, 31 Mar 2025 00:00:00 GMT"' }).sunset)
    .toBe('2025-03-31');
  expect(headerDates({ Deprecation: 'Tue, 1 Aug 2023 00:00:00 GMT' }).sunset).toBeNull();
  expect(headerDates({})).toEqual({ sunset: null, deprecation: null });
  expect(headerDates({ Sunset: '30 Feb 2027 00:00:00 GMT' }).sunset).toBeNull();
});
