import { createHash } from 'node:crypto';
import type { Walk } from '@bib/contracts';
import { askPatiently, type GuardInput } from '../jira/door.ts';
import type { Describer } from './describe.ts';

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
export const MAX_PAGES = 400;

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
}

/** Reads pages until the end, or until this step has no time for another one. Gives a new state and leaves the old one alone. */
export async function countOn(before: Counting, { ask, clock, wait, endsAt, points, describer }: CountInput): Promise<Counting> {
  const now: Counting = { ...before, used: [...before.used], ids: [...before.ids] };
  const started = clock();
  while (now.ended === null && (now.pages === before.pages || clock() - started < START_PAGES_MS)) {
    const path = withToken(now.path, now.token);
    // The page must be about the same question. Nobody else changes this path, so another one is our own mistake.
    if (describer.about({ method: 'GET', path, as: 'user' }).targetSha256 !== now.targetSha256) throw new Error('Our own count asks about something else.');
    if (now.pages >= MAX_PAGES || now.points >= points) {
      now.ended = 'cut';
      break;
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
