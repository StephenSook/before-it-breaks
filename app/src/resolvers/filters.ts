import { quietChanges } from '../../../packages/catalogue/src/index.ts';
import { Plain } from '../plain.ts';
import type { Person, Tools } from '../proof/check.ts';
import { asInput, atTheEdge, nothingIn } from './edge.ts';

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

/** One filter that a change reaches: Jira's own number and name for it, which changes, and whether it is this person's own. */
export interface FilterHit {
  id: string;
  name: string;
  changes: string[];
  own: boolean;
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
  return { id, name: name.slice(0, 255), jql, changes: [], own, favourite: favourite === true, used: Number.isNaN(used) ? 0 : used };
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

export function makeFilterCalls({ tools: make }: { tools: () => Tools }) {
  return {
    /** The saved filters that a change at Atlassian reaches. It only reads, and it keeps nothing. */
    quietFilters: (person: () => Person, input: unknown): Promise<SavedFilters> => {
      const tools = make();
      return atTheEdge(async () => {
        nothingIn(asInput(input));
        const who = person();
        if (!who.site) throw new Plain('Open the page on your Jira site.');
        const { rows, notRead } = await readFilters(tools, who);
        const hits = rows.filter(({ changes }) => changes.length > 0).sort(order);
        return { read: rows.length, notRead, hits: hits.map(({ id, name, changes, own }) => ({ id, name, changes, own })) };
      }, tools.log);
    },
  };
}
