import type { Pins, RunRecord, Verdict, Which } from '@bib/contracts';
import type { Reads } from '../store/index.ts';

// The order of a check: old, only the address changed, new with its hidden-item tests, old again. Then our own count, old
// a third time and the address-only code a second time. A new read that differs or fails is read once more.

/** What must be there before a read may start. The order is what makes equal answers mean something. */
const AFTER: Record<Which, Which[]> = {
  old: [],
  swap: ['old'],
  new: ['old'],
  old2: ['new'],
  old3: ['old2'],
  swap2: ['swap', 'old2'],
  new2: ['new', 'old2'],
  control: ['new'],
};

export const mayStart = (which: Which, reads: Reads): boolean => AFTER[which].every((name) => reads[name as keyof Reads] !== undefined);

/** Equal and good. Two reads that failed, or that can't be compared, never agree. */
const agrees = (a: RunRecord | undefined, b: RunRecord | undefined): boolean =>
  a?.state === 'ok' && b?.state === 'ok' && a.answerSha256 !== undefined && a.answerSha256 === b.answerSha256;

export type Step = Exclude<Which, 'control'> | 'walk' | 'finish';

/** The step that comes next. A page that was reloaded asks this too, so no finished read is made twice. */
export function nextStep(reads: Reads, walkDone: boolean, pins: Pick<Pins, 'holdsTotal'>): Step {
  for (const which of ['old', 'swap', 'new', 'old2'] as const) if (!reads[which]) return which;
  if (pins.holdsTotal && !walkDone) return 'walk';
  for (const which of ['old3', 'swap2'] as const) if (!reads[which]) return which;
  if (!agrees(reads.old, reads.new) && !reads.new2) return 'new2';
  return 'finish';
}

/** A board that somebody is editing gets five checks in a row. */
export const MAX_TRIES = 5;

/** Only moving data is worth another try by itself. A difference or a failure needs a person. */
export const worthAnotherTry = (verdict: Pick<Verdict, 'reason'>, triesSoFar: number): boolean => verdict.reason === 'data-moved' && triesSoFar < MAX_TRIES;
