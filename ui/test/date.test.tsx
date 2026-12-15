import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, describe, expect, it } from 'vitest';
import { View } from '../src/App.tsx';
import type { State } from '../src/flow.ts';
import { nextRetirement } from '../src/schedule.ts';
import { STOP, schedule } from '../src/words.ts';
import { reach, type Reached } from './states.ts';

// The first line of the page before, on and after the day when the old calls stop.

const html = ({ flow, site }: Reached, change: Partial<State> = {}): string => renderToStaticMarkup(<View state={{ ...flow.state, ...change }} flow={flow} site={site} />);

describe('the first line follows the clock by itself', () => {
  const zone = process.env.TZ;
  afterEach(() => {
    if (zone === undefined) delete process.env.TZ;
    else process.env.TZ = zone;
  });

  const waits = '8 Jira calls stop working on 30 January 2027.';
  const past = '8 Jira calls are past their date.';
  // Local times, the way a person there reads the clock. The day starts in UTC, so in New York it starts the evening before.
  const rows: [string, string, string][] = [
    ['UTC', '2026-12-31T23:59:59', waits],
    ['UTC', '2027-01-01T00:00:00', waits],
    ['UTC', '2027-01-29T12:00:00', waits],
    ['UTC', '2027-01-29T23:59:59', waits],
    ['UTC', '2027-01-30T00:00:00', past],
    ['UTC', '2027-01-30T12:00:00', past],
    ['UTC', '2027-01-31T12:00:00', past],
    ['UTC', '2027-02-03T12:00:00', past],
    ['America/New_York', '2027-01-29T12:00:00', waits],
    ['America/New_York', '2027-01-29T18:59:59', waits],
    ['America/New_York', '2027-01-29T19:00:00', past],
    ['America/New_York', '2027-01-30T12:00:00', past],
    ['America/New_York', '2027-01-31T12:00:00', past],
    ['America/New_York', '2027-02-03T12:00:00', past],
    ['America/Los_Angeles', '2027-01-29T15:59:59', waits],
    ['America/Los_Angeles', '2027-01-29T16:00:00', past],
    ['America/Los_Angeles', '2027-01-29T16:00:01', past],
  ];

  it.each(rows)('in %s at %s it says: %s', async (place, local, line) => {
    process.env.TZ = place;
    // The clock of this test really is in that place, or the rows for New York would prove nothing.
    expect(new Date('2027-01-30T00:30:00Z').getDate()).toBe(place === 'UTC' ? 30 : 29);
    if (place === 'America/Los_Angeles') expect(new Date(local).getTimezoneOffset()).toBe(480);
    const markup = html(await reach('film', 'open', { now: new Date(local).toISOString() }));
    expect(markup).toContain(line);
    expect(markup).not.toContain(line === past ? waits : past);
  });

  it.each(['2027-01-20T12:00:00Z', '2027-01-30T12:00:00Z', '2027-02-03T12:00:00Z'])('after a live 410 it says that this site has switched calls off (%s)', async (now) => {
    const seen = await reach('film', 'open', { now });
    expect(html(seen, { gone: true })).toContain(STOP.gone);
    expect(html(seen, { gone: true })).not.toMatch(/stop working|past their date/);
    expect(html(seen)).not.toContain(STOP.gone);
  });

  it('a call that was switched off early gets no date that has not come', async () => {
    const early = await reach('film', 'find', { now: '2027-01-20T12:00:00Z' });
    expect(html(early, { gone: true })).toContain('1 of 3 Jira calls is being retired.');
    expect(html(early)).toContain('1 of 3 Jira calls stops working on 30 January 2027.');
    expect(html(await reach('film', 'find', { now: '2027-02-03T12:00:00Z' }), { gone: true })).toContain('1 of 3 Jira calls is past its date, 30 January 2027.');
  });

  it('crosses a 1 January deadline while Los Angeles is still on 31 December', async () => {
    process.env.TZ = 'America/Los_Angeles';
    const { site } = await reach('film', 'open');
    const entries = site.entries.filter(entry => entry.planFor === '2027-01-30').map(entry => ({ ...entry, planFor: '2027-01-01' }));
    const at = (local: string) => schedule(nextRetirement(entries, Date.parse(local)));
    expect(at('2026-12-31T15:59:59')).toBe('8 Jira calls stop working on 1 January 2027.');
    expect(at('2026-12-31T16:00:00')).toBe(past);
  });

  it('is worked out again each time, from the catalogue that came with the page', async () => {
    const { site } = await reach('film', 'open');
    const at = (iso: string) => schedule(nextRetirement(site.entries, Date.parse(iso)));
    expect([at('2027-01-29T23:59:59Z'), at('2027-01-30T00:00:00Z')]).toEqual([waits, past]);
  });
});
