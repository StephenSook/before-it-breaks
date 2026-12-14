import { StopRun, type Door, type DoorAnswer, type DoorRequest } from '@bib/sandbox';
import type { CallRole, RunRecord } from '@bib/contracts';
import type { Asking } from '../proof/describe.ts';
import { sha256 } from '../proof/hash.ts';
import { WHO_AM_I, wantsAccess, type AskJira } from './ask.ts';

// The door between one read and the live Jira. It asks as the signed-in person, waits once when Jira says slow down, and
// ends a read that turns in a circle or costs too much.

/** The same question with the same answer may come this often. Code that asks more often is stuck. */
const SAME_AGAIN = 3;

export interface GuardInput {
  ask: AskJira;
  about: (request: DoorRequest) => Asking;
  /** What this read may still cost. */
  points: number;
  /** When this read ends, on the clock of `clock`. A wait that does not fit before it is not started. */
  endsAt: number;
  clock: () => number;
  wait: (ms: number) => Promise<void>;
  /** The points of this hour that are kept free for this read. A read without it is not counted. */
  booked?: Booked;
}

export interface Booked {
  points: number;
  /** How long the list behind this target is, as Jira told us before. Infinity when we never asked. */
  listOf: (targetSha256: string) => number;
  /** Books some more. False when this hour has no room left. */
  more: (points: number) => Promise<boolean>;
}

export interface Guard {
  door: Door;
  /** Why the door ended the read, when it did. */
  readonly cut: RunRecord['cutWhy'] | undefined;
  /** The answer that made the door end the read. The box never saw it. */
  readonly failure: { role: CallRole; path: string; status: number; kind: 'status' } | undefined;
  /** What this read has cost so far. A question without an answer counts as the most that it can cost, when points are booked. */
  readonly spent: number;
  /** The first question to the old call. The tape has it only when Jira answered. */
  readonly firstOld: { method: string; path: string; targetSha256: string } | undefined;
  /** After this, nothing goes out any more, also when a question is still waiting. */
  close(): void;
}

/** What one answer costs: 1 point for the call and 1 for each item. Atlassian prints no number, so this is our estimate. */
export function pointsOf({ status, body }: DoorAnswer): number {
  if (status < 200 || status > 299) return 1;
  try {
    const { issues, values } = JSON.parse(body) as { issues?: unknown; values?: unknown };
    const list = issues ?? values;
    return 1 + (Array.isArray(list) ? list.length : 1);
  } catch {
    return 1;
  }
}

/** Seconds, or a date. */
export function retryAfterMs(headers: Record<string, string>, now: number): number | undefined {
  const value = Object.entries(headers).find(([name]) => name.toLowerCase() === 'retry-after')?.[1]?.trim();
  if (value === undefined || value === '') return undefined;
  const ms = /^\d+$/.test(value) ? Number(value) * 1000 : Date.parse(value) - now;
  return Number.isFinite(ms) ? Math.max(0, ms) : undefined;
}

/** Asks once, and once more after the wait that Jira names. `busy` says that Jira still has no time for us. */
export async function askPatiently(
  request: Parameters<AskJira>[0],
  { ask, endsAt, clock, wait }: Pick<GuardInput, 'ask' | 'endsAt' | 'clock' | 'wait'>,
): Promise<{ answer: DoorAnswer; busy: boolean }> {
  const answer = await ask(request);
  if (answer.status !== 429) return { answer, busy: false };
  const ms = retryAfterMs(answer.headers, clock());
  if (ms === undefined || clock() + ms >= endsAt) return { answer, busy: true };
  await wait(ms);
  const again = await ask(request);
  return { answer: again, busy: again.status === 429 };
}

/** The ids in an answer, as one hash. Undefined when it holds no items. */
function pageOf({ body }: DoorAnswer): string | undefined {
  try {
    const { issues, values } = JSON.parse(body) as { issues?: { id?: unknown }[]; values?: { id?: unknown }[] };
    const list = issues ?? values;
    return Array.isArray(list) && list.length > 0 ? sha256(JSON.stringify(list.map((row) => row?.id ?? row))) : undefined;
  } catch {
    return undefined;
  }
}

/** Jira's page when a question names no size, and the largest page that it gives. */
const PAGE = 50;
const LARGEST_PAGE = 5_000;
/** A read that has to book more books at least this much, so that it does not have to ask for each small call. */
export const MORE = 100;

/** How many items a question asks for at once. Of two sizes the larger one counts. */
function sizeAsked({ path, body }: DoorRequest): number {
  const sizes: unknown[] = new URLSearchParams(path.split(/\?(.*)/s)[1] ?? '').getAll('maxResults');
  if (body !== undefined) sizes.push((JSON.parse(body) as Record<string, unknown>).maxResults);
  const asked = Math.max(...sizes.map(Number).filter((size) => size > 0), 0);
  return asked === 0 ? PAGE : Math.min(asked, LARGEST_PAGE);
}

const MOVES = ['startAt', 'nextPageToken'];

/** The question without the parts that only say where the page starts. */
function withoutPlace({ method, path, body }: DoorRequest): unknown {
  const params: [string, unknown][] = [...new URLSearchParams(path.split(/\?(.*)/s)[1] ?? '')];
  if (body !== undefined) params.push(...Object.entries(JSON.parse(body) as Record<string, unknown>));
  return [method, params.filter(([name]) => !MOVES.includes(name)).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))];
}

export function guardJira(input: GuardInput): Guard {
  const { about, points, booked } = input;
  let spent = 0;
  /** What is booked for this read, and what the questions that still wait for an answer can cost at most. */
  let room = booked?.points ?? Infinity;
  let waiting = 0;
  /** For each list: how many of its items this read has. */
  const got = new Map<string, number>();
  let open = true;
  let allowed = false;
  let cut: RunRecord['cutWhy'];
  let failure: Guard['failure'];
  let firstOld: Guard['firstOld'];
  /** For each list: which addresses gave which page. */
  const pages = new Map<string, Map<string, number>>();

  const listIn = ({ role, targetSha256 }: Asking): string => `${role} ${targetSha256}`;
  /** The most that the answer to this question can cost. */
  const mostFor = (request: DoorRequest, asking: Asking): number => {
    if (asking.role === 'count-call') return 2;
    const size = sizeAsked(request);
    if (!booked || asking.role === 'other') return 1 + size;
    const [length, had] = [booked.listOf(asking.targetSha256), got.get(listIn(asking)) ?? 0];
    // Code that has the whole list and still asks may be at its start again.
    return 1 + Math.min(size, had < length ? length - had : length);
  };

  const end = (why: NonNullable<RunRecord['cutWhy']>): never => {
    cut ??= why;
    throw new StopRun('maxCalls');
  };
  const mustBeOpen = (): void => {
    if (!open) throw new Error('This read is over.');
  };
  const ask: AskJira = async (request) => {
    mustBeOpen();
    return input.ask(request);
  };
  const wait = async (ms: number): Promise<void> => {
    await input.wait(ms);
    mustBeOpen();
  };

  /** A person who has not allowed the app and a permission that the app lacks throw the same error. One more question tells them apart. */
  const isMissingPermission = async (): Promise<boolean> => {
    if (allowed) return true;
    try {
      allowed = (await ask({ method: 'GET', path: WHO_AM_I })).status === 200;
      return allowed;
    } catch {
      return false;
    }
  };

  let funding: Promise<boolean> | undefined;
  const read: Door = async (request) => {
    if (spent >= points) return end('points');
    const { method, path, body } = request;
    const asking = about(request);
    if (asking.role === 'old-call') firstOld ??= { method, path, targetSha256: asking.targetSha256 };
    // Points are booked before they are spent. The estimate of a check knows its list, but not what else the code asks for.
    const most = mostFor(request, asking);
    while (booked && spent + waiting + most > room) {
      const extra = Math.max(MORE, spent + waiting + most - room);
      funding ??= booked.more(extra).then(granted => {
        if (granted) room += extra;
        return granted;
      }).finally(() => { funding = undefined; });
      if (!(await funding)) return end('points');
      mustBeOpen();
    }
    waiting += most;
    let given: Awaited<ReturnType<typeof askPatiently>>;
    try {
      given = await askPatiently({ method, path, ...(body === undefined ? {} : { body }) }, { ...input, ask, wait });
    } catch (error) {
      // Forge asks for access before anything goes out. After any other error Jira may have done all of the work.
      if (!wantsAccess(error)) spent += most;
      if (wantsAccess(error) && (await isMissingPermission())) throw new Error('This app lacks the permission for this call.', { cause: error });
      throw error;
    } finally {
      waiting -= most;
    }
    const { answer, busy } = given;
    allowed ||= answer.status === 200;
    const cost = pointsOf(answer);
    spent += cost;
    got.set(listIn(asking), (got.get(listIn(asking)) ?? 0) + cost - 1);
    if (busy) {
      failure = { role: asking.role, path, status: answer.status, kind: 'status' };
      return end('rate');
    }
    // With only the address changed, some loops read the first page for ever. Each round has another address and the same items.
    const page = asking.role === 'other' ? undefined : pageOf(answer);
    if (page !== undefined) {
      const list = JSON.stringify([asking.role, asking.targetSha256, page, withoutPlace(request)]);
      const address = `${path} ${body ?? ''}`;
      const from = pages.get(list) ?? new Map<string, number>();
      pages.set(list, from);
      from.set(address, (from.get(address) ?? 0) + 1);
      if (from.size > 1 || (from.get(address) ?? 0) > SAME_AGAIN) return end('calls');
    }
    return answer;
  };

  // A size or a previous count can be stale. Leave room for every outstanding page to be full.
  // Near the limit wait for real costs before letting one final page cross it.
  const pending = new Set<Promise<void>>();
  const door: Door = async request => {
    while (pending.size && spent + pending.size * (LARGEST_PAGE + 1) >= points) {
      await Promise.race(pending);
      mustBeOpen();
    }
    const result = read(request);
    const done = () => { pending.delete(finished); };
    const finished = result.then(done, done);
    pending.add(finished);
    return result;
  };

  return {
    door,
    get cut() {
      return cut;
    },
    get failure() {
      return failure;
    },
    get spent() {
      return spent + waiting;
    },
    get firstOld() {
      return firstOld;
    },
    close() {
      open = false;
    },
  };
}

