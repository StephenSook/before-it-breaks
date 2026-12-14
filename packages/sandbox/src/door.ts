/// <reference lib="es2024.string" />
import { createHash } from 'node:crypto';
import type { Limits, Refusal } from '@bib/contracts';
import { ANSWER_HEADERS, MAX_PATH } from './sizes.ts';

// The door is the only way out of the box. This file holds the rule for what may go through it.

export interface DoorRequest {
  method: string;
  path: string;
  /** Who the maker's code asked as. We always ask as the signed-in person. */
  as: 'user' | 'app';
  body?: string;
}

export interface DoorAnswer {
  status: number;
  headers: Record<string, string>;
  body: string;
}

export type Door = (request: DoorRequest) => Promise<DoorAnswer>;

/** A door throws this when it does not let a request through. */
export class Refused extends Error {
  readonly refusal: Refusal;

  constructor(refusal: Refusal) {
    super(`The box refused ${refusal.method} ${refusal.path}: ${refusal.detail}`);
    this.name = 'Refused';
    this.refusal = refusal;
  }
}

/** A door throws this to end the whole run, for example when the points are used up. The run then says which limit it was. */
export class StopRun extends Error {
  readonly limit: keyof Limits;

  constructor(limit: keyof Limits) {
    super(`The run ends here: ${limit}`);
    this.name = 'StopRun';
    this.limit = limit;
  }
}

/** The only two POST calls that read and never write. The match is exact. */
export const READ_ONLY_POSTS: readonly string[] = ['/rest/api/3/search/jql', '/rest/api/3/search/approximate-count'];

/** Never looked up. It only lets the web address parser do its work, so we can see whether a path stays on one site. */
const SITE = 'https://jira.invalid';

export const sha256 = (text: string): string => createHash('sha256').update(text).digest('hex');

const short = (text: string, length: number): string => (text.length > length ? `${text.slice(0, length)}...` : text);

/**
 * Text from the maker's code, safe to write down: one line, no control characters, nothing that hides or turns letters
 * around, no half characters, not too long.
 */
export function plainText(value: unknown, length: number): string {
  return short(String(value).slice(0, length + 1).toWellFormed().replace(/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/gu, ' '), length);
}

/** An answer with only what the code may see, or nothing when it is no answer at all. */
export function cleanAnswer(given: DoorAnswer | null | undefined): DoorAnswer | null {
  if (!Number.isInteger(given?.status) || typeof given?.body !== 'string') return null;
  const headers: Record<string, string> = {};
  for (const [name, value] of Object.entries(given.headers ?? {})) {
    if (typeof value === 'string' && ANSWER_HEADERS.includes(name.toLowerCase())) headers[name.toLowerCase()] = value;
  }
  return { status: given.status, headers, body: given.body };
}

/**
 * A redirect names another address, and for a file that is often another host. To follow it would carry the person's
 * sign-in to a place that this check has never seen. So it counts as a call to another site. The real door must not follow
 * one by itself either: it asks with `redirect: 'manual'`.
 */
export function refuseRedirect({ method, path }: DoorRequest, status: number): Refusal | null {
  if (status < 300 || status > 399) return null;
  return { method, path: plainText(path, 300), reason: 'other-site', detail: 'Jira sent us to another address.' };
}

export type Checked = { ok: true; request: DoorRequest } | { ok: false; refusal: Refusal };

/**
 * Decides about one request. It trusts nothing in it. It changes nothing but the letter case of GET and how a query is written.
 *
 * Any read under /rest/ may go out, on purpose. The code belongs to the maker and asks as the maker, in the maker's own
 * Jira, so it sees nothing that the maker could not open. A list of allowed reads would only refuse honest apps. What it
 * may not do is change something, reach another site or be sent to one.
 */
export function checkRequest(raw: DoorRequest): Checked {
  const { method, path, body } = raw;
  const no = (reason: 'write' | 'bad-path', detail: string): Checked => ({
    ok: false,
    refusal: {
      method: plainText(method, 12),
      path: plainText(path, 300),
      reason,
      detail,
      ...(reason === 'write' ? { bodySha256: sha256(typeof body === 'string' ? body : '') } : {}),
    },
  });

  if (typeof method !== 'string' || typeof path !== 'string') return no('bad-path', 'The verb and the path must be text.');
  if (raw.as !== 'user' && raw.as !== 'app') return no('bad-path', 'We can ask only as the signed-in person.');
  const verb = /^(get|post)$/i.test(method) ? method.toUpperCase() : method;

  if (verb === 'POST') {
    if (!READ_ONLY_POSTS.includes(path)) return no('write', 'This call could change something.');
    if (typeof body !== 'string' || !isJsonObject(body)) return no('write', 'A search needs a JSON body.');
    return { ok: true, request: { method: verb, path, as: raw.as, body } };
  }
  if (verb !== 'GET') return no('write', 'Only reads go out of the box.');
  if (body !== undefined) return no('write', 'A read does not carry a body.');

  const checked = checkPath(path);
  if ('problem' in checked) return no(checked.write === true ? 'write' : 'bad-path', checked.problem);
  return { ok: true, request: { method: verb, path: checked.path, as: raw.as } };
}

function isJsonObject(text: string): boolean {
  try {
    const value: unknown = JSON.parse(text);
    return typeof value === 'object' && value !== null && !Array.isArray(value);
  } catch {
    return false;
  }
}

function checkPath(path: string): { path: string } | { problem: string; write?: true } {
  if (path.length > MAX_PATH) return { problem: `The path is longer than ${MAX_PATH} characters.` };
  if (!path.isWellFormed()) return { problem: 'The path holds half a character.' };
  // A web address parser drops tabs and new lines and turns a backslash into a slash, so these never reach it.
  if (/\p{Cc}/u.test(path)) return { problem: 'The path holds a control character.' };
  if (path.includes('\\')) return { problem: 'The path holds a backslash.' };
  if (path.includes('#')) return { problem: 'The path holds a #.' };

  const mark = path.indexOf('?');
  const place = mark < 0 ? path : path.slice(0, mark);
  if (!place.startsWith('/rest/')) return { problem: 'The path does not start with /rest/.' };
  if (!/^[\w\-.~!$&'()*+,=:@%/]+$/.test(place)) return { problem: 'The path holds a character we do not send.' };
  // No code may hide a dot, a slash, a percent sign or anything else that changes where the path goes.
  for (const code of place.match(/%.{0,2}/g) ?? []) {
    if (!/^%[0-9a-f]{2}$/i.test(code)) return { problem: 'The path holds a code that is cut off.' };
    if (!/[\w\-~ !$&'()*+,=:@\u0080-ÿ]/.test(String.fromCharCode(parseInt(code.slice(1), 16)))) {
      return { problem: `The path hides a character behind ${code}.` };
    }
  }
  const parts = place.slice(1).split('/');
  if (parts.slice(0, -1).includes('')) return { problem: 'The path holds two slashes in a row.' };
  if (parts.some((part) => /^\.+$/.test(part))) return { problem: 'The path holds a part made of dots.' };
  try {
    decodeURIComponent(place);
  } catch {
    return { problem: 'The path holds a code that means nothing.' };
  }

  const url = URL.parse(path, SITE);
  if (!url || url.origin !== SITE || url.pathname !== place || url.hash !== '' || url.username !== '') {
    return { problem: 'The path does not stay on your site.' };
  }
  for (const [name, value] of url.searchParams) {
    if (/^updateHistory$/i.test(name) && value !== 'false') return { problem: 'updateHistory leaves a mark on the account.', write: true };
    if (/^(_method|x-http-method(-override)?)$/i.test(name)) return { problem: 'The query asks for another verb.', write: true };
  }
  return { path: url.pathname + url.search };
}

export type ReadOnlyDoor = Door & { readonly refusals: readonly Refusal[] };

/** Lets only reads through. Everything else is refused and written down. */
export function readOnlyDoor(inner: Door): ReadOnlyDoor {
  const refusals: Refusal[] = [];
  const door: Door = async (request) => {
    const checked = checkRequest(request);
    if (!checked.ok) {
      refusals.push(checked.refusal);
      throw new Refused(checked.refusal);
    }
    const answer = await inner(checked.request);
    const redirect = refuseRedirect(checked.request, answer.status);
    if (redirect) {
      refusals.push(redirect);
      throw new Refused(redirect);
    }
    return answer;
  };
  return Object.assign(door, { refusals });
}
