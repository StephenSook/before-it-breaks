import { Plain } from '../plain.ts';
import type { Person } from '../proof/check.ts';
import { getWatch } from '../watch/index.ts';
import type { Fact } from '../watch/sources.ts';
import { asInput, atTheEdge, nothingIn } from './edge.ts';

// The page calls about the daily read of Atlassian's own pages. The read belongs to one Jira site, and Forge keeps
// each site's storage apart. So the rule here is the rule of every page call: a signed-in person on a Jira site.

/** No more changes than this go to the page at once. The count of the older ones goes with them. */
const MOST = 200;

type Log = (line: Record<string, string | number>) => void;

export interface WatchTools {
  /** What the daily read has saved for this site. A test puts its own in here. */
  read?: typeof getWatch;
  log: Log;
}

/** A person who is signed in, on a Jira site. Asked before storage is touched. */
function onSite(person: () => Person): void {
  if (!person().site) throw new Plain('Open the page on your Jira site.');
}

/** A day and the words beside it. Our own marks on a fact stay with us. */
const shown = (fact: Fact | null): { date: string | null; words: string } | null => (fact === null ? null : { date: fact.date, words: fact.words });

export function makeWatchCalls({ read = getWatch, log }: WatchTools) {
  return {
    /** Every change the daily read saw, the newest first, and when each page was last read. It only reads. */
    getWatch: (person: () => Person, input: unknown) =>
      atTheEdge(async () => {
        nothingIn(asInput(input));
        onSite(person);
        const { changes, sources } = await read();
        const newest = [...changes].sort((a, b) => Date.parse(b.observedAt) - Date.parse(a.observedAt));
        log({ step: 'watch', changes: changes.length, waits: changes.filter(({ status }) => status !== 'seen').length });
        return {
          changes: newest.slice(0, MOST).map(({ id, key, source, kind, before, after, words, url, observedAt, status }) => ({ id, key, source, kind, before: shown(before), after: shown(after), words, url, observedAt, status })),
          more: Math.max(0, newest.length - MOST),
          sources: sources.map(({ name, lastRead, failedAt, stale }) => ({ name, lastRead, failedAt, stale })),
        };
      }, log),
  };
}
