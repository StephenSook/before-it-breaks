// The one journey, as plain data and plain functions. No screen code in here, so a test can walk it without a browser.
import type { BestInput, CallFacts, Entry, Level, RepairOutcome, ScanReport, ScanSource, StepResult, Verdict, Which } from '@bib/contracts';
import { SLOW_MS, ask, type Asked, type Backend, type More, type Origin, type Plant, type Space, type Timers, type Watch } from './calls.ts';
import { FOLDER_LIMIT_BYTES, type Held } from './files.ts';
import { entryNamed, entryOf, hasPassed } from './schedule.ts';
import { KEY_REASON } from './sendable.ts';
import { CHANGE, FIND, HAND, NOT_RUN, OPEN, ORIGIN, PLANT, PLAY, PRACTICE, PROVE, STOP, TEST, VERDICT, WATCH, callOnly, couldNotRead, counted, found, notSent, number, tested, type Next, type NotProven } from './words.ts';

export type Stage = 'open' | 'find' | 'pick' | 'prove' | 'change' | 'receipt' | 'hand' | 'watch';

/** Something that stops the journey until the person acts. */
export type Stop =
  | { kind: 'allow' }
  | { kind: 'no-reply' }
  | { kind: 'cleanup' }
  /** `say` is a sentence of our backend, when it gave one. It is more exact than the general one. */
  | { kind: 'failed'; say?: string }
  | { kind: 'no-repo'; says?: string }
  | { kind: 'no-input'; none: 'empty-site' | 'one-page' | 'too-big' }
  | { kind: 'too-many-points'; pointsEstimate: number; limit: number };

export type Busy = 'scan' | 'repair' | 'board' | 'practice' | 'work' | 'watch';

/** One test that must fail: the repaired code read again, on answers played back with one thing changed. */
export interface Test {
  /** `item`: one row is gone from the list. `count`: the count is one lower and the list is whole. */
  what: 'item' | 'count';
  /** The number the repaired code gave in this test, when it gives a number, and how many rows it brought. */
  shown: number | null;
  rows: number;
  /** True when that number is the one it gave without the test. Then only a look at each item can notice the loss. */
  sameTotal: boolean;
  /** Which item was hidden, counted from 1. Null when the engine did not say, and for the count. */
  position: number | null;
  /** True when the answer came out different, so the check noticed. */
  caught: boolean;
}

/** The tests of one check and the one that is on the screen now. A person sees them one after the other. */
export interface Hidden {
  tests: Test[];
  at: number;
}

/** What a check is about, and whether Jira is asked. The page always starts with the code and a live check. */
export interface Mode {
  scope: 'code' | 'call';
  play410: boolean;
  /** One fault put into the repair of our own sample on purpose. The check is live and must not read the same. */
  planted?: Plant;
}

export interface Proof {
  proofId: string;
  /** Where its answers come from. Anything but `live` is labelled on every screen and proves nothing. */
  origin: Origin;
  /** The fault that a person put into this repair on purpose, if any. Named on every screen, never signed. */
  planted: Plant | null;
  scope: Mode['scope'];
  /** The last signed result of the same question, when this check could not prove one. */
  before: More['finishProof']['before'] | null;
  pointsEstimate: number;
  attempt: number;
  reads: Partial<Record<Which, StepResult>>;
  /** The day the old call stops, as this person's own Jira sent it with the old answer. Null when it sent none. */
  sunset: string | null;
  controls: StepResult[];
  /** What we are waiting for now, and since when. */
  asking: Which | 'walk' | 'finish' | null;
  since: number;
  slow: boolean;
  /** Our own count so far. Null until the first page is in. */
  counted: number | null;
  countDone: boolean;
  verdict: Verdict | null;
  swap: Verdict | null;
  receipt: string | null;
  /** Reads that failed outright. The verdict says what that means. */
  missing: Which[];
  /** A step gave no reply. The page then says NOT PROVEN itself, at once. */
  notFinished: boolean;
  hidden: Hidden | 'asking' | null;
}

/** One call that the person's agent found and that waits for the person's own yes or no. */
export type Pending = Awaited<ReturnType<Backend['pendingWork']>>[number];

export type Work =
  /** `by` is who asked for it. A proposal from an agent never looks like one the person made, and never looks approved. */
  | { at: 'proposed'; proposalId: string; preview: string; by: 'you' | 'agent' }
  | { at: 'made'; key: string; say: string }
  | { at: 'refused'; why: string }
  | { at: 'rejected' };

export interface Practice {
  batchId: string;
  projectId?: string;
  name?: string;
  closing?: boolean;
  made: number;
  ready: boolean;
  /** What the board's list held before, and what each way to count says now. The page shows both while it waits. */
  before?: number;
  seen?: More['makePractice']['seen'];
  /** The items that were left, each with the reason. */
  kept?: { key: string; why: string }[];
  note?: string;
  taken?: number;
  removed?: { removed: number; left: number | null };
}

export interface State {
  stage: Stage;
  busy: { what: Busy; slow: boolean } | null;
  stop: Stop | null;
  /**
   * True from the press on the sample app until its check starts or something stops it. The page then goes from the
   * scan to the three answers by itself, on the board we would have offered, with the fast repair.
   */
  auto: boolean;
  appName: string;
  /** True for our own sample app. Only its repair may be broken on purpose. */
  sample: boolean;
  scan: { scanId: string; report: ScanReport } | null;
  /** Files the browser kept on this computer, for example keys and tool folders. */
  left: { path: string; why: string }[];
  /** Paths among them that the person can still send after reading the reason. */
  held: string[];
  callId: string | null;
  level: Level;
  repair: RepairOutcome | null;
  input: Extract<BestInput, { args: unknown[] }> | null;
  proof: Proof | null;
  patchSaved: boolean;
  practice: Practice | null;
  /** The spaces that can take practice items, or why none can. Null until the person asks. */
  spaces: { list: Space[]; why: string | null } | null;
  work: Work | null;
  /** The spaces that can take a work item, for a page that was not opened from one. Null until they are read. */
  targets: { id: string; name: string; key: string }[] | null;
  /** The space the person picked among them. */
  target: string | null;
  /** What the person's agent proposed and nobody has decided yet. */
  pending: Pending[];
  /** What the daily read of Atlassian's pages holds. Null until our backend has given it, and when it can't. */
  watch: Watch | null;
  /** A live 410 was seen on this site, so no screen may promise a date any more. */
  gone: boolean;
  /** What the live region reads out. `n` goes up with every new line, so the same words can be said twice. */
  said: { text: string; n: number };
}

export interface Site {
  /** The space this page was opened from, if any. */
  project: { id: string; key: string } | null;
  /** The catalogue that ships with the app. */
  entries: Entry[];
}

/** How many files stayed on the computer because they may hold a key. Code in them was not checked. */
export const heldBack = (left: { why: string }[]): number => left.filter(({ why }) => why === KEY_REASON).length;

/**
 * The headline of a scan: how many calls stop, and when, from the catalogue and today's date.
 * It never says that nothing stops while a call could not be read or a file was not sent.
 */
export function headline(report: ScanReport, entries: Entry[], now: number, gone: boolean, held = 0): string {
  // A call that we can't repair stops all the same, so it counts here.
  const stopping = [...report.calls.map((call) => call.call.entryId), ...report.reportOnly.map((call) => call.entryId)];
  if (stopping.length === 0) {
    if (report.unreadable.length > 0) return couldNotRead(report.unreadable.length);
    if (held > 0) return notSent(held);
    return report.filesRead === 0 ? FIND.noCode : FIND.nothing;
  }
  // One date in the headline only when every call found shares it. If not, each row shows its own.
  const dates = new Set(stopping.map((id) => entryNamed(entries, id)?.planFor ?? null));
  const [only = null] = dates;
  const date = dates.size === 1 ? only : null;
  const passed = hasPassed(date, now);
  // A call that was switched off early is not past its date, and it does not wait for that date either.
  return found(stopping.length, stopping.length + report.otherAtlassianCalls, gone && !passed ? null : date, passed);
}

const START: State = {
  stage: 'open',
  busy: null,
  stop: null,
  auto: false,
  appName: '',
  sample: false,
  scan: null,
  left: [],
  held: [],
  callId: null,
  level: 'cheap',
  repair: null,
  input: null,
  proof: null,
  patchSaved: false,
  practice: null,
  spaces: null,
  work: null,
  targets: null,
  target: null,
  pending: [],
  watch: null,
  gone: false,
  said: { text: '', n: 0 },
};

export const callOf = (state: State): CallFacts | undefined => state.scan?.report.calls.find((call) => call.id === state.callId);

/**
 * What has to stand on every screen while this result is open, and not only beside the verdict. The page draws it above
 * each step, so no screen can leave it out.
 */
export function labelsOf({ proof, stage }: Pick<State, 'proof' | 'stage'>): string[] {
  if (proof === null) return [];
  // The verdict of such a check ends with the same words, so they are not said twice on that one screen.
  const told = stage === 'prove' && proof.verdict?.scope === 'call' && (proof.hidden === null || proof.hidden === 'asking');
  return [...(proof.planted === null ? [] : [PLANT.label]), ...(proof.origin === 'live' ? [] : [ORIGIN[proof.origin]]), ...(proof.scope === 'call' && !told ? [NOT_RUN] : [])];
}

/** Why our checker can't run the code, when one of these ends a check. */
const CANT_RUN: readonly string[] = ['not-pinned', 'tried-to-change-jira', 'reads-saved-settings', 'not-comparable'];

/** What the person has to type before the calls alone can be compared. Empty when we can pick the board or the sprint. */
export function typedInputs(call: CallFacts, entries: Entry[]): ('id' | 'query')[] {
  const ids = [...(entryOf(entries, call)?.path ?? '').matchAll(/\{(\w+)\}/g)].map(([, name]) => name);
  const query = call.params.jql.kind !== 'none';
  if (!query && ids.length === 1 && (ids[0] === 'boardId' || ids[0] === 'sprintId')) return [];
  return [...ids.map(() => 'id' as const), ...(query ? ['query' as const] : [])];
}

/**
 * Whether this call can be compared without the code: we can't run the code, or we refused to change it, and the facts
 * say everything about the call. Never for an app that signs in the Connect way. The backend checks all of it again.
 */
export function offersCalls(state: State): boolean {
  const call = callOf(state);
  if (!call || call.refusalFacts.connectSignIn || call.call.method !== 'GET' || call.call.family === 'workflow-search') return false;
  const { startAt, maxResults, fields, jql } = call.params;
  if (startAt.kind === 'fixed' || startAt.kind === 'from-caller' || maxResults.kind === 'from-caller' || fields.kind === 'built') return false;
  if (call.call.family === 'search' && jql.kind === 'none') return false;
  const { proof, repair } = state;
  if (proof) return proof.scope === 'code' && proof.origin === 'live' && (CANT_RUN.includes(proof.verdict?.reason ?? '') || Object.values(proof.reads).some(({ run }) => run.refusals.some(({ reason }) => reason === 'missing-part' || reason === 'other-site')));
  if (repair?.kind === 'refused') return repair.code !== 'X11' && repair.code !== 'X12';
  // A function with inputs that only its maker knows can't be asked anything.
  const params = state.scan?.report.entries[call.id]?.params ?? [];
  return !(params.length === 1 && ['board', 'sprint', 'jql'].includes(params[0]?.kind ?? ''));
}

/** True when the choice between the fast count and counting every item means something for this call. */
export const countsTotal = (call: CallFacts | undefined): boolean => call?.reads.total === 'number';

export const readsOf = (proof: Proof): StepResult[] => [...Object.values(proof.reads), ...proof.controls];

/** The page's own NOT PROVEN, the verdict's reason, or nothing while the proof still runs. */
export function reasonOf(proof: Proof): NotProven | null {
  if (proof.notFinished) return 'not-finished';
  if (proof.verdict === null || proof.verdict.result !== 'NOT PROVEN') return null;
  return proof.verdict.reason as NotProven;
}

/**
 * What each test showed, the missing row first and the lower count after it. Every value is the one that came with
 * that test. A test is caught when its answer is another one than the repaired read gave.
 */
export function testsOf(fresh: StepResult, controls: StepResult[]): Test[] {
  const tests = controls.map(({ run, shown }): Test => {
    // The engine names what it hid. Without that, a lower number is the count and anything else is a row.
    const what = run.hid?.what ?? (shown !== null && fresh.shown !== null && shown < fresh.shown ? 'count' : 'item');
    return {
      what,
      shown,
      rows: run.items,
      sameTotal: shown !== null && shown === fresh.shown,
      position: what === 'item' ? (run.hid?.position ?? null) : null,
      caught: run.state === 'ok' && run.answerSha256 !== undefined && run.answerSha256 !== fresh.run.answerSha256,
    };
  });
  return [...tests.filter(({ what }) => what === 'item'), ...tests.filter(({ what }) => what === 'count')];
}

/** The test that is on the screen, if one is. */
export const testOf = (proof: Proof): Test | null => (proof.hidden === null || proof.hidden === 'asking' ? null : (proof.hidden.tests[proof.hidden.at] ?? null));

const appNameOf = (source: ScanSource): string => {
  if (source.kind === 'sample') return 'sample app';
  if (source.kind === 'repo') return source.url.replace(/\/+$/, '').split('/').at(-1) ?? 'app';
  return source.files[0]?.path.split('/')[0] ?? 'app';
};

/** Only the receipt has a 24-character limit. Never split a joined emoji or accented letter. */
function receiptName(name: string): string {
  if (name.length <= 24) return name;
  const boundary = new Intl.Segmenter().segment(name).containing(24);
  return name.slice(0, boundary?.index ?? 24) || 'app';
}

export class Flow {
  state: State = START;
  private listeners = new Set<() => void>();
  private again: (() => Promise<void>) | null = null;
  /** The files of the last folder that went, and the ones that stayed for a key. Kept to send a ticked file after all. */
  private sent: ScanSource | null = null;
  private heldFiles: Held[] = [];
  /** Goes up whenever the person starts over, so an answer that comes back late is dropped. */
  private round = 0;
  /** What "Check again" does again. */
  private mode: Mode = { scope: 'code', play410: false };

  constructor(
    private calls: Backend,
    private site: Site,
    private timers: Timers = { now: () => Date.now(), set: (f, ms) => setTimeout(f, ms), clear: (id) => clearTimeout(id as ReturnType<typeof setTimeout>) },
  ) {}

  subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  };

  read = (): State => this.state;

  private set(patch: Partial<State>): void {
    this.state = { ...this.state, ...patch };
    for (const listener of this.listeners) listener();
  }

  private say(text: string): void {
    this.set({ said: { text, n: this.state.said.n + 1 } });
  }

  private setProof(patch: Partial<Proof>): void {
    if (this.state.proof) this.set({ proof: { ...this.state.proof, ...patch } });
  }

  /** One backend call. Marks the wait, notices a slow one, and turns a failure into a stop with one next step. */
  private async call<T>(what: Busy, start: () => Promise<T>, retry: () => Promise<void>, options: { since?: number; lookup?: boolean } = {}): Promise<T | undefined> {
    const round = this.round;
    const practice = what === 'practice' || options.lookup;
    const since = options.since ?? this.timers.now();
    const remaining = practice ? Math.max(0, since + 8_000 - this.timers.now()) : SLOW_MS;
    this.set({ busy: { what, slow: remaining === 0 }, stop: null });
    const slow = this.timers.set(() => round === this.round && this.state.busy && this.set({ busy: { what, slow: true } }), remaining);
    let answer = await ask(start, this.timers, practice ? 19_000 : undefined);
    if (practice && round === this.round && !answer.ok && answer.why !== 'allow') {
      // A lookup only reads. Writes resume from saved ids. Retrying a proof start would use a second check.
      answer = await ask(start, this.timers, 19_000);
      if (!answer.ok && answer.why !== 'allow') {
        this.timers.clear(slow);
        if (round !== this.round) return undefined;
        this.again = retry;
        const say = answer.says ?? 'Jira did not confirm the last step. Try again to check what it saved.';
        this.set({ busy: null, stop: { kind: 'failed', say } });
        this.say(say);
        return undefined;
      }
    }
    this.timers.clear(slow);
    if (round !== this.round) return undefined;
    this.set({ busy: null });
    if (answer.ok) return answer.value;
    this.stopWith(answer, retry);
    return undefined;
  }

  private stopWith(answer: Extract<Asked<unknown>, { ok: false }>, retry: () => Promise<void>): void {
    this.again = retry;
    const stop: Stop = answer.why === 'allow' ? { kind: 'allow' } : answer.why === 'no-reply' ? { kind: 'no-reply' } : { kind: 'failed' };
    this.set({ stop });
    this.say(stop.kind === 'allow' ? STOP.allow : stop.kind === 'no-reply' ? STOP.noReply : STOP.failed);
  }

  /** Does the last thing again, after a stop. */
  retry = async (): Promise<void> => {
    const again = this.again;
    if (again) await again();
  };

  /** Back to the first screen. Nothing of the last app stays on the page. */
  startAgain = (): void => {
    this.round += 1;
    this.again = null;
    this.sent = null;
    this.heldFiles = [];
    this.set({ ...START, gone: this.state.gone, practice: this.state.practice, watch: this.state.watch, said: this.state.said });
  };

  /** The sample app in one press: reads it, takes the board we would offer, and starts the check. A stop still stops it. */
  sample = (): Promise<void> => this.scan({ kind: 'sample' }, [], [], true);

  /** The way out of a check that runs. Nothing is saved, and the person stands before the check again. */
  stopCheck = (): void => {
    this.round += 1;
    this.again = null;
    this.set({ stage: this.state.input === null ? 'find' : 'pick', proof: null, busy: null, stop: null, auto: false });
  };

  scan = async (source: ScanSource, left: { path: string; why: string }[] = [], held: Held[] = [], auto = false): Promise<void> => {
    this.startAgain();
    this.sent = source;
    this.heldFiles = held;
    this.set({ stage: 'find', auto, appName: appNameOf(source), sample: source.kind === 'sample', left, held: held.map(({ path }) => path) });
    const round = this.round;
    this.set({ busy: { what: 'scan', slow: false } });
    const slow = this.timers.set(() => round === this.round && this.state.busy && this.set({ busy: { what: 'scan', slow: true } }), SLOW_MS);
    const answer = await ask(() => this.calls.startScan({ source }), this.timers);
    this.timers.clear(slow);
    if (round !== this.round) return;
    this.set({ busy: null });
    if (!answer.ok) {
      // A repository we can't read has its own sentence: the one our backend sent, or ours when none came.
      // Asking for access never does.
      if (source.kind === 'repo' && answer.why === 'failed') {
        this.again = null;
        this.set({ stop: answer.says === undefined ? { kind: 'no-repo' } : { kind: 'no-repo', says: answer.says } });
        this.say(answer.says ?? FIND.noRepo);
      } else this.stopWith(answer, () => this.scan(source, left, held, auto));
      return;
    }
    const { report } = answer.value;
    this.set({ scan: answer.value, callId: report.calls[0]?.id ?? null });
    const line = headline(report, this.site.entries, this.timers.now(), this.state.gone, heldBack(left));
    this.say(`${line} ${counted(report.filesRead, report.skipped.length + left.length, report.unreadable.length)}`);
    // With nothing to repair there is nothing to ask Jira, so the result of the scan is where this ends.
    if (!auto) return;
    if (report.calls.length === 0) return this.set({ auto: false });
    await this.toPick();
  };

  /**
   * Sends files that stayed behind for a key after all, because the person ticked them. A false alarm must never
   * block a scan. Everything is scanned again, with those files in it.
   */
  sendAnyway = async (paths: string[]): Promise<void> => {
    const source = this.sent;
    const ticked = this.heldFiles.filter(({ path }) => paths.includes(path));
    if (source?.kind !== 'files' || ticked.length === 0) return;
    const files = [...source.files];
    for (const { path, read } of ticked) files.push({ path, text: await read() });
    if (files.reduce((sum, { text }) => sum + text.length, 0) > FOLDER_LIMIT_BYTES) return this.say(OPEN.tooBig);
    const goes = new Set(ticked.map(({ path }) => path));
    await this.scan({ kind: 'files', files }, this.state.left.filter(({ path }) => !goes.has(path)), this.heldFiles.filter(({ path }) => !goes.has(path)));
  };

  choose = (callId: string): void => this.set({ callId });

  setLevel = (level: Level): void => this.set({ level });

  /** Writes the repair first, because a call we refuse to change needs no board. Then finds a board to ask. */
  toPick = async (): Promise<void> => {
    const { scan, callId } = this.state;
    if (!scan || callId === null) return;
    this.set({ stage: 'pick', repair: null, input: null, proof: null, patchSaved: false, work: null });
    const repair = await this.call('repair', () => this.calls.getRepair({ scanId: scan.scanId, callId, level: this.state.level }), this.toPick);
    if (!repair) return;
    this.set({ repair });
    if (repair.kind === 'refused') {
      this.set({ auto: false });
      return this.say(repair.message);
    }
    await this.findBoard();
  };

  private findBoard = async (): Promise<void> => {
    const { scan, callId } = this.state;
    if (!scan || callId === null) return;
    const input = await this.call('board', () => this.calls.bestInput({ scanId: scan.scanId, callId }), this.findBoard, { lookup: !!this.state.practice?.ready });
    if (!input) return;
    if ('none' in input) {
      this.again = null;
      this.set({ input: null, auto: false });
      return this.findSpaces({ kind: 'no-input', none: input.none });
    }
    this.set({ input });
    if (this.state.auto) await this.check({ scope: 'code', play410: false });
  };

  prove = (): Promise<void> => this.check({ scope: 'code', play410: false });

  /**
   * Breaks the repair of our own sample in one way and runs the whole check again, live. Never for a person's own app:
   * the backend refuses that too.
   */
  plant = async (planted: Plant): Promise<void> => {
    if (this.state.sample) await this.check({ scope: 'code', play410: false, planted });
  };

  /** Plays the day when the old call is gone. Jira is asked nothing, and every screen says so until the person starts over. */
  playSwitchOff = (): Promise<void> => this.check({ scope: this.state.proof?.scope ?? 'code', play410: true });

  /** Compares the calls alone, for code that we can't run. `typed` holds what `typedInputs` asks for, in that order. */
  callsOnly = async (typed: string[] = []): Promise<void> => {
    const { scan, callId } = this.state;
    if (!scan || callId === null) return;
    const again = (): Promise<void> => this.callsOnly(typed);
    if (typed.length > 0) this.set({ input: { args: typed, label: typed.join(', '), items: 0, pointsEstimate: 0 } });
    else {
      const asked = { scanId: scan.scanId, callId, scope: 'call' as const };
      const input = await this.call('board', () => this.calls.bestInput(asked), again);
      if (!input) return;
      if ('none' in input) {
        this.again = null;
        this.set({ input: null });
        return this.findSpaces({ kind: 'no-input', none: input.none });
      }
      this.set({ input });
    }
    await this.check({ scope: 'call', play410: false });
  };

  /** The whole proof: the reads in the order the person sees them, our own count, the quiet reads, then the verdict. */
  private async check(mode: Mode): Promise<void> {
    const { scan, callId, input, level } = this.state;
    const { scope, play410, planted } = mode;
    // A played check makes up its own input, because no board is asked.
    if (!scan || callId === null || (!input && !play410)) return;
    this.mode = mode;
    const again = (): Promise<void> => this.check(mode);
    let repair = this.state.repair;
    if (scope === 'code' && (!repair || repair.kind !== 'patched' || repair.level !== level)) {
      repair = (await this.call('repair', () => this.calls.getRepair({ scanId: scan.scanId, callId, level }), again)) ?? null;
      if (!repair) return;
      this.set({ repair });
      if (repair.kind === 'refused') return this.say(repair.message);
    }
    // Our own function always gives back the total, so that check always holds our own count too.
    const counts = scope === 'call' || (repair?.kind === 'patched' && repair.holdsTotal);
    const asked = { scanId: scan.scanId, callId, args: input?.args ?? [], level, app: receiptName(this.state.appName), ...(scope === 'call' ? { scope } : {}), ...(play410 ? { play410 } : {}), ...(planted === undefined ? {} : { planted }) };
    const started = await this.call('board', () => this.calls.startProof(asked), again);
    if (!started) return;
    if ('refused' in started) {
      this.again = null;
      this.set({ auto: false });
      return this.findSpaces({ kind: 'too-many-points', pointsEstimate: started.pointsEstimate, limit: started.limit });
    }
    // The label comes from the backend and not from the button, so it can never stand over answers of the other kind.
    const origin = (started as More['startProof']).origin ?? 'live';
    if (play410 !== (origin === 'simulated')) return this.stopWith({ ok: false, why: 'failed' }, again);
    const round = this.round;
    const attempt = (this.state.proof?.attempt ?? 0) + 1;
    this.set({
      stage: 'prove',
      auto: false,
      patchSaved: false,
      work: null,
      proof: { proofId: started.proofId, pointsEstimate: started.pointsEstimate, origin, planted: planted ?? null, scope, before: null, attempt, reads: {}, sunset: null, controls: [], asking: null, since: 0, slow: false, counted: null, countDone: false, verdict: null, swap: null, receipt: null, missing: [], notFinished: false, hidden: null },
    });
    if (planted !== undefined) this.say(PLANT.label);
    if (origin !== 'live') this.say(ORIGIN[origin]);
    const { proofId } = started;
    const live = (): boolean => round === this.round && this.state.proof?.proofId === proofId && this.state.proof.attempt === attempt;

    /**
     * One step of the proof. `stop` ends the proof here: no reply in 30 seconds, Jira asking for access, or the person
     * moved on. A step that fails is left out and the proof goes on, so the verdict can say what was missing.
     */
    const step = async <T>(asking: Proof['asking'], start: () => Promise<T>): Promise<{ value: T } | 'failed' | 'stop'> => {
      this.setProof({ asking, since: this.timers.now(), slow: false });
      const slow = this.timers.set(() => live() && this.state.proof?.asking === asking && this.setProof({ slow: true }), SLOW_MS);
      const answer = await ask(start, this.timers);
      this.timers.clear(slow);
      if (!live()) return 'stop';
      this.setProof({ asking: null, slow: false });
      if (answer.ok) return { value: answer.value };
      if (answer.why === 'failed') return 'failed';
      if (answer.why === 'allow') this.stopWith(answer, again);
      else this.notFinished();
      return 'stop';
    };

    const read = async (which: Which): Promise<StepResult | 'failed' | 'stop'> => {
      const result = await step(which, () => this.calls.runStep({ proofId, which }));
      if (result === 'stop') return 'stop';
      if (result === 'failed') {
        this.setProof({ missing: [...(this.state.proof?.missing ?? []), which] });
        return 'failed';
      }
      const { controls, sunset, planted: told, ...one } = result.value as typeof result.value & More['runStep'] & More['planted'];
      // The backend names a broken repair with every answer. Its word is kept, also when we did not ask for one.
      if (told !== undefined && this.state.proof?.planted !== told) this.setProof({ planted: told });
      // Only a whole day from the first old read is shown, word for word. Anything else is left out.
      const day = which === 'old' && typeof sunset === 'string' && /^\d{4}-\d\d-\d\d$/.test(sunset) && !Number.isNaN(Date.parse(sunset)) ? sunset : null;
      this.setProof({ reads: { ...this.state.proof?.reads, [which]: one }, ...(controls ? { controls } : {}), ...(day === null ? {} : { sunset: day }) });
      return one;
    };
    const shownAs = (one: StepResult | 'failed'): string =>
      one === 'failed' || one.run.state !== 'ok' ? PROVE.failed : one.shown !== null ? number(one.shown) : `${PROVE.noTotal.toLowerCase()}, ${PROVE.rows(one.run.items)}`;

    const old = await read('old');
    if (old === 'stop') return;
    this.say(`${PROVE.old}: ${shownAs(old)}.`);
    const swap = await read('swap');
    if (swap === 'stop') return;
    this.say(`${PROVE.swap}: ${shownAs(swap)}.`);
    const fresh = await read('new');
    if (fresh === 'stop') return;
    this.say(`${PROVE.fixed}: ${shownAs(fresh)}.`);
    if ((await read('old2')) === 'stop') return;

    if (counts) {
      for (;;) {
        const walk = await step('walk', () => this.calls.walkStep({ proofId }));
        if (walk === 'stop') return;
        if (walk === 'failed') break;
        this.setProof({ counted: walk.value.items, countDone: walk.value.done });
        if (walk.value.done) break;
      }
      const counted = this.state.proof?.counted ?? null;
      if (this.state.proof?.countDone && counted !== null) this.say(`${PROVE.ours}: ${number(counted)}.`);
    }

    if ((await read('old3')) === 'stop') return;
    if ((await read('swap2')) === 'stop') return;
    // A difference only counts when it happens twice, so a new read that differs or fails is read once more.
    const differs =
      fresh === 'failed' || fresh.run.state !== 'ok' || (old !== 'failed' && old.run.state === 'ok' && old.run.answerSha256 !== undefined && fresh.run.answerSha256 !== old.run.answerSha256);
    if (differs && (await read('new2')) === 'stop') return;

    const finished = await step('finish', () => this.calls.finishProof({ proofId }));
    if (finished === 'stop') return;
    if (finished === 'failed') return this.notFinished();
    const { verdict } = finished.value;
    const broken = (finished.value as More['planted']).planted;
    if (broken !== undefined) this.setProof({ planted: broken });
    this.setProof({ verdict, swap: finished.value.swap, receipt: finished.value.receipt ?? null, before: (finished.value as More['finishProof']).before ?? null });
    if (this.state.sample && !this.state.practice) void this.findPractice();
    // Only Jira itself can say that this site has switched a call off.
    if (verdict.reason === 'old-call-gone' && origin === 'live') this.set({ gone: true });
    const label = `${this.state.proof?.planted ? `${PLANT.label} ` : ''}${origin === 'live' ? '' : `${ORIGIN[origin]} `}`;
    this.say(`${label}${VERDICT[verdict.result]}.${verdict.scope === 'call' ? ` ${callOnly(verdict)}` : ''}`);
  }

  private notFinished(): void {
    this.setProof({ notFinished: true, asking: null });
    this.say(`${VERDICT['NOT PROVEN']}. ${STOP.noReply}`);
  }

  private sayTest(test: Test | undefined): void {
    this.say(test ? tested(test).join(' ') : TEST.notCaught);
  }

  /**
   * The tests that must fail, done again in front of the person, one with each press. The first press reads the
   * repaired code once more and saves nothing. The next press shows the next test of the same reading.
   */
  hideOne = async (): Promise<void> => {
    const proof = this.state.proof;
    if (!proof || proof.hidden === 'asking') return;
    if (proof.hidden && proof.hidden.at < proof.hidden.tests.length - 1) {
      const at = proof.hidden.at + 1;
      this.setProof({ hidden: { ...proof.hidden, at } });
      return this.sayTest(proof.hidden.tests[at]);
    }
    const round = this.round;
    this.setProof({ hidden: 'asking' });
    const answer = await ask(() => this.calls.runStep({ proofId: proof.proofId, which: 'control' }), this.timers);
    if (round !== this.round || this.state.proof?.proofId !== proof.proofId) return;
    if (!answer.ok) {
      this.setProof({ hidden: null });
      if (answer.why === 'allow') this.stopWith(answer, this.hideOne);
      else this.say(STOP.failed);
      return;
    }
    const { controls = [], ...fresh } = answer.value;
    const tests = testsOf(fresh, controls);
    this.setProof({ hidden: { tests, at: 0 } });
    this.sayTest(tests[0]);
  };

  putBack = (): void => this.setProof({ hidden: null });

  /** Goes where the result's one next step points. */
  next = async (next: Next): Promise<void> => {
    // After a repair that was broken on purpose, checking again means the real repair.
    if (next === 'again') return this.check({ scope: this.mode.scope, play410: this.mode.play410 });
    // Without a repair there is no change to show, so the result goes on to where it is handed over.
    if (next === 'change') return this.go(this.state.repair?.kind === 'patched' ? 'change' : this.state.proof?.receipt ? 'receipt' : 'hand');
    if (next === 'work') return this.go('hand');
    if (next === 'practice') {
      this.set({ stage: 'pick', proof: null, input: null });
      return this.findSpaces({ kind: 'no-input', none: 'one-page' });
    }
    this.startAgain();
  };

  /**
   * Asks quietly whether the daily read has anything to show. The first screen offers it only after an answer, so a
   * backend that can't give it leaves no button that leads nowhere.
   */
  peekWatch = async (): Promise<void> => {
    const get = this.calls.getWatch;
    if (get === undefined) return;
    const answer = await ask(() => get({}), this.timers);
    if (answer.ok && Array.isArray(answer.value.changes) && Array.isArray(answer.value.sources)) this.set({ watch: answer.value });
  };

  /** A person has seen one change. It keeps its row and loses its button, once the backend has marked it. */
  markSeen = async (id: string): Promise<void> => {
    const mark = this.calls.markWatchSeen;
    const watch = this.state.watch;
    if (mark === undefined || watch === null) return;
    const marked = await this.call('watch', () => mark({ id }), () => this.markSeen(id));
    if (marked !== true || this.state.watch === null) return;
    this.set({ watch: { ...this.state.watch, changes: this.state.watch.changes.map((change) => (change.id === id ? { ...change, status: 'seen' } : change)) } });
    this.say(WATCH.seen);
  };

  go = (stage: Stage): void => {
    this.set({ stage, stop: null });
    if (stage !== 'hand') return;
    // Practice items of an earlier visit can be taken away from here.
    if (this.state.practice === null) void this.findPractice();
    void this.findPending();
    if (this.site.project === null && this.state.targets === null) void this.findTargets();
  };

  /** What the person's agent proposed. Read quietly: a failure here must not stand in the way of the person's own work item. */
  findPending = async (): Promise<void> => {
    const round = this.round;
    const answer = await ask(() => this.calls.pendingWork({}), this.timers);
    if (answer.ok && round === this.round) this.set({ pending: answer.value });
  };

  /** The spaces that can take a work item. Only read, and only when the page was not opened from a space. */
  findTargets = async (): Promise<void> => {
    const round = this.round;
    const answer = await ask(() => this.calls.listSpaces({ search: '' }), this.timers);
    if (answer.ok && round === this.round) this.set({ targets: answer.value, target: this.state.target ?? answer.value[0]?.id ?? null });
  };

  chooseTarget = (target: string): void => this.set({ target });

  /** The space a work item goes to: the one the page was opened from, or the one the person picked. */
  private spaceId(): string | undefined {
    return this.site.project?.id ?? this.state.target ?? undefined;
  }

  patchWasSaved = (): void => {
    this.set({ patchSaved: true });
    this.say(CHANGE.saved);
  };

  /** A setup of this person that is already there, from an earlier visit or from a page that was closed. Asks Jira nothing. */
  findPractice = async (): Promise<void> => {
    const round = this.round;
    const answer = this.calls.practiceSpaces && (await ask(() => this.calls.practiceSpaces!({ mineOnly: true }), this.timers));
    if (answer?.ok && answer.value.mine && this.state.practice === null && round === this.round) this.set({ practice: answer.value.mine });
  };

  /**
   * Reads which spaces can take the practice items. Nothing is made here. The person sees the space, the board, the number
   * of items there and that Jira may send notices, and only then presses.
   */
  findSpaces = async (stop = this.state.stop): Promise<void> => {
    const found = await this.call('board', () => this.calls.practiceSpaces?.({}) ?? Promise.resolve({ spaces: [] as Space[] }), () => this.findSpaces(stop), { lookup: true });
    if (!found) return;
    const { spaces, why = null, mine } = found as More['practiceSpaces'];
    this.set({ spaces: { list: spaces, why }, stop, ...(mine && !this.state.practice ? { practice: mine } : {}) });
    this.say(spaces.length > 0 ? `${PRACTICE.pick} ${PRACTICE.notices}` : (why ?? PRACTICE.noSpace));
  };

  /** The press. Adds the 60 practice items, step by step, waits until Jira counts them, then looks for a board again. */
  addPractice = async (projectId = this.state.spaces?.list[0]?.projectId): Promise<void> => {
    if (this.state.busy || projectId === undefined) return;
    const round = this.round;
    let since = this.timers.now();
    let limited = false;
    const again = (): Promise<void> => this.addPractice(projectId);
    const offer = this.state.stop;
    this.set({ stage: 'pick', stop: null, proof: null, auto: false });
    // Items that were taken away belong to a setup that is over.
    if (this.state.practice?.removed) this.set({ practice: null });
    for (;;) {
      const batchId = this.state.practice?.batchId;
      const start = this.timers.now();
      const made = await this.call('practice', () => this.calls.makePractice({ projectId, ...(batchId === undefined ? {} : { batchId }) }), again, { since });
      if (!made) return;
      const { stop, pending, retryMs } = made as More['makePractice'];
      const progress = made.made > (this.state.practice?.made ?? 0);
      if (progress) since = this.timers.now();
      // An empty id means that nothing was made.
      this.set({ practice: made.batchId === '' ? null : { ...made, projectId } });
      const rateLimit = !pending && !!retryMs;
      if (stop !== undefined && !pending && (!rateLimit || limited || retryMs! > 60_000)) {
        if (!made.batchId && (offer?.kind === 'no-input' || offer?.kind === 'too-many-points') && /may not (add|delete)|no board/.test(stop)) {
          const list = this.state.spaces?.list.filter(space => space.projectId !== projectId) ?? [];
          this.set({ spaces: { list, why: stop }, stop: offer });
          return this.say(stop);
        }
        this.again = again;
        this.set({ stop: { kind: 'failed', say: stop } });
        return this.say(stop);
      }
      if (made.ready) break;
      // Allow the full two-minute search window, then stop if even fresh steps keep running out of time.
      if (this.timers.now() - since >= 150_000) {
        this.again = again;
        this.set({ stop: { kind: 'failed', say: PRACTICE.stalled } });
        return this.say(PRACTICE.stalled);
      }
      if (rateLimit) limited = true;
      // Give a slow Jira a short rest between groups of writes.
      const pause = retryMs ?? (progress && made.made < 60 && this.timers.now() - start >= 8_000 ? 2_500 : 0);
      if (pause) {
        this.set({ busy: { what: 'practice', slow: true } });
        await new Promise<void>(done => this.timers.set(done, pause));
        if (this.round !== round) return;
      }
    }
    if (this.state.sample) this.set({ auto: true, level: 'cheap' });
    await this.findBoard();
  };

  removePractice = async (): Promise<void> => {
    const practice = this.state.practice;
    if (!practice || practice.removed || this.state.busy) return;
    const { batchId } = practice;
    const fromStop = this.state.stop !== null;
    let taken = practice.taken ?? 0;
    this.set({ practice: { ...practice, closing: true } });
    for (;;) {
      const gone = await this.call('practice', () => this.calls.removePractice({ batchId }), this.removePractice);
      if (!gone || this.state.practice?.batchId !== batchId) return;
      const { again = false, stop } = gone as More['removePractice'];
      taken += gone.removed;
      const uncertain = gone.left.some(({ key }) => key.startsWith('before-it-breaks-'));
      const summary = { removed: taken, left: uncertain ? null : gone.left.length };
      const line = stop ?? PRACTICE.removed(taken, summary.left);
      this.set({ practice: { ...practice, closing: true, taken, kept: gone.left, note: line, ...(again ? {} : { removed: summary }) } });
      // Continue a time-limited step, but never spin on a refusal or a stalled removal.
      if (again && !stop && gone.removed > 0) continue;
      if (fromStop) this.set({ stop: { kind: 'cleanup' } });
      return this.say(line);
    }
  };

  proposeWork = async (): Promise<void> => {
    const { scan, callId, proof } = this.state;
    const projectId = this.spaceId();
    if (proof && (proof.origin !== 'live' || proof.planted !== null)) {
      const why = proof.planted === null ? PLAY.noWork : PLANT.noWork;
      this.set({ work: { at: 'refused', why } });
      return this.say(why);
    }
    if (!scan || callId === null || projectId === undefined) return;
    const proofId = proof?.verdict ? proof.proofId : undefined;
    const proposal = await this.call('work', () => this.calls.proposeWork({ scanId: scan.scanId, callId, projectId, ...(proofId === undefined ? {} : { proofId }) }), this.proposeWork);
    if (proposal) this.set({ work: { at: 'proposed', proposalId: proposal.proposalId, preview: proposal.preview, by: 'you' } });
  };

  /** Opens the preview of one call that the agent proposed, in the space the person picked. Nothing is made by that. */
  reviewWork = async (pending: Pick<Pending, 'requestId' | 'index'>): Promise<void> => {
    const projectId = this.spaceId();
    if (projectId === undefined) return;
    const again = (): Promise<void> => this.reviewWork(pending);
    const proposal = await this.call('work', () => this.calls.reviewWork({ requestId: pending.requestId, index: pending.index, projectId }), again);
    if (proposal) this.set({ work: { at: 'proposed', proposalId: proposal.proposalId, preview: proposal.preview, by: 'agent' } });
  };

  approveWork = async (): Promise<void> => {
    const work = this.state.work;
    if (work?.at !== 'proposed') return;
    const made = await this.call('work', () => this.calls.approveWork({ proposalId: work.proposalId }), this.approveWork);
    if (!made) return;
    this.set({ work: 'key' in made ? { at: 'made', key: made.key, say: made.say } : { at: 'refused', why: made.refused } });
    if ('key' in made) this.say(`${HAND.made[0]} ${made.key}. ${made.say}`);
    // What was decided no longer waits.
    if (work.by === 'agent') void this.findPending();
  };

  rejectWork = async (): Promise<void> => {
    const work = this.state.work;
    if (work?.at !== 'proposed') return;
    const done = await this.call('work', () => this.calls.rejectWork({ proposalId: work.proposalId }), this.rejectWork);
    if (done) this.set({ work: { at: 'rejected' } });
    if (done && work.by === 'agent') void this.findPending();
  };
}
