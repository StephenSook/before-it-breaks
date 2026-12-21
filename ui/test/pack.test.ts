import { describe, expect, it } from 'vitest';
import { catalogue } from '@bib/catalogue';
import { packCore, packQuiet, unpackEntries } from '../src/pack.ts';
import { PAGE_FIELDS, QUIET_FIELDS } from '../src/schedule.ts';

const core = { builtAt: catalogue.builtAt, entries: catalogue.entries as unknown as Record<string, unknown>[] };

describe('the catalogue as the page gets it', () => {
  const packed = packCore(core);
  const entries = unpackEntries(packed);

  it('holds every entry with the fields a screen shows, and nothing else of it', () => {
    expect(entries).toHaveLength(catalogue.entries.length);
    expect(entries.length).toBeGreaterThan(150);
    for (const [n, entry] of entries.entries()) {
      const whole = catalogue.entries[n]!;
      expect(Object.keys(entry).sort()).toEqual([...PAGE_FIELDS].filter((name) => name in whole).sort());
      expect(entry.replacements).toEqual(whole.replacements.map(({ method, path }) => ({ method, path })));
      expect([entry.id, entry.planFor, entry.status, entry.replacement]).toEqual([whole.id, whole.planFor, whole.status, whole.replacement]);
    }
    expect(Object.keys(packed).sort()).toEqual(['dates', 'entries']);
  });

  it('gives each entry its own dates back, in their order, with the minute we read them and not where they came from', () => {
    let dates = 0;
    for (const [n, entry] of entries.entries()) {
      const whole = catalogue.entries[n]!;
      expect(entry.dates).toEqual(whole.dates.map(({ words, url, date, readAt }) => ({ words, url, date, readAt: `${new Date(readAt).toISOString().slice(0, 16)}Z` })));
      dates += entry.dates.length;
    }
    // Many calls stop by the same notice. Each different date is sent once, and the entries point at it.
    expect(packed.dates.length).toBeLessThan(dates / 2);
    expect(packed.entries.every((entry) => (entry.dates as unknown[]).every((date) => Number.isInteger(date)))).toBe(true);
    expect(new Set(packed.dates.map((date) => JSON.stringify(date))).size).toBe(packed.dates.length);
  });

  it('is much smaller than the catalogue it was made from', () => {
    expect(JSON.stringify(packed).length).toBeLessThan(JSON.stringify(core).length / 4);
  });

  it('takes entries that were never packed as they are, the way a test hands them over', () => {
    const plain = unpackEntries({ entries: core.entries });
    expect(plain[0]).toBe(core.entries[0]);
    expect(plain).toHaveLength(core.entries.length);
  });

  it('refuses a moment that is no moment, so a broken catalogue stops the build', () => {
    const broken = { entries: [{ ...core.entries[0], dates: [{ words: 'w', url: 'u', date: '2027-01-30', readAt: 'soon' }] }] };
    expect(() => packCore(broken)).toThrow('no moment');
  });
});

describe('the notices that reach saved filters, as the page gets them', () => {
  it('hold their own words and not the sentence we made of them', () => {
    const packed = packQuiet(catalogue.quiet as unknown as Record<string, unknown>[]);
    expect(packed).toHaveLength(catalogue.quiet.length);
    for (const [n, notice] of packed.entries()) {
      expect(Object.keys(notice)).toEqual([...QUIET_FIELDS]);
      expect(notice.words).toBe(catalogue.quiet[n]!.words);
    }
    expect(Object.keys(catalogue.quiet[0]!)).toContain('say');
  });
});
