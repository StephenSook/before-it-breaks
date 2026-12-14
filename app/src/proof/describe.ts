import type { CallRole, Entry, TapeEntry } from '@bib/contracts';
import type { CallNotes, Describe, DoorAnswer, DoorRequest } from '@bib/sandbox';
import { hashParts } from './hash.ts';

// Says what a question to Jira is about: the old call, the new call, the count call or something else, and which board,
// sprint, epic and filter it names. The same question gets the same target, whatever the address looks like.

export interface Asking {
  role: CallRole;
  /** Empty for `other`, because nobody compares those. */
  targetSha256: string;
  /** The ids in the address, by the names that the catalogue uses. */
  ids: Record<string, string>;
  /** The person's own query, without its order. */
  query: string;
  /** Every other filter, as `name=value`, in name order. */
  filters: string[];
}

export interface Describer {
  about(request: DoorRequest): Asking;
  /** Makes a new one for each run, because it remembers which items it has seen. */
  describe(): Describe;
  /** The same question, asked for our own count: the new call, the same filters, ids only. Null when we can't say. */
  walkPath(asking: Asking): string | null;
}

/** They say which page, which fields or which form, and not which items. */
const NOT_A_FILTER = new Set(['startat', 'maxresults', 'nextpagetoken', 'fields', 'fieldsbykeys', 'expand', 'properties', 'validatequery']);
/** One page of the new call can hold this many ids. */
export const WALK_PAGE = 5_000;

type Json = Record<string, unknown>;

function readObject(text: string | undefined): Json | null {
  try {
    const value: unknown = JSON.parse(text ?? '');
    return typeof value === 'object' && value !== null && !Array.isArray(value) ? (value as Json) : null;
  } catch {
    return null;
  }
}

/** Goes through a query and gives every letter that is not inside quotes, with the number of brackets around it. */
function* outside(jql: string): Generator<{ at: number; letter: string; depth: number }> {
  let quote = '';
  let depth = 0;
  for (let at = 0; at < jql.length; at++) {
    const letter = jql[at] as string;
    if (quote !== '') {
      if (letter === '\\') at++;
      else if (letter === quote) quote = '';
      continue;
    }
    if (letter === '"' || letter === "'") quote = letter;
    if (letter === ')') depth--;
    yield { at, letter, depth };
    if (letter === '(') depth++;
  }
}

/** True when these words start here and nothing is glued to the front of them. */
const wordsAt = (jql: string, at: number, words: RegExp): boolean => (at === 0 || /[\s)"']/.test(jql[at - 1] as string)) && words.test(jql.slice(at, at + 40));

/** The query without spaces around it and without its order. The order says which item comes first, not which items. */
export function withoutOrder(jql: string): string {
  for (const { at } of outside(jql)) if (wordsAt(jql, at, /^order\s+by\b/i)) return jql.slice(0, at).trim();
  return jql.trim();
}

/** `(a OR b)` becomes `a OR b`, when the first bracket belongs to the last one. */
function withoutBrackets(jql: string): string {
  const all = [...outside(jql)];
  const last = all.at(-1);
  if (all[0]?.letter !== '(' || last?.letter !== ')' || last.at !== jql.length - 1) return jql;
  return all.slice(0, -1).some(({ letter, depth }) => letter === ')' && depth === 0) ? jql : jql.slice(1, -1).trim();
}

/** `sprint = 5 AND a OR b` is another question than `sprint = 5 AND (a OR b)`. */
const hasOpenOr = (jql: string): boolean => [...outside(jql)].some(({ at, depth }) => depth === 0 && wordsAt(jql, at, /^or\b/i));

interface Template {
  method: string;
  parts: string[];
}

const template = (method: string, path: string): Template => ({ method, parts: path.split('/') });

/** The ids in this address, or null when it is another address. */
function match({ method, parts }: Template, request: { method: string; place: string }): Record<string, string> | null {
  const actual = request.place.split('/');
  if (request.method !== method || actual.length !== parts.length) return null;
  const ids: Record<string, string> = {};
  for (const [n, part] of parts.entries()) {
    const value = actual[n] as string;
    if (part.startsWith('{')) {
      // `none` is not an id. It has an entry of its own.
      if (value === '' || value === 'none') return null;
      ids[part.slice(1, -1)] = decodeURIComponent(value);
    } else if (part !== value) return null;
  }
  return ids;
}

interface CountCall extends Template {
  /** For example `sprint = {sprintId}`, when the count call has no address of its own for this list. */
  jql?: { left: string; id: string };
}

/** Reads the catalogue's words for a count call: `GET path`, `GET path?jql=...` or `POST path (jql: ...)`. */
function countCallOf(words: string | undefined): CountCall | null {
  const found = /^(GET|POST) ([^\s?]+)(?:\?jql=(.+)| \(jql: (.+)\))?$/.exec(words ?? '');
  if (!found) return null;
  const [, method = '', path = '', inPath, inBody] = found;
  const jql = inPath ?? inBody;
  if (jql === undefined) return template(method, path);
  const asks = /^(\w+) = \{(\w+)\}$/.exec(jql);
  return asks ? { ...template(method, path), jql: { left: asks[1] as string, id: asks[2] as string } } : null;
}

const NOTHING: Asking = { role: 'other', targetSha256: '', ids: {}, query: '', filters: [] };

const listOf = (body: Json | null): unknown[] | null => {
  const list = body?.issues ?? body?.values;
  return Array.isArray(list) ? list : null;
};

const wholeNumber = (value: unknown): number | undefined => (Number.isSafeInteger(value) && (value as number) >= 0 ? (value as number) : undefined);

/** Old workflows keep their id one level deeper. */
function idOf(row: unknown): string {
  const { id, key } = (typeof row === 'object' && row !== null ? row : {}) as Json;
  const inner = typeof id === 'object' && id !== null ? (id as Json).entityId : id;
  if (typeof inner === 'string' || typeof inner === 'number') return `id ${inner}`;
  return typeof key === 'string' ? `key ${key}` : `text ${JSON.stringify(row)}`;
}

const isReal = (value: unknown): boolean => value !== undefined && value !== null && value !== '' && !(Array.isArray(value) && value.length === 0);

const at = (row: unknown, path: string): unknown =>
  path.split('.').reduce<unknown>((value, name) => (typeof value === 'object' && value !== null ? (value as Json)[name] : undefined), row);

/** `fieldPaths` are the fields that the maker's code reads from each item, for example `fields.summary`. */
export function makeDescriber(entry: Entry, fieldPaths: readonly string[]): Describer {
  const isSearch = entry.family === 'search';
  // A search can be asked with either verb, and both ask the same.
  const both = (path: string): Template[] => (isSearch ? [template('GET', path), template('POST', path)] : [template(entry.method, path)]);
  const olds = both(entry.path);
  const news = entry.replacement ? both(entry.replacement.path) : [];
  const count = countCallOf(entry.countCall);

  const target = (ids: Record<string, string>, query: string, filters: string[]): string =>
    hashParts([entry.family ?? entry.id, ...Object.keys(ids).sort().map((name) => `${name}=${ids[name]}`), `query ${query}`, ...filters]);

  const about = ({ method, path, body }: DoorRequest): Asking => {
    const [place = '', search = ''] = path.split(/\?(.*)/s);
    const request = { method, place };
    const params: [string, string][] =
      method === 'POST'
        ? Object.entries(readObject(body) ?? {}).map(([name, value]) => [name, typeof value === 'string' ? value : JSON.stringify(value)])
        : [...new URLSearchParams(search)];
    let query = withoutOrder(params.filter(([name]) => name === 'jql').map(([, value]) => value).join(' AND '));
    const filters = params
      .filter(([name, value]) => name !== 'jql' && !NOT_A_FILTER.has(name.toLowerCase()) && !(entry.family === 'workflow-search' && name === 'scope' && value === 'GLOBAL'))
      .map(([name, value]) => `${name}=${value}`)
      .sort();
    const first = (templates: Template[]) => templates.map((one) => match(one, request)).find((ids) => ids !== null);
    const say = (role: CallRole, ids: Record<string, string>): Asking => ({ role, targetSha256: target(ids, query, filters), ids, query, filters });

    const old = first(olds);
    if (old) return say('old-call', old);
    const fresh = first(news);
    if (fresh) return say('new-call', fresh);
    const counted = count && match(count, request);
    if (!counted) return NOTHING;
    if (count.jql) {
      // `sprint = 5 AND (status = Done)` asks about sprint 5 with the filter `status = Done`.
      const found = new RegExp(`^${count.jql.left}\\s*=\\s*("?)([\\w-]+)\\1(?:\\s+AND\\s+(.+))?$`, 'is').exec(query);
      const rest = (found?.[3] ?? '').trim();
      if (found && !hasOpenOr(rest)) {
        counted[count.jql.id] = found[2] as string;
        query = withoutOrder(withoutBrackets(rest));
      }
    }
    return say('count-call', counted);
  };

  const describe = (): Describe => {
    const seen = new Set<string>();
    return (request: DoorRequest, answer: DoorAnswer): CallNotes => {
      const { role, targetSha256 } = about(request);
      const good = answer.status >= 200 && answer.status <= 299;
      const body = good ? readObject(answer.body) : null;
      const list = listOf(body) ?? [];
      const tested = role === 'old-call' || role === 'new-call';
      const ids = list.map(idOf);
      const fresh = new Set(ids.filter((id) => !seen.has(`${role} ${targetSha256} ${id}`)));
      for (const id of fresh) seen.add(`${role} ${targetSha256} ${id}`);
      const total = role === 'count-call' ? wholeNumber(body?.count) : tested ? wholeNumber(body?.total) : undefined;
      const pageSize = wholeNumber(body?.maxResults);
      const startAt = wholeNumber(body?.startAt);
      const scopes = entry.family === 'workflow-search' && tested ? list.map((row) => (role === 'old-call' || at(row, 'scope.type') === 'GLOBAL' ? 'global' : 'project') as 'global' | 'project') : [];
      return {
        role,
        targetSha256,
        ...(total === undefined ? {} : { total }),
        ...(pageSize === undefined ? {} : { pageSize }),
        items: list.length,
        newItems: fresh.size,
        ...(scopes.length > 0 ? { scopesSeen: [...new Set(scopes)] } : {}),
        fieldsSeen: tested ? fieldPaths.filter((path) => list.some((row) => isReal(at(row, path)))) : [],
        idsSha256: hashParts([...ids].sort()),
        ended: tested && (body?.isLast === true || (role === 'old-call' && total !== undefined && startAt !== undefined && startAt + list.length >= total)),
      };
    };
  };

  const walkPath = ({ ids, query, filters }: Asking): string | null => {
    const path = entry.replacement?.path;
    if (path === undefined || entry.family === 'workflow-search') return null;
    let known = true;
    const place = path.replace(/\{(\w+)\}/g, (_, name: string) => {
      known &&= ids[name] !== undefined;
      return encodeURIComponent(ids[name] ?? '');
    });
    if (!known) return null;
    const search = new URLSearchParams(filters.map((filter) => filter.split(/=(.*)/s).slice(0, 2) as [string, string]));
    if (query !== '') search.set('jql', query);
    search.set('fields', 'id');
    search.set('maxResults', String(WALK_PAGE));
    return `${place}?${search}`;
  };

  return { about, describe, walkPath };
}

/** The target of every read that asked nothing. It is never the target of a real question. */
export const NO_TARGET = hashParts(['nothing was asked']);

/** The question that the first old call asked. */
export const firstAsked = (tape: readonly TapeEntry[]): TapeEntry | undefined => tape.find(({ role }) => role === 'old-call');
