// What the catalogue says about dates. The page asks it each time it opens, so a line is never stale.
import type { CallFacts, Entry } from '@bib/contracts';

/** Atlassian gives a day. The call may stop at the first moment of that day in UTC. */
export const startOf = (isoDay: string): number => Date.parse(`${isoDay.slice(0, 10)}T00:00:00Z`);

export const hasPassed = (isoDay: string | null, now: number): boolean => isoDay !== null && now >= startOf(isoDay);

/** Whole days until the date, never below zero. */
export function daysLeft(isoDay: string, now: number): number {
  return Math.max(0, Math.ceil((startOf(isoDay) - now) / 86_400_000));
}

/** The nearest date that calls still answering are planned to stop on, and how many calls share it. */
export function nextRetirement(entries: Entry[], now: number): { count: number; date: string; passed: boolean } | null {
  const dated = entries.filter((entry) => entry.status === 'retiring' && entry.planFor !== null);
  const date = dated.map((entry) => entry.planFor as string).sort()[0];
  if (date === undefined) return null;
  return { count: dated.filter((entry) => entry.planFor === date).length, date, passed: hasPassed(date, now) };
}

export const entryNamed = (entries: Entry[], id: string): Entry | undefined => entries.find((entry) => entry.id === id);

export const entryOf = (entries: Entry[], call: CallFacts): Entry | undefined => entryNamed(entries, call.call.entryId);
