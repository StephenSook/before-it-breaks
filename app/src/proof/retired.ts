import type { Entry, EntryPoint, RunRecord } from '@bib/contracts';
import { WHO_AM_I, type AskJira } from '../jira/ask.ts';
import { Plain } from '../plain.ts';
import type { Describer } from './describe.ts';

// What is true about a retiring call on this site. It comes from the answers of this check and never from the calendar.
// One 410 speaks for one call on one site, and nothing else may say that Atlassian has switched it off.
// The last part plays that day for a person who looks before it comes.

export type OldCall =
  | { says: 'answers' }
  /** A 410 came back. `at` is when that read began. */
  | { says: 'switched-off'; at: string }
  /** No 410, but the same person got the list from the new call and not from this one. */
  | { says: 'no-longer-answers'; at: string }
  /** No permission, a timeout, an error: it can be anything, so we say nothing about the call. */
  | { says: 'unknown' };

type Seen = Pick<RunRecord, 'which' | 'state' | 'usedOld' | 'usedNew' | 'failures' | 'items' | 'startedAt'>;

/** Calls that are gone also answer like this, with no word about it. A board that a person can't open does the same. */
const SILENT: readonly number[] = [401, 404];

const statuses = (run: Seen, role: 'old-call'): number[] => run.failures.filter((failure) => failure.role === role).map(({ status }) => status);

export function oldCallIn(reads: readonly Seen[], listed: Entry['status']): OldCall {
  const olds = reads.filter(({ which }) => which === 'old' || which === 'old2' || which === 'old3');
  const gone = olds.find((run) => statuses(run, 'old-call').includes(410));
  if (gone) return { says: 'switched-off', at: gone.startedAt };
  if (olds.some((run) => run.usedOld && statuses(run, 'old-call').length === 0)) return { says: 'answers' };

  const silent = olds.every((run) => run.items === 0 && statuses(run, 'old-call').length > 0 && statuses(run, 'old-call').every((status) => SILENT.includes(status)));
  // Only items from the new call show that this person can open the list. An empty answer does not.
  const opens = reads.some((run) => (run.which === 'new' || run.which === 'new2') && run.state === 'ok' && run.usedNew && run.failures.length === 0 && run.items > 0);
  const first = olds[0];
  return first && silent && opens && listed !== 'withdrawn' ? { says: 'no-longer-answers', at: first.startedAt } : { says: 'unknown' };
}

const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];

/** `2027-01-30T15:04:05.000Z` becomes `15:04 UTC on 30 January 2027`. */
export function timeOf(iso: string): string {
  const at = new Date(iso);
  return `${at.toISOString().slice(11, 16)} UTC on ${at.getUTCDate()} ${MONTHS[at.getUTCMonth()]} ${at.getUTCFullYear()}`;
}

/** The sentence for a person, or nothing when these answers prove nothing about the call. */
export function sayOldCall(old: OldCall): string | null {
  if (old.says === 'switched-off') return `This site answered 410 at ${timeOf(old.at)}. Atlassian has switched this call off here.`;
  return old.says === 'no-longer-answers' ? 'This old call no longer answers.' : null;
}

// --- the day itself, played ---------------------------------------------------------------------------------------------

/** Where the answers of a check come from. Only `live` can ever be a proof, get a signature or become a work item. */
export type Origin = 'live' | 'recorded' | 'simulated';

/** On every screen, in every sentence and in every answer of a played check. */
export const SIMULATED = 'Simulated. No live request.';

/** A round number that no real board is mistaken for. */
export const PLAYED_ITEMS = 120;

/**
 * A pretend Jira on the day when the old call is gone, so that a person can see that day before it comes. The old call
 * always answers 410, so nothing that is played can end as a proof. Not one question leaves our function.
 */
export function playedJira(about: Describer['about']): AskJira {
  const json = (status: number, value: unknown) => ({ status, headers: { 'content-type': 'application/json' }, body: JSON.stringify(value) });
  const item = (n: number) => ({ id: String(n), key: `PLAY-${n}`, fields: { summary: `Simulated item ${n}`, status: { name: 'To Do' } } });
  return async ({ method, path, body }) => {
    if (path === WHO_AM_I) return json(200, { accountType: 'atlassian' });
    const { role } = about({ method, path, as: 'user', ...(body === undefined ? {} : { body }) });
    if (role === 'old-call') return json(410, { errorMessages: ['The requested API has been removed.'], errors: {} });
    if (role === 'count-call') return json(200, { count: PLAYED_ITEMS });
    if (role !== 'new-call') return json(404, { errorMessages: [SIMULATED], errors: {} });
    const asked = method === 'POST' ? new Map(Object.entries(JSON.parse(body ?? '{}') as object).map(([name, value]) => [name, String(value)])) : new URLSearchParams(path.split(/\?(.*)/s)[1] ?? '');
    const from = Number(asked.get('nextPageToken') ?? 0);
    const size = Math.max(1, Number(asked.get('maxResults') ?? 50));
    const issues = Array.from({ length: Math.max(0, Math.min(size, PLAYED_ITEMS - from)) }, (_, n) => item(from + n + 1));
    const more = from + issues.length < PLAYED_ITEMS;
    return json(200, { issues, isLast: !more, ...(more ? { nextPageToken: String(from + issues.length) } : {}) });
  };
}

/** Inputs for a played check. No real board is asked, so any id will do. */
export function playedArgs({ params }: Pick<EntryPoint, 'params'>): unknown[] {
  return params.map(({ kind }) => {
    if (kind === 'board' || kind === 'sprint' || kind === 'epic') return '1';
    if (kind === 'jql') return 'created >= "2000-01-01"';
    throw new Plain('We can not play this one. The function needs inputs that only you know.');
  });
}
