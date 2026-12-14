import type { Entry, RunRecord } from '@bib/contracts';

// What is true about a retiring call on this site. It comes from the answers of this check and never from the calendar.
// One 410 speaks for one call on one site, and nothing else may say that Atlassian has switched it off.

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
