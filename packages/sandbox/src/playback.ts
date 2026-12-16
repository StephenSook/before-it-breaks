import type { CallRole, Hid } from '@bib/contracts';
import { cleanAnswer, plainText, Refused, sha256, type Door, type DoorAnswer, type DoorRequest } from './door.ts';
import { answerBytes, MAX_ANSWER_BYTES, MAX_ANSWERS_BYTES } from './sizes.ts';

// The doors behind the test that must fail: remember what Jira said, then say it again with one thing missing.

export interface Recorded {
  request: DoorRequest;
  answer: DoorAnswer;
}

export type RecordingDoor = Door & { readonly recorded: readonly Recorded[] };

/**
 * Passes every question on and remembers every answer, in the order the questions were asked. It keeps the cleaned answer,
 * the same one that the code gets, and nothing above the limits: the run ends there, so there is nothing to play back.
 */
export function recordingDoor(inner: Door): RecordingDoor {
  const slots: { request: DoorRequest; answer?: DoorAnswer }[] = [];
  let kept = 0;
  const door: Door = async (request) => {
    const slot: (typeof slots)[number] = { request: { ...request } };
    slots.push(slot);
    const given = await inner(request);
    const answer = cleanAnswer(given);
    if (!answer) return given;
    const size = answerBytes(answer);
    if (size <= MAX_ANSWER_BYTES && kept + size <= MAX_ANSWERS_BYTES) {
      kept += size;
      slot.answer = { ...answer, headers: { ...answer.headers } };
    }
    return answer;
  };
  return Object.defineProperty(door, 'recorded', {
    get: () => slots.filter((slot): slot is Recorded => slot.answer !== undefined),
  }) as RecordingDoor;
}

/** What to hide. Never both at once, so one test can't cover for the other. */
export type Hide = { what: 'item'; position: number } | { what: 'count' };

/** Says which call a question belongs to. Without it every call is `other`. */
export type RoleOf = (request: DoorRequest, answer: DoorAnswer) => CallRole;

export type PlaybackDoor = Door & {
  /** What was hidden. Empty until the code has been given an answer that we changed. */
  readonly hid: Hid | undefined;
  /**
   * The key that Jira gave the hidden item, such as `DEMO-7`. Only for the eyes of the person whose Jira it is: it is
   * never part of a record. Empty until the item was hidden, and for a row that has no key of that form.
   */
  readonly key: string | undefined;
};

type Json = Record<string, unknown>;
type Item = { name: string; id: string; text: string; position: number; path: string; role: CallRole; key?: string };

/** The form of a work item's key. Nothing else that a row holds may leave by that name. */
const KEY = /^[A-Z][A-Z0-9_]{0,30}-\d{1,12}$/;

function keyOf(row: unknown): string | undefined {
  const key = typeof row === 'object' && row !== null ? (row as Json).key : undefined;
  return typeof key === 'string' && KEY.test(key) ? key : undefined;
}

/** The names Jira uses for a list in an answer. */
const LIST_NAMES = ['issues', 'values'];

function readBody({ status, body }: DoorAnswer): Json | null {
  if (status < 200 || status > 299) return null;
  try {
    const value: unknown = JSON.parse(body);
    return typeof value === 'object' && value !== null && !Array.isArray(value) ? (value as Json) : null;
  } catch {
    return null;
  }
}

/** Two rows are the same item when they have the same id in a list with the same name. */
function idOf(row: unknown): string {
  if (typeof row === 'object' && row !== null) {
    const { id, key } = row as Json;
    if (typeof id === 'string' || typeof id === 'number') return `id ${typeof id} ${id}`;
    if (typeof key === 'string') return `key ${key}`;
  }
  return `text ${JSON.stringify(row)}`;
}

function listsIn(body: Json): [string, unknown[]][] {
  return LIST_NAMES.filter((name) => Array.isArray(body[name])).map((name) => [name, body[name] as unknown[]]);
}

/** Every different item we could hide, in the order the code met it, and the first count above 0. */
function findHideable(recorded: readonly Recorded[], roleOf: RoleOf) {
  const roles = recorded.map(({ request, answer }) => roleOf(request, answer));
  // Once the caller knows its calls, only the call that replaces the old one counts. A list of sprints does not.
  const known = roles.some((role) => role !== 'other');
  const items: Item[] = [];
  const seen = new Set<string>();
  let count: { path: string; role: CallRole; value: number } | undefined;
  recorded.forEach(({ request, answer }, n) => {
    const role = roles[n] ?? 'other';
    const body = readBody(answer);
    if (!body) return;
    if (!known || role === 'new-call') {
      for (const [name, rows] of listsIn(body)) {
        for (const row of rows) {
          const id = idOf(row);
          if (seen.has(`${name} ${id}`)) continue;
          seen.add(`${name} ${id}`);
          const key = keyOf(row);
          items.push({ name, id, text: JSON.stringify(row), position: items.length + 1, path: request.path, role, ...(key === undefined ? {} : { key }) });
        }
      }
    }
    if ((!known || role === 'count-call') && isCount(body) && body.count > 0) count ??= { path: request.path, role, value: body.count };
  });
  return { items, count, roles, known };
}

function isCount(body: Json): body is Json & { count: number } {
  return Number.isSafeInteger(body.count) && listsIn(body).length === 0;
}

/** How many different items the code was given, and the count that can be played lower, if there is one. */
export function hideable(recorded: readonly Recorded[], roleOf: RoleOf = () => 'other'): { items: number; count: number | undefined } {
  const { items, count } = findHideable(recorded, roleOf);
  return { items: items.length, count: count?.value };
}

/** How many different things there are to hide. For a count that is 1 or 0. */
export function countHideable(recorded: readonly Recorded[], what: Hid['what'], roleOf: RoleOf = () => 'other'): number {
  const { items, count } = findHideable(recorded, roleOf);
  return what === 'item' ? items.length : count ? 1 : 0;
}

/** The parts of a question that only say which page, not what is asked. */
const PAGE_PARTS = ['nextPageToken', 'maxResults'];

/** One text for one question. The names in the query may come in any order. With `noPage`, every page of a list is one question. */
function question({ method, path, as, body }: DoorRequest, noPage = false): string {
  const [place = '', query = ''] = path.split(/\?(.*)/s);
  const params = [...new URLSearchParams(query)].filter(([name]) => !noPage || !PAGE_PARTS.includes(name));
  params.sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
  return JSON.stringify([method, place, params, as, noPage ? withoutPage(body) : (body ?? null)]);
}

function withoutPage(body: string | undefined): unknown {
  if (body === undefined) return null;
  try {
    const value: unknown = JSON.parse(body);
    if (typeof value !== 'object' || value === null || Array.isArray(value)) return body;
    return Object.entries(value).filter(([name]) => !PAGE_PARTS.includes(name)).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
  } catch {
    return body;
  }
}

/** The page token in a question, if it has one. */
function tokenOf({ path, body }: DoorRequest): string | null {
  const inQuery = new URLSearchParams(path.split(/\?(.*)/s)[1] ?? '').get('nextPageToken');
  if (inQuery !== null || body === undefined) return inQuery;
  try {
    const value = (JSON.parse(body) as Json | null)?.nextPageToken;
    return typeof value === 'string' ? value : null;
  } catch {
    return null;
  }
}

/**
 * Plays recorded answers back and never asks Jira. With `hide`, one thing is missing from them.
 * A question that was not recorded is refused, because we would have to guess the answer.
 *
 * There is one exception, for a hidden item only. Code that fills a page of 50 gets 49 and asks for the next page, which
 * was never recorded. When that is the same question as a recorded one but for the page, and the token is the one the last
 * recorded page gave, the answer is an empty last page.
 */
export function playbackDoor(recorded: readonly Recorded[], hide?: Hide, roleOf: RoleOf = () => 'other'): PlaybackDoor {
  const { items, count, roles, known } = findHideable(recorded, roleOf);
  const item = hide?.what === 'item' ? items[hide.position - 1] : undefined;
  if ((hide?.what === 'item' && !item) || (hide?.what === 'count' && !count)) throw new Error('There is nothing to hide in the recorded answers.');

  const change = (answer: DoorAnswer, n: number): { answer: DoorAnswer; changed: boolean } => {
    const body = hide ? readBody(answer) : null;
    let changed = false;
    // Only a page of the call we picked from can establish that the item was hidden.
    if (body && item && roles[n] === item.role && Array.isArray(body[item.name])) {
      const rows = body[item.name] as unknown[];
      const rest = rows.filter((row) => idOf(row) !== item.id);
      changed = rest.length < rows.length;
      body[item.name] = rest;
    } else if (body && hide?.what === 'count' && (!known || roles[n] === 'count-call') && isCount(body) && body.count > 0) {
      body.count -= 1;
      changed = true;
    }
    return { answer: changed ? { ...answer, body: JSON.stringify(body) } : answer, changed };
  };

  const waiting = new Map<string, { answer: DoorAnswer; changed: boolean }[]>();
  recorded.forEach(({ request, answer }, n) => {
    const key = question(request);
    waiting.set(key, [...(waiting.get(key) ?? []), change(answer, n)]);
  });

  const pageAfterTheLast = (request: DoorRequest): DoorAnswer | undefined => {
    const token = tokenOf(request);
    if (!item || token === null) return undefined;
    const list = question(request, true);
    const pages = recorded.filter((one, n) => (!known || roles[n] === 'new-call') && question(one.request, true) === list);
    if (pages.some((one) => tokenOf(one.request) === token)) return undefined;
    const last = pages.at(-1);
    const body = last ? readBody(last.answer) : null;
    const name = body ? listsIn(body)[0]?.[0] : undefined;
    if (!last || !body || name === undefined || body.nextPageToken !== token) return undefined;
    return { status: 200, headers: last.answer.headers, body: JSON.stringify({ [name]: [], isLast: true }) };
  };

  let hid: Hid | undefined;
  const door: Door = async (request) => {
    const next = waiting.get(question(request))?.shift() ?? { answer: pageAfterTheLast(request), changed: false };
    if (!next.answer) {
      throw new Refused({ method: request.method, path: plainText(request.path, 300), reason: 'bad-path', detail: 'This call was not recorded.' });
    }
    if (next.changed) {
      hid = item
        ? { what: 'item', inCall: item.path, role: item.role, position: item.position, tried: 1, itemSha256: sha256(item.text) }
        : { what: 'count', inCall: count!.path, role: count!.role, position: count!.value, tried: 1, itemSha256: sha256(String(count!.value)) };
    }
    return { ...next.answer, headers: { ...next.answer.headers } };
  };
  return Object.defineProperties(door, { hid: { get: () => hid }, key: { get: () => (hid?.what === 'item' ? item?.key : undefined) } }) as PlaybackDoor;
}
