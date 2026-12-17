import type { CallFacts, Patched } from '@bib/contracts';
import { WALK_PAGE } from './describe.ts';

// What a check costs before it starts. Atlassian publishes 1 point for a call and 1 for each item, and prints no number
// in its answers. So this is an estimate, and everybody who uses the app shares 65,000 points an hour.

/** A check that would cost more is not started. A smaller board is offered. */
export const START_LIMIT = 10_000;
/** Reads that come on top, when a difference has to happen twice or a person tries the hidden item again, may take a check up to here. */
export const HARD_LIMIT = 2 * START_LIMIT;

/**
 * What one person may ask of Jira in an hour. A check of a list of 4,641 items costs 4,950 points, so this is seven of
 * them: enough to check the sample backlog, try its three faults and look again. The shared 65,000 start again at
 * the top of each hour in UTC, and so does this: https://developer.atlassian.com/cloud/jira/platform/rate-limiting/
 */
export const PERSON_HOUR = 35_000;
/** The same for everybody on one site together. One person can't use all of it, and 15,000 points stay for other sites. */
export const SITE_HOUR = 50_000;

/** Jira's page when the code names no size. */
const PAGE = 50;
/** One page of 50 took up to 0.85 seconds on live Jira, and 0.6 in the middle. */
const PAGE_SECONDS = 0.6;
/** A read gets 15 seconds. Some of it goes to starting the box. */
const READ_SECONDS = 14;
export const TOO_SLOW = 'This list is too long to read in time. Try a smaller list.';

export const pageOf = ({ params }: Pick<CallFacts, 'params'>): number => Math.max(1, params.maxResults.value ?? PAGE);

// A pull request can walk the original pages. A zero size asks only for a total, so use Jira's default then.
export const pullPage = (facts: CallFacts) => facts.params.maxResults.value === 0 ? PAGE : pageOf(facts);

const pagesFor = (items: number, page: number): number => Math.floor(items / page) + 1;

/** One read of the old code over a list of this size. */
export function readCost(facts: Pick<CallFacts, 'params' | 'loop'>, items: number): { points: number; pages: number } {
  const page = pageOf(facts);
  if (facts.loop.kind === 'none') return { points: 1 + Math.min(page, items), pages: 1 };
  const read = Math.min(items, facts.loop.cap ?? items);
  const pages = pagesFor(read, page);
  return { points: pages + read, pages };
}

/** Our own count: every item once, and an empty page at the end when the last one is full. */
export const walkCost = (items: number): number => items + pagesFor(items, WALK_PAGE);

export interface Cost {
  points: number;
  /** One read of the old code, or of the copy with only the address changed. */
  read: number;
  /** One read of the repaired code. */
  newRead: number;
  walk: number;
  /** True when the code reads page by page and can't finish in one step. */
  tooSlow: boolean;
}

export type ReadPlan = Pick<Patched, 'usesApproximate' | 'holdsTotal'> & { countPage?: number };

/** The reads that every check makes: old three times, the address-only code twice, the new code once, and our own count. */
export function costOf(facts: Pick<CallFacts, 'params' | 'loop'>, repair: ReadPlan, items: number): Cost {
  const { points: one, pages } = readCost(facts, items);
  const countsPages = repair.holdsTotal && !repair.usesApproximate;
  const newRead = one + (repair.usesApproximate ? 2 : 0) + (countsPages ? walkCost(items) : 0);
  const walk = repair.holdsTotal ? walkCost(items) : 0;
  // Our exact repairs ask for IDs in large batches. Each read gets its own deadline.
  const countPages = countsPages ? pagesFor(items, repair.countPage ?? WALK_PAGE) : 0;
  const tooSlow = Math.max(pages, countPages) * PAGE_SECONDS > READ_SECONDS;
  return { points: 3 * one + 2 * one + newRead + walk, read: one, newRead, walk, tooSlow };
}
