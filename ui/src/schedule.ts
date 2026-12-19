// What the catalogue says about dates. The page asks it each time it opens, so a line is never stale.
import type { CallFacts, Entry } from '@bib/contracts';

/**
 * What the page uses of one entry. The build leaves every other field out, so the page is there sooner. The method
 * and the path of a call are both in its id, so the page reads them there and they are not sent a second time.
 */
export const PAGE_FIELDS = ['id', 'replacement', 'dates', 'planFor', 'status'] as const satisfies (keyof Entry)[];
/** Of each date the page shows the words, their address, the day and when we read them. Where they came from stays out. */
export type PageEntry = Omit<Pick<Entry, (typeof PAGE_FIELDS)[number]>, 'dates'> & { dates: Omit<Entry['dates'][number], 'source'>[] };

/** What the page uses of one notice that reaches saved filters. The build leaves its other fields out as well. */
export const QUIET_FIELDS = ['id', 'starts', 'url', 'readAt', 'words'] as const;

/** Atlassian gives a day. The call may stop at the first moment of that day in UTC. */
export const startOf = (isoDay: string): number => Date.parse(`${isoDay.slice(0, 10)}T00:00:00Z`);

export const hasPassed = (isoDay: string | null, now: number): boolean => isoDay !== null && now >= startOf(isoDay);

/** Whole days until the date, never below zero. */
export function daysLeft(isoDay: string, now: number): number {
  return Math.max(0, Math.ceil((startOf(isoDay) - now) / 86_400_000));
}

/** The nearest date that calls still answering are planned to stop on, and how many calls share it. */
export function nextRetirement(entries: PageEntry[], now: number): { count: number; date: string; passed: boolean } | null {
  const dated = entries.filter((entry) => entry.status === 'retiring' && entry.planFor !== null);
  const date = dated.map((entry) => entry.planFor as string).sort()[0];
  if (date === undefined) return null;
  return { count: dated.filter((entry) => entry.planFor === date).length, date, passed: hasPassed(date, now) };
}

export const entryNamed = (entries: PageEntry[], id: string): PageEntry | undefined => entries.find((entry) => entry.id === id);

export const entryOf = (entries: PageEntry[], call: CallFacts): PageEntry | undefined => entryNamed(entries, call.call.entryId);

/** A paging repair keeps the old entry id. Only the address in the code tells us which date applies. */
export function atReplacement(call: CallFacts, entry: PageEntry | undefined): boolean {
  const path = call.call.path;
  return entry?.replacement?.path === path && entry.id.slice(entry.id.indexOf(' ') + 1) !== path;
}

export function removalDay(entries: PageEntry[], call: CallFacts): string | null {
  const entry = entryOf(entries, call);
  return call.alreadyMoved || atReplacement(call, entry) ? null : entry?.planFor ?? null;
}
