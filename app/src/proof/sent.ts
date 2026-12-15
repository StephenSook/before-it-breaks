import type { CallRole, TapeEntry } from '@bib/contracts';
import type { DoorRequest, Recorded } from '@bib/sandbox';

// What Jira sent for one call of one read, for a person to look at beside the verdict. Names that Atlassian documents,
// numbers that we counted, and the three shutdown headers in the forms that we know. No text of an answer is in it: not
// from an item, not a key, not an id, not an address of the site. A name or a value that we do not know is counted or
// left out, never shown, so an answer can put nothing of its own on the page.

export interface Sent {
  /** Each request of this call that got an answer: Jira's status and the time it took, in the order they came back. */
  requests: { status: number; ms: number }[];
  /** The names at the top of the first answer, in Jira's order. Only names from `KNOWN`. */
  fields: string[];
  /** How many names at the top are not in `KNOWN`. They are counted and never shown. */
  others: number;
  /** The rows in the lists of all answers together. */
  rows: number;
  /** The shutdown headers of the first answer, word for word. `null` is a value in a form that we do not know. */
  headers: { name: (typeof HEADERS)[number][0]; value: string | null }[];
  /** The first 12 letters of the hash of this read's answer, as the receipt of the check has it. */
  hash: string | null;
}

/** The names that Atlassian's own pages give for the top of a list answer and of a refusal. */
const KNOWN = new Set(['expand', 'self', 'nextPage', 'startAt', 'maxResults', 'total', 'isLast', 'nextPageToken', 'issues', 'values', 'names', 'schema', 'warningMessages', 'count', 'errorMessages', 'errors']);

const DAY = String.raw`[A-Z][a-z]{2}, \d{1,2} [A-Z][a-z]{2} \d{4} \d\d:\d\d:\d\d GMT`;
/** Each shutdown header, and the only forms of its value that go to the page: a day, a moment, or a link to Atlassian's own list of changes. */
const HEADERS = [
  ['deprecation', new RegExp(`^(?:true|@\\d{1,12}|${DAY})$`)],
  ['sunset', new RegExp(`^${DAY}$`)],
  ['link', /^<https:\/\/developer\.atlassian\.com\/(?:cloud\/jira\/(?:platform|software|service-desk)\/)?changelog\/#CHANGE-\d{1,6}>; rel="(?:deprecation|sunset)"(?:; type="text\/html")?$/],
] as const;

const whole = (value: number, most: number): number => (Number.isFinite(value) && value >= 0 && value <= most ? Math.round(value) : 0);

/** The names at the top of a body, in its own order. None when the body is not one object. */
function namesOf(body: string): string[] {
  try {
    const value: unknown = JSON.parse(body);
    return typeof value === 'object' && value !== null && !Array.isArray(value) ? Object.keys(value) : [];
  } catch {
    return [];
  }
}

/**
 * What Jira sent for the calls of one role in one read. `tape` has every answer with its status, its rows and its time.
 * `recorded` has the answers themselves, and only the first one of this role is looked at. Undefined when the read
 * never got an answer from this call.
 */
export function sentOf(
  role: CallRole,
  tape: readonly Pick<TapeEntry, 'role' | 'status' | 'items' | 'ms'>[],
  recorded: readonly Recorded[],
  about: (request: DoorRequest) => { role: CallRole },
  hash: string | null,
): Sent | undefined {
  const answers = tape.filter((entry) => entry.role === role);
  if (answers.length === 0) return undefined;
  const first = recorded.find(({ request }) => about(request).role === role)?.answer;
  const names = first ? namesOf(first.body) : [];
  const fields = names.filter((name) => KNOWN.has(name));
  const sent = new Map(Object.entries(first?.headers ?? {}).map(([name, value]) => [name.toLowerCase(), value]));
  return {
    requests: answers.map(({ status, ms }) => ({ status: Number.isInteger(status) ? whole(status, 599) : 0, ms: whole(ms, 3_600_000) })),
    fields,
    others: names.length - fields.length,
    rows: answers.reduce((sum, { items }) => sum + whole(items, 1_000_000), 0),
    headers: HEADERS.flatMap(([name, form]) => {
      const value = sent.get(name);
      return value === undefined ? [] : [{ name, value: typeof value === 'string' && form.test(value) ? value : null }];
    }),
    hash: hash !== null && /^[0-9a-f]{12}/.test(hash) ? hash.slice(0, 12) : null,
  };
}
