// A calendar file for the day a call stops. Plain text in the form that every calendar reads (RFC 5545).
// It is made on the person's own computer and holds only what their screen already shows.

export interface CalendarDay {
  /** The day of the event, as `2027-01-30`. */
  day: string;
  summary: string;
  /** Lines of notes. A line end in here stays a line end in the calendar. */
  notes: string;
  /** What makes this event the same one when it is added twice. */
  uid: string;
  /** When the file was made, in ms. */
  stamp: number;
}

const compact = (iso: string): string => iso.replace(/[-:]|\.\d{3}/g, '');

/** Text inside a value: the four signs that mean something to a calendar are written out. */
const text = (value: string): string => value.replace(/\\/g, '\\\\').replace(/;/g, '\\;').replace(/,/g, '\\,').replace(/\r?\n/g, '\\n');

/** No line is longer than 75 bytes. A longer one goes on in the next line after one space, and no letter is cut in two. */
function folded(line: string): string[] {
  const bytes = new TextEncoder();
  const out: string[] = [];
  let part = '';
  let size = 0;
  for (const letter of line) {
    const wide = bytes.encode(letter).length;
    if (size + wide > 75) {
      out.push(part);
      part = ' ';
      size = 1;
    }
    part += letter;
    size += wide;
  }
  return [...out, part];
}

/** One whole-day event. Its end is the day after, the way calendars count a whole day. */
export function icsOf({ day, summary, notes, uid, stamp }: CalendarDay): string {
  const next = new Date(Date.parse(`${day}T00:00:00Z`) + 86_400_000).toISOString().slice(0, 10);
  const lines = [
    'BEGIN:VCALENDAR',
    'VERSION:2.0',
    'PRODID:-//Before It Breaks//EN',
    'BEGIN:VEVENT',
    `UID:${text(uid)}@beforeitbreaks`,
    `DTSTAMP:${compact(new Date(stamp).toISOString())}`,
    `DTSTART;VALUE=DATE:${compact(day)}`,
    `DTEND;VALUE=DATE:${compact(next)}`,
    `SUMMARY:${text(summary)}`,
    ...(notes === '' ? [] : [`DESCRIPTION:${text(notes)}`]),
    'TRANSP:TRANSPARENT',
    'END:VEVENT',
    'END:VCALENDAR',
  ];
  return `${lines.flatMap(folded).join('\r\n')}\r\n`;
}

/** What a result knows of the day its call stops. All of it stands on the person's own screen already. */
export interface StopDay {
  day: string;
  /** How many whole days before that day the repair gave the same answer. */
  days: number;
  app: string;
  /** The file and the line of the call, such as `src/backlog.ts:21`. */
  where: string;
  /** The call that stops, such as `GET /rest/agile/1.0/board/{boardId}/backlog`. */
  call: string;
  uid: string;
  stamp: number;
}

/**
 * The calendar file for the day a call stops. Its words are for a calendar and stand on no screen, so they are kept
 * here, beside the file they go into, and come to the page only when a result has such a day.
 */
export const stopDayFile = ({ day, days, app, where, call, uid, stamp }: StopDay): string =>
  icsOf({ day, uid, stamp, summary: `Jira stops ${call}`, notes: `${app}, ${where}\nBefore It Breaks: same answer, ${days} ${days === 1 ? 'day' : 'days'} early.` });
