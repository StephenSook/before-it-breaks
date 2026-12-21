// The one journey, as plain data and plain functions. No screen code in here, so a test can walk it without a browser.
import { OTHER_SPACE, REPOSITORY_PAGES, type BestInput, type CallFacts, type Level, type RepairOutcome, type RepositoryResult, type ScanReport, type ScanSource, type StepResult, type Verdict, type Which } from '@bib/contracts';
import { SLOW_MS, ask, type Asked, type Backend, type More, type Origin, type Plant, type SavedFilters, type Space, type Target, type Timers, type Watch } from './calls.ts';
import { FOLDER_LIMIT_BYTES, type Held } from './files.ts';
import { confluenceNotice } from './diff.ts';
import { formOf, type WorkForm } from './form.ts';
import { atReplacement, daysLeft, entryNamed, entryOf, hasPassed, removalDay, type PageEntry } from './schedule.ts';
import { KEY_REASON, missed, unread } from './sendable.ts';
import { CHANGE, FILTERS, FIND, GUESS, HAND, MOVED, NOT_RUN, OPEN, ORIGIN, PLANT, PLAY, PRACTICE, PROVE, RECEIPT, REPOSITORIES, STOP, TEST, UNTRACED, VERDICT, WATCH, callOnly, couldNotRead, counted, found, noInputSay, notSent, number, practiceAdvice, tested, tooManyPoints, type Next, type NotProven } from './words.ts';

/** An offer of a pull request is asked for again when it has less than this left. */
const OFFER_MARGIN_MS = 30_000;

export type Stage = 'open' | 'repositories' | 'find' | 'pick' | 'prove' | 'change' | 'receipt' | 'hand' | 'watch' | 'filters' | 'receipts';

/** No more filters than this can be counted, and so no more stand in the list on the screen. */
export const MOST_COUNTED = 10;

// Leave room for one last step after the server's 180-second count window.
const PRACTICE_COUNT_MS = 200_000;

/** Something that stops the journey until the person acts. */
export type Stop =
  | { kind: 'allow' }
  | { kind: 'no-reply' }
  | { kind: 'cleanup' }
  /** `say` is a sentence of our backend, when it gave one. It is more exact than the general one. */
  | { kind: 'failed'; say?: string }
  | { kind: 'no-repo'; says?: string }
  | ({ kind: 'no-input'; checked?: string } & Extract<BestInput, { none: string }>)
  | { kind: 'too-many-points'; pointsEstimate: number; limit: number };

export type Busy = 'scan' | 'repair' | 'board' | 'practice' | 'work' | 'watch' | 'pull' | 'filters' | 'receipts';

/** A person's saved filters as the page holds them. */
export interface Saved {
  /** What our backend read. Null until it has answered. */
  list: SavedFilters | null;
  /** The screen that the way back leads to: the one this was opened from. */
  back: 'open' | 'watch';
  /** The filter that Jira is counting now. */
  counting: string | null;
  /** The sentence of our backend when a count could not be made, such as a limit that is reached. */
  says: string | null;
}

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
  /** The key of the hidden item, such as `DEMO-7`. Only when Jira gave it one. */
  key?: string;
}

/** The tests of one check and the one that is on the screen now. A person sees them one after the other. */
export interface Hidden {
  tests: Test[];
  at: number;
  /** The place of the item that the person picked on the board, counted from 1. Not there for the plain tests. */
  picked?: number;
}

/** The form of a work item's key. Nothing else is shown as one. */
const KEY = /^[A-Z][A-Z0-9_]{0,30}-\d{1,12}$/;

/**
 * How long each beat of the one press stands, in ms. An answer is one number, a test is a word and a sentence, so
 * each has the time it takes to read it.
 */
export const PLAY_MS = { answer: 1_100, test: 3_200 } as const;

/**
 * Where the one press that plays the whole proof is now: at one of the answers, or at the tests that must fail.
 * Null while it does not run. It shows again what this check holds, and reads the repaired code once more for the tests.
 */
export type Tour = { at: 'answers'; frame: Which | 'walk' } | { at: 'tests' };

/** What a check is about, and whether Jira is asked. The page always starts with the code and a live check. */
export interface Mode {
  scope: 'code' | 'call';
  play410: boolean;
  /** One fault put into the repair of our own sample on purpose. The check is live and must not read the same. */
  planted?: Plant;
  /** True for the check that one press on our sample starts. Only that one may ask for a guess. */
  guess?: boolean;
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
  moved?: Awaited<ReturnType<Backend['finishProof']>>['moved'];
  /** How many calls have an address that only the run could show. */
  watched?: number;
  verdict: Verdict | null;
  swap: Verdict | null;
  receipt: string | null;
  /** Reads that failed outright. The verdict says what that means. */
  missing: Which[];
  /** A step gave no reply. The page then says NOT PROVEN itself, at once. */
  notFinished: boolean;
  hidden: Hidden | 'asking' | null;
  /**
   * Why the test of a hidden item can't be shown again, in the sentence of our backend: one check shows it a few
   * times, and not for ever. Null while it can be shown.
   */
  testSays: string | null;
  /**
   * The guess that our sample asks for once, before its second answer is shown. `picked` is null while the question
   * is open, and that answer then stays covered. Null when no guess is asked, and when the result came before a pick.
   */
  guess: { picked: 'number' | 'none' | null } | null;
}

/** One call that the person's agent found and that waits for the person's own yes or no. */
export type Pending = Awaited<ReturnType<Backend['pendingWork']>>[number];

export type Work =
  /** `by` is who asked for it. A proposal from an agent never looks like one the person made, and never looks approved. */
  /** `form` is the same item as the document that goes to Jira. Null when the backend sent none that the page can draw. */
  | { at: 'proposed'; proposalId: string; preview: string; form: WorkForm | null; by: 'you' | 'agent' }
  /** `preview` and `form` are what was approved, kept so the last screen can show what is in the item. */
  | { at: 'made'; key: string; say: string; preview: string; form: WorkForm | null }
  /** `space`: the chosen space took no work item of ours, so another one can. The list of spaces is open then. */
  | { at: 'refused'; why: string; space?: true }
  | { at: 'rejected' };

/** What our backend answers when it can open a pull request from this result: the exact text, and where it would go. */
type Offer = { proposalId: string; preview: string; say: string; repo: string; base: string; branch: string; patchSha256: string; until: number };

/**
 * A pull request for this result. The page draws that way on only once the backend has answered that it can open one.
 */
export type Pull =
  /** We have asked and wait. The place of the picture is kept, so nothing moves when the answer comes. */
  | { at: 'asking' }
  /** It can be opened. `review` is the same offer with its exact text open, before the person's yes. */
  | ({ at: 'offered' | 'review' } & Offer)
  /** It is there. `fresh` is true when this person just opened it here. `where` is its repository and base, when we know them. */
  | { at: 'open'; number: number; url: string; branch: string; state: 'open' | 'merged' | 'closed'; fresh: boolean; where: { repo: string; base: string } | null }
  /** It can't be opened, with the sentence of our backend, word for word. */
  | { at: 'no'; why: string };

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
  /** Only a step that removed an item can tie this batch to a result. */
  removedAfter?: string | null;
  removed?: { removed: number; left: number | null };
}

export interface Sweep {
  owner: string;
  skipped: number;
  projects: string[];
  results: Map<string, RepositoryResult>;
  problem: string | null;
  listing: boolean;
  listingCapped: boolean;
  capped: boolean;
}

export interface State {
  stage: Stage;
  sweep: Sweep | null;
  busy: { what: Busy; slow: boolean } | null;
  stop: Stop | null;
  /** The sample goes straight to its answers, both on the first press and on the next call. */
  auto: boolean;
  appName: string;
  /** True for our own sample app. Only its repair may be broken on purpose. */
  sample: boolean;
  /** How many files went to be read, when the page knows: the files of a folder. Null for an address and for our sample. */
  sending: number | null;
  scan: Awaited<ReturnType<Backend['startScan']>> | null;
  /** Files the browser kept on this computer, for example keys and tool folders. */
  left: { path: string; why: string }[];
  /** Paths among them that the person can still send after reading the reason. */
  held: string[];
  callId: string | null;
  /** Only the last live verdict for each call in this scan. Never carry a test into the list. */
  results: ReadonlyMap<string, Verdict['result']>;
  level: Level;
  repair: RepairOutcome | null;
  options: Record<Level, RepairOutcome> | null;
  input: (Extract<BestInput, { args: unknown[] }> & { searchNote?: string; searchAgain?: boolean; estimates?: Partial<Record<Level, number>> }) | null;
  proof: Proof | null;
  patchSaved: boolean;
  practice: Practice | null;
  /** The spaces that can take practice items, or why none can. Null until the person asks. */
  spaces: { list: Space[]; why: string | null } | null;
  work: Work | null;
  /** The pull request for this result. Null when the page has not asked, or has no reason to ask. */
  pull: Pull | null;
  /** The chosen space when the opening space is absent or refused. */
  space: Target | null;
  /** The spaces the person can pick instead, as the last search gave them. Null until the list was read. */
  targets: Target[] | null;
  /** True while the list is open: the person asked to change the space, or the chosen one took no work item. */
  picking: boolean;
  /** Spaces that refused on this page. The list still shows them but they cannot be picked. */
  misfits: string[];
  /** True once we have asked for a space, whatever came back. Until then the page says nothing about spaces. */
  spaceAsked: boolean;
  /** What the person's agent proposed and nobody has decided yet. */
  pending: Pending[];
  /** What the daily read of Atlassian's pages holds. Null until our backend has given it, and when it can't. */
  watch: Watch | null;
  receipts: Awaited<ReturnType<NonNullable<Backend['receiptItems']>>> | null;
  /** The person's saved filters that a change at Atlassian reaches. */
  saved: Saved;
  /** A live 410 was seen on this site, so no screen may promise a date any more. */
  gone: boolean;
  /** The one press that plays the whole proof, while it runs. */
  tour: Tour | null;
  /** What the live region reads out. `n` goes up with every new line, so the same words can be said twice. */
  said: { text: string; n: number };
}

export interface Site {
  /** Without a site id the last space stays on this page only. */
  cloudId?: string;
  /** The space this page was opened from, if any. */
  project: { id: string; key: string } | null;
  /** The catalogue that ships with the app. */
  entries: PageEntry[];
}

/** Keep only the three fields that identify the space in the picker. */
function spaceToKeep(value: unknown): Target | null {
  if (!value || typeof value !== 'object') return null;
  const { id, key, name } = value as Partial<Target>;
  if (typeof id !== 'string' || !/^[1-9]\d{0,18}$/.test(id) || typeof key !== 'string' || !/^[A-Z][A-Z0-9_]*$/.test(key) ||
      typeof name !== 'string' || !name.trim() || /[\p{Cc}\p{Zl}\p{Zp}]/u.test(name)) return null;
  return { id, key, name };
}

/** How many files stayed on the computer because they may hold a key. Code in them was not checked. */
export const heldBack = (left: { why: string }[]): number => left.filter(({ why }) => why === KEY_REASON).length;

/** A call that stops and has no repair, with the reason of the engine when it sent one. */
export type Reported = ScanReport['reportOnly'][number];

/** The day such a call stops: the catalogue's own day, or the one that came with the reason when the catalogue has none. */
export const stopsOf = (call: Reported, entries: PageEntry[]): string | null => entryNamed(entries, call.entryId)?.planFor ?? call.reason?.planFor ?? null;

/** Group the rows for display only. A paging fix still takes the normal repair path. */
export function groupCalls(calls: CallFacts[], entries: PageEntry[]) {
  const retiring: CallFacts[] = [];
  const paging: CallFacts[] = [];
  const moved: CallFacts[] = [];
  for (const call of calls) {
    if (call.alreadyMoved) moved.push(call);
    else if (atReplacement(call, entryOf(entries, call))) paging.push(call);
    else retiring.push(call);
  }
  return { retiring, paging, moved };
}

/**
 * The headline of a scan: how many calls stop, and when, from the catalogue and today's date.
 * It never says that nothing stops while a call could not be read or a file was not sent.
 */
export function headline(report: ScanReport, entries: PageEntry[], now: number, gone: boolean, held = 0, left = 0): string {
  // A call that we can't repair stops all the same, so it counts here.
  const { retiring, paging } = groupCalls(report.calls, entries);
  // The day each of them stops: the catalogue's own, or the one the engine sent with a call that is not in the catalogue.
  const days = [...retiring.map((call) => entryNamed(entries, call.call.entryId)?.planFor ?? null), ...report.reportOnly.map((call) => stopsOf(call, entries))];
  if (days.length === 0) {
    if (paging.length) return MOVED.paging;
    if (report.calls.length) return MOVED.title;
    if (report.unreadable.length > 0) return couldNotRead(report.unreadable.length);
    if (report.untraced?.length) return UNTRACED.title;
    if (held > 0) return notSent(held);
    const skipped = unread(report.skipped) + left;
    if (skipped) return FIND.skipped(skipped);
    return report.filesRead === 0 ? FIND.noCode : FIND.nothing;
  }
  // One date in the headline only when every call found shares it. If not, each row shows its own.
  const dates = new Set(days);
  const [only = null] = dates;
  const date = dates.size === 1 ? only : null;
  const passed = hasPassed(date, now);
  // A call that was switched off early is not past its date, and it does not wait for that date either.
  const all = report.calls.length + report.reportOnly.length + report.otherAtlassianCalls;
  const confluence = retiring.some(c => c.call.family === 'confluence') || report.reportOnly.some(c => c.path.startsWith('/wiki/'));
  return found(days.length, all, gone && !passed ? null : date, passed, confluence ? 'Atlassian' : 'Jira');
}

const START: State = {
  stage: 'open',
  sweep: null,
  busy: null,
  stop: null,
  auto: false,
  appName: '',
  sample: false,
  sending: null,
  scan: null,
  left: [],
  held: [],
  callId: null,
  results: new Map(),
  level: 'cheap',
  repair: null,
  options: null,
  input: null,
  proof: null,
  patchSaved: false,
  practice: null,
  spaces: null,
  work: null,
  pull: null,
  space: null,
  targets: null,
  picking: false,
  misfits: [],
  spaceAsked: false,
  pending: [],
  watch: null,
  receipts: null,
  saved: { list: null, back: 'open', counting: null, says: null },
  gone: false,
  tour: null,
  said: { text: '', n: 0 },
};

export const callOf = (state: State): CallFacts | undefined => state.scan?.report.calls.find((call) => call.id === state.callId);

function inputKind({ scan, callId }: State) {
  const params = scan?.report.entries[callId ?? '']?.params;
  return params?.length === 1 ? params[0]?.kind : undefined;
}

export const takesBoard = (state: State): boolean => inputKind(state) === 'board';

const pastPage = (state: State, items: number) => items + 60 > (callOf(state)?.params.maxResults.value ?? 50);

/** JQL sees the whole site. A board gets the items in its own space only. */
function noInput(state: State, { none, largest, searchNote }: Extract<BestInput, { none: string }> & { searchNote?: string }): Stop {
  return { kind: 'no-input', none, ...(inputKind(state) === 'jql' && largest !== undefined && { largest }), ...(searchNote && { checked: searchNote }) };
}

export function canPractice(state: State, stop = state.stop, projectId?: string): boolean {
  if (takesBoard(state)) {
    const space = stop && state.spaces?.list.find(one => projectId === undefined || one.projectId === projectId);
    return pastPage(state, space?.items ?? 0);
  }
  return inputKind(state) === 'jql' && stop?.kind === 'no-input' && (stop.none === 'one-page' || stop.none === 'empty-site') && pastPage(state, stop.largest ?? 0);
}

/** A missing match never asks for our repair instead. */
export function versionOf({ scan, callId }: State) {
  if (!scan?.pullRequest || callId === null) return null;
  return scan.pullRequest.versions[callId] ?? { refused: FIND.noVersion };
}

export const versionLabels = ({ scan }: State) => scan?.pullRequest ? PROVE.pull : PROVE;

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
export function typedInputs(call: CallFacts, entries: PageEntry[]): ('id' | 'query')[] {
  // The id of an entry is its method and its path, so the names in braces are the ones of the path.
  const ids = [...(entryOf(entries, call)?.id ?? '').matchAll(/\{(\w+)\}/g)].map(([, name]) => name);
  const query = call.params.jql.kind !== 'none';
  if (!query && ids.length === 1 && (ids[0] === 'boardId' || ids[0] === 'sprintId')) return [];
  return [...ids.map(() => 'id' as const), ...(query ? ['query' as const] : [])];
}

/**
 * Whether this call can be compared without the code: we can't run the code, or we refused to change it, and the facts
 * say everything about the call. Never for an app that signs in the Connect way. The backend checks all of it again.
 */
export function offersCalls(state: State): boolean {
  if (state.scan?.pullRequest) return false;
  const call = callOf(state);
  if (!call || call.alreadyMoved || call.refusalFacts.connectSignIn || call.call.method !== 'GET' || call.call.family === 'workflow-search' || call.call.family === 'confluence') return false;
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

/** Continue in file order, wrapping once if the person started partway down the list. */
export function nextCallOf({ scan, callId, results }: State): CallFacts | undefined {
  if (!scan) return undefined;
  const { calls } = scan.report;
  const at = calls.findIndex((call) => call.id === callId);
  if (at < 0) return undefined;
  for (let step = 1; step < calls.length; step += 1) {
    const call = calls[(at + step) % calls.length];
    if (call && !results.has(call.id)) return call;
  }
  return undefined;
}

export const faultsOf = (state: State): Plant[] => callOf(state)?.call.which === '4' ? ['parent-null'] : ['lost-row', 'page-length', 'other-board'];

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
  // A read can return an answer even after a refused request. A different answer then proves nothing.
  const clean = (run: StepResult['run']) =>
    run.state === 'ok' && run.answerSha256 && !run.failures.length && !run.refusals.length && !run.wantedWrites.length && !run.readStorage &&
    run.usedNew && !run.usedOld && run.targetsSha256.length === 1 && run.targetsSha256[0] === fresh.run.targetsSha256[0];
  if (!clean(fresh.run)) return [];
  const tests: Test[] = [];
  for (const { run, shown } of controls) {
    const { hid } = run;
    if (!clean(run) || !hid || hid.position < 1) return [];
    const item = hid.what === 'item';
    if (item ? hid.role !== 'new-call' || run.items >= fresh.run.items :
      hid.role !== 'count-call' || !fresh.run.jiraTotal || run.jiraTotal !== fresh.run.jiraTotal - 1) return [];
    tests.push({
      what: hid.what,
      shown,
      rows: run.items,
      sameTotal: shown !== null && shown === fresh.shown,
      position: item ? hid.position : null,
      caught: run.answerSha256 !== fresh.run.answerSha256,
    });
  }
  return [...tests.filter(({ what }) => what === 'item'), ...tests.filter(({ what }) => what === 'count')];
}

/** One answer as it is read out: its number, that it has none, or that its read failed. */
const shownAs = (one: StepResult | 'failed' | undefined): string =>
  one === undefined || one === 'failed' || one.run.state !== 'ok' ? PROVE.failed : one.shown !== null ? number(one.shown) : `${PROVE.noTotal.toLowerCase()}, ${PROVE.rows(one.run.items)}`;

/** The answers of a finished check in the order a person sees them, each with the line that is read out for it. */
export function answersOf(proof: Proof, labels: ReturnType<typeof versionLabels> = PROVE): { frame: Which | 'walk'; say: string }[] {
  const read = (which: 'old' | 'swap' | 'new', label: string): { frame: Which; say: string }[] => (proof.reads[which] ? [{ frame: which, say: `${label}: ${shownAs(proof.reads[which])}.` }] : []);
  const ours = proof.countDone && proof.counted !== null ? [{ frame: 'walk' as const, say: `${PROVE.ours}: ${number(proof.counted)}.` }] : [];
  return [...read('old', labels.old), ...read('swap', labels.swap), ...read('new', labels.fixed), ...ours];
}

/**
 * Whether one press can play the whole proof: only for one plain SAME ANSWER of a live check of the code, asked as
 * the person, whose tests were caught and can still be shown. Anything less has a sentence of its own to read first.
 */
export function playsWhole({ proof }: Pick<State, 'proof'>): boolean {
  const verdict = proof?.verdict;
  if (!proof || !verdict || proof.notFinished || proof.origin !== 'live' || proof.planted !== null || proof.testSays !== null) return false;
  if (verdict.result !== 'SAME' || verdict.control !== 'caught' || verdict.scope !== 'code' || verdict.cautions.includes('asked-as-you-not-as-the-app')) return false;
  return proof.reads.new !== undefined && testsOf(proof.reads.new, proof.controls).length > 0;
}

/**
 * How early this repair is ready: the day its call stops, and the whole days from now until then. Only for one plain
 * SAME ANSWER of a live check of the person's own board. The date belongs to this call, even if another call
 * is waiting. Use the earlier of Jira's date and the catalogue date, and only while it is still to come.
 */
export function readyBy(state: State, entries: PageEntry[], now: number): { day: string; days: number } | null {
  const { proof, practice, gone } = state;
  const verdict = proof?.verdict;
  if (!proof || !verdict || gone || practice || proof.origin !== 'live' || proof.planted !== null) return null;
  if (verdict.result !== 'SAME' || verdict.scope !== 'code' || verdict.cautions.includes('asked-as-you-not-as-the-app')) return null;
  const call = callOf(state);
  if (!call) return null;
  const [day] = [proof.sunset, removalDay(entries, call)].filter((one): one is string => one !== null).sort();
  if (day === undefined || hasPassed(day, now)) return null;
  return { day, days: daysLeft(day, now) };
}

/**
 * Whether a person can pick the item to hide on the board of the repaired answer: where a test of this live check was
 * caught and can still be shown, and while nothing else is playing or waiting.
 */
export function picksItem({ proof, tour }: Pick<State, 'proof' | 'tour'>): boolean {
  const verdict = proof?.verdict;
  if (!proof || !verdict || tour !== null || proof.hidden === 'asking' || proof.origin !== 'live' || proof.planted !== null || proof.testSays !== null) return false;
  const fresh = proof.reads.new;
  return verdict.result === 'SAME' && verdict.control === 'caught' && fresh?.run.state === 'ok' && fresh.shown !== null && testsOf(fresh, proof.controls).length > 0;
}

/**
 * Whether the person's guess was right: they picked a number and the answer has one, or they picked none and it has
 * none. Null while there is no pick, and while the answer it is about is not back.
 */
export function guessWas({ guess, reads }: Pick<Proof, 'guess' | 'reads'>): boolean | null {
  const swap = reads.swap;
  if (!guess?.picked || swap?.run.state !== 'ok') return null;
  return (swap.shown !== null) === (guess.picked === 'number');
}

/** The test that is on the screen, if one is. */
export const testOf = (proof: Proof): Test | null => (proof.hidden === null || proof.hidden === 'asking' ? null : (proof.hidden.tests[proof.hidden.at] ?? null));

const appNameOf = (source: ScanSource): string => {
  if (source.kind === 'sample') return 'sample app';
  if (source.kind === 'pull-request') return source.url.split('/')[4] ?? 'app';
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
  /** Goes up with every search for a space, so only the answer to the last one is shown. */
  private searches = 0;
  private lastSpace: Target | null = null;
  /** Goes up when the one press starts and when it is stopped, so a beat that was waiting does not come after that. */
  private plays = 0;
  /** True once the sample has asked for its guess. It asks one time for as long as the page is open. */
  private guessed = false;
  /** Goes up with every reading for a test and when one is put back, so only the answer to the last one is shown. */
  private shows = 0;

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
    // The live region must forget the picked key with the test, even on a new pick or a reset.
    const { proof } = this.state;
    if (proof && patch.proof !== undefined && proof.hidden !== patch.proof?.hidden && testOf(proof)?.key) patch.said = START.said;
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
  /** `hold` keeps the wait up after a good answer, for a caller that asks again at once. That caller ends the wait itself. */
  /** `own` takes a sentence of our backend that the caller answers itself. When it does, there is no stop and nothing to try again. */
  private async call<T>(what: Busy, start: () => Promise<T>, retry: () => Promise<void>, options: { since?: number; countUntil?: number; lookup?: boolean; hold?: boolean; own?: (says: string) => Promise<void> | undefined } = {}): Promise<T | undefined> {
    const round = this.round;
    const practice = what === 'practice' || options.lookup;
    const since = options.since ?? this.timers.now();
    const remaining = practice ? Math.max(0, since + 8_000 - this.timers.now()) : SLOW_MS;
    this.set({ busy: { what, slow: remaining === 0 }, stop: null });
    const slow = this.timers.set(() => round === this.round && this.state.busy && this.set({ busy: { what, slow: true } }), remaining);
    const left = () => (options.countUntil ?? Infinity) - this.timers.now();
    const once = () => ask(start, this.timers, practice ? Math.min(19_000, left()) : undefined);
    let answer = await once();
    if (practice && round === this.round && !answer.ok && answer.why !== 'allow') {
      // A lookup only reads. Writes resume from saved ids. Retrying a proof start would use a second check.
      if (left() > 0) answer = await once();
      if (!answer.ok && answer.why !== 'allow') {
        this.timers.clear(slow);
        if (round !== this.round) return undefined;
        this.again = retry;
        const say = left() <= 0 ? PRACTICE.late : answer.says ?? 'Jira did not confirm the last step. Try again to check what it saved.';
        this.set({ busy: null, stop: { kind: 'failed', say } });
        this.say(say);
        return undefined;
      }
    }
    this.timers.clear(slow);
    if (round !== this.round) return undefined;
    if (answer.ok && options.hold) return answer.value;
    this.set({ busy: null });
    if (answer.ok) return answer.value;
    const owned = answer.why === 'failed' && answer.says !== undefined ? options.own?.(answer.says) : undefined;
    if (owned === undefined) this.stopWith(answer, retry);
    else await owned;
    return undefined;
  }

  private stopWith(answer: Extract<Asked<unknown>, { ok: false }>, retry: () => Promise<void>): void {
    this.again = retry;
    // A sentence that our backend sent, such as a limit that is reached, says more than our general line.
    const stop: Stop = answer.why === 'allow' ? { kind: 'allow' } : answer.why === 'no-reply' ? { kind: 'no-reply' } : answer.says === undefined ? { kind: 'failed' } : { kind: 'failed', say: answer.says };
    this.set({ stop });
    this.say(stop.kind === 'allow' ? STOP.allow : stop.kind === 'no-reply' ? STOP.noReply : (answer.says ?? STOP.failed));
  }

  /** Does the last thing again, after a stop. */
  retry = async (): Promise<void> => {
    const again = this.again;
    if (again) await again();
  };

  /** Back to the first screen. Nothing of the last app stays on the page. */
  startAgain = (): void => this.reset(null);

  backToRepositories = (): void => this.reset(this.state.sweep);

  private reset(sweep: Sweep | null): void {
    this.round += 1;
    this.again = null;
    this.sent = null;
    this.heldFiles = [];
    this.set({ ...START, sweep, misfits: this.state.misfits, stage: sweep ? 'repositories' : 'open', gone: this.state.gone, practice: this.state.practice, watch: this.state.watch, saved: { ...this.state.saved, counting: null }, said: sweep ? START.said : this.state.said });
  }

  /** One page of names or one download per request. Leaving the screen cancels the rest of the queue. */
  sweep = async (name: string): Promise<void> => {
    const owner = name.trim();
    const round = ++this.round;
    const results = new Map<string, RepositoryResult>();
    const projects = new Set<string>();
    let skipped = 0;
    let listingCapped = false;
    let capped = false;
    const show = (listing: boolean, problem: string | null = null) =>
      this.set({ stage: 'repositories', sweep: { owner, projects: [...projects], results: new Map(results), skipped, listing, listingCapped, capped, problem } });
    const stopReason = (answer: Extract<Asked<unknown>, { ok: false }>) => {
      if (answer.why === 'allow') return STOP.allow;
      return answer.says?.startsWith('You have used your 60 repository reads') ? answer.says : null;
    };
    if (!/^[a-z0-9][a-z0-9_-]{0,38}$/i.test(owner)) return show(false, REPOSITORIES.invalid);
    show(true);
    for (let page = 1; page <= REPOSITORY_PAGES && projects.size < 30; page++) {
      const answer = await ask(() => this.calls.listRepositories({ owner, page }), this.timers);
      if (round !== this.round) return;
      if (!answer.ok) return show(false, stopReason(answer) ?? REPOSITORIES.failed);
      const list = answer.value;
      if ('error' in list) return show(false, list.error === 'limited' ? REPOSITORIES.limit(list.retryAt) : REPOSITORIES[list.error]);
      skipped += list.skipped;
      for (const project of list.projects) {
        if (projects.has(project)) continue;
        if (projects.size === 30) {
          capped = true;
          break;
        }
        projects.add(project);
      }
      if (!list.more) break;
      capped = projects.size === 30;
      listingCapped = page === REPOSITORY_PAGES;
    }
    show(false);
    let failures = 0;
    for (const project of projects) {
      const answer = await ask(() => this.calls.scanRepository({ project }), this.timers);
      if (round !== this.round) return;
      const stop = answer.ok ? null : stopReason(answer);
      if (stop) return show(false, stop);
      const result: RepositoryResult = answer.ok ? answer.value : { error: 'network' };
      if ('error' in result && result.error === 'limited') return show(false, REPOSITORIES.limit(result.retryAt));
      results.set(project, result);
      failures = 'error' in result && result.error === 'network' ? failures + 1 : 0;
      if (failures === 2) return show(false, REPOSITORIES.failed);
      show(false);
    }
  };

  checkRepository = async (project: string): Promise<void> => {
    const row = this.state.sweep?.results.get(project);
    if (row && 'commit' in row && (row.count > 0 || row.moved || row.untraced)) {
      await this.scan({ kind: 'repo', url: 'https://github.com/' + project, ref: row.commit });
    }
  };

  /** The sample app in one press: reads it, takes the board we would offer, and starts the check. A stop still stops it. */
  sample = (): Promise<void> => this.scan({ kind: 'sample' }, [], [], true);

  /** The way out of a check that runs. Nothing is saved, and the person stands before the check again. */
  stopCheck = (): void => {
    this.round += 1;
    this.again = null;
    this.set({ stage: this.state.input === null ? 'find' : 'pick', proof: null, busy: null, stop: null, auto: false, tour: null });
  };

  scan = async (source: ScanSource, left: { path: string; why: string }[] = [], held: Held[] = [], auto = false): Promise<void> => {
    // Only a repository opened from a row (or its retry) has a table to go back to.
    this.reset(source.kind === 'repo' ? this.state.sweep : null);
    this.sent = source;
    this.heldFiles = held;
    this.set({ stage: 'find', auto, appName: appNameOf(source), sample: source.kind === 'sample', sending: source.kind === 'files' ? source.files.length : null, left, held: held.map(({ path }) => path) });
    const round = this.round;
    this.set({ busy: { what: 'scan', slow: false } });
    const slow = this.timers.set(() => round === this.round && this.state.busy && this.set({ busy: { what: 'scan', slow: true } }), SLOW_MS);
    const skipped = missed(left);
    // Only files that may hold the maker's own code make a saved scan partial.
    const hidden = unread(left);
    const answer = await ask(() => this.calls.startScan({ source, ...(hidden && { skipped: hidden }) }), this.timers);
    this.timers.clear(slow);
    if (round !== this.round) return;
    this.set({ busy: null });
    if (!answer.ok) {
      // A repository we can't read has its own sentence: the one our backend sent, or ours when none came.
      // Asking for access never does.
      if ((source.kind === 'repo' || source.kind === 'pull-request') && answer.why === 'failed') {
        this.again = null;
        const says = answer.says ?? (source.kind === 'pull-request' ? FIND.noVersion : undefined);
        this.set({ stop: says === undefined ? { kind: 'no-repo' } : { kind: 'no-repo', says } });
        this.say(says ?? FIND.noRepo);
      } else this.stopWith(answer, () => this.scan(source, left, held, auto));
      return;
    }
    const { report, pullRequest } = answer.value;
    if (source.kind === 'pull-request' && !pullRequest) {
      this.set({ stop: { kind: 'no-repo', says: FIND.noVersion } });
      return this.say(FIND.noVersion);
    }
    const appName = pullRequest ? `${this.state.appName} PR #${pullRequest.url.split('/')[6]} at ${pullRequest.headSha.slice(0, 8)}` : this.state.appName;
    this.set({ scan: answer.value, callId: report.calls[0]?.id ?? null, appName });
    const line = headline(report, this.site.entries, this.timers.now(), this.state.gone, heldBack(left), hidden);
    this.say(`${line} ${counted(report.filesRead, missed(report.skipped) + skipped, report.unreadable.length)}`);
    if (!auto) return;
    // With nothing to repair there is nothing to ask Jira, so the result of the scan is where this ends.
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

  choose = (callId: string): void => {
    // Discard late replies from the last board, including any offer to open a pull request.
    this.round += 1;
    this.again = null;
    this.set({
      callId, level: 'cheap', options: null, repair: null, input: null, proof: null, patchSaved: false,
      work: null, pull: null, space: null, targets: null, picking: false, spaceAsked: false, pending: [], tour: null,
    });
  };

  nextCall = async (): Promise<void> => {
    const call = nextCallOf(this.state);
    if (!call || this.state.busy) return;
    this.choose(call.id);
    this.set({ auto: this.state.sample });
    await this.toPick();
  };

  private priced(input: State['input'], level: Level) {
    const pointsEstimate = input?.estimates?.[level];
    return input && pointsEstimate !== undefined ? { ...input, pointsEstimate } : input;
  }

  setLevel = (level: Level): void => {
    const repair = this.state.options?.[level];
    if (repair?.kind === 'patched' && repair.level === level) this.set({ level, repair, input: this.priced(this.state.input, level) });
  };

  private async writeRepair(scanId: string, callId: string, retry: () => Promise<void>): Promise<RepairOutcome | null> {
    const pair = await this.call('repair', () => Promise.all([
      this.calls.getRepair({ scanId, callId, level: 'cheap' }),
      this.calls.getRepair({ scanId, callId, level: 'fallback' }),
    ]), retry);
    if (!pair) return null;
    const [cheap, fallback] = pair;
    const options = { cheap, fallback };
    const repair = [options[this.state.level], cheap, fallback].find((one) => one.kind === 'patched') ?? cheap;
    this.set({ options, repair, level: repair.kind === 'patched' ? repair.level : 'cheap' });
    return repair;
  }

  /** Writes the repair first, because a call we refuse to change needs no board. Then finds a board to ask. */
  toPick = async (): Promise<void> => {
    const { scan, callId } = this.state;
    if (!scan || callId === null) return;
    if (callOf(this.state)?.alreadyMoved) this.setLevel('cheap');
    this.set({ stage: 'pick', repair: null, options: null, input: null, proof: null, patchSaved: false, work: null, pull: null });
    const version = versionOf(this.state);
    if (version) {
      if (!('refused' in version)) return this.findBoard();
      this.set({ auto: false, results: new Map(this.state.results).set(callId, 'NOT PROVEN') });
      return this.say(`${VERDICT['NOT PROVEN']}. ${version.refused}`);
    }
    const repair = await this.writeRepair(scan.scanId, callId, this.toPick);
    if (!repair) return;
    if (repair.kind === 'refused') {
      this.set({ auto: false });
      return this.say(repair.message);
    }
    const notice = confluenceNotice(repair);
    if (notice !== null) {
      this.set({ stage: 'change', auto: false, results: new Map(this.state.results).set(callId, 'NOT PROVEN') });
      return this.say(notice);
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
      return this.findSpaces(noInput(this.state, input));
    }
    this.set({ input: this.priced(input, this.state.level) });
    if (this.state.input?.searchAgain && this.state.input.searchNote) {
      this.set({ auto: false });
      return this.say(this.state.input.searchNote);
    }
    if (this.state.auto) await this.check({ scope: 'code', play410: false, guess: this.state.sample });
  };

  prove = (): Promise<void> => this.check({ scope: 'code', play410: false });

  /**
   * Breaks the repair of our own sample in one way and runs the whole check again, live. Never for a person's own app:
   * the backend refuses that too.
   */
  plant = async (planted: Plant): Promise<void> => {
    if (this.state.sample && faultsOf(this.state).includes(planted)) await this.check({ scope: 'code', play410: false, planted });
  };

  /** Plays the day when the old call is gone. Jira is asked nothing, and every screen says so until the person starts over. */
  playSwitchOff = (): Promise<void> => this.check({ scope: this.state.proof?.scope ?? 'code', play410: true });

  /** Compares the calls alone, for code that we can't run. `typed` holds what `typedInputs` asks for, in that order. */
  callsOnly = async (typed: string[] = []): Promise<void> => {
    const { scan, callId } = this.state;
    if (!scan || scan.pullRequest || callId === null || callOf(this.state)?.call.family === 'confluence') return;
    const again = (): Promise<void> => this.callsOnly(typed);
    if (typed.length > 0) this.set({ input: { args: typed, label: typed.join(', '), items: 0, pointsEstimate: 0 } });
    else {
      const asked = { scanId: scan.scanId, callId, scope: 'call' as const };
      const input = await this.call('board', () => this.calls.bestInput(asked), again);
      if (!input) return;
      if ('none' in input) {
        this.again = null;
        this.set({ input: null });
        return this.findSpaces(noInput(this.state, input));
      }
      this.set({ input });
    }
    await this.check({ scope: 'call', play410: false });
  };

  /** The whole proof: the reads in the order the person sees them, our own count, the quiet reads, then the verdict. */
  private async check(mode: Mode): Promise<void> {
    const { scan, callId, input } = this.state;
    const { scope, play410, planted } = mode;
    // A played check makes up its own input, because no board is asked.
    if (!scan || callId === null || (!input && !play410) || callOf(this.state)?.call.family === 'confluence') return;
    const version = versionOf(this.state);
    if (version && ('refused' in version || play410 || scope === 'call' || planted)) return;
    this.mode = mode;
    const again = (): Promise<void> => this.check(mode);
    let repair = this.state.repair;
    if (!version && scope === 'code' && repair?.kind !== 'patched') {
      repair = await this.writeRepair(scan.scanId, callId, again);
      if (!repair) return;
      if (repair.kind === 'refused') return this.say(repair.message);
    }
    // Our own function always gives back the total, so that check always holds our own count too.
    const counts = scope === 'call' || version?.holdsTotal || (repair?.kind === 'patched' && repair.holdsTotal);
    const app = receiptName(this.sent?.kind === 'pull-request' ? appNameOf(this.sent) : this.state.appName);
    const asked = { scanId: scan.scanId, callId, args: input?.args ?? [], level: this.state.level, app, ...(scope === 'call' ? { scope } : {}), ...(play410 ? { play410 } : {}), ...(planted === undefined ? {} : { planted }) };
    const started = await this.call('board', () => this.calls.startProof(asked), again);
    if (!started) return;
    if ('refused' in started) {
      this.again = null;
      this.set({ auto: false });
      if (started.refused === 'too-slow') return this.findSpaces({ kind: 'no-input', none: 'too-slow' });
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
      tour: null,
      patchSaved: false,
      work: null,
      pull: null,
      proof: { proofId: started.proofId, pointsEstimate: started.pointsEstimate, origin, planted: planted ?? null, scope, before: null, attempt, reads: {}, sunset: null, controls: [], asking: null, since: 0, slow: false, counted: null, countDone: false, verdict: null, swap: null, receipt: null, missing: [], notFinished: false, hidden: null, testSays: null, guess: null },
    });
    if (planted !== undefined) this.say(PLANT.label);
    if (origin !== 'live') this.say(ORIGIN[origin]);
    const { proofId } = started;
    const live = (): boolean => round === this.round && this.state.proof?.proofId === proofId && this.state.proof.attempt === attempt;

    /**
     * One step of the proof. `stop` ends the proof here: no reply in 30 seconds, Jira asking for access, or the person
     * moved on. A step that fails is left out and the proof goes on, so the verdict can say what was missing.
     */
    /** The sentence that came with the step that was asked last, when that step failed and sent one. */
    let said: string | undefined;
    const step = async <T>(asking: Proof['asking'], start: () => Promise<T>): Promise<{ value: T } | 'failed' | 'stop'> => {
      said = undefined;
      this.setProof({ asking, since: this.timers.now(), slow: false });
      const slow = this.timers.set(() => live() && this.state.proof?.asking === asking && this.setProof({ slow: true }), SLOW_MS);
      const answer = await ask(start, this.timers);
      this.timers.clear(slow);
      if (!live()) return 'stop';
      this.setProof({ asking: null, slow: false });
      if (answer.ok) return { value: answer.value };
      if (answer.why === 'failed') {
        said = answer.says;
        return 'failed';
      }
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
    const old = await read('old');
    if (old === 'stop') return;
    const moved = callOf(this.state)?.alreadyMoved;
    // One press on our sample asks for a guess, once: what will the app say after the change that Atlassian names?
    // The answer to that is the next read, so the question stands before it is shown.
    const asks = mode.guess === true && !this.guessed && !moved && planted === undefined && origin === 'live' && old !== 'failed' && old.run.state === 'ok' && old.shown !== null;
    if (asks) {
      this.guessed = true;
      this.setProof({ guess: { picked: null } });
    }
    const labels = versionLabels(this.state);
    this.say(`${labels.old}: ${shownAs(old)}.${asks ? ` ${GUESS.ask}` : ''}`);
    if (!moved) {
      const swap = await read('swap');
      if (swap === 'stop') return;
      // While the question is open its answer is not read out either. It is said with the pick, or with the result.
      const was = this.state.proof ? guessWas(this.state.proof) : null;
      if (this.state.proof?.guess?.picked !== null) this.say(`${was === null ? '' : `${was ? GUESS.right : GUESS.wrong} `}${labels.swap}: ${shownAs(swap)}.`);
    }
    const fresh = await read('new');
    if (fresh === 'stop') return;
    this.say(`${planted === 'parent-null' ? PLANT.filter : labels.fixed}: ${shownAs(fresh)}.`);
    if (!moved && (await read('old2')) === 'stop') return;

    if (counts) {
      for (;;) {
        const walk = await step('walk', () => this.calls.walkStep({ proofId }));
        if (walk === 'stop') return;
        if (walk === 'failed') break;
        this.setProof({ counted: walk.value.items, countDone: walk.value.done && walk.value.complete });
        if (walk.value.done) break;
      }
      const counted = this.state.proof?.counted ?? null;
      if (this.state.proof?.countDone && counted !== null) this.say(`${PROVE.ours}: ${number(counted)}.`);
    }

    if (!moved && (await read('old3')) === 'stop') return;
    if (!moved && (await read('swap2')) === 'stop') return;
    // A difference only counts when it happens twice, so a new read that differs or fails is read once more.
    const differs =
      fresh === 'failed' || fresh.run.state !== 'ok' || (old !== 'failed' && old.run.state === 'ok' && old.run.answerSha256 !== undefined && fresh.run.answerSha256 !== old.run.answerSha256);
    if (!moved && differs && (await read('new2')) === 'stop') return;

    const finished = await step('finish', () => this.calls.finishProof({ proofId }));
    if (finished === 'stop') return;
    // A check that our backend ends with a sentence of its own did get a reply, so the page says that sentence.
    if (finished === 'failed' && said !== undefined) return this.stopWith({ ok: false, why: 'failed', says: said }, again);
    if (finished === 'failed') return this.notFinished();
    if (moved) {
      const result = finished.value.moved;
      if (!result) return this.notFinished();
      this.setProof({ moved: result });
      return this.say(result.result === 'NOT PROVEN' ? result.why : MOVED.says(result.app, result.counted));
    }
    const { verdict } = finished.value;
    const broken = (finished.value as More['planted']).planted;
    if (broken !== undefined) this.setProof({ planted: broken });
    if (finished.value.watched !== undefined) this.setProof({ watched: finished.value.watched });
    if (origin === 'live' && this.state.proof?.planted === null) {
      this.set({ results: new Map(this.state.results).set(callId, verdict.result) });
    }
    this.setProof({ verdict, swap: finished.value.swap, receipt: finished.value.receipt ?? null, before: (finished.value as More['finishProof']).before ?? null });
    if (this.state.sample && !this.state.practice) void this.findPractice();
    // Only Jira itself can say that this site has switched a call off.
    if (verdict.reason === 'old-call-gone' && origin === 'live') this.set({ gone: true });
    // A question that nobody answered goes when the result comes. Its answer was not read out yet, so it is now.
    const unasked = this.state.proof?.guess?.picked === null ? `${PROVE.swap}: ${shownAs(this.state.proof.reads.swap)}. ` : '';
    if (unasked !== '') this.setProof({ guess: null });
    const label = `${unasked}${this.state.proof?.planted ? `${PLANT.label} ` : ''}${origin === 'live' ? '' : `${ORIGIN[origin]} `}`;
    this.say(`${label}${VERDICT[verdict.result]}.${verdict.scope === 'call' ? ` ${callOnly(verdict)}` : ''}`);
  }

  private notFinished(): void {
    this.setProof({ notFinished: true, asking: null });
    this.say(`${VERDICT['NOT PROVEN']}. ${STOP.noReply}`);
  }

  private sayTest(test: Test | undefined, picked?: number): void {
    this.say(test ? tested(test, picked, !!this.state.scan?.pullRequest).join(' ') : TEST.unavailable);
  }

  /**
   * The tests that must fail, done again in front of the person, one with each press. The first press reads the
   * repaired code once more and saves nothing. The next press shows the next test of the same reading.
   */
  hideOne = async (position?: number): Promise<void> => {
    const proof = this.state.proof;
    if (!proof || proof.hidden === 'asking') return;
    if (position !== undefined && (!Number.isSafeInteger(position) || position < 1 || position > (proof.reads.new?.shown ?? 0) || !picksItem(this.state))) return;
    if (position === undefined && proof.hidden && proof.hidden.at < proof.hidden.tests.length - 1) {
      const at = proof.hidden.at + 1;
      this.setProof({ hidden: { ...proof.hidden, at } });
      return this.sayTest(proof.hidden.tests[at]);
    }
    const round = this.round;
    const show = (this.shows += 1);
    this.setProof({ hidden: 'asking' });
    // With a place, the reading hides the item that the person picked on the board, and only that one.
    const answer = await ask(() => this.calls.runStep({ proofId: proof.proofId, which: 'control', ...(position === undefined ? {} : { position }) }), this.timers);
    // A person who has put it back, or stopped the one press, does not get the test after all. A reading that was
    // asked for after this one has taken its place, so a late answer to this one is nobody's.
    if (round !== this.round || show !== this.shows || this.state.proof?.proofId !== proof.proofId || this.state.proof.hidden !== 'asking') return;
    if (!answer.ok) {
      this.setProof({ hidden: null });
      if (answer.why === 'allow') return this.stopWith(answer, () => this.hideOne(position));
      // The backend shows this test a few times for one check. Its sentence stands beside the result, which stays as it is.
      if (answer.says !== undefined) this.setProof({ testSays: answer.says });
      return this.say(answer.says ?? STOP.failed);
    }
    const { controls = [], picked: told, ...fresh } = answer.value as typeof answer.value & More['runStep'];
    // The other frames still show the original proof. A later answer cannot stand beside them as a match.
    const original = proof.reads.new;
    const tests = original && original.shown === fresh.shown && original.run.answerSha256 === fresh.run.answerSha256 ? testsOf(fresh, controls) : [];
    if (position !== undefined) {
      // Only a position beyond the rows on this page can be replayed as a count.
      const test = tests[0];
      const row = position <= fresh.run.items;
      if (told?.position !== position || tests.length !== 1 || !test || original?.run.items !== fresh.run.items ||
        (row ? test.what !== 'item' || test.position !== position : test.what !== 'count')) tests.length = 0;
    }
    const item = tests[0];
    // A person's own pick shows its key whether or not it was caught; the app's pick shows it only when caught.
    if (item?.what === 'item' && (position !== undefined || item.caught) && told?.position === item.position && typeof told.key === 'string' && KEY.test(told.key)) item.key = told.key;
    this.setProof({ hidden: { tests, at: 0, ...(position === undefined ? {} : { picked: position }) } });
    this.sayTest(tests[0], position);
  };

  putBack = (): void => {
    // A reading that is still on its way is not waited for any more.
    this.shows += 1;
    this.setProof({ hidden: null });
  };

  /** The person's guess, while the question is open. The answer it is about is shown from then on. */
  guess = (picked: 'number' | 'none'): void => {
    const proof = this.state.proof;
    if (!proof || proof.guess?.picked !== null || proof.verdict !== null) return;
    this.setProof({ guess: { picked } });
    const was = guessWas({ ...proof, guess: { picked } });
    // An answer that is not back yet is read out when it comes, with the same word before it.
    if (was !== null) this.say(`${was ? GUESS.right : GUESS.wrong} ${PROVE.swap}: ${shownAs(proof.reads.swap)}.`);
  };

  /**
   * One press plays the whole proof: the answers of this check in their order, the hidden item, the lower count, then
   * the receipt. It asks for nothing but the one reading that both tests are played from, as the single steps do.
   * Nothing is saved and Jira is never changed. A test that can't be shown ends it on the result.
   */
  playAll = async (): Promise<void> => {
    const proof = this.state.proof;
    if (!proof || !playsWhole(this.state) || this.state.tour !== null || this.state.stage !== 'prove' || proof.hidden !== null) return;
    const round = this.round;
    const turn = (this.plays += 1);
    const on = (): boolean => round === this.round && turn === this.plays && this.state.tour !== null && this.state.proof?.proofId === proof.proofId;
    const hold = (ms: number): Promise<void> => new Promise((done) => this.timers.set(done, ms));
    for (const { frame, say } of answersOf(proof, versionLabels(this.state))) {
      this.set({ tour: { at: 'answers', frame } });
      this.say(say);
      await hold(PLAY_MS.answer);
      if (!on()) return;
    }
    this.set({ tour: { at: 'tests' } });
    await this.hideOne();
    for (;;) {
      if (!on()) return;
      const hidden = this.state.proof?.hidden;
      // The test could not be shown. The result stands as it was, with the sentence that says why.
      if (!hidden || hidden === 'asking' || !hidden.tests.length) return this.set({ tour: null });
      await hold(PLAY_MS.test);
      if (!on()) return;
      // The test that was on the screen is not there any more: somebody put it back. Then the one press is over too,
      // and it asks for nothing more.
      if (this.state.proof?.hidden !== hidden) return this.set({ tour: null });
      if (hidden.at >= hidden.tests.length - 1) break;
      await this.hideOne();
    }
    this.set({ tour: null });
    this.putBack();
    if (!this.state.proof?.receipt || (!this.state.scan?.pullRequest && this.state.repair?.kind !== 'patched')) return;
    this.go('receipt');
    this.say(`${RECEIPT.ask} ${RECEIPT.answer}`);
  };

  /** The way out of the one press. The result stands as it was before the press. */
  stopPlay = (): void => {
    if (this.state.tour === null) return;
    this.plays += 1;
    this.set({ tour: null });
    this.putBack();
  };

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

  readsReceipts = (): boolean => this.calls.receiptItems !== undefined;

  /** Check access and the graph again each time the list opens. */
  toReceipts = async (): Promise<void> => {
    const read = this.calls.receiptItems;
    if (!read) return;
    this.set({ stage: 'receipts', receipts: null });
    const receipts = await this.call('receipts', () => read({}), this.toReceipts);
    if (receipts) this.set({ receipts });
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
    if (this.state.watch.more && this.state.watch.changes.every(change => change.status === 'seen')) await this.moreWatch();
  };

  private moreWatch = async (): Promise<void> => {
    const get = this.calls.getWatch;
    if (!get) return;
    const watch = await this.call('watch', () => get({}), this.moreWatch);
    if (watch) this.set({ watch });
  };

  /** What our backend can tell about saved filters at all. A backend without that call leaves no way that leads nowhere. */
  readsFilters = (): boolean => this.calls.quietFilters !== undefined;

  /** True when our backend can ask Jira for the count of a filter. Without that there is no button for it. */
  countsFilters = (): boolean => this.calls.countFilter !== undefined;

  private setSaved(patch: Partial<Saved>): void {
    this.set({ saved: { ...this.state.saved, ...patch } });
  }

  /** An answer about filters that is whole. Anything else is treated as no answer. */
  private static whole(value: SavedFilters): boolean {
    return Number.isSafeInteger(value.read) && Array.isArray(value.hits) && (value.notRead === null || Number.isSafeInteger(value.notRead));
  }

  /**
   * Asks quietly which saved filters a change reaches, as the first screen opens. A failure says nothing here: the
   * screen of the filters asks again and then says why.
   */
  peekFilters = async (): Promise<void> => {
    const read = this.calls.quietFilters;
    if (read === undefined || this.state.saved.list !== null) return;
    const answer = await ask(() => read({}), this.timers);
    if (answer.ok && Flow.whole(answer.value) && this.state.saved.list === null) this.setSaved({ list: answer.value });
  };

  /** Opens the screen of the saved filters. When they were not read yet, they are read now, and a stop says why not. */
  toFilters = async (back: Saved['back']): Promise<void> => {
    this.set({ stage: 'filters', stop: null, saved: { ...this.state.saved, back, says: null } });
    const read = this.calls.quietFilters;
    if (read === undefined || this.state.saved.list !== null) return;
    const list = await this.call('filters', () => read({}), () => this.toFilters(back));
    if (list === undefined) return;
    if (!Flow.whole(list)) return this.stopWith({ ok: false, why: 'failed' }, () => this.toFilters(back));
    this.setSaved({ list });
  };

  /** Back to the screen that the filters were opened from. */
  leaveFilters = (): void => this.go(this.state.saved.back);

  /**
   * The press on "Count now": asks Jira for the count of each of the first filters, one after the other, so every number
   * on the screen is one that came. A count that can not be made ends it, with the sentence of our backend.
   */
  countFilters = async (): Promise<void> => {
    const count = this.calls.countFilter;
    const first = this.state.saved.list?.hits.slice(0, MOST_COUNTED) ?? [];
    if (count === undefined || first.length === 0 || this.state.busy !== null) return;
    const round = this.round;
    this.set({ busy: { what: 'filters', slow: false }, stop: null });
    this.setSaved({ says: null });
    let done = 0;
    for (const { id } of first) {
      this.setSaved({ counting: id });
      const answer = await ask(() => count({ id }), this.timers);
      if (round !== this.round) return;
      if (!answer.ok) {
        this.set({ busy: null });
        this.setSaved({ counting: null });
        if (answer.why === 'allow') return this.stopWith(answer, this.countFilters);
        const says = answer.why === 'no-reply' ? STOP.noReply : (answer.says ?? STOP.failed);
        this.setSaved({ says });
        return this.say(says);
      }
      const list = this.state.saved.list;
      const counts = Array.isArray(answer.value.counts) ? answer.value.counts : [];
      if (list !== null) this.setSaved({ list: { ...list, hits: list.hits.map((hit) => (hit.id === id ? { ...hit, counts } : hit)) } });
      done += 1;
    }
    this.set({ busy: null });
    this.setSaved({ counting: null });
    this.say(FILTERS.counted(done));
  };

  go = (stage: Stage): void => {
    // The change and receipt can open while a pick is waiting. Discard its reply, including any access prompt.
    if (stage !== 'prove' && this.state.proof?.hidden) this.putBack();
    if (stage === 'find' && this.state.callId !== null) this.choose(this.state.callId);
    this.set({ stage, stop: null, tour: null });
    if (stage !== 'hand') return;
    // Practice items of an earlier visit can be taken away from here.
    if (this.state.practice === null) void this.findPractice();
    void this.findPending();
    void this.findPull();
    if (!this.state.spaceAsked) void this.findSpace();
  };

  /**
   * Asks quietly whether a pull request can be opened from this result, or is open already. Only for a result that
   * could have one: a live check of the whole repair that gave the same answer and was signed, on code that came from
   * a repository or from our sample. Nothing is opened by asking.
   */
  findPull = async (): Promise<void> => {
    const { scan, callId, proof, level } = this.state;
    const { pullState, previewPull } = this.calls;
    if (pullState === undefined || previewPull === undefined || this.state.pull !== null || !scan || scan.pullRequest || callId === null) return;
    if (!proof?.receipt || proof.verdict?.result !== 'SAME' || proof.origin !== 'live' || proof.planted !== null || proof.scope !== 'code' || this.sent?.kind === 'files') return;
    const round = this.round;
    const { proofId } = proof;
    const here = (): boolean => round === this.round && this.state.proof?.proofId === proofId;
    this.set({ pull: { at: 'asking' } });
    // One that is open already comes first: it is shown as it is, and no new one is offered beside it.
    const was = await ask(() => pullState({ proofId }), this.timers);
    if (!here()) return;
    if (was.ok && 'number' in was.value) return this.set({ pull: { at: 'open', number: was.value.number, url: was.value.url, branch: was.value.branch, state: was.value.state, fresh: false, where: null } });
    const offer = await ask(() => previewPull({ scanId: scan.scanId, callId, proofId, level }), this.timers);
    if (here()) this.set({ pull: this.offered(offer, 'offered') });
  };

  /** The answer to a preview as the page holds it. Anything less than a whole offer is a no, with the backend's sentence. */
  private offered(answer: Asked<Awaited<ReturnType<NonNullable<Backend['previewPull']>>>>, at: 'offered' | 'review'): Pull {
    if (!answer.ok) return { at: 'no', why: answer.why === 'allow' ? STOP.allow : (answer.says ?? STOP.failed) };
    const { proposalId, preview, say, repo, base, branch, patch, until, refused, mine } = answer.value;
    // This person opened one for the same patch in an earlier check. It is shown as the open one, and a press goes to
    // it. Only an address of a pull request on GitHub is taken. Anybody else gets the sentence below.
    if (refused !== undefined && mine && Number.isSafeInteger(mine.number) && /^https:\/\/github\.com\/[\w.-]+\/[\w.-]+\/pull\/\d+$/.test(mine.url)) {
      return { at: 'open', number: mine.number, url: mine.url, branch: mine.branch, state: 'open', fresh: false, where: null };
    }
    if (refused !== undefined || !proposalId || !preview || !repo || !base || !branch || !patch || until === undefined) return { at: 'no', why: refused ?? say };
    return { at, proposalId, preview, say, repo, base, branch, patchSha256: patch.patchSha256, until };
  }

  /**
   * Opens the exact text of the pull request, before the person's yes. An offer that has run out, or soon will, is
   * asked for again first, so the yes is never given to a text that the backend no longer holds.
   */
  reviewPull = async (): Promise<void> => {
    const { scan, callId, proof, level, pull } = this.state;
    const previewPull = this.calls.previewPull;
    if (pull?.at !== 'offered' || !scan || callId === null || !proof || previewPull === undefined) return;
    if (this.timers.now() < pull.until - OFFER_MARGIN_MS) return this.set({ pull: { ...pull, at: 'review' } });
    const round = this.round;
    this.set({ busy: { what: 'pull', slow: false } });
    const offer = await ask(() => previewPull({ scanId: scan.scanId, callId, proofId: proof.proofId, level }), this.timers);
    if (round !== this.round) return;
    this.set({ busy: null, pull: this.offered(offer, 'review') });
  };

  /** Back from the text of the pull request to the ways on. Nothing was opened. */
  leavePull = (): void => {
    const pull = this.state.pull;
    if (pull?.at === 'review') this.set({ pull: { ...pull, at: 'offered' } });
  };

  /** The person's yes. The backend opens one pull request for this patch and never a second one. */
  openPull = async (): Promise<void> => {
    const pull = this.state.pull;
    const open = this.calls.openPull;
    if (pull?.at !== 'review' || open === undefined) return;
    const made = await this.call('pull', () => open({ proposalId: pull.proposalId, patchSha256: pull.patchSha256 }), this.openPull);
    if (!made) return;
    if (!('number' in made)) {
      this.set({ pull: { at: 'no', why: made.refused } });
      return this.say(made.refused);
    }
    this.set({ pull: { at: 'open', number: made.number, url: made.url, branch: made.branch, state: 'open', fresh: true, where: { repo: pull.repo, base: pull.base } } });
    this.say(`${HAND.pulled} ${made.number}. ${HAND.pullNext}`);
  };

  /** The board that was just checked, by Jira's own number. Null when the check asked for something else. */
  private boardId(): string | null {
    const [id] = this.state.input?.args ?? [];
    return takesBoard(this.state) && typeof id === 'string' && /^\d{1,19}$/.test(id) ? id : null;
  }

  private get spaceKey(): string | undefined {
    return this.site.cloudId && 'bib:space:' + this.site.cloudId;
  }

  private storedSpace(): Target | null {
    if (!this.spaceKey) return null;
    try {
      const text = localStorage.getItem(this.spaceKey);
      return text ? spaceToKeep(JSON.parse(text)) : null;
    } catch {
      return null;
    }
  }

  private rememberSpace(space: Target): void {
    this.lastSpace = space;
    try {
      if (this.spaceKey) localStorage.setItem(this.spaceKey, JSON.stringify(this.lastSpace));
    } catch { /* This page still has the choice. */ }
  }

  /**
   * Whether the work item will carry a due date. Mirrors itemDocument in app/src/deliver/document.ts: a repair that
   * changes the manifest, or a call with a stop day. When we can't tell, yes.
   */
  private dated(): boolean {
    const { repair } = this.state;
    if (repair?.kind === 'patched' && /^\+\+\+ b\/(?:.*\/)?manifest\.ya?ml$/im.test(repair.diff)) return true;
    const call = callOf(this.state);
    return call === undefined || removalDay(this.site.entries, call) !== null;
  }

  /** Keep the opening space or a manual pick. Then try the last success, the board and the list, in that order. */
  findSpace = async (): Promise<void> => {
    if (this.spaceId() || this.state.picking) return;
    const last = this.lastSpace ?? this.storedSpace();
    if (last && !this.state.misfits.includes(last.id)) return this.set({ space: last, spaceAsked: true });
    const round = this.round;
    const boardId = this.boardId();
    const spaces = this.calls.workSpaces;
    if (boardId !== null && spaces !== undefined) {
      const answer = await ask(() => spaces({ boardId, dated: this.dated() }), this.timers);
      if (round !== this.round) return;
      const home = answer.ok && answer.value.home;
      if (home && !this.state.misfits.includes(home.id)) return this.set({ space: this.state.space ?? home, spaceAsked: true });
    }
    await this.findTargets('');
  };

  /** What the person's agent proposed. Read quietly: a failure here must not stand in the way of the person's own work item. */
  findPending = async (): Promise<void> => {
    const round = this.round;
    const answer = await ask(() => this.calls.pendingWork({}), this.timers);
    if (answer.ok && round === this.round) this.set({ pending: answer.value });
  };

  /**
   * The spaces that can take a work item and whose name holds `search`. Only read. Our own call puts every service
   * desk after the other spaces. A backend that does not have it yet gives Jira's own order.
   */
  findTargets = async (search = ''): Promise<void> => {
    const round = this.round;
    const turn = (this.searches += 1);
    const ours = this.calls.workSpaces;
    let answer: Asked<Target[]> = ours === undefined ? { ok: false, why: 'failed' } : await ask(() => ours({ search }).then(({ spaces }) => spaces), this.timers);
    if (!answer.ok && answer.why === 'failed') answer = await ask(() => this.calls.listSpaces({ search }), this.timers);
    // An answer to an older search, or to a result that is gone, changes nothing.
    if (round !== this.round || turn !== this.searches) return;
    if (!answer.ok) return this.set({ spaceAsked: true });
    // Only the whole list may choose for the person, and only while it is closed. A search never does. An open list
    // with no space chosen waits for the person: the last choice took no work item.
    const first = search === '' && !this.state.picking ? answer.value.find(({ id }) => !this.state.misfits.includes(id)) : undefined;
    this.set({ targets: answer.value, spaceAsked: true, space: this.state.space ?? first ?? null });
  };

  /** Opens the list of spaces. The space that is chosen stays chosen until the person picks another one. */
  changeSpace = (): void => {
    this.set({ picking: true });
    void this.findTargets('');
  };

  /** Picks one space of the list. `close` shuts the list again, the way a press with the pointer does. */
  chooseTarget = (id: string, close = true): void => {
    const space = this.state.targets?.find((one) => one.id === id);
    if (!space || this.state.misfits.includes(id)) return;
    // A new space is the answer to a space that said no. The way to a work item is open again.
    const { work } = this.state;
    this.set({ space, picking: this.state.picking && !close, work: work?.at === 'refused' && work.space ? null : work });
  };

  /** The space a work item goes to: the one the page was opened from, or the one that is chosen. */
  private spaceId(): string | undefined {
    const own = this.site.project?.id;
    return own !== undefined && !this.state.misfits.includes(own) ? own : this.state.space?.id;
  }

  /** A space refused. Open the list with no choice and skip that space for the rest of this page. */
  private otherSpace = (why: string): Promise<void> | undefined => {
    if (!why.endsWith(OTHER_SPACE)) return undefined;
    const id = this.spaceId();
    if (id && this.lastSpace?.id === id) this.lastSpace = null;
    // Another tab may have saved a different space since we opened this one.
    if (id && this.spaceKey && this.storedSpace()?.id === id) {
      try {
        localStorage.removeItem(this.spaceKey);
      } catch { /* The list still rules it out on this page. */ }
    }
    const { misfits } = this.state;
    this.set({ work: { at: 'refused', why, space: true }, space: null, picking: true, misfits: id === undefined || misfits.includes(id) ? misfits : [...misfits, id] });
    this.say(why);
    return this.findTargets('');
  };

  patchWasSaved = (): void => {
    this.set({ patchSaved: true });
    this.say(CHANGE.saved);
  };

  /** A setup of this person that is already there, from an earlier visit or from a page that was closed. Asks Jira nothing. */
  findPractice = async (): Promise<void> => {
    const read = this.calls.practiceSpaces;
    if (!read) return;
    const round = this.round;
    const current = () => round === this.round && this.state.practice === null;
    const once = () => ask(() => read({ mineOnly: true }), this.timers);
    let answer = await once();
    if (!answer.ok && answer.why !== 'allow' && current()) answer = await once();
    if (answer.ok && answer.value.mine && current()) this.set({ practice: answer.value.mine });
  };

  /**
   * Reads which spaces can take the practice items. Nothing is made here. The person sees the space, the board, the number
   * of items there and that Jira may send notices, and only then presses.
   */
  findSpaces = async (stop = this.state.stop): Promise<void> => {
    const sayWhy = () => {
      if (stop?.kind === 'no-input') this.say(noInputSay(stop.none, stop.checked));
      if (stop?.kind === 'too-many-points') this.say(tooManyPoints(stop.pointsEstimate, stop.limit));
    };
    if (!takesBoard(this.state) && !canPractice(this.state, stop)) {
      this.set({ spaces: null, stop });
      sayWhy();
      if (!this.state.practice) await this.findPractice();
      return;
    }
    const found = await this.call('board', () => this.calls.practiceSpaces?.({}) ?? Promise.resolve({ spaces: [] as Space[] }), () => this.findSpaces(stop), { lookup: true });
    if (!found) return;
    const { spaces: all, why = null, mine } = found as More['practiceSpaces'];
    const spaces = takesBoard(this.state) ? all.filter(space => pastPage(this.state, space.items)) : all;
    this.set({ spaces: { list: spaces, why }, stop, ...(mine && !this.state.practice ? { practice: mine } : {}) });
    if (!canPractice(this.state, stop)) return sayWhy();
    this.say(spaces.length > 0 ? `${PRACTICE.pick} ${PRACTICE.notices}` : practiceAdvice(why));
  };

  /** The press. Adds the 60 practice items, step by step, waits until Jira counts them, then looks for a board again. */
  addPractice = async (projectId = this.state.spaces?.list[0]?.projectId, offer = this.state.stop): Promise<void> => {
    if (this.state.busy || projectId === undefined || !canPractice(this.state, offer, projectId)) return;
    const round = this.round;
    let since = this.timers.now();
    let limited = false;
    // A failed step replaces the stop. Keep the reason that allowed this batch when the person retries.
    const again = (): Promise<void> => this.addPractice(projectId, offer);
    this.set({ stage: 'pick', stop: null, proof: null, auto: false });
    // Items that were taken away belong to a setup that is over.
    if (this.state.practice?.removed) this.set({ practice: null });
    // The wait stays up from the first step to the last. A screen that lost it between two steps was built again each
    // time, and its picture was drawn again with it.
    try {
      for (;;) {
        const batchId = this.state.practice?.batchId;
        const start = this.timers.now();
        const countUntil = (this.state.practice?.made ?? 0) >= 60 ? since + PRACTICE_COUNT_MS : Infinity;
        if (start >= countUntil) {
          this.again = again;
          this.set({ stop: { kind: 'failed', say: PRACTICE.late } });
          return this.say(PRACTICE.late);
        }
        const made = await this.call('practice', () => this.calls.makePractice({ projectId, ...(batchId === undefined ? {} : { batchId }) }), again, { since, countUntil, hold: true });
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
            return this.say(list.length ? stop : practiceAdvice(stop));
          }
          this.again = again;
          this.set({ stop: { kind: 'failed', say: stop } });
          return this.say(stop);
        }
        if (made.ready) break;
        // Allow the full two-minute search window, then stop if even fresh steps keep running out of time.
        if (made.made < 60 && this.timers.now() - since >= 150_000) {
          this.again = again;
          this.set({ stop: { kind: 'failed', say: PRACTICE.stalled } });
          return this.say(PRACTICE.stalled);
        }
        if (rateLimit) limited = true;
        // Give a slow Jira a short rest between groups of writes.
        const pause = retryMs ?? (progress && made.made < 60 && this.timers.now() - start >= 8_000 ? 2_500 : 0);
        if (pause) {
          this.set({ busy: { what: 'practice', slow: true } });
          const delay = made.made >= 60 ? Math.min(pause, since + PRACTICE_COUNT_MS - this.timers.now()) : pause;
          await new Promise<void>(done => this.timers.set(done, delay));
          if (this.round !== round) return;
        }
      }
    } finally {
      // Read anew: the wait was put up after this function looked at it for the first time.
      const { busy } = this.read();
      if (this.round === round && busy?.what === 'practice') this.set({ busy: null });
    }
    if (this.state.sample) this.set({ auto: true, level: 'cheap' });
    await this.findBoard();
  };

  removePractice = async (): Promise<void> => {
    const practice = this.state.practice;
    if (!practice || practice.removed || this.state.busy) return;
    const { batchId } = practice;
    const { proof } = this.state;
    const fromStop = this.state.stop !== null;
    let taken = practice.taken ?? 0;
    let removedAfter = practice.removedAfter ?? null;
    this.set({ practice: { ...practice, closing: true } });
    for (;;) {
      const gone = await this.call('practice', () => this.calls.removePractice({ batchId }), this.removePractice);
      if (!gone || this.state.practice?.batchId !== batchId) return;
      const { again = false, stop } = gone as More['removePractice'];
      taken += gone.removed;
      if (gone.removed > 0) removedAfter = proof?.verdict && proof.origin === 'live' ? proof.proofId : null;
      const uncertain = gone.left.some(({ key }) => key.startsWith('before-it-breaks-'));
      const summary = { removed: taken, left: uncertain ? null : gone.left.length };
      const line = stop ?? PRACTICE.removed(taken, summary.left);
      this.set({ practice: { ...practice, closing: true, taken, removedAfter, kept: gone.left, note: line, ...(again ? {} : { removed: summary }) } });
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
    const proofId = proof?.verdict || proof?.moved ? proof.proofId : undefined;
    const proposal = await this.call('work', () => this.calls.proposeWork({ scanId: scan.scanId, callId, projectId, ...(proofId === undefined ? {} : { proofId }) }), this.proposeWork, { own: this.otherSpace });
    if (proposal) this.set({ work: { at: 'proposed', proposalId: proposal.proposalId, preview: proposal.preview, form: formOf((proposal as { form?: unknown }).form), by: 'you' } });
  };

  /** Opens the preview of one call that the agent proposed, in the space the person picked. Nothing is made by that. */
  reviewWork = async (pending: Pick<Pending, 'requestId' | 'index'>): Promise<void> => {
    const projectId = this.spaceId();
    if (projectId === undefined) return;
    const again = (): Promise<void> => this.reviewWork(pending);
    const proposal = await this.call('work', () => this.calls.reviewWork({ requestId: pending.requestId, index: pending.index, projectId }), again, { own: this.otherSpace });
    if (proposal) this.set({ work: { at: 'proposed', proposalId: proposal.proposalId, preview: proposal.preview, form: formOf((proposal as { form?: unknown }).form), by: 'agent' } });
  };

  approveWork = async (): Promise<void> => {
    const work = this.state.work;
    if (work?.at !== 'proposed') return;
    const made = await this.call('work', () => this.calls.approveWork({ proposalId: work.proposalId }), this.approveWork);
    if (!made) return;
    if ('key' in made) {
      const space = spaceToKeep(work.form?.space ?? this.state.space);
      if (space) this.rememberSpace(space);
      this.set({ work: { at: 'made', key: made.key, say: made.say, preview: work.preview, form: work.form } });
      // An item that was there already was not made now: its own sentence says so, without "Made" in front.
      this.say(made.say === `${made.key} already covers this call.` ? made.say : `${HAND.made} ${made.key}. ${made.say}`);
    } else {
      // Jira can say no to the space at the last step too. Then the list opens, as it does before a preview.
      const left = this.otherSpace(made.refused);
      if (left === undefined) this.set({ work: { at: 'refused', why: made.refused } });
      else await left;
    }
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
