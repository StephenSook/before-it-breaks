import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { View } from '../src/App.tsx';
import { icsOf, stopDayFile } from '../src/calendar.ts';
import { readyBy } from '../src/flow.ts';
import { EARLY, addToCalendar, countWords } from '../src/words.ts';
import { reach, type Reached } from './states.ts';

const html = ({ flow, site }: Reached): string => renderToStaticMarkup(<View state={flow.state} flow={flow} site={site} />);
const early = (run: Reached): ReturnType<typeof readyBy> => readyBy(run.flow.state, run.site.entries, run.site.now());

describe('how early a repair is ready', () => {
  it('is counted in whole days from today to the day the call stops, and never typed', async () => {
    // The clock of these tests stands at 14 December 2026, 15:00 UTC. The call stops on 30 January 2027.
    expect(early(await reach('film', 'verdict'))).toEqual({ day: '2027-01-30', days: 47 });
    expect(early(await reach('film', 'verdict', { now: '2026-12-15T18:00:00Z' }))).toEqual({ day: '2027-01-30', days: 46 });
    expect(early(await reach('film', 'verdict', { now: '2027-01-29T00:00:00Z' }))).toEqual({ day: '2027-01-30', days: 1 });
    // The last hours before the day still round up to one day. On the day itself nothing is early any more.
    expect(early(await reach('film', 'verdict', { now: '2027-01-29T23:59:00Z' }))).toEqual({ day: '2027-01-30', days: 1 });
    expect(early(await reach('film', 'verdict', { now: '2027-01-30T00:00:00Z' }))).toBeNull();
    expect(early(await reach('film', 'verdict', { now: '2027-02-03T00:00:00Z' }))).toBeNull();
  });

  it('takes the earlier day when Jira itself sent another one than the catalogue holds', async () => {
    const run = await reach('film', 'verdict');
    const proof = run.flow.state.proof!;
    const sooner = { ...run.flow.state, proof: { ...proof, sunset: '2027-01-20' } };
    expect(readyBy(sooner, run.site.entries, run.site.now())).toEqual({ day: '2027-01-20', days: 37 });
    const later = { ...run.flow.state, proof: { ...proof, sunset: '2027-03-01' } };
    expect(readyBy(later, run.site.entries, run.site.now())).toEqual({ day: '2027-01-30', days: 47 });
    const none = { ...run.flow.state, proof: { ...proof, sunset: null } };
    expect(readyBy(none, run.site.entries, run.site.now())).toEqual({ day: '2027-01-30', days: 47 });
  });

  it('dates the current repair even when another call awaits its own check', async () => {
    expect(early(await reach('two-calls', 'verdict'))).toEqual({ day: '2027-01-30', days: 47 });
  });

  it('is said only for a plain SAME ANSWER of a live check with no practice board', async () => {
    for (const play of ['asks-as-app', 'call-only', 'different', 'data-moved', 'old-call-gone', 'not-pinned'] as const) expect(early(await reach(play, 'verdict')), play).toBeNull();
    expect(early(await reach('one-page', 'practice'))).toBeNull();
    const played = await reach('film', 'verdict');
    await played.flow.playSwitchOff();
    expect(early(played)).toBeNull();
    const broken = await reach('film', 'verdict', { sample: true });
    expect(early(broken)).toEqual({ day: '2027-01-30', days: 47 });
    await broken.flow.plant('lost-row');
    expect(early(broken)).toBeNull();
    // A site that has switched a call off promises no date any more.
    const gone = await reach('film', 'verdict');
    expect(readyBy({ ...gone.flow.state, gone: true }, gone.site.entries, gone.site.now())).toBeNull();
  });
});

describe('the words for it', () => {
  it('say the days as a number and the day without its year', () => {
    expect(EARLY.ready(46)).toBe('Ready 46 days early');
    expect(EARLY.ready(1)).toBe('Ready 1 day early');
    expect(addToCalendar('2027-01-30')).toBe('Add 30 January to my calendar');
    expect(addToCalendar('2027-12-01')).toBe('Add 1 December to my calendar');
    expect(countWords(EARLY.ready(46))).toBe(3);
  });
});

describe('the calendar file', () => {
  const file = icsOf({ day: '2027-01-30', summary: 'Jira stops GET /rest/agile/1.0/board/{boardId}/backlog', notes: 'your-app, src/backlog.ts:21\nChecked: same answer; ready, 46 days early.', uid: 'proof-1', stamp: Date.parse('2026-12-15T18:30:05Z') });
  const lines = file.split('\r\n');

  it('is one whole-day event on the day the call stops, in the form calendars read', () => {
    expect(file.endsWith('\r\n')).toBe(true);
    expect(file.replaceAll('\r\n', '')).not.toMatch(/[\r\n]/);
    expect(lines.slice(0, 4)).toEqual(['BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//Before It Breaks//EN', 'BEGIN:VEVENT']);
    expect(lines).toContain('UID:proof-1@beforeitbreaks');
    expect(lines).toContain('DTSTAMP:20261215T183005Z');
    expect(lines).toContain('DTSTART;VALUE=DATE:20270130');
    // The end of a whole-day event is the day after it.
    expect(lines).toContain('DTEND;VALUE=DATE:20270131');
    expect(lines.slice(-3)).toEqual(['END:VEVENT', 'END:VCALENDAR', '']);
  });

  it('keeps commas, semicolons and line ends inside one value, and folds a long line', () => {
    for (const line of lines) expect(new TextEncoder().encode(line).length, line).toBeLessThanOrEqual(75);
    // The notes are longer than one line may be, so they go on in a line that starts with a space.
    expect(lines.filter((line) => line.startsWith(' '))).toHaveLength(1);
    // Unfolded, each value is whole again.
    const whole = file.replaceAll('\r\n ', '');
    expect(whole).toContain('DESCRIPTION:your-app\\, src/backlog.ts:21\\nChecked: same answer\\; ready\\, 46 days early.\r\n');
    expect(whole).toContain('SUMMARY:Jira stops GET /rest/agile/1.0/board/{boardId}/backlog\r\n');
    expect(icsOf({ day: '2027-01-30', summary: 'a\\b', notes: '', uid: 'u', stamp: 0 })).toContain('SUMMARY:a\\\\b\r\n');
  });

  it('ends a month and a year on the right day, and never splits a letter of more than one byte', () => {
    expect(icsOf({ day: '2026-12-31', summary: 's', notes: '', uid: 'u', stamp: 0 })).toContain('DTEND;VALUE=DATE:20270101');
    expect(icsOf({ day: '2028-02-28', summary: 's', notes: '', uid: 'u', stamp: 0 })).toContain('DTEND;VALUE=DATE:20280229');
    const wide = icsOf({ day: '2027-01-30', summary: 'żółć 開発 '.repeat(12), notes: '', uid: 'u', stamp: 0 });
    for (const line of wide.split('\r\n')) expect(new TextEncoder().encode(line).length).toBeLessThanOrEqual(75);
    expect(wide.replaceAll('\r\n ', '')).toContain(`SUMMARY:${'żółć 開発 '.repeat(12)}\r\n`);
    expect(new TextDecoder('utf-8', { fatal: true }).decode(new TextEncoder().encode(wide))).toBe(wide);
  });
});

describe('the calendar file of a result', () => {
  const facts = { day: '2027-01-30', days: 46, app: 'your-app', where: 'src/backlog.ts:21', call: 'GET /rest/agile/1.0/board/{boardId}/backlog', uid: 'proof-1', stamp: 0 };

  it('names the call that stops, the app and the file of the call, and how early the repair was ready', () => {
    const file = stopDayFile(facts).replaceAll('\r\n ', '');
    expect(file).toContain('DTSTART;VALUE=DATE:20270130\r\n');
    expect(file).toContain('SUMMARY:Jira stops GET /rest/agile/1.0/board/{boardId}/backlog\r\n');
    expect(file).toContain('DESCRIPTION:your-app\\, src/backlog.ts:21\\nBefore It Breaks: same answer\\, 46 days early.\r\n');
    expect(stopDayFile({ ...facts, days: 1 }).replaceAll('\r\n ', '')).toContain('same answer\\, 1 day early.\r\n');
    // Its words stand on no screen, so the rule for every sentence of the page is checked for them here.
    expect(file).not.toMatch(new RegExp(`[${String.fromCharCode(0x2012)}-${String.fromCharCode(0x2015)}${String.fromCharCode(0x2018)}-${String.fromCharCode(0x201f)}]`));
    expect(file).not.toMatch(/\b(safe|certified|guaranteed?)\b/i);
  });
});

describe('the screen of a repair that is ready early', () => {
  it('says it in three words beside the result, as one button that names the calendar', async () => {
    const page = html(await reach('film', 'verdict', { now: '2026-12-15T18:00:00Z' }));
    // Before the part that writes the file has come, the line stands and can't be pressed: a press that did nothing
    // would look like a file that was saved.
    expect(page).toContain('<button type="button" class="early" aria-label="Ready 46 days early. Add 30 January to my calendar" title="Add 30 January to my calendar" disabled=""><span class="early-day" aria-hidden="true">30</span>Ready 46 days early</button>');
    for (const play of ['asks-as-app', 'call-only', 'different'] as const) expect(html(await reach(play, 'verdict')), play).not.toContain('class="early"');
    expect(html(await reach('film', 'hidden'))).not.toContain('class="early"');
  });
});
