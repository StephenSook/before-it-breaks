import { randomInt, randomUUID } from 'node:crypto';
import type { Catalogue, Entry, EntryPoint, Level, Limits, Pins, PullRequest, RecipeId, RunRecord, ScanReport, SourceFile, StepResult, Tagged, Verdict, Walk, Which } from '@bib/contracts';
import { askPatiently, pointsOf, type Booked } from '../jira/door.ts';
import type { Recorded } from '@bib/sandbox';
import { WHO_AM_I, wantsAccess, type AskJira } from '../jira/ask.ts';
import { requireCallable } from '../jira/boards.ts';
import { Plain } from '../plain.ts';
import { withoutPaths } from '../store/hide.ts';
import { ANSWER_MS, READ_NAMES, runsOf, withoutTexts, type Kept, type Proof, type ReadName, type Reads, type Scan, type Store } from '../store/index.ts';
import { costOf, HARD_LIMIT, PERSON_HOUR, SITE_HOUR, START_LIMIT, walkCost } from './budget.ts';
import { callVersions, oneCallOf, sayCalls, type CallVersions } from './call-only.ts';
import { MAX_TRIES, mayStart, worthAnotherTry } from './choose.ts';
import { firstAsked, makeDescriber, NO_TARGET, type Describer } from './describe.ts';
import { requireJiraProof, type ProofEngine } from './engine.ts';
import { argsSha256, filesSha256, hashParts, newestName, sha256 } from './hash.ts';
import { applyPatch } from './patch.ts';
import { plant, PLANTED, type PlantId } from './planted.ts';
import { noPatch, pullControls, pullRepair, pullVerdict } from './pull-request.ts';
import { oldCallIn, playedArgs, playedJira, sayOldCall, SIMULATED, type OldCall, type Origin } from './retired.ts';
import { hideAndRead, hideForShow, readOnce, type ReadInput } from './run.ts';
import { sentOf, type Sent } from './sent.ts';
import { shownOf, totalAt } from './shown.ts';
import { metricsOf, type MetricName } from './metrics.ts';
import { compareMoved, knownEntry, movedTotalAt, noComparison, type MovedResult } from './moved.ts';
import { askCount, sizeRequest } from './size.ts';
import { showedAll, unreadFor } from './unread.ts';
import { countOn, finishedCount, startCounting, walkOf } from './walk.ts';

// One check from start to end: what is written down first, each read, our own count, and the two verdicts.

/** Who asks. Every check belongs to one person, on one site, with one set of permissions. */
export interface Person {
  account: string;
  site: string;
  scopes: readonly string[];
}

export interface Tools {
  store: Store;
  engine: ProofEngine;
  catalogue: Catalogue;
  ask: AskJira;
  clock: () => number;
  wait: (ms: number) => Promise<void>;
  /** One line for each step: counts, status numbers and short ids of our own. Never text from Jira or from the code. */
  log: (line: Record<string, string | number | boolean>) => void;
  /** Writes and signs the receipt of a finished check. Until there is one, a check ends without a receipt. */
  receipt?: (ended: ForReceipt) => Promise<string>;
  /** Adds one to a count that the app's owner sees. A count that fails takes nothing away from the check. */
  count?: (name: MetricName) => void;
  /** Our own sample app. Only this one may be broken on purpose. */
  sample?: () => SourceFile[];
  /** For tests. */
  limits?: Partial<Limits>;
}

/** Everything that a receipt is made from. No Jira answer is in it. */
export interface ForReceipt {
  pullRequest?: PullRequest;
  /** What was written down first, with the target that the old code asked about. */
  pins: Pins;
  verdict: Verdict;
  /** The name that the maker typed. */
  app: string;
  /** The day on which the old call ends, from the catalogue. Null when Atlassian has given none. */
  callEnds: string | null;
  /** Salted, so nobody can find the site or the person from them. */
  siteHash: string;
  accountHash: string;
  /** Salted for this one check, like every answer in `reads`. A stranger can not try out likely answers or boards on them. */
  inputsSha256: string;
  reads: Partial<Record<Exclude<Which, 'control'>, Omit<RunRecord, 'answerText' | 'error'>>>;
  /** Only a total that our own count was held against. Any other number is the maker's own and stays with the maker. */
  shown: { old: number | null; new: number | null; counted: number | null };
  madeAt: number;
}

/** A call from the page ends after 25 seconds. This is when we stop by ourselves. */
const STEP_MS = 22_000;
/** A window that comes second looks this often for what the first one saved. */
const LOOK_MS = 500;
/** A window that has waited longer than this has too little time left for the step, so the next call makes it. */
const LATE_MS = 2_000;

const TOO_OLD = 'This check expired after 30 minutes. Start a new one.';
const NOT_THERE = 'We could not find this check. Start a new one.';
const FINISHED = 'This check is finished. Start a new one.';
const SHOWN = 'You have seen this test three times for this check. Start a new check to see it again.';
const RUNNING = 'This read is running. Look again in half a minute.';
const CHANGED = 'Something changed since this check started: the code, the repair, the person or the permissions. Start a new one.';

export const ownerOf = (salt: string, { account, site }: Person): string => hashParts(['owner', salt, site, account]);
const whoOf = (salt: string, { account, site, scopes }: Person): string => hashParts(['who', salt, site, account, ...[...scopes].sort()]);

/**
 * The three versions for the box: the maker's own code, each from the same clean copy, or our own function that only
 * makes the call. `source` is what they are made from.
 */
type Versions = CallVersions;

function versionsOf({ engine, sample }: Pick<Tools, 'engine' | 'sample'>, { files, pull, report }: Scan, callId: string, level: Level, planted?: PlantId): Versions | { refused: string } {
  const compare = (head: SourceFile[], repair: Versions['repair']): Versions => {
    const swapped = engine.swapOnly(files, callId);
    return { old: engine.toJs(files), swap: engine.toJs(swapped), new: engine.toJs(head), repair, swapPatchSha256: hashParts(['address only', filesSha256(swapped)]), source: files };
  };
  if (pull) {
    const facts = report.calls.find(call => call.id === callId);
    if (!facts) throw new Plain(CHANGED);
    return compare(pull.files, pullRepair(pull, facts));
  }
  const repair = engine.repair(files, callId, level);
  if (repair.kind === 'refused') return { refused: repair.message };
  if (sha256(repair.diff) !== repair.patchSha256) throw new Error('The patch does not have the hash that the engine gave it.');
  const patched = applyPatch(files, repair.diff);
  if (filesSha256(patched) !== filesSha256(repair.files)) throw new Error('The patch does not give the files that the engine showed.');
  const broken = planted === undefined ? null : plant(planted, { files, repaired: patched, sample: sample?.() ?? [] });
  const tested = broken ? { ...repair, files: broken.files, patchSha256: broken.patchSha256 } : repair;
  return compare(tested.files, tested);
}

const entryOf = (catalogue: Catalogue, report: ScanReport, callId: string) => {
  const facts = report.calls.find(({ id }) => id === callId);
  const known = knownEntry(catalogue, facts);
  const entry = report.entries[callId];
  if (!facts || !known || !entry) throw new Plain('We do not know this call. Scan the app again.');
  return { facts, known, entry };
};

const knownOf = ({ catalogue }: Tools, { facts }: Pick<Proof, 'facts'>): Entry => {
  const known = knownEntry(catalogue, facts);
  if (!known) throw new Plain(CHANGED);
  return known;
};

const describerOf = (tools: Tools, proof: Pick<Proof, 'facts'>): Describer => makeDescriber(knownOf(tools, proof), proof.facts.reads.fieldPaths);

const HOUR_MS = 3_600_000;
const hourOf = (at: number): number => Math.floor(at / HOUR_MS);

/**
 * Books points of this hour before Jira is asked, or says how long to wait. A new check has to fit as a whole. What a
 * check needs on top may still go over the line once, so that nobody has to stop just before the end.
 */
async function bookHour({ store, clock }: Tools, who: string, id: string, points: number, free = 1): Promise<void> {
  const full = await store.book({ id, who, points, free }, { person: PERSON_HOUR, site: SITE_HOUR });
  if (full === null) return;
  const minutes = Math.ceil((HOUR_MS - (clock() % HOUR_MS)) / 60_000);
  const whose = full === 'person' ? 'You have used your' : 'The people on this site have used their';
  throw new Plain(`${whose} checks for this hour, so try again in ${minutes} ${minutes === 1 ? 'minute' : 'minutes'}.`);
}

/** Board selection asks for pages of 50 or one count. Charge each actual request, including a retry. */
export function forSearch(tools: Tools, owner: string): Tools {
  return { ...tools, ask: async (request) => {
    const id = randomUUID();
    const most = request.path.includes('maxResults=50') ? 51 : 2;
    await bookHour(tools, owner, id, most, most);
    let cost = most;
    try {
      const answer = await tools.ask(request);
      cost = pointsOf(answer);
      return answer;
    } catch (error) {
      if (wantsAccess(error)) cost = 0;
      throw error;
    } finally {
      await settle(tools, id, cost);
    }
  } };
}

/** Corrects a booking to what Jira was really asked. When that fails, the person has a little less of this hour, and the result stays as it is. */
async function settle({ store, log }: Tools, id: string, points: number): Promise<void> {
  try {
    await store.settle(id, points);
  } catch (error) {
    log({ step: 'hour', failed: true, kind: error instanceof Error ? error.name : 'unknown' });
  }
}

/** Every point of this check so far: the reads, our own count and the demonstrations. */
const spentOn = (reads: Reads, counted: number, shows: number): number => Object.values(reads).reduce((sum, run) => sum + run.pointsEstimate, counted + shows);

const question = (proof: Pick<Proof, 'owner' | 'scanId' | 'callId' | 'level' | 'args'>): string =>
  hashParts([proof.owner, proof.scanId, proof.callId, proof.level, argsSha256(proof.args)]);

async function mustBeThere<T>(found: Promise<T | undefined>, words: string): Promise<T> {
  const value = await found;
  if (value === undefined) throw new Plain(words);
  return value;
}

export const openScan = (tools: Tools, salt: string, person: Person, scanId: string): Promise<Scan> =>
  mustBeThere(tools.store.openScan(ownerOf(salt, person), scanId), 'We could not find these files. A scan can be used for 24 hours. Scan the app again.');

// --- start -------------------------------------------------------------------------------------------------------------

export interface StartInput {
  scanId: string;
  callId: string;
  args: unknown[];
  level: Level;
  app: string;
  /** `call` compares the calls alone, with our own function, for code that we can't run. */
  scope?: Pins['scope'];
  /** Plays the day when the old call is gone. Nothing is asked of Jira, nothing is signed, and it is no proof. */
  play410?: boolean;
  /** Puts one fault into the repair of our own sample, to see the check catch it. Jira's answers are live. */
  planted?: PlantId;
}

export type Started = { proofId: string; pointsEstimate: number; origin: Origin } | { refused: 'too-many-points' | 'too-slow'; pointsEstimate: number; limit: number };

/** The only place that decides who answers the questions of a check. */
const askerOf = (tools: Tools, { origin, facts }: Pick<Proof, 'origin' | 'facts'>): AskJira => (origin === 'live' ? tools.ask : playedJira(describerOf(tools, { facts }).about));

/** Size the list with the picked value. Save and hash the arguments that the box will use. */
function boxArgs(entry: EntryPoint, picked: unknown[]): unknown[] {
  if (entry.factory) {
    const [id] = picked;
    const kind = entry.params[0]?.kind;
    if (picked.length !== 1 || (kind !== 'board' && kind !== 'sprint')
      || (typeof id !== 'string' && !Number.isSafeInteger(id)) || !/^\d{1,19}$/.test(String(id))) {
      throw new Plain('Pick one board or sprint for this function.');
    }
    // The finder only keeps a startAt slot if the parameter has no references.
    const values = { input: id, kind, startAt: 0 };
    return entry.factory.map(arg => values[arg]);
  }
  return picked.map((value, i) => {
    const field = entry.params[i]?.field;
    return field && (typeof value === 'string' || typeof value === 'number') ? { [field]: value } : value;
  });
}

export async function startProof(live: Tools, person: Person, input: StartInput): Promise<Started> {
  const { store, catalogue, clock } = live;
  const salt = await store.salt();
  const owner = ownerOf(salt, person);
  const scan = await openScan(live, salt, person, input.scanId);
  const { files, report, pull } = scan;
  const found = entryOf(catalogue, report, input.callId);
  requireJiraProof(found.facts);
  if (pull && (input.scope === 'call' || input.play410 || input.planted !== undefined)) throw noPatch();
  const { known } = found;
  if (found.facts.alreadyMoved && (input.scope === 'call' || input.play410 || input.planted !== undefined)) {
    throw new Plain('Run the app code on your Jira for this check.');
  }
  const one = input.scope === 'call' ? oneCallOf(found.facts, known) : null;
  const { facts, entry } = one ?? found;
  requireCallable(entry, facts);
  const { planted } = input;
  if (planted !== undefined && (input.play410 || one)) throw new Plain('Pick one test at a time.');
  const origin: Origin = input.play410 ? 'simulated' : 'live';
  const tools: Tools = { ...live, ask: askerOf(live, { origin, facts }) };
  const picked = origin === 'simulated' && input.args.length === 0 ? playedArgs(entry) : input.args;
  const args = boxArgs(entry, picked);
  const versions = one ? callVersions(one, known, args, input.level) : versionsOf(live, scan, input.callId, input.level, planted);
  if ('refused' in versions) throw new Plain(versions.refused);
  const { repair } = versions;

  const asked = { owner, scanId: input.scanId, callId: input.callId, level: input.level, args };
  if (origin === 'live' && (await store.countMoved(question(asked))) >= MAX_TRIES) {
    throw new Plain(`The data moved in ${MAX_TRIES} checks in a row. Wait until nobody is changing it, or pick another board.`);
  }

  // A rejected scan or an unsupported call never starts a check.
  const place = await store.start(owner, 'checks');
  let saved = false;
  try {
    // The first question to Jira. A person who has not allowed the app gets Jira's own button from here.
    await mustBeAPerson(tools);
    const counted = sizeRequest(known, facts, entry, picked);
    const size = counted && await askCount(tools, counted);
    const items = size?.count ?? null;
    // A 410 must still reach the check so it can explain why the old answer is gone.
    if (counted?.field === 'total' && items === null && size?.status !== 410) throw new Plain('We could not get the size of this list. Try again.');
    const cost = costOf(facts, repair, items ?? 0);
    if (cost.points > START_LIMIT) return { refused: 'too-many-points', pointsEstimate: cost.points, limit: START_LIMIT };
    if (cost.tooSlow) return { refused: 'too-slow', pointsEstimate: cost.points, limit: START_LIMIT };

    const id = randomUUID();
    const now = clock();
    // Our own function has no part that we could not read. The maker's code is not in this check, and the result says so.
    const unread = one ? { always: 0, untilRun: 0 } : unreadFor(entry, facts, report, files, 'recipe' in repair ? (repair.recipe as RecipeId) : undefined);
    if (pull) {
      const head = unreadFor(entry, { unread: [] }, pull, pull.files);
      unread.always += head.always;
      unread.untilRun += head.untilRun;
    }
    const pins: Proof['pins'] = {
      attemptId: id,
      who: whoOf(salt, person),
      argsSha256: argsSha256(args),
      now,
      seed: randomInt(1, 2 ** 31),
      unread: unread.always + unread.untilRun,
      scope: one ? 'call' : 'code',
      oldExecutedSha256: filesSha256(versions.old),
      swapExecutedSha256: filesSha256(versions.swap),
      newExecutedSha256: filesSha256(versions.new),
      sourceSha256: filesSha256(versions.source),
      patchSha256: repair.patchSha256,
      // A repair that asks a count call is always held against our own count and against a lower one.
      holdsTotal: repair.holdsTotal || repair.usesApproximate,
      mustCatch: repair.usesApproximate && !repair.mustCatch.includes('count') ? [...repair.mustCatch, 'count'] : repair.mustCatch,
    };
    const { read, newRead, walk } = cost;
    const list = counted && items !== null ? { targetSha256: describerOf(tools, { facts }).about({ ...counted, as: 'user' }).targetSha256, items } : null;
    if (origin === 'live') await bookHour(tools, owner, id, cost.points, cost.points);
    const source = 'sourceKind' in scan ? { sourceKind: scan.sourceKind } : {};
    await store.saveProof({ id, origin, ...source, ...(pull && { pullRequest: pull.source }), ...(planted === undefined ? {} : { planted }), ...asked, app: input.app, facts, entry, needs: repair.needs, pins, untilRun: unread.untilRun, swapPatchSha256: versions.swapPatchSha256, pointsEstimate: cost.points, cost: { read, newRead, walk }, list, madeAt: now });
    saved = true;
    await place.keep();
    tools.log({ step: 'start', proof: id.slice(0, 8), origin, ...(planted === undefined ? {} : { planted }), points: cost.points, items: items ?? -1 });
    return { proofId: id, pointsEstimate: cost.points, origin };
  } finally {
    // The hint is optional. Once the proof exists, a failed hint must never give back its slot.
    if (!saved) await place.release();
  }
}

async function mustBeAPerson(tools: Tools): Promise<void> {
  const endsAt = tools.clock() + 3_000;
  const { answer } = await askPatiently({ method: 'GET', path: WHO_AM_I }, { ...tools, endsAt });
  if (answer.status === 429) throw new Plain('Jira is busy. Try again in a minute.');
  let kind: unknown;
  try {
    kind = (JSON.parse(answer.body) as { accountType?: unknown }).accountType;
  } catch {
    kind = undefined;
  }
  if (answer.status !== 200 || typeof kind !== 'string' || kind === 'app') throw new Plain('We could not see who is signed in, so we can not ask as you. Reload the page.');
}

// --- one read ----------------------------------------------------------------------------------------------------------

/** Opens a check for its own person, and stops when anything that it was made for is not the same any more. */
async function openProof(tools: Tools, person: Person, proofId: string) {
  const salt = await tools.store.salt();
  const proof = await mustBeThere(tools.store.openProof(ownerOf(salt, person), proofId), NOT_THERE);
  // A check from before we wrote down where its answers come from can not be carried on.
  if (proof.pins.who !== whoOf(salt, person) || !proof.origin) throw new Plain(CHANGED);
  return { proof, salt };
}

/** Says why an old result no longer stands for what is there now, or nothing. Every use of a result asks this first. */
export function outOfDate(
  proof: Pick<Proof, 'pins'>,
  now: { files: SourceFile[]; patchSha256: string; args: unknown[]; who: string },
): 'code' | 'patch' | 'input' | 'person' | null {
  if (filesSha256(now.files) !== proof.pins.sourceSha256) return 'code';
  if (now.patchSha256 !== proof.pins.patchSha256) return 'patch';
  if (argsSha256(now.args) !== proof.pins.argsSha256) return 'input';
  return now.who === proof.pins.who ? null : 'person';
}

/**
 * Makes one step of a check once, however many windows ask for it at the same moment. The others wait for what it saves,
 * or hear that it is running. `saved` looks for that, and `make` asks Jira and saves. It hears which try this is.
 */
async function onlyOnce<T>({ store, clock, wait }: Tools, started: number, { proofId, step }: { proofId: string; step: string }, saved: () => Promise<T | undefined>, make: (n: number) => Promise<T>): Promise<T> {
  const from = clock();
  for (;;) {
    const claim = clock() - from <= LATE_MS ? await store.claim(proofId, step) : null;
    // Somebody may have finished it, or the whole check, between our first look and now.
    const [there, ended] = await Promise.all([saved(), claim && step !== 'finish' ? store.openEnd(proofId) : undefined]);
    if (there !== undefined || ended) {
      await claim?.handBack();
      if (there === undefined) throw new Plain(FINISHED);
      return there;
    }
    if (claim) {
      try {
        return await make(claim.n);
      } catch (error) {
        // Without the person's yes, or without points, Jira was asked for nothing, so the step is free again. After
        // anything else it may have been asked for all of it, and the next try has to wait.
        if (wantsAccess(error) || error instanceof Plain) await claim.handBack();
        throw error;
      }
    }
    if (clock() + LOOK_MS >= started + STEP_MS) throw new Plain(RUNNING);
    await wait(LOOK_MS);
  }
}

const VERSION: Record<Which, 'old' | 'swap' | 'new'> = { old: 'old', old2: 'old', old3: 'old', swap: 'swap', swap2: 'swap', new: 'new', new2: 'new', control: 'new' };

/** The files of this read, made again from the clean copy. They must be, byte for byte, the ones that were written down. */
function filesFor(proof: Proof, versions: Versions, which: Which): { files: SourceFile[]; patchSha256?: string } {
  const { pins } = proof;
  const version = VERSION[which];
  const files = versions[version];
  const wanted = { old: pins.oldExecutedSha256, swap: pins.swapExecutedSha256, new: pins.newExecutedSha256 }[version];
  if (filesSha256(files) !== wanted || versions.swapPatchSha256 !== proof.swapPatchSha256) throw new Plain(CHANGED);
  return version === 'old' ? { files } : { files, patchSha256: version === 'new' ? pins.patchSha256 : proof.swapPatchSha256 };
}

const seen = (run: RunRecord, at: readonly string[] | null): Kept => ({ run, shown: shownOf(run.answerText, at) });

/**
 * Where the total stands in an answer of the repaired code, when the old call gave none to look for. This is only for the
 * person to see, beside our own count. No verdict reads it.
 */
const ownTotalAt = (run: RunRecord): string[] | null => (run.answerText === undefined ? null : totalAt(JSON.parse(run.answerText) as Tagged, run.jiraTotal ?? run.items));

/** What the page gets. The answer itself stays here. */
function forPage({ run, shown }: Kept): StepResult {
  const bare = { ...run };
  delete bare.answerText;
  return { run: bare, shown };
}

/** The day on which Jira itself says that the old call stops. It comes in a header of the old answer, so it is this site's own word. */
function sunsetOf(recorded: readonly Recorded[], { about }: Describer): string | undefined {
  for (const { request, answer } of recorded) {
    const at = Date.parse(answer.headers.sunset ?? '');
    if (about(request).role === 'old-call' && Number.isFinite(at)) return new Date(at).toISOString().slice(0, 10);
  }
  return undefined;
}

/**
 * Only the replay tells the page which item the app or the person picked. Its key is never kept.
 */
export type Stepped = StepResult & { controls?: StepResult[]; origin: Origin; planted?: PlantId; sunset?: string; sent?: Sent; picked?: { position: number; key?: string } };
const withControls = (read: Kept, { origin, planted }: Pick<Proof, 'origin' | 'planted'>): Stepped => ({
  ...forPage(read),
  ...(read.controls && read.run.which !== 'swap' ? { controls: read.controls.map(forPage) } : {}),
  ...(read.sunset === undefined || origin !== 'live' ? {} : { sunset: read.sunset }),
  ...(read.sent === undefined || origin !== 'live' ? {} : { sent: read.sent }),
  origin,
  ...(planted === undefined ? {} : { planted }),
});

export async function runStep(tools: Tools, person: Person, { proofId, which, position }: { proofId: string; which: Which; position?: number }): Promise<Stepped> {
  const { store, engine, clock } = tools;
  // Only the test that is shown hides an item that a person picked. No read of the check itself takes a place.
  const pick = which === 'control' ? position : undefined;
  const started = clock();
  const { proof, salt } = await openProof(tools, person, proofId);
  const [kept, asked, walk, ended] = await Promise.all([
    store.openReads(proofId, true),
    store.openAsked(proofId),
    store.openWalk(proofId),
    store.openEnd(proofId),
  ]);
  const reads = runsOf(kept);
  const moved = proof.facts.alreadyMoved;
  if (moved && which !== 'old' && which !== 'new') throw new Plain('This check runs only your code and the repair.');
  const at = asked?.totalAt ?? null;
  const noOldTotal = proof.pins.holdsTotal && kept.old !== undefined && kept.old.run.jiraTotal === undefined;

  // A finished read is never made twice. A reload gets what is there.
  const there = which !== 'control' && kept[which] ? await store.openRead(proofId, which) : undefined;
  if (there) return withControls(there, proof);
  if (which !== 'control' && ended) throw new Plain(FINISHED);
  if (started - proof.madeAt >= ANSWER_MS) throw new Plain(TOO_OLD);
  // A check from before we wrote down what each step may ask for.
  if (!proof.cost) throw new Plain(CHANGED);
  if (!mayStart(which, reads)) throw new Plain('This read comes later in the check.');

  // The live demonstration needs a new read, so before that one there is nothing to add up. It counts itself further down.
  const [scan, shown] = await Promise.all([openScan(tools, salt, person, proof.scanId), kept.new && which !== 'control' ? store.openShows(proofId) : 0]);
  const versions = proof.pins.scope === 'call' ? callVersions(proof, knownOf(tools, proof), proof.args, proof.level) : versionsOf(tools, scan, proof.callId, proof.level, proof.planted);
  if ('refused' in versions) throw new Plain(CHANGED);
  const now = { files: versions.source, patchSha256: versions.repair.patchSha256, args: proof.args, who: whoOf(salt, person) };
  if (outOfDate(proof, now) !== null) throw new Plain(CHANGED);
  const describer = describerOf(tools, proof);
  // These two make the new read again, so that read says what they will cost. It is not in the estimate of the check.
  const onTop = which === 'control' || which === 'new2';
  const again = onTop ? (reads.new as RunRecord).pointsEstimate : 0;
  const turn = which === 'control' ? await store.takeShow(proofId, again) : 0;
  if (turn === null) throw new Plain(SHOWN);
  const left = HARD_LIMIT + (which === 'control' ? again : 0) - spentOn(reads, walk ? walkCost(walk.items) : 0, which === 'control' ? await store.openShows(proofId) : shown);
  if (left <= 0) throw new Plain('This check has asked Jira enough. Start a new one, or pick a smaller board.');
  const live = proof.origin === 'live';
  // A try that died may have asked for everything, so the one after it is booked under a name of its own and both stay.
  let payer = which === 'control' ? `${proofId} ${turn}` : proofId;
  const listOf = (target: string): number => [asked, proof.list].find((one) => one?.targetSha256 === target && one.items !== null)?.items ?? Infinity;
  const booked: Booked = {
    points: onTop ? again : proof.cost[which === 'new' ? 'newRead' : 'read'],
    listOf,
    more: async (points) => (await store.book({ id: payer, who: proof.owner, points, free: 1 }, { person: PERSON_HOUR, site: SITE_HOUR })) === null,
  };
  const input: ReadInput = {
    ...filesFor(proof, versions, which),
    which: which === 'control' ? 'new' : which,
    // Follow the local binding across export changes. An unnamed default has no local name.
    entry: proof.pullRequest && VERSION[which] === 'new' ? { ...proof.entry, exported: proof.entry.fn === 'default' } : proof.entry,
    args: proof.args,
    facts: proof.facts,
    pins: proof.pins,
    describer,
    engine,
    ask: askerOf(tools, proof),
    points: left,
    ...(live ? { booked } : {}),
    endsAt: started + STEP_MS,
    clock,
    wait: tools.wait,
    ...(tools.limits ? { limits: tools.limits } : {}),
  };
  const make = async (n = 1) => {
    if (n > 1) payer = `${proofId} ${which} ${n}`;
    // The check was booked in the hour in which it began. These are not in that booking.
    if (live && (onTop || n > 1 || hourOf(started) !== hourOf(proof.madeAt))) await bookHour(tools, proof.owner, payer, booked.points);
    const read = await readOnce(input);
    // Even identical code needs a hidden-item test on its own answers to prove SAME.
    const testSwap = which === 'swap' && proof.pins.swapExecutedSha256 === proof.pins.newExecutedSha256;
    if (testSwap || (proof.pullRequest && (which === 'new' || which === 'control'))) {
      input.pins = { ...input.pins, mustCatch: pullControls(read.run, proof.pins.mustCatch) };
    }
    const replay = which === 'control' ? await hideForShow(input, read, pick) : undefined;
    const controls = which === 'new' || testSwap ? await hideAndRead(input, read) : replay?.runs;
    const sunset = which === 'old' ? sunsetOf(read.recorded, describer) : undefined;
    // What Jira sent to the old code for the old call, and to the repaired code for the new one. Only Jira itself can send it.
    const hash = read.run.answerSha256 === undefined ? null : sealAnswer(salt, proof.pins.attemptId, read.run.answerSha256);
    const sent = live && (which === 'old' || which === 'new') ? sentOf(which === 'old' ? 'old-call' : 'new-call', read.tape, read.recorded, describer.about, hash) : undefined;
    const pages = moved ? read.tape.filter(({ role }) => role === 'new-call') : [];
    const page = pages.length === 1 ? pages[0] : undefined;
    const result = (place: readonly string[] | null): Kept => ({
      ...seen(read.run, place),
      ...(page && page.items === page.newItems ? { page: { ids: hashParts([salt, page.idsSha256]), last: page.ended } } : {}),
      ...(controls ? { controls: controls.map((run) => seen(run, place)) } : {}),
      ...(sunset === undefined ? {} : { sunset }),
      ...(sent === undefined ? {} : { sent }),
      clear: showedAll(read.run.state, read.tape),
    });
    tools.log({ step: which, proof: proofId.slice(0, 8), state: read.run.state, requests: read.run.requests, ms: read.run.ms, statuses: statusesOf(read.tape.map(({ status }) => status)), hidden: controls?.length ?? 0 });
    // The place of the total can hold a name from the maker's answer, so it goes when the check ends. A demonstration
    // after that looks for it again.
    const lost = proof.pins.holdsTotal && ended !== undefined;
    return { read, result, picked: replay?.picked, where: !moved && VERSION[which] === 'new' && (noOldTotal || lost) ? ownTotalAt(read.run) : at };
  };

  // The live demonstration. It is made for the eyes, so no verdict reads it. We only keep what it cost.
  if (which === 'control') {
    try {
      const { read, result, where, picked } = await make();
      const { pointsEstimate } = read.run;
      if (pointsEstimate !== again) {
        await store.saveShow(proofId, turn, pointsEstimate);
        if (live) await settle(tools, payer, pointsEstimate);
      }
      const shown = withControls(result(where), proof);
      return picked ? { ...shown, picked } : shown;
    } catch (error) {
      // Only then was Jira asked for nothing. After anything else the turn is used.
      if (wantsAccess(error)) {
        await store.dropShow(proofId, turn);
        await settle(tools, payer, 0);
      }
      throw error;
    }
  }

  const saved = await onlyOnce(tools, started, { proofId, step: which }, () => store.openRead(proofId, which), async (n) => {
    const made = await make(n);
    const { read, result } = made;
    let { where } = made;
    if (which === 'old') {
      // A question that Jira never answered is still the question. That read was cut short, so it can prove nothing, but
      // we can count the same list ourselves.
      const original = firstAsked(read.tape) ?? read.firstOld;
      // Keep the POST body when deriving the list. The search filter can be entirely in it.
      const first = moved
        ? read.recorded.map(({ request }) => describer.about(request)).find(({ role }) => role === 'new-call')
        : original && describer.about({ method: original.method, path: original.path, as: 'user' });
      const answer = read.run.answerText === undefined ? undefined : (JSON.parse(read.run.answerText) as Tagged);
      where = proof.pins.holdsTotal && answer && read.run.jiraTotal !== undefined ? totalAt(answer, read.run.jiraTotal) : null;
      if (moved && answer) where = movedTotalAt(answer);
      const walkPath = first ? describer.walkPath(first) : null;
      const target = moved ? first?.targetSha256 : original?.targetSha256;
      const told = read.tape.find(({ role, targetSha256, total }) => role === 'old-call' && targetSha256 === target && total !== undefined);
      const known = listOf(target ?? NO_TARGET);
      await store.saveAsked(proofId, {
        targetSha256: target ?? NO_TARGET,
        walkPath,
        board: /^\/rest\/software\/1\.0\/board\/(\d+)\//.exec(walkPath ?? '')?.[1] ?? null,
        totalAt: where,
        items: told?.total ?? (Number.isFinite(known) ? known : null),
      });
    }
    return store.saveRead(proofId, which, result(where));
  });
  return withControls(saved, proof);
}

/** For example `200x3 403x1`. */
function statusesOf(statuses: readonly number[]): string {
  const times = new Map<number, number>();
  for (const status of statuses) times.set(status, (times.get(status) ?? 0) + 1);
  return [...times].map(([status, n]) => `${status}x${n}`).join(' ');
}

// --- our own count -----------------------------------------------------------------------------------------------------

export async function walkStep(tools: Tools, person: Person, { proofId }: { proofId: string }): Promise<{ done: boolean; complete: boolean; items: number; origin: Origin }> {
  const { store, clock } = tools;
  const started = clock();
  const { proof } = await openProof(tools, person, proofId);
  const [kept, asked, done, saved, ended] = await Promise.all([
    store.openReads(proofId, true),
    store.openAsked(proofId),
    store.openWalk(proofId),
    store.openCounting(proofId),
    store.openEnd(proofId),
  ]);
  const reads = runsOf(kept);
  const told = (walk: Walk, stopped: boolean) => ({
    done: stopped,
    complete: stopped && walk.pages > 0 && walk.failures === 0 && walk.items === walk.uniqueIds && (walk.ended === 'isLast' || walk.ended === 'empty-page'),
    items: walk.uniqueIds,
    origin: proof.origin,
  });
  if (done) return told(done, true);
  if (ended) throw new Plain(FINISHED);
  if (started - proof.madeAt >= ANSWER_MS) throw new Plain(TOO_OLD);
  if (!proof.cost) throw new Plain(CHANGED);
  if (!asked || (proof.facts.alreadyMoved && !kept.new)) throw new Plain('This read comes later in the check.');
  if (asked.walkPath === null) throw new Plain('We can not count this list ourselves.');
  const left = HARD_LIMIT - spentOn(reads, 0, 0);
  if (walkCost(reads.old?.jiraTotal ?? 0) > left) throw new Plain('This list is too long to count one by one. Pick a smaller board.');

  const before = saved ?? startCounting({ attemptId: proof.pins.attemptId, who: proof.pins.who, path: asked.walkPath, targetSha256: asked.targetSha256, now: started });
  // Each step of the count is named after the page where it starts. Whoever saves a later page has made this step.
  const further = async () => {
    const [whole, now] = await Promise.all([store.openWalk(proofId), store.openCounting(proofId)]);
    if (whole) return told(whole, true);
    return now && now.pages > before.pages ? told(walkOf(now), false) : undefined;
  };
  return onlyOnce(tools, started, { proofId, step: `walk-${before.pages}` }, further, async (n) => {
    // The first try of each step, in the hour of the check, spends what is left of the check's booking. A try again, or a
    // step in a later hour, books each page before it asks. What was booked twice is given back when the check ends.
    const own = n === 1 && hourOf(started) === hourOf(proof.madeAt);
    const payer = n === 1 ? proofId : `${proofId} walk-${before.pages} ${n}`;
    const booked = { points: own ? Math.max(0, proof.cost.walk - before.points) : 0, items: asked.items, more: (points: number) => bookHour(tools, proof.owner, payer, points) };
    // One page in each step. The page shows the ids of a page as soon as they are in, and then asks for the next one.
    const counting = await countOn(before, { ask: askerOf(tools, proof), clock, wait: tools.wait, endsAt: started + STEP_MS, points: left, describer: describerOf(tools, proof), mostPages: 1, ...(proof.origin === 'live' ? { booked } : {}) });
    const walk = walkOf(counting);
    tools.log({ step: 'walk', proof: proofId.slice(0, 8), pages: counting.pages, items: walk.uniqueIds, failures: counting.failures, ms: Math.round(clock() - started), done: counting.ended !== null });
    if (counting.ended === null) await store.saveCounting(proofId, counting);
    else await store.saveWalk(proofId, walk);
    return told(walk, counting.ended !== null);
  });
}

// --- the verdicts ------------------------------------------------------------------------------------------------------

const controlsOf = (read?: Kept) => (read?.controls ?? []).map(({ run }) => run);

/**
 * The pins for the verdict. Some addresses are made while the code runs, so nobody can read them before. When every read
 * of the old and the repaired code showed all of its addresses, and none is another call that stops, nothing of what ran
 * is unread. Another board or another day can run another part of the code. A result is never about those.
 */
export function pinsAfter({ pins, untilRun = 0, pullRequest }: Pick<Proof, 'pins' | 'untilRun' | 'pullRequest'>, kept: Partial<Record<ReadName, Kept>>, must: readonly ReadName[] = ['old', 'new', 'old2', 'old3']): Proof['pins'] {
  // The copy with only the address changed may run for ever, and no verdict on the repair reads it.
  const reads = [...must.map((name) => kept[name]), ...(kept.new2 ? [kept.new2] : [])];
  const clear = reads.every((read) => read?.clear === true);
  // A count call in either repair read must be caught by a lower count, as for the address-only reads.
  const checked = pullRequest && kept.new ? { ...pins, mustCatch: pullControls(kept.new.run, pins.mustCatch, kept.new2?.run) } : pins;
  return clear ? { ...checked, unread: checked.unread - untilRun } : checked;
}

/** The address-only column shares the original reads, but must clear its own addresses and catch its own count calls. */
function swapPinsAfter({ pins, untilRun = 0, swapPatchSha256 }: Proof, { old, old2, old3, swap, swap2 }: Partial<Record<ReadName, Kept>>, targetSha256: string): Pins {
  const clear = [old, old2, old3, swap, swap2].every(read => read?.clear === true);
  return {
    ...pins,
    targetSha256,
    newExecutedSha256: pins.swapExecutedSha256,
    patchSha256: swapPatchSha256,
    unread: clear ? pins.unread - untilRun : pins.unread,
    mustCatch: swap ? pullControls(swap.run, pins.mustCatch, swap2?.run) : pins.mustCatch,
  };
}

export function judgeRepair(engine: ProofEngine, pins: Pins, needs: Proof['needs'], reads: Reads, repair?: Kept, walk?: Walk): Verdict {
  const present = (...names: (keyof Reads)[]): RunRecord[] => names.flatMap((name) => reads[name] ?? []);
  return engine.verdict(pins, needs, [...present('old', 'new', 'old2', 'old3'), ...controlsOf(repair), ...present('new2')], walk);
}

function judgeSwap(engine: ProofEngine, pins: Pins, needs: Proof['needs'], reads: Reads, first?: Kept, walk?: Walk): Verdict {
  const { old, old2, old3, swap, swap2 } = reads;
  const originals = [old, old2, old3].flatMap(read => read ?? []);
  // The engine allows a single repair read. Only submit the address-only pair when both reads exist.
  const pair: RunRecord[] = swap && swap2 ? [{ ...swap, which: 'new' }, ...controlsOf(first), { ...swap2, which: 'new2' }] : [];
  return engine.verdict(pins, needs, [...originals, ...pair], walk);
}

export interface Finished {
  /** How many calls have an address that only the run could show. Only there when the run did. */
  watched?: number;
  moved?: MovedResult;
  verdict: Verdict;
  swap: Verdict;
  receipt?: string;
  /** What these answers showed about the old call on this site. */
  oldCall: OldCall;
  origin: Origin;
  /** The fault that we put into this repair on purpose. */
  planted?: PlantId;
  /** The last signed result of the same code, change and question, when this check could not prove one. */
  before?: Before;
}

/** A signed result from an earlier day. It says what held then, so it is never shown without its date. */
export interface Before {
  receipt: string;
  result: 'SAME' | 'DIFFERENT';
  madeAt: number;
  shown: ForReceipt['shown'];
}

/** The same code, the same change, the same call and the same input. Another byte in any of them is another question. */
const beforeName = ({ callId, pins }: Pick<Proof, 'callId' | 'pins'>): string =>
  `before-${hashParts([pins.scope, pins.sourceSha256, callId, pins.patchSha256, pins.argsSha256])}`;

// Retry only the optional record. Never repeat Jira reads, signing or accounting.
export async function history<T>({ log }: Tools, record: string, update: () => Promise<T>): Promise<T | undefined> {
  for (const attempt of [1, 2]) {
    try {
      return await update();
    } catch {
      log({ step: 'history', record, attempt, failed: true });
    }
  }
  return undefined;
}

async function beforeThis(tools: Tools, proof: Proof, verdict: Verdict): Promise<{ before?: Before }> {
  if (verdict.result !== 'NOT PROVEN') return {};
  const before = (await history(tools, 'previous', () => tools.store.openOwn(proof.owner, beforeName(proof)))) as Before | undefined;
  return before ? { before } : {};
}

/**
 * The same verdict with the sentence that the answers behind it allow. Nothing but the sentence changes. A check that
 * ended for another reason keeps its own sentence, because that one tells the person what to do.
 */
export function tell(verdict: Verdict, { oldCall, origin, planted }: { oldCall: OldCall; origin: Origin; planted?: PlantId | undefined }): Verdict {
  const { reason, scope } = verdict;
  const aboutTheCall = reason === 'old-call-gone' || reason === 'read-failed';
  const seen = origin === 'live' ? sayOldCall(oldCall) : 'On that day the old call answers 410, and then nothing can be proven against it.';
  const own = { ...verdict, say: aboutTheCall && seen !== null ? seen : verdict.say };
  const say = scope === 'call' ? sayCalls(own) : own.say;
  if (planted !== undefined) return { ...verdict, say: `${PLANTED} ${say}` };
  return { ...verdict, say: origin === 'live' ? say : `${SIMULATED} ${say}` };
}

export async function finishProof(tools: Tools, person: Person, { proofId }: { proofId: string }): Promise<Finished> {
  const { store, engine } = tools;
  const { proof, salt } = await openProof(tools, person, proofId);
  const [kept, asked, walk] = await Promise.all([store.openReads(proofId), store.openAsked(proofId), store.openWalk(proofId)]);
  const known = tools.catalogue.entries.find(({ id }) => id === proof.facts.call.entryId);
  const oldCall = oldCallIn(Object.values(runsOf(kept)), known?.status ?? 'unknown');
  const { origin, planted } = proof;
  const settled = pinsAfter(proof, kept);
  const watched = proof.pins.unread - settled.unread;
  const about = { oldCall, origin, ...(planted === undefined ? {} : { planted }), ...(watched > 0 && { watched }) };
  const shown = { old: kept.old?.shown ?? null, new: kept.new?.shown ?? null, counted: finishedCount(walk) };
  const remember = async ({ verdict, receipt }: Pick<Finished, 'verdict' | 'receipt'>, madeAt: number, replay: boolean) => {
    const { result } = verdict;
    if (receipt !== undefined && result !== 'NOT PROVEN') await history(tools, 'receipt', async () => {
      const key = beforeName(proof);
      if (replay) {
        const prior = await store.openOwn(proof.owner, key) as Before | undefined;
        if (prior && (prior.receipt === receipt || prior.madeAt >= madeAt)) return;
      }
      await store.saveOwn(proof.owner, key, { receipt, result, madeAt, shown } satisfies Before);
    });
    if (origin === 'live' && planted === undefined && result === 'SAME' && verdict.scope === 'code') await history(tools, 'work', async () => {
      const key = newestName(proof.pins);
      if (replay) {
        const prior = await store.openOwn(proof.owner, key) as { proofId: string } | undefined;
        if (prior && (prior.proofId === proofId || ((await store.openEnd(prior.proofId))?.at ?? 0) >= madeAt)) return;
      }
      await store.saveOwn(proof.owner, key, { proofId });
    });
  };
  const saved = async (): Promise<Finished | undefined> => {
    const ended = await store.openEnd(proofId);
    if (!ended) return undefined;
    if (!ended.moved) await remember(ended, ended.at, true);
    return { verdict: ended.verdict, swap: ended.swap, ...about, ...(ended.receipt === undefined ? {} : { receipt: ended.receipt }), ...(ended.moved ? { moved: ended.moved } : await beforeThis(tools, proof, ended.verdict)) };
  };
  const there = await saved();
  if (there) return there;
  return onlyOnce(tools, tools.clock(), { proofId, step: 'finish' }, saved, async () => {
    // Code that moved already has no old answer to agree with. It gets a plain result, and never a verdict or a receipt.
    if (proof.facts.alreadyMoved) {
      const result: Finished = { verdict: noComparison, swap: noComparison, ...about, moved: compareMoved({ ...proof, pins: pinsAfter(proof, kept, ['old', 'new']) }, kept, asked, walk) };
      if (!(await store.saveEnd(proofId, { ...result, held: false }))) return mustBeThere(saved(), NOT_THERE);
      await settleHour(tools, proof, runsOf(kept), walk);
      tools.log({ step: 'finish', proof: proofId.slice(0, 8), origin, moved: result.moved?.result ?? '' });
      return result;
    }
    const targetSha256 = asked?.targetSha256 ?? NO_TARGET;
    const pins = { ...settled, targetSha256 };
    const swapPins = swapPinsAfter(proof, kept, targetSha256);
    const judgeThese = (reads: Reads) => {
      const verdict = judgeRepair(engine, pins, proof.needs, reads, kept.new, walk);
      const swap = judgeSwap(engine, swapPins, proof.needs, reads, kept.swap, walk);
      return { verdict: proof.pullRequest ? pullVerdict(verdict, reads.new) : verdict, swap };
    };
    const judged = judgeThese(runsOf(kept));
    // The played old call always answers 410, so this can not happen. If it ever does, nobody may see it as a result.
    if (origin !== 'live' && (judged.verdict.result !== 'NOT PROVEN' || judged.swap.result !== 'NOT PROVEN')) throw new Error('A played check ended as a proof.');
    const found = { verdict: tell(judged.verdict, about), swap: tell(judged.swap, { oldCall, origin }) };
    const madeAt = tools.clock();
    // The one place where a receipt is made: after the verdict, before anything is saved or given back.
    const held = proof.pins.holdsTotal && walk !== undefined && asked !== undefined && asked.totalAt !== null;
    const receipt = origin !== 'live' || planted !== undefined ? undefined : await receiptFor(tools, {
      ...sealed(salt, pins, Object.fromEntries(Object.entries(kept).map(([name, read]) => [name, withoutTexts(read).run]))),
      verdict: found.verdict,
      ...(proof.pullRequest && { pullRequest: proof.pullRequest }),
      app: proof.app,
      callEnds: known?.planFor ?? null,
      siteHash: hashParts(['site', salt, person.site]),
      accountHash: hashParts(['account', salt, person.site, person.account]),
      shown: held ? shown : { old: null, new: null, counted: null },
      madeAt,
    });
    const result: Finished = { ...found, ...about, ...(receipt === undefined ? {} : { receipt }), ...(await beforeThis(tools, proof, found.verdict)) };
    // The sentence about changes to Jira names each address. The person sees them now, and what we keep has them without text.
    const lasting = judgeThese(Object.fromEntries(Object.entries(runsOf(kept)).map(([name, run]) => [name, withoutPaths(run, salt)])));
    const won = await store.saveEnd(proofId, { ...result, verdict: tell(lasting.verdict, about), swap: tell(lasting.swap, { oldCall, origin }), held });
    if (!won) return mustBeThere(saved(), NOT_THERE);
    // Only the window that saved the end counts it, so a reload or a second window never counts it again.
    if (origin === 'live' && planted === undefined) countEnd(tools, found.verdict);
    const moved = found.verdict.reason === 'data-moved' ? (await store.countMoved(question(proof))) + 1 : 0;
    if (origin === 'live') {
      await store.saveMoved(question(proof), moved);
      await settleHour(tools, proof, runsOf(kept), walk);
    }
    await remember(result, madeAt, false);
    tools.log({ step: 'finish', proof: proofId.slice(0, 8), origin, ...(planted === undefined ? {} : { planted }), result: found.verdict.result, reason: found.verdict.reason, control: found.verdict.control, swap: found.swap.reason, again: worthAnotherTry(found.verdict, moved) });
    return result;
  });
}

/**
 * A receipt goes to strangers. Whoever reads a plain hash of a short answer can hash every likely answer and compare. So
 * each one is hashed again with the secret text of this install and the id of this check: equal stays equal inside one
 * receipt, and nothing can be tried out on it. In a check of the calls alone, the code is our own and names the board and
 * the query, so there the hashes of the code are inputs too.
 */
export function sealed(salt: string, pins: Pins, reads: ForReceipt['reads']): Pick<ForReceipt, 'pins' | 'reads' | 'inputsSha256'> {
  const seal = (what: string, hash: string): string => what === 'answer' ? sealAnswer(salt, pins.attemptId, hash) : hashParts([what, salt, pins.attemptId, hash]);
  const ofCode = pins.scope === 'code' ? {} : {
    sourceSha256: seal('code', pins.sourceSha256),
    patchSha256: seal('code', pins.patchSha256),
    oldExecutedSha256: seal('code', pins.oldExecutedSha256),
    newExecutedSha256: seal('code', pins.newExecutedSha256),
  };
  return {
    pins: { ...pins, ...ofCode },
    inputsSha256: seal('inputs', hashParts([pins.argsSha256, pins.targetSha256])),
    reads: Object.fromEntries(Object.entries(reads).map(([name, run]) => [name, run.answerSha256 === undefined ? run : { ...run, answerSha256: seal('answer', run.answerSha256) }])),
  };
}

/** The hash of one answer as the receipt has it. Details shows its first letters beside what Jira sent, so the two can be held together. */
export const sealAnswer = (salt: string, attemptId: string, hash: string): string => hashParts(['answer', salt, attemptId, hash]);

/**
 * Gives back what a check has booked and not asked for. The end is saved by now, and whoever takes a step looks for the
 * end after that. So a step that nobody has taken yet will never ask Jira. A step that was taken and not saved may have
 * asked for everything, so then nothing is given back.
 */
async function settleHour(tools: Tools, { id, madeAt }: Proof, reads: Reads, walk: Walk | undefined): Promise<void> {
  const { store, clock } = tools;
  // Last hour's points are gone for everybody.
  if (hourOf(madeAt) !== hourOf(clock())) return;
  const open = [...READ_NAMES.filter((name) => !reads[name]), ...(walk ? [] : ['walk-0'])];
  if ((await Promise.all(open.map((step) => store.wasClaimed(id, step)))).includes(true)) return;
  await settle(tools, id, spentOn(reads, walk ? walkCost(walk.items) : 0, 0));
}

/** A count that fails takes nothing away from the result. The log names the count and never the check. */
function countEnd({ count, log }: Tools, verdict: Verdict): void {
  if (!count) return;
  for (const metric of metricsOf(verdict)) {
    try {
      count(metric);
    } catch (error) {
      log({ step: 'metric', failed: true, metric, kind: error instanceof Error ? error.name : 'unknown' });
    }
  }
}

/** A receipt that can't be signed takes nothing away from the result. The page then shows the result without one. */
async function receiptFor(tools: Tools, ended: ForReceipt): Promise<string | undefined> {
  try {
    return await tools.receipt?.(ended);
  } catch (error) {
    tools.log({ step: 'receipt', failed: true, kind: error instanceof Error ? error.name : 'unknown' });
    return undefined;
  }
}
