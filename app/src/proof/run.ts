import type { BoxRun, CallFacts, EntryPoint, Hid, Limits, Need, Pins, RunRecord, SourceFile, TapeEntry, Which } from '@bib/contracts';
import { runControls, runInBox, recordingDoor, readOnlyDoor, type Recorded } from '@bib/sandbox';
import type { AskJira } from '../jira/ask.ts';
import { guardJira, type Booked, type Guard } from '../jira/door.ts';
import { covers } from './covers.ts';
import type { Describer } from './describe.ts';
import type { ProofEngine } from './engine.ts';
import { argsSha256, filesSha256, sha256 } from './hash.ts';

// One read: the maker's function runs once in the sealed box, and what happened becomes a record for the verdict.

export interface ReadInput {
  which: Which;
  /** The exact files that the box runs, without types. Their hash goes into the record. */
  files: SourceFile[];
  patchSha256?: string;
  entry: EntryPoint;
  args: unknown[];
  facts: Pick<CallFacts, 'reads'>;
  pins: Pick<Pins, 'attemptId' | 'who' | 'now' | 'seed' | 'mustCatch'>;
  describer: Describer;
  engine: Pick<ProofEngine, 'canonical'>;
  ask: AskJira;
  points: number;
  /** What of it is booked already. A played read books nothing. */
  booked?: Booked;
  /** When this step must be over, on the clock of `clock`. The read and its hidden-item tests share it. */
  endsAt: number;
  clock: () => number;
  wait: (ms: number) => Promise<void>;
  /** For tests. A limit can only get tighter. */
  limits?: Partial<Limits>;
}

export interface Read {
  run: RunRecord;
  /** The tape is for our own use in this step. It never leaves it. */
  tape: TapeEntry[];
  recorded: readonly Recorded[];
  /** The first question to the old call, also when Jira never answered it. */
  firstOld?: Guard['firstOld'];
}

/** A read stops this long before its step must be over, so that the box can end and the record can be saved. */
const END_MS = 1_500;

const CUT_WHY: Record<keyof Limits, NonNullable<RunRecord['cutWhy']>> = {
  cpuMs: 'time',
  wallMs: 'time',
  maxTimers: 'time',
  memBytes: 'memory',
  maxCalls: 'calls',
  maxLog: 'size',
  maxRequestBytes: 'size',
  maxResultBytes: 'size',
};

const listed = <T>(values: readonly T[]): T[] => [...new Set(values)];

interface Around {
  /** Where the door ended the read, if it did. */
  guard?: Pick<Guard, 'cut' | 'failure'>;
  hid?: Hid;
  startedAt: number;
  ms: number;
  points: number;
}

/** From what the box says to what the verdict reads. Everything that went wrong is in it, also what the code hid. */
export function recordOf(box: BoxRun, input: Omit<ReadInput, 'ask' | 'points' | 'booked' | 'endsAt' | 'clock' | 'wait'>, around: Around): RunRecord {
  const { which, files, patchSha256, pins, args, facts, engine } = input;
  const { tape, refusals } = box;
  const tested = tape.filter(({ role }) => role !== 'other');
  const played = which === 'control';
  const totals = tape.filter(({ role, total }) => (role === 'old-call' || role === 'count-call') && total !== undefined);
  const askedAs = listed(tape.map(({ codeAskedAs }) => codeAskedAs));
  const state = box.state === 'ok' ? 'ok' : box.state === 'threw' ? 'error' : 'cut';
  const exact = state === 'ok' ? engine.canonical(box.tagged ?? '') : undefined;
  const failures = tape
    .filter(({ status, bodyValid }) => status < 200 || status > 299 || !bodyValid)
    .map(({ role, path, status }): RunRecord['failures'][number] => ({ role, path, status, kind: status < 200 || status > 299 ? 'status' : 'bad-body' }));
  if (around.guard?.failure) failures.push(around.guard.failure);
  const covered: Need[] = covers(tape, facts, pins.mustCatch);

  return {
    which,
    attemptId: pins.attemptId,
    executedSha256: filesSha256(files),
    ...(patchSha256 === undefined ? {} : { patchSha256 }),
    argsSha256: argsSha256(args),
    now: pins.now,
    seed: pins.seed,
    state,
    ...(exact?.ok ? { answerText: box.tagged as string, answerSha256: sha256(exact.text) } : {}),
    ...(exact && !exact.ok ? { notComparable: exact.why } : {}),
    ...(state === 'error' ? { error: `${box.errorName}: ${box.errorMessage}` } : {}),
    ...(state === 'cut' ? { cutWhy: around.guard?.cut ?? CUT_WHY[box.stoppedBy ?? 'wallMs'] } : {}),
    who: pins.who,
    usedOld: tape.some(({ role }) => role === 'old-call'),
    usedNew: tape.some(({ role }) => role === 'new-call' || role === 'count-call'),
    usedCount: tape.some(({ role }) => role === 'count-call'),
    failures,
    wantedWrites: refusals
      .filter(({ reason }) => reason === 'write')
      .map(({ method, path, bodySha256 }) => ({ method, path, bodySha256: bodySha256 ?? sha256('') })),
    refusals: refusals.filter(({ reason }) => reason !== 'write' && reason !== 'storage'),
    targetsSha256: listed(tested.map(({ targetSha256 }) => targetSha256)),
    ...(totals.length === 0 ? {} : { jiraTotal: totals.at(-1)?.total as number }),
    ...(around.hid ? { hid: around.hid } : {}),
    readStorage: refusals.some(({ reason }) => reason === 'storage'),
    codeAskedAs: askedAs.length > 1 ? 'both' : (askedAs[0] ?? 'user'),
    covers: covered,
    requests: played ? 0 : tape.length,
    items: tested.reduce((sum, { newItems }) => sum + newItems, 0),
    pointsEstimate: played ? 0 : around.points,
    ms: Math.round(around.ms),
    startedAt: new Date(around.startedAt).toISOString(),
  };
}

/** Runs the function once. Only the error that asks for access, and a box that can't start, come out as errors. */
export async function readOnce(input: ReadInput): Promise<Read> {
  const { files, entry, args, pins, describer, clock, endsAt } = input;
  const startedAt = clock();
  const guard = guardJira({ ...input, about: describer.about, endsAt: endsAt - END_MS });
  const recording = recordingDoor(readOnlyDoor(guard.door));
  const wallMs = Math.max(1, Math.min(input.limits?.wallMs ?? Infinity, endsAt - END_MS - startedAt));
  try {
    const box = await runInBox({
      files,
      entry,
      args,
      now: pins.now,
      seed: pins.seed,
      door: recording,
      describe: describer.describe(),
      limits: { ...input.limits, wallMs: Number.isFinite(wallMs) ? wallMs : 15_000 },
    });
    return { run: recordOf(box, input, { guard, startedAt, ms: clock() - startedAt, points: guard.spent }), tape: box.tape, recorded: recording.recorded, firstOld: guard.firstOld };
  } finally {
    // A question that still waits must not reach Jira after this step has answered.
    guard.close();
  }
}

/**
 * The tests that must fail: the same code again on the answers it just got, with one thing missing. Jira is not asked.
 * A test that has no time left is not there, and then nobody can say SAME.
 */
export interface Hidden {
  runs: RunRecord[];
  /** The key of the one item that a person picked, when Jira gave it one. For that person's eyes only: never kept. */
  key?: string;
}

export const hideAndRead = async (input: ReadInput, read: Read): Promise<RunRecord[]> => (await hide(input, read)).runs;

/**
 * The same for the test that is shown, when a person picked its item. `pick` is the place of that item. Only that
 * item is hidden, or the count is played one lower when the code never read that item.
 */
export const hidePicked = (input: ReadInput, read: Read, pick: number): Promise<Hidden> => hide(input, read, pick);

async function hide(input: ReadInput, read: Read, pick?: number): Promise<Hidden> {
  const { files, entry, args, pins, describer, clock, endsAt } = input;
  const { run, recorded } = read;
  if (run.state !== 'ok' || run.answerText === undefined) return { runs: [] };
  const startedAt = clock();
  const left = endsAt - END_MS - startedAt;
  // One run with nothing hidden, then one kind after the other. Each kind may try for `maxMs` and then end its last run.
  const share = Math.floor(left / (2 + 2 * pins.mustCatch.length));
  if (share < 300) return { runs: [] };
  const controls = await runControls({
    ...(pick === undefined ? {} : { pick }),
    files,
    entry,
    args,
    now: pins.now,
    seed: pins.seed,
    recorded,
    tagged: run.answerText,
    kinds: pins.mustCatch,
    describe: describer.describe,
    maxMs: Math.min(3_000, share),
    limits: { ...input.limits, wallMs: Math.min(5_000, share) },
  });
  const ms = clock() - startedAt;
  const runs = controls.flatMap(({ hid, run: box }) =>
    box && hid ? [recordOf(box, { ...input, which: 'control' }, { hid, startedAt, ms: ms / controls.length, points: 0 })] : [],
  );
  const key = pick === undefined ? undefined : controls[0]?.key;
  return key === undefined ? { runs } : { runs, key };
}
