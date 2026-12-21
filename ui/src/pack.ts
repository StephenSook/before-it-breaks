// How the catalogue is made small for the page, and how the page reads it again. The build packs, the page unpacks,
// and one test sends every entry through both, so the two can never disagree.
import { PAGE_FIELDS, QUIET_FIELDS, type PageEntry } from './schedule.ts';

type Raw = Record<string, unknown>;
type PageDate = PageEntry['dates'][number];

/** What the build puts in the page: each different date once, and the entries with the places of their dates. */
export interface Packed {
  dates: PageDate[];
  entries: Raw[];
}

/**
 * One date as the page shows it: the words, their address, the day, and the minute we read them. Where the words
 * came from is not shown, and the page shows no seconds, so neither is sent.
 */
function pageDate(date: Raw): PageDate {
  const at = new Date(String(date.readAt));
  if (Number.isNaN(at.getTime())) throw new Error(`The catalogue holds a moment that is no moment: ${String(date.readAt)}`);
  const shown = Object.fromEntries(Object.entries(date).filter(([name]) => name !== 'source'));
  return { ...shown, readAt: `${at.toISOString().slice(0, 16)}Z` } as PageDate;
}

/** Only the entries go to the page, each with the fields a screen shows. Many calls stop by the same notice, so a date is sent once. */
export function packCore(core: { entries: Raw[] }): Packed {
  const dates: PageDate[] = [];
  const places = new Map<string, number>();
  const place = (date: PageDate): number => {
    const key = JSON.stringify(date);
    const known = places.get(key);
    if (known !== undefined) return known;
    places.set(key, dates.push(date) - 1);
    return dates.length - 1;
  };
  const entries = core.entries.map((entry) => ({
    ...Object.fromEntries(PAGE_FIELDS.filter(name => name !== 'replacements' && name in entry).map(name => [name, entry[name]])),
    // The first option is the primary replacement. Send it only once.
    ...(Array.isArray(entry.replacements) && entry.replacements.length > 1
      ? { replacement: entry.replacements.map(({ method, path }) => ({ method, path })) } : {}),
    dates: (entry.dates as Raw[]).map((date) => place(pageDate(date))),
  }));
  return { dates, entries };
}

/** Of a notice that reaches saved filters, the page shows its own words and not the sentence we made of them. */
export const packQuiet = (notices: Raw[]): Raw[] => notices.map((notice) => Object.fromEntries(QUIET_FIELDS.map((name) => [name, notice[name]])));

/** The entries as the screens read them. Entries that were never packed, as in a test, are taken as they are. */
export function unpackEntries({ dates, entries }: { dates?: PageDate[]; entries: Raw[] }): PageEntry[] {
  if (dates === undefined) return entries as unknown as PageEntry[];
  return entries.map(entry => {
    const page = { ...entry, dates: (entry.dates as number[]).map(at => dates[at]) } as unknown as PageEntry;
    if (Array.isArray(entry.replacement)) {
      page.replacements = entry.replacement;
      page.replacement = entry.replacement[0];
    } else {
      page.replacements = page.replacement ? [page.replacement] : [];
    }
    return page;
  });
}
