import { randomUUID } from 'node:crypto';
import { quietChanges } from '../../../packages/catalogue/src/index.ts';
import { Plain } from '../plain.ts';
import { PERSON_HOUR, SITE_HOUR } from '../proof/budget.ts';
import { ownerOf, type Person, type Tools } from '../proof/check.ts';
import { hashParts } from '../proof/hash.ts';
import type { Kv } from '../store/kv.ts';
import { put, take } from '../store/pack.ts';
import { asInput, atTheEdge, filterIdIn, nothingIn } from './edge.ts';

// A person's saved filters, and which of them a change at Atlassian reaches. Nobody gets an error from such a change:
// a filter just finds less. Everything is asked as the person, so we see only the filters that this person can see.
// The query of a filter is read, looked at and dropped inside one request. It is never saved, sent to the page or logged.

/** How many filters Jira is asked for at once. It may give fewer. */
const PAGE = 100;
/** No more filters than this are read, and no page is asked for after this long. What is left is counted, never guessed. */
const MOST = 1_000;
const MOST_MS = 8_000;

const SEARCH = `/rest/api/3/filter/search?expand=jql,favourite,approximateLastUsed,owner&maxResults=${PAGE}`;
const NOT_READ = 'Could not read your filters. Try again.';

/** Only the first filters of the list can be counted, and only they show a count that we kept. */
const MOST_COUNTED = 10;
/** A count stays this long. Then it is no longer shown, and storage lets it go. */
const COUNT_MS = 90 * 86_400_000;
/** The first count and the newest ones of one filter. */
const MOST_KEPT = 12;
/** One read of the filter and one count: Atlassian counts a point for each call. */
const COUNT_POINTS = 2;
const HOUR_MS = 3_600_000;

/** One count of a filter: what Jira's approximate count said, and when. */
export interface Counted {
  count: number;
  at: string;
}

/**
 * What we keep for one person and one filter. The hash is of the query with the secret text of this install, so a
 * number is only ever shown beside the search that it counted. No query and no name is in here.
 */
interface KeptCounts {
  hash: string;
  counts: Counted[];
}

/** One filter that a change reaches: Jira's own number and name for it, which changes, and whether it is this person's own. */
export interface FilterHit {
  id: string;
  name: string;
  changes: string[];
  own: boolean;
  /** The first count that we still hold and the newest one. Empty until this person counts the filter. */
  counts: Counted[];
}

export interface SavedFilters {
  /** How many filters we read and looked at. */
  read: number;
  /** How many we did not: past the limits, on a page that failed, or without a query we could read. Null when Jira did not say how many there are. */
  notRead: number | null;
  /** Own filters first, then favourites, then the ones that were used last. */
  hits: FilterHit[];
}

/** One filter as we hold it for the length of a request. */
interface Row extends FilterHit {
  jql: string;
  favourite: boolean;
  used: number;
}

/** A row of Jira's answer that we can judge: a number for an id, a name, and a query that is text. Anything else is null. */
function rowOf(value: unknown, account: string): Row | null {
  if (typeof value !== 'object' || value === null) return null;
  const { id, name, jql, favourite, approximateLastUsed, owner } = value as Record<string, unknown>;
  if (typeof id !== 'string' || !/^\d{1,19}$/.test(id) || typeof name !== 'string' || typeof jql !== 'string') return null;
  const used = typeof approximateLastUsed === 'string' ? Date.parse(approximateLastUsed) : NaN;
  const own = typeof owner === 'object' && owner !== null && (owner as { accountId?: unknown }).accountId === account;
  return { id, name: name.slice(0, 255), jql, changes: [], own, counts: [], favourite: favourite === true, used: Number.isNaN(used) ? 0 : used };
}

interface Page {
  rows: (Row | null)[];
  total: number | null;
  last: boolean;
}

/** One page of Jira's answer, or null when it can not be read as one. */
function pageOf(status: number, body: string, account: string): Page | null {
  if (status !== 200) return null;
  let answer: unknown;
  try {
    answer = JSON.parse(body);
  } catch {
    return null;
  }
  if (typeof answer !== 'object' || answer === null) return null;
  const { values, total, isLast } = answer as Record<string, unknown>;
  if (!Array.isArray(values)) return null;
  return { rows: values.map((value) => rowOf(value, account)), total: typeof total === 'number' && Number.isSafeInteger(total) && total >= 0 ? total : null, last: isLast === true || values.length === 0 };
}

const order = (a: Row, b: Row): number => Number(b.own) - Number(a.own) || Number(b.favourite) - Number(a.favourite) || b.used - a.used || (a.name < b.name ? -1 : a.name > b.name ? 1 : 0);

/** Reads the filters and marks each one that a change reaches. The rows hold their queries, so they stay with the caller. */
async function readFilters(tools: Tools, person: Person): Promise<{ rows: Row[]; notRead: number | null }> {
  const started = tools.clock();
  const rows: Row[] = [];
  let seen = 0;
  let unreadable = 0;
  let total: number | null = null;
  let done = false;
  while (!done && seen < MOST && tools.clock() - started < MOST_MS) {
    const answer = await tools.ask({ method: 'GET', path: `${SEARCH}&startAt=${seen}` });
    const page = pageOf(answer.status, answer.body, person.account);
    if (page === null) {
      if (seen === 0) throw new Plain(NOT_READ);
      break;
    }
    total = page.total ?? total;
    const taken = page.rows.slice(0, MOST - seen);
    seen += taken.length;
    for (const row of taken) {
      if (row === null) unreadable += 1;
      else rows.push(row);
    }
    done = page.last && taken.length === page.rows.length;
  }
  quietChanges(rows.map(({ jql }) => jql)).forEach(({ id, matches }) => matches.forEach((n) => rows[n]?.changes.push(id)));
  // What Jira still holds past the last filter we saw. Without its total nobody can say how many that is.
  const left = done ? 0 : total === null ? null : Math.max(0, total - seen);
  return { rows, notRead: left === null ? null : left + unreadable };
}

/** Where the counts of one person for one filter lie. Forge keeps each site's storage apart. */
const countKey = (owner: string, id: string): string => `filter-count:${owner.slice(0, 32)}:${id}`;
const queryHash = (salt: string, owner: string, id: string, jql: string): string => hashParts(['filter', salt, owner, id, jql]);

/** The counts that are not yet 90 days old, and only when they are about the query as it is now. */
async function keptCounts(kv: Kv, now: number, owner: string, id: string, hash: string): Promise<Counted[]> {
  const kept = (await take(kv, countKey(owner, id), now)) as KeptCounts | undefined;
  if (kept?.hash !== hash) return [];
  return kept.counts.filter(({ at }) => now - Date.parse(at) < COUNT_MS);
}

/** The first count and the newest one. A page shows these two side by side. */
const firstAndNewest = (counts: Counted[]): Counted[] => (counts.length > 1 ? [counts[0] as Counted, counts.at(-1) as Counted] : counts);

const sameDay = (a: string, b: string): boolean => a.slice(0, 10) === b.slice(0, 10);

/** The query of one filter, read as the person. */
async function queryOf(tools: Tools, id: string): Promise<string> {
  const answer = await tools.ask({ method: 'GET', path: `/rest/api/3/filter/${id}` });
  let jql: unknown;
  try {
    jql = answer.status === 200 ? (JSON.parse(answer.body) as { jql?: unknown } | null)?.jql : undefined;
  } catch {
    jql = undefined;
  }
  if (typeof jql !== 'string') throw new Plain('Could not read this filter. Try again.');
  return jql;
}

/** What Jira's approximate count says for a query, as the person. */
async function countOf(tools: Tools, jql: string): Promise<number> {
  const answer = await tools.ask({ method: 'POST', path: '/rest/api/3/search/approximate-count', body: JSON.stringify({ jql }) });
  let count: unknown;
  try {
    count = answer.status === 200 ? (JSON.parse(answer.body) as { count?: unknown } | null)?.count : undefined;
  } catch {
    count = undefined;
  }
  if (typeof count !== 'number' || !Number.isSafeInteger(count) || count < 0) throw new Plain('Jira could not count this filter. Try again later.');
  return count;
}

export function makeFilterCalls({ tools: make, kv }: { tools: () => Tools; kv: Kv }) {
  return {
    /**
     * The saved filters that a change at Atlassian reaches, with the counts that this person asked for earlier. It only
     * reads, and it keeps nothing.
     */
    quietFilters: (person: () => Person, input: unknown): Promise<SavedFilters> => {
      const tools = make();
      return atTheEdge(async () => {
        nothingIn(asInput(input));
        const who = person();
        if (!who.site) throw new Plain('Open the page on your Jira site.');
        const { rows, notRead } = await readFilters(tools, who);
        const hits = rows.filter(({ changes }) => changes.length > 0).sort(order);
        if (hits.length > 0) {
          const salt = await tools.store.salt();
          const owner = ownerOf(salt, who);
          const now = tools.clock();
          await Promise.all(hits.slice(0, MOST_COUNTED).map(async (hit) => {
            hit.counts = firstAndNewest(await keptCounts(kv, now, owner, hit.id, queryHash(salt, owner, hit.id, hit.jql)));
          }));
        }
        return { read: rows.length, notRead, hits: hits.map(({ id, name, changes, own, counts }) => ({ id, name, changes, own, counts })) };
      }, tools.log);
    },

    /**
     * Asks Jira how many work items one filter finds now, and keeps that number for 90 days, so the same person can see
     * later whether it fell. Only for a filter that a change reaches. The two questions to Jira are booked in the hour book.
     */
    countFilter: (person: () => Person, input: unknown): Promise<{ id: string; counts: Counted[] }> => {
      const tools = make();
      return atTheEdge(async () => {
        const id = filterIdIn(asInput(input));
        const who = person();
        if (!who.site) throw new Plain('Open the page on your Jira site.');
        const jql = await queryOf(tools, id);
        if (quietChanges([jql]).length === 0) throw new Plain('No change at Atlassian reaches this filter.');
        const salt = await tools.store.salt();
        const owner = ownerOf(salt, who);
        const full = await tools.store.book({ id: `filter-${randomUUID()}`, who: owner, points: COUNT_POINTS, free: COUNT_POINTS }, { person: PERSON_HOUR, site: SITE_HOUR });
        if (full !== null) {
          const minutes = Math.ceil((HOUR_MS - (tools.clock() % HOUR_MS)) / 60_000);
          throw new Plain(`${full === 'person' ? 'You have' : 'The people on this site have'} asked Jira enough for this hour, so try again in ${minutes} ${minutes === 1 ? 'minute' : 'minutes'}.`);
        }
        const count = await countOf(tools, jql);
        const now = tools.clock();
        const fresh: Counted = { count, at: new Date(now).toISOString() };
        const hash = queryHash(salt, owner, id, jql);
        const before = await keptCounts(kv, now, owner, id, hash);
        // A second count on one day takes the place of the first, unless that one is the first count of all.
        const older = before.length > 1 && sameDay((before.at(-1) as Counted).at, fresh.at) ? before.slice(0, -1) : before;
        const all = [...older, fresh];
        const counts = all.length > MOST_KEPT ? [all[0] as Counted, ...all.slice(1 - MOST_KEPT)] : all;
        await put(kv, countKey(owner, id), { hash, counts } satisfies KeptCounts, { ttlMs: COUNT_MS, now });
        return { id, counts: firstAndNewest(counts) };
      }, tools.log);
    },
  };
}
