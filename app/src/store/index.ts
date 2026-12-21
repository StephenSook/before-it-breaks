import { randomBytes, randomUUID } from 'node:crypto';
import type { CallFacts, EntryPoint, Level, Need, Pins, PullRequest, RunRecord, ScanReport, SourceFile, Verdict, Walk, Which } from '@bib/contracts';
import type { PullScan } from '../proof/pull-request.ts';
import { requireCurrentFactory } from '../proof/factory.ts';
import { Plain } from '../plain.ts';
import type { Origin } from '../proof/retired.ts';
import type { MovedResult } from '../proof/moved.ts';
import type { Cost } from '../proof/budget.ts';
import type { PlantId } from '../proof/planted.ts';
import type { Counting } from '../proof/walk.ts';
import type { Sent } from '../proof/sent.ts';
import { book, settle, start, type Booking, type Full, type StartKind } from './hour.ts';
import type { Kv } from './kv.ts';
import { hasPaths, withoutPaths } from './hide.ts';
import { drop, lock, put, putNew, putSqueezed, squeeze, take } from './pack.ts';

// Everything we keep, and for how long. A scan and a proof open only for the person who made them. For anybody else the
// answer is the same as for something that was never there.

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;

/** A scan opens for 24 hours. Forge may take up to 48 hours more to delete an expired value, so it is gone within 3 days. */
export const SCAN_MS = DAY;
/** How long a check can be carried on. The answers are kept for the same time. */
export const ANSWER_MS = 30 * MINUTE;
/** How often the hidden item can be shown live for one check. Each time asks Jira again. */
const MOST_SHOWS = 3;
/** The result of a check, without any answer in it. */
export const PROOF_MS = 90 * DAY;
const SALT_MS = 365 * DAY;
/** A step ends by itself after 22 seconds, and Forge ends our function after 25. A step that is older than this has died. */
const STEP_LIFE_MS = 30_000;
/** Each try may ask Jira for everything that the step needs, so a step that dies again and again is not started for ever. */
const MOST_TRIES = 5;

export const MAX_FILES = 400;
export const MAX_FILE_BYTES = 200_000;
/** A page can send 500 KB in one call. JSON makes code longer, so we count what was sent. */
export const MAX_SENT_BYTES = 500_000;
export const MAX_REPO_BYTES = 1_000_000;
/** An answer larger than this, compressed, is not kept. Its hash is. */
const MAX_ANSWER_CHARACTERS = 200_000;

export interface Scan {
  pull?: PullScan;
  owner: string;
  files: SourceFile[];
  report: ScanReport;
}

type StoredScan = Scan & { readIndices?: number[] };

/** Every proof step reads the saved scan. Keep the scanner's exact list and order
 * without storing a second copy of the paths already in files. */
function compactScan(scan: Scan): StoredScan {
  const { readPaths, ...report } = scan.report;
  if (!readPaths) return scan;
  const index = new Map(scan.files.map(({ path }, i) => [path, i]));
  const readIndices = readPaths.map(path => index.get(path) ?? -1);
  // Preserve even a report that names an unexpected path.
  return readIndices.includes(-1) ? scan : { ...scan, report, readIndices };
}

export interface Proof {
  pullRequest?: PullRequest;
  id: string;
  owner: string;
  /** Where its answers come from. Everything that uses a result asks this first. */
  origin: Origin;
  /** A fault that we put into the repair on purpose. Such a check is never signed and no work item takes it. */
  planted?: PlantId;
  scanId: string;
  callId: string;
  level: Level;
  /** The name that goes on the receipt. */
  app: string;
  args: unknown[];
  facts: CallFacts;
  entry: EntryPoint;
  needs: Need[];
  /** Written down before the first read. The target comes from what the old code asks first. */
  pins: Omit<Pins, 'targetSha256'>;
  /** How many of `pins.unread` a run can clear up. See `pinsAfter`. */
  untilRun?: number;
  /** The address-only version has its own hash, because it is another change. */
  swapPatchSha256: string;
  pointsEstimate: number;
  /** The same estimate, step by step. Each step may ask for its part, and has to book whatever it needs on top. */
  cost: Pick<Cost, 'read' | 'newRead' | 'walk'>;
  /** The list that this estimate is about, and how long Jira said it is. Null when nobody could say before the reads. */
  list: { targetSha256: string; items: number } | null;
  madeAt: number;
}

/** What the first old read asked. Every other read must ask the same. */
export interface Asked {
  targetSha256: string;
  /** The same question for our own count: the new call, the same filters, ids only. */
  walkPath: string | null;
  /** Where in the answer the total stands. */
  totalAt: string[] | null;
  /** The number of the board, when the list belongs to one. */
  board: string | null;
  /** How long Jira said this list is. Null when it never did. */
  items: number | null;
}

export interface Ended {
  verdict: Verdict;
  swap: Verdict;
  receipt?: string;
  moved?: MovedResult;
  /** True when our own count was held against the numbers on screen. Only then may a stranger see them. */
  held: boolean;
  at: number;
}

export type ReadName = Exclude<Which, 'control'>;
export const READ_NAMES: readonly ReadName[] = ['old', 'swap', 'new', 'old2', 'old3', 'swap2', 'new2'];
export type Reads = Partial<Record<ReadName, RunRecord>>;
/** A read and the one number that a person saw for it. The number stays when the answer is gone. */
export interface Kept {
  /** The first page of a moved call. A salted hash lets us compare the IDs without keeping them. */
  page?: { ids: string; last: boolean };
  run: RunRecord;
  shown: number | null;
  /**
   * The hidden-item tests of this read, without their answers. They are saved in one piece with it, so they can never
   * belong to the read of another window.
   */
  controls?: Kept[];
  /** The day on which this site's own answer says that the old call stops. */
  sunset?: string;
  /** See `showedAll`. */
  clear?: boolean;
  /** What Jira sent for the call of this read, as names and numbers. It holds no text of an answer, so it stays with the read. */
  sent?: Sent;
}

/** The parts of a read that can hold text from Jira. The last three hold the addresses that the code asked for. */
type Texts = Pick<RunRecord, 'answerText' | 'error'> & Partial<Pick<RunRecord, 'failures' | 'wantedWrites' | 'refusals'>>;
/** The same for the question: the maker's query is in the path, and the names in the maker's answer are in the place. */
type AskedTexts = Pick<Asked, 'walkPath' | 'totalAt'>;

export const runsOf = (kept: Partial<Record<ReadName, Kept>>): Reads => Object.fromEntries(Object.entries(kept).map(([name, { run }]) => [name, run]));

/** A read without what the code gave back or threw. */
export function withoutTexts({ run, shown }: Kept): Kept {
  const bare = { ...run };
  delete bare.answerText;
  delete bare.error;
  return { run: bare, shown };
}

const bytesOf = (text: string): number => Buffer.byteLength(text);

/** Says no, with one sentence, before anything is saved. */
export function checkSize(files: readonly SourceFile[], from: 'page' | 'repo'): void {
  if (files.length === 0) throw new Plain('There are no files to read.');
  if (files.length > MAX_FILES) throw new Plain(`This app has ${files.length} files. We read at most ${MAX_FILES}. Pick a smaller folder.`);
  const large = files.find(({ text }) => bytesOf(text) > MAX_FILE_BYTES);
  if (large) throw new Plain(`${large.path} is larger than 200 KB. Leave it out and try again.`);
  const [size, most, words] = from === 'page' ? [bytesOf(JSON.stringify(files)), MAX_SENT_BYTES, '500 KB'] : [files.reduce((sum, { text }) => sum + bytesOf(text), 0), MAX_REPO_BYTES, '1 MB'];
  if (size > most) throw new Plain(`These files are ${Math.ceil(size / 1000)} KB together. We take at most ${words}. Pick a smaller folder.`);
}

export function makeStore(kv: Kv, now: () => number) {
  const keys = {
    scan: (id: string) => `scan:${id}`,
    proof: (id: string) => `proof:${id}`,
    asked: (id: string) => `proof:${id}:asked`,
    askedTexts: (id: string) => `answer:${id}:asked`,
    read: (id: string, name: ReadName) => `proof:${id}:read:${name}`,
    walk: (id: string) => `proof:${id}:walk`,
    end: (id: string) => `proof:${id}:end`,
    answer: (id: string, name: ReadName) => `answer:${id}:${name}`,
    show: (id: string, n: number) => `proof:${id}:show:${n}`,
    counting: (id: string) => `answer:${id}:counting`,
    claim: (id: string, step: string, n: number) => `claim:${id}:${step}:${n}`,
    tries: (question: string) => `tries:${question}`,
    own: (owner: string, name: string) => `own:${owner}:${name}`,
  };
  const keep = (ttlMs: number, once = false) => ({ ttlMs, now: now(), once });

  return {
    /** A secret text of this install. It goes into every hash of a person, so nobody can find the person from the hash. */
    async salt(): Promise<string> {
      const there = await kv.get('salt');
      if (typeof there === 'string') return there;
      await kv.set('salt', randomBytes(32).toString('hex'), { ttlMs: SALT_MS, once: true });
      let salt = await kv.get('salt');
      // One that is over can still be in the way for two days, and a read may not give it any more.
      if (salt === undefined) {
        await kv.set('salt', randomBytes(32).toString('hex'), { ttlMs: SALT_MS });
        salt = await kv.get('salt');
      }
      if (typeof salt !== 'string') throw new Error('Storage did not keep the salt.');
      return salt;
    },

    async saveScan(scan: Scan, from: 'page' | 'repo'): Promise<string> {
      checkSize(scan.files, from);
      // An empty head means every source file was removed. Keep the per-call refusal.
      if (scan.pull?.files.length) checkSize(scan.pull.files, from);
      const id = randomUUID();
      await put(kv, keys.scan(id), compactScan(scan), keep(SCAN_MS));
      return id;
    },

    async openScan(owner: string, id: string): Promise<Scan | undefined> {
      const saved = (await take(kv, keys.scan(id), now())) as StoredScan | undefined;
      if (!saved || saved.owner !== owner) return undefined;
      const { readIndices, ...scan } = saved;
      if (readIndices) scan.report.readPaths = readIndices.map(i => scan.files[i]!.path);
      return scan;
    },

    async saveProof(proof: Proof): Promise<void> {
      await put(kv, keys.proof(proof.id), proof, keep(PROOF_MS));
    },

    async openProof(owner: string, id: string): Promise<Proof | undefined> {
      const proof = (await take(kv, keys.proof(id), now())) as Proof | undefined;
      if (proof?.owner !== owner) return undefined;
      requireCurrentFactory(proof.entry);
      return proof;
    },

    /**
     * Takes one step of a check, so that nobody else makes it at the same moment. Gives the number of this try and the way
     * to hand it back, or null while somebody else has it. After 30 seconds a step can be taken again under its next number. A number is never used
     * twice, because Forge can keep an old value for two more days, and then "only when it is not there" says no.
     */
    async claim(id: string, step: string): Promise<{ n: number; handBack: () => Promise<void> } | null> {
      for (let n = 1; n <= MOST_TRIES; n++) {
        const key = keys.claim(id, step, n);
        const there = (await take(kv, key, now())) as { until: number } | undefined;
        if (there === undefined) return (await put(kv, key, { until: now() + STEP_LIFE_MS }, keep(HOUR, true))) ? { n, handBack: () => kv.delete(key) } : null;
        if (there.until > now()) return null;
      }
      throw new Plain('This read broke off too often. Start a new check.');
    },

    /** True when somebody has taken this step, also when nothing of it was saved. Then nobody can say what it has cost. */
    async wasClaimed(id: string, step: string): Promise<boolean> {
      return (await take(kv, keys.claim(id, step, 1), now())) !== undefined;
    },

    start: (who: string, kind: StartKind) => start(kv, now(), who, kind),

    /** Books points of this hour. Gives null, or the sum that has no room left. */
    book: (booking: Booking, most: Record<Full, number>): Promise<Full | null> => book(kv, now(), booking, most),
    settle: (id: string, points: number): Promise<void> => settle(kv, now(), id, points),

    /** The first read asks the question, and it stays. */
    async saveAsked(id: string, { walkPath, totalAt, ...asked }: Asked): Promise<void> {
      await put(kv, keys.askedTexts(id), { walkPath, totalAt } satisfies AskedTexts, keep(ANSWER_MS, true));
      await put(kv, keys.asked(id), asked, keep(PROOF_MS, true));
    },
    async openAsked(id: string): Promise<Asked | undefined> {
      const [asked, texts] = await Promise.all([take(kv, keys.asked(id), now()), take(kv, keys.askedTexts(id), now())]);
      return asked === undefined ? undefined : { ...(asked as Omit<Asked, keyof AskedTexts>), ...((texts as AskedTexts | undefined) ?? { walkPath: null, totalAt: null }) };
    },

    /**
     * Keeps one read. The first one stays: when two windows ask for the same read at once, both get the same result back.
     * What the code gave back, threw or asked for can hold text from Jira. It goes to its own place for 30 minutes, and
     * only when it is small enough.
     */
    async saveRead(id: string, name: ReadName, read: Kept): Promise<Kept> {
      const { answerText, error, failures, wantedWrites, refusals } = read.run;
      const asked = hasPaths(read.run);
      const salt = asked || read.controls?.some(({ run }) => hasPaths(run)) ? await this.salt() : '';
      const lasting = (one: Kept): Kept => ({ ...withoutTexts(one), run: withoutPaths(withoutTexts(one).run, salt) });
      const controls = read.controls?.map(lasting);
      const first = await put(kv, keys.read(id, name), {
        ...lasting(read),
        ...(read.page && { page: read.page }),
        ...(controls ? { controls } : {}),
        ...(read.sunset === undefined ? {} : { sunset: read.sunset }),
        ...(read.clear === undefined ? {} : { clear: read.clear }),
        ...(read.sent === undefined ? {} : { sent: read.sent }),
      }, keep(PROOF_MS, true));
      if (!first) return this.openRead(id, name) as Promise<Kept>;
      if (answerText !== undefined || error !== undefined || asked) {
        const squeezed = squeeze({ answerText, error, ...(asked ? { failures, wantedWrites, refusals } : {}) } as Texts);
        if (squeezed.length <= MAX_ANSWER_CHARACTERS) await putSqueezed(kv, keys.answer(id, name), squeezed, keep(ANSWER_MS));
      }
      return { ...read, ...(controls ? { controls } : {}) };
    },

    async openRead(id: string, name: ReadName): Promise<Kept | undefined> {
      const kept = (await take(kv, keys.read(id, name), now())) as Kept | undefined;
      if (!kept) return undefined;
      const texts = ((await take(kv, keys.answer(id, name), now())) ?? {}) as Texts;
      return { ...kept, run: { ...kept.run, ...texts } };
    },

    /** With `bare`, without the texts of the answers. A step that only looks at what there is has no use for them. */
    async openReads(id: string, bare = false): Promise<Partial<Record<ReadName, Kept>>> {
      const open = async (name: ReadName) => (bare ? ((await take(kv, keys.read(id, name), now())) as Kept | undefined) : this.openRead(id, name));
      const found = await Promise.all(READ_NAMES.map(async (name) => [name, await open(name)] as const));
      return Object.fromEntries(found.filter(([, kept]) => kept !== undefined)) as Partial<Record<ReadName, Kept>>;
    },

    /**
     * Takes one of the three live demonstrations of a check, and writes down what it will cost. Gives its number, or null
     * when there is none left. Each has a place of its own, so two at the same moment can not write over each other.
     */
    async takeShow(id: string, points: number): Promise<number | null> {
      for (let n = 1; n <= MOST_SHOWS; n++) if (await put(kv, keys.show(id, n), points, keep(SCAN_MS, true))) return n;
      return null;
    },
    /** What it did cost. Its answer is never kept. */
    async saveShow(id: string, n: number, points: number): Promise<void> {
      await put(kv, keys.show(id, n), points, keep(SCAN_MS));
    },
    async dropShow(id: string, n: number): Promise<void> {
      await drop(kv, keys.show(id, n));
    },
    /** What all of them cost together. */
    async openShows(id: string): Promise<number> {
      const costs = await Promise.all(Array.from({ length: MOST_SHOWS }, (_, n) => take(kv, keys.show(id, n + 1), now())));
      return costs.reduce<number>((sum, points) => sum + ((points as number | undefined) ?? 0), 0);
    },

    lockBatch: (owner: string, id: string) => lock(kv, `practice:${owner}:${id}`, { now: now(), ttlMs: STEP_LIFE_MS }),

    async saveCounting(id: string, counting: Counting): Promise<void> {
      await put(kv, keys.counting(id), counting, keep(ANSWER_MS));
    },
    async openCounting(id: string): Promise<Counting | undefined> {
      return (await take(kv, keys.counting(id), now())) as Counting | undefined;
    },

    async saveWalk(id: string, walk: Walk): Promise<void> {
      await put(kv, keys.walk(id), walk, keep(PROOF_MS, true));
      await drop(kv, keys.counting(id));
    },
    async openWalk(id: string): Promise<Walk | undefined> {
      return (await take(kv, keys.walk(id), now())) as Walk | undefined;
    },

    /** Keeps the result and deletes every answer. The first difference holds text from Jira, so it is not kept. */
    async saveEnd(id: string, { verdict, swap, receipt, held, moved }: Omit<Ended, 'at'>): Promise<boolean> {
      const bare = (one: Verdict): Verdict => {
        const kept = { ...one };
        delete kept.firstDifference;
        return kept;
      };
      const won = await put(kv, keys.end(id), { verdict: bare(verdict), swap: bare(swap), ...(receipt === undefined ? {} : { receipt }), ...(moved && { moved }), held, at: now() } satisfies Ended, keep(PROOF_MS, true));
      if (!won) return false;
      // An answer is kept only when it fits in one part, so there is nothing to look up before it goes.
      await Promise.all([...READ_NAMES.map((name) => kv.delete(keys.answer(id, name))), drop(kv, keys.askedTexts(id)), drop(kv, keys.counting(id))]);
      return true;
    },
    async openEnd(id: string): Promise<Ended | undefined> {
      return (await take(kv, keys.end(id), now())) as Ended | undefined;
    },

    /**
     * A small record of one person, under a name of ours. The person is in the key, so nobody can open the record of
     * somebody else, whatever name they ask for. With `once`, a record that is there already stays and the answer is false.
     * These names come back, so a record that is over does not count.
     */
    async saveOwn(owner: string, name: string, value: object, once = false): Promise<boolean> {
      return (once ? putNew : put)(kv, keys.own(owner, name), value, keep(PROOF_MS));
    },
    async openOwn(owner: string, name: string): Promise<unknown> {
      return take(kv, keys.own(owner, name), now());
    },
    async dropOwn(owner: string, name: string): Promise<void> {
      await drop(kv, keys.own(owner, name));
    },

    /** How many checks of this question in a row ended because the data moved. */
    async countMoved(question: string): Promise<number> {
      return ((await take(kv, keys.tries(question), now())) as number | undefined) ?? 0;
    },
    async saveMoved(question: string, times: number): Promise<void> {
      if (times === 0) await drop(kv, keys.tries(question));
      else await put(kv, keys.tries(question), times, keep(15 * MINUTE));
    },
  };
}

export type Store = ReturnType<typeof makeStore>;
