// The one journey, as plain data and plain functions. No screen code in here, so a test can walk it without a browser.
import type { BestInput, CallFacts, Entry, Level, PageCalls, RepairOutcome, ScanReport, ScanSource, StepResult, Verdict, Which } from '@bib/contracts';
import { SLOW_MS, ask, type Asked, type Timers } from './calls.ts';
import { FOLDER_LIMIT_BYTES, type Held } from './files.ts';
import { entryOf, hasPassed } from './schedule.ts';
import { KEY_REASON } from './sendable.ts';
import { CHANGE, FIND, HAND, OPEN, PROVE, STOP, VERDICT, callOnly, couldNotRead, counted, found, notSent, number, type Next, type NotProven } from './words.ts';

export type Stage = 'open' | 'find' | 'pick' | 'prove' | 'change' | 'receipt' | 'hand';

/** Something that stops the journey until the person acts. */
export type Stop =
  | { kind: 'allow' }
  | { kind: 'no-reply' }
  | { kind: 'failed' }
  | { kind: 'no-repo'; says?: string }
  | { kind: 'no-input'; none: 'empty-site' | 'one-page' | 'too-big' }
  | { kind: 'too-many-points'; pointsEstimate: number; limit: number };

export type Busy = 'scan' | 'repair' | 'board' | 'practice' | 'work';

export interface Hidden {
  /** The number the repaired code gave with one item hidden, when it gives a number. */
  short: number | null;
  caught: boolean;
}

export interface Proof {
  proofId: string;
  pointsEstimate: number;
  attempt: number;
  reads: Partial<Record<Which, StepResult>>;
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

export type Work =
  | { at: 'proposed'; proposalId: string; preview: string }
  | { at: 'made'; key: string }
  | { at: 'refused'; why: string }
  | { at: 'rejected' };

export interface State {
  stage: Stage;
  busy: { what: Busy; slow: boolean } | null;
  stop: Stop | null;
  appName: string;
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
  practice: { batchId: string; made: number; ready: boolean; removed?: { removed: number; left: number } } | null;
  work: Work | null;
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
  const first = report.calls[0];
  if (first === undefined) {
    if (report.unreadable.length > 0) return couldNotRead(report.unreadable.length);
    if (held > 0) return notSent(held);
    return report.filesRead === 0 ? FIND.noCode : FIND.nothing;
  }
  // One date in the headline only when every call found shares it. If not, each row shows its own.
  const dates = new Set(report.calls.map((call) => entryOf(entries, call)?.planFor ?? null));
  const date = dates.size === 1 ? (entryOf(entries, first)?.planFor ?? null) : null;
  return found(report.calls.length, report.calls.length + report.otherAtlassianCalls, date, gone || hasPassed(date, now));
}

const START: State = {
  stage: 'open',
  busy: null,
  stop: null,
  appName: '',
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
  work: null,
  gone: false,
  said: { text: '', n: 0 },
};

export const callOf = (state: State): CallFacts | undefined => state.scan?.report.calls.find((call) => call.id === state.callId);

/** True when the choice between the fast count and counting every item means something for this call. */
export const countsTotal = (call: CallFacts | undefined): boolean => call?.reads.total === 'number';

export const readsOf = (proof: Proof): StepResult[] => [...Object.values(proof.reads), ...proof.controls];

/** The page's own NOT PROVEN, the verdict's reason, or nothing while the proof still runs. */
export function reasonOf(proof: Proof): NotProven | null {
  if (proof.notFinished) return 'not-finished';
  if (proof.verdict === null || proof.verdict.result !== 'NOT PROVEN') return null;
  return proof.verdict.reason as NotProven;
}

/** What the hidden-item test showed. Caught means every test gave another answer than the repaired read. */
export function hiddenOf(fresh: StepResult, controls: StepResult[]): Hidden {
  const caught = controls.length > 0 && controls.every(({ run }) => run.state === 'ok' && run.answerSha256 !== undefined && run.answerSha256 !== fresh.run.answerSha256);
  const lower = controls.find(({ shown }) => shown !== null && fresh.shown !== null && shown < fresh.shown);
  return { short: lower?.shown ?? null, caught };
}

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

  constructor(
    private calls: PageCalls,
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
  private async call<T>(what: Busy, start: () => Promise<T>, retry: () => Promise<void>): Promise<T | undefined> {
    const round = this.round;
    this.set({ busy: { what, slow: false }, stop: null });
    const slow = this.timers.set(() => round === this.round && this.state.busy && this.set({ busy: { what, slow: true } }), SLOW_MS);
    const answer = await ask(start, this.timers);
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
    this.set({ ...START, gone: this.state.gone, practice: this.state.practice, said: this.state.said });
  };

  scan = async (source: ScanSource, left: { path: string; why: string }[] = [], held: Held[] = []): Promise<void> => {
    this.startAgain();
    this.sent = source;
    this.heldFiles = held;
    this.set({ stage: 'find', appName: appNameOf(source), left, held: held.map(({ path }) => path) });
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
      } else this.stopWith(answer, () => this.scan(source, left, held));
      return;
    }
    const { report } = answer.value;
    this.set({ scan: answer.value, callId: report.calls[0]?.id ?? null });
    const line = headline(report, this.site.entries, this.timers.now(), this.state.gone, heldBack(left));
    this.say(`${line} ${counted(report.filesRead, report.skipped.length + left.length, report.unreadable.length)}`);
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
    if (repair.kind === 'refused') return this.say(repair.message);
    await this.findBoard();
  };

  private findBoard = async (): Promise<void> => {
    const { scan, callId } = this.state;
    if (!scan || callId === null) return;
    const input = await this.call('board', () => this.calls.bestInput({ scanId: scan.scanId, callId }), this.findBoard);
    if (!input) return;
    if ('none' in input) {
      this.again = null;
      this.set({ stop: { kind: 'no-input', none: input.none }, input: null });
      return;
    }
    this.set({ input });
  };

  /** The whole proof: the reads in the order the person sees them, our own count, the quiet reads, then the verdict. */
  prove = async (): Promise<void> => {
    const { scan, callId, input, level } = this.state;
    if (!scan || callId === null || !input) return;
    let repair = this.state.repair;
    if (!repair || repair.kind !== 'patched' || repair.level !== level) {
      repair = (await this.call('repair', () => this.calls.getRepair({ scanId: scan.scanId, callId, level }), this.prove)) ?? null;
      if (!repair) return;
      this.set({ repair });
      if (repair.kind === 'refused') return this.say(repair.message);
    }
    const patched = repair;
    const app = receiptName(this.state.appName);
    const started = await this.call('board', () => this.calls.startProof({ scanId: scan.scanId, callId, args: input.args, level, app }), this.prove);
    if (!started) return;
    if ('refused' in started) {
      this.again = null;
      this.set({ stop: { kind: 'too-many-points', pointsEstimate: started.pointsEstimate, limit: started.limit } });
      return;
    }
    const round = this.round;
    const attempt = (this.state.proof?.attempt ?? 0) + 1;
    this.set({
      stage: 'prove',
      patchSaved: false,
      work: null,
      proof: { ...started, attempt, reads: {}, controls: [], asking: null, since: 0, slow: false, counted: null, countDone: false, verdict: null, swap: null, receipt: null, missing: [], notFinished: false, hidden: null },
    });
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
      if (answer.why === 'allow') this.stopWith(answer, this.prove);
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
      const { controls, ...one } = result.value;
      this.setProof({ reads: { ...this.state.proof?.reads, [which]: one }, ...(controls ? { controls } : {}) });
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

    if (patched.holdsTotal) {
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
    this.setProof({ verdict, swap: finished.value.swap, receipt: finished.value.receipt ?? null });
    if (verdict.reason === 'old-call-gone') this.set({ gone: true });
    const scope = verdict.scope === 'call' ? ` ${callOnly(verdict)}` : '';
    this.say(`${VERDICT[verdict.result]}.${scope}`);
  };

  private notFinished(): void {
    this.setProof({ notFinished: true, asking: null });
    this.say(`${VERDICT['NOT PROVEN']}. ${STOP.noReply}`);
  }

  /** The test that must fail, done again in front of the person. It reads the repaired code once more and saves nothing. */
  hideOne = async (): Promise<void> => {
    const proof = this.state.proof;
    if (!proof || proof.hidden === 'asking') return;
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
    const hidden = hiddenOf(fresh, controls);
    this.setProof({ hidden });
    this.say(hidden.caught ? PROVE.caught(hidden.short) : PROVE.notCaught);
  };

  putBack = (): void => this.setProof({ hidden: null });

  /** Goes where the result's one next step points. */
  next = async (next: Next): Promise<void> => {
    if (next === 'again') return this.prove();
    if (next === 'change') return this.set({ stage: 'change' });
    if (next === 'work') return this.set({ stage: 'hand' });
    if (next === 'practice') return this.addPractice();
    this.startAgain();
  };

  go = (stage: Stage): void => this.set({ stage, stop: null });

  patchWasSaved = (): void => {
    this.set({ patchSaved: true });
    this.say(CHANGE.saved);
  };

  /** Adds the 60 practice items, step by step, then looks for a board again. */
  addPractice = async (): Promise<void> => {
    const project = this.site.project;
    if (!project) return;
    this.set({ stage: 'pick', stop: null, proof: null });
    for (;;) {
      const batchId = this.state.practice?.batchId;
      const made = await this.call('practice', () => this.calls.makePractice({ projectId: project.id, ...(batchId === undefined ? {} : { batchId }) }), this.addPractice);
      if (!made) return;
      this.set({ practice: made });
      if (made.ready) break;
    }
    await this.findBoard();
  };

  removePractice = async (): Promise<void> => {
    const batchId = this.state.practice?.batchId;
    if (batchId === undefined) return;
    const gone = await this.call('practice', () => this.calls.removePractice({ batchId }), this.removePractice);
    if (!gone || !this.state.practice) return;
    this.set({ practice: { ...this.state.practice, removed: { removed: gone.removed, left: gone.left.length } } });
  };

  proposeWork = async (): Promise<void> => {
    const { scan, callId, proof } = this.state;
    const project = this.site.project;
    if (!scan || callId === null || !project) return;
    const proofId = proof?.verdict ? proof.proofId : undefined;
    const proposal = await this.call('work', () => this.calls.proposeWork({ scanId: scan.scanId, callId, projectId: project.id, ...(proofId === undefined ? {} : { proofId }) }), this.proposeWork);
    if (proposal) this.set({ work: { at: 'proposed', ...proposal } });
  };

  approveWork = async (): Promise<void> => {
    const work = this.state.work;
    if (work?.at !== 'proposed') return;
    const made = await this.call('work', () => this.calls.approveWork({ proposalId: work.proposalId }), this.approveWork);
    if (!made) return;
    this.set({ work: 'key' in made ? { at: 'made', key: made.key } : { at: 'refused', why: made.refused } });
    if ('key' in made) this.say(`${HAND.made[0]} ${made.key}. ${HAND.made[1]}`);
  };

  rejectWork = async (): Promise<void> => {
    const work = this.state.work;
    if (work?.at !== 'proposed') return;
    const done = await this.call('work', () => this.calls.rejectWork({ proposalId: work.proposalId }), this.rejectWork);
    if (done) this.set({ work: { at: 'rejected' } });
  };
}
