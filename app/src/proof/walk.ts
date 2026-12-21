import { createHash } from 'node:crypto';
import type { Walk } from '@bib/contracts';
import { askPatiently, MORE, type GuardInput } from '../jira/door.ts';
import { WALK_PAGE, type Describer } from './describe.ts';

// Our own count, one by one. Atlassian calls its count call approximate, so a total counts for nothing until we have
// read every item ourselves. This is our code. The maker's code is not in it.

/** A count that is under way. It is saved between two steps, so a reload goes on where it stopped. */
export interface Counting {
  attemptId: string;
  who: string;
  /** The question without a page token. */
  path: string;
  targetSha256: string;
  /** The next page. Null for the first one. */
  token: string | null;
  /** Every token we have used. One that comes back means that the list turns in a circle. */
  used: string[];
  ids: string[];
  pages: number;
  failures: number;
  points: number;
  startedAt: string;
  ended: Walk['ended'] | null;
}

/** No new page starts after this. One page of 5,000 takes up to 6.5 seconds on live Jira, and a step has 25. */
const START_PAGES_MS = 15_000;
/** Far more than any check that we start. */
const MAX_PAGES = 400;

export function startCounting(input: Pick<Counting, 'attemptId' | 'who' | 'path' | 'targetSha256'> & { now: number }): Counting {
  const { now, ...rest } = input;
  return { ...rest, token: null, used: [], ids: [], pages: 0, failures: 0, points: 0, startedAt: new Date(now).toISOString(), ended: null };
}

const withToken = (path: string, token: string | null): string => (token === null ? path : `${path}&nextPageToken=${encodeURIComponent(token)}`);

interface Page {
  ids: string[];
  isLast: unknown;
  token: string | null;
}

/** The page, or null when anything in it is not as it should be. A row without an id can't be counted. */
function readPage(body: string): Page | null {
  try {
    const { issues, isLast, nextPageToken } = JSON.parse(body) as { issues?: unknown; isLast?: unknown; nextPageToken?: unknown };
    if (!Array.isArray(issues)) return null;
    const ids = issues.map((row: unknown) => (row as { id?: unknown } | null)?.id);
    if (!ids.every((id): id is string | number => (typeof id === 'string' && id !== '') || typeof id === 'number')) return null;
    return { ids: ids.map(String), isLast, token: typeof nextPageToken === 'string' && nextPageToken !== '' ? nextPageToken : null };
  } catch {
    return null;
  }
}

export interface CountInput extends Pick<GuardInput, 'ask' | 'clock' | 'wait' | 'endsAt' | 'points'> {
  describer: Describer;
  /** The points of this hour that are kept free for this step. Practice items are counted without it. */
  booked?: {
    points: number;
    /** How long Jira said the list is. Null when it never did. */
    items: number | null;
    /** Books some more, or says in an error how long to wait. */
    more: (points: number) => Promise<void>;
  };
  /**
   * The most pages that this step reads. The page asks for 1, so it gets each page of ids as soon as Jira has sent it,
   * and never waits for the next one to see it. Without it a step reads on for as long as it has time.
   */
  mostPages?: number;
}

/** Reads pages until the end, or until this step has no time for another one. Gives a new state and leaves the old one alone. */
export async function countOn(before: Counting, { ask, clock, wait, endsAt, points, describer, booked, mostPages = Infinity }: CountInput): Promise<Counting> {
  const now: Counting = { ...before, used: [...before.used], ids: [...before.ids] };
  const started = clock();
  let room = booked?.points ?? Infinity;
  while (now.ended === null && now.pages - before.pages < mostPages && (now.pages === before.pages || clock() - started < START_PAGES_MS)) {
    const path = withToken(now.path, now.token);
    // The page must be about the same question. Nobody else changes this path, so another one is our own mistake.
    if (describer.about({ method: 'GET', path, as: 'user' }).targetSha256 !== now.targetSha256) throw new Error('Our own count asks about something else.');
    if (now.pages >= MAX_PAGES || now.points >= points) {
      now.ended = 'cut';
      break;
    }
    if (booked) {
      const left = (booked.items ?? Infinity) - now.ids.length;
      // A list that goes on after its own length can fill a whole page again.
      const most = 1 + Math.min(WALK_PAGE, left > 0 ? left : WALK_PAGE);
      const missing = now.points - before.points + most - room;
      if (missing > 0) {
        try {
          await booked.more(Math.max(MORE, missing));
        } catch (error) {
          // What this step has counted is saved first, and the next step says why it can not go on.
          if (now.pages > before.pages) break;
          throw error;
        }
        room += Math.max(MORE, missing);
      }
    }
    const { answer } = await askPatiently({ method: 'GET', path }, { ask, clock, wait, endsAt });
    now.pages += 1;
    const page = answer.status === 200 ? readPage(answer.body) : null;
    now.points += 1 + (page?.ids.length ?? 0);
    if (page === null) {
      now.failures += 1;
      now.ended = 'cut';
      break;
    }
    now.ids.push(...page.ids);
    if (page.isLast === true) now.ended = 'isLast';
    else if (page.token === null) now.ended = page.isLast === undefined && page.ids.length === 0 ? 'empty-page' : 'no-token';
    else if (now.used.includes(page.token)) now.ended = 'cut';
    else {
      now.used.push(page.token);
      now.token = page.token;
    }
  }
  return now;
}

/**
 * Our own count, as a number only when it read every page without a failure and reached the end. A count that stopped
 * part way is no count: it is never signed or said as a number.
 */
export function finishedCount(walk: Walk | null | undefined): number | null {
  return walk && walk.pages > 0 && walk.failures === 0 && walk.items === walk.uniqueIds &&
    (walk.ended === 'isLast' || walk.ended === 'empty-page') ? walk.uniqueIds : null;
}

export function walkOf({ attemptId, who, targetSha256, failures, ids, pages, ended, startedAt }: Counting): Walk {
  const unique = [...new Set(ids)].sort();
  return {
    attemptId,
    who,
    targetSha256,
    failures,
    items: ids.length,
    uniqueIds: unique.length,
    idsSha256: createHash('sha256').update(JSON.stringify(unique)).digest('hex'),
    pages,
    ended: ended ?? 'cut',
    startedAt,
  };
}
