import { Plain } from '../plain.ts';
import type { Person } from '../proof/check.ts';
import { getWatch, markWatchSeen } from '../watch/index.ts';
import type { Fact } from '../watch/sources.ts';
import { WAITING } from '../watch/size.ts';
import { Busy, initialState } from '../watch/storage.ts';
import { asInput, atTheEdge, changeIdIn, nothingIn } from './edge.ts';

// The page calls about the daily read of Atlassian's own pages. The read belongs to one Jira site, and Forge keeps
// each site's storage apart. So the rule here is the rule of every page call: a signed-in person on a Jira site.

/** No more changes than this go to the page at once. The count of the older ones goes with them. */
const MOST = WAITING;

type Log = (line: Record<string, string | number>) => void;

export interface WatchTools {
  /** What the daily read has saved for this site. A test puts its own in here. */
  read?: typeof getWatch;
  mark?: typeof markWatchSeen;
  log: Log;
}

/** A person who is signed in, on a Jira site. Asked before storage is touched. */
function onSite(person: () => Person): void {
  if (!person().site) throw new Plain('Open the page on your Jira site.');
}

/** A day and the words beside it. Our own marks on a fact stay with us. */
const shown = (fact: Fact | null): { date: string | null; words: string } | null => (fact === null ? null : { date: fact.date, words: fact.words });

/** The day of our first look at Atlassian's lists. Every change is one that came after it. */
const FIRST_LOOK = Object.values(initialState().sources)
  .map(({ lastRead }) => lastRead)
  .sort((a, b) => Date.parse(a) - Date.parse(b))[0];

/** The mark is in our own storage. If its reply is lost, the next look at the page shows whether it was saved. */
const MAYBE_MARKED = 'Something went wrong on our side. Open the page again to see whether the change is marked.';

export function makeWatchCalls({ read = getWatch, mark = markWatchSeen, log }: WatchTools) {
  return {
    /** Waiting changes first, newest first within each group. */
    getWatch: (person: () => Person, input: unknown) =>
      atTheEdge(async () => {
        nothingIn(asInput(input));
        onSite(person);
        const { changes, sources, since, dropped } = await read();
        const newest = [...changes].sort((a, b) => Number(a.status === 'seen') - Number(b.status === 'seen') ||
          Date.parse(b.observedAt) - Date.parse(a.observedAt));
        const waits = changes.filter(({ status }) => status !== 'seen').length;
        log({ step: 'watch', changes: changes.length, waits });
        return {
          changes: newest.slice(0, MOST).map(({ id, key, source, kind, before, after, words, url, observedAt, status }) => ({ id, key, source, kind, before: shown(before), after: shown(after), words, url, observedAt, status })),
          more: Math.max(0, waits - MOST), dropped,
          // Since when nothing is new: the newest change, or our first look when there never was one.
          since: since ?? FIRST_LOOK ?? null,
          sources: sources.map(({ name, lastRead, failedAt, stale }) => ({ name, lastRead, failedAt, stale })),
        };
      }, log),

    /** A person has seen one change. True when it was marked, false when we do not hold a change with this name. */
    markWatchSeen: (person: () => Person, input: unknown) =>
      atTheEdge(async () => {
        const id = changeIdIn(asInput(input));
        onSite(person);
        try {
          return await mark(id);
        } catch (error) {
          // The daily read and a mark never write at the same time, so the one that comes second waits.
          if (error instanceof Busy) throw new Plain('The daily read is running now. Try again in a few minutes.');
          throw error;
        }
      }, log, MAYBE_MARKED),
  };
}
