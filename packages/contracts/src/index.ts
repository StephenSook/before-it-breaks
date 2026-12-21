// Shared types. Every part of the product imports them from here.
// `scripts/make-rust-types.mjs` writes `crates/bib-core/src/types.rs` from this file, and a test fails if the two drift.

// ---------------------------------------------------------------------------
// 1. Finding and repairing
// ---------------------------------------------------------------------------

/** At most 400 files, 200 KB each and 1 MB in all. */
export interface SourceFile {
  path: string;
  text: string;
}

export type Family = 'board-issues' | 'search' | 'workflow-search' | 'confluence';

/** What the code does with the old call and what it reads from the answer. One entry in `unread` means we refuse. */
export interface CallFacts {
  /** A replacement answer is missing a total this code uses. No old answer exists. */
  alreadyMoved?: boolean;
  /** File, start byte, end byte and a hash of the text. */
  id: string;
  file: string;
  line: number;
  call: {
    method: 'GET' | 'POST';
    family: Family;
    path: string;
    /** The catalogue entry this call matches. */
    entryId: string;
    which: '1' | '2' | '3' | '4' | '5' | '6' | '7' | '8' | 'search' | 'workflow-search' | 'confluence';
  };
  caller: 'requestConfluence' | 'requestJira' | 'bridge.requestJira' | 'fetch' | 'wrapper';
  as: 'user' | 'app' | 'unknown';
  route: 'route-tag' | 'trusted-route' | 'string' | 'url-params' | 'not-readable';
  params: {
    startAt: { kind: 'none' | 'zero' | 'fixed' | 'moves-in-loop' | 'from-caller'; value?: number };
    maxResults: { kind: 'none' | 'fixed' | 'from-caller'; value?: number };
    jql: { kind: 'none' | 'fixed' | 'built' | 'from-caller'; bounded: 'yes' | 'no' | 'unknown' };
    fields: { kind: 'none' | 'fixed' | 'built'; names?: string[] };
    expand: string[];
    validateQuery?: string;
    properties?: string[];
  };
  reads: {
    total: 'no' | 'number' | 'loop-end-only' | 'zero-check-only' | 'guarded-fallback';
    startAt: boolean;
    maxResults: boolean;
    isLast: boolean;
    issues: 'no' | 'items' | 'length';
    fieldPaths: string[];
    bodyEscapes: 'no' | 'returned' | 'spread' | 'stringified' | 'sent-to-page';
  };
  loop: {
    kind: 'none' | 'while' | 'do' | 'for' | 'recursion' | 'parallel';
    stops: ('total' | 'short-page' | 'empty-page' | 'isLast' | 'cap')[];
    cap?: number;
  };
  /** Set when a failed answer is turned into a value, for example "400 and 404 return an empty list". */
  fallbackValue?: string;
  /** From the app's manifest. */
  scopes: string[];
  refusalFacts: { writesThenSearches: boolean; alsoDataCenter: boolean; connectSignIn: boolean };
  unread: string[];
}

/** Bump when saved factory arguments must be checked again by the finder. */
export const FACTORY_VERSION = 1;
export const UNKNOWN_FUNCTION = 'We could not tell which function the app runs.';

export interface EntryPoint {
  file: string;
  fn: string;
  exported: boolean;
  /** A method or local function can share a name with a callable module binding. */
  nonModule?: boolean;
  /** A nested call still belongs to its enclosing module function when comparing a pull request. */
  enclosingFn?: string;
  /** Call the factory with these arguments in order, then call its result with no arguments. Only the picked input appears in params. */
  factory?: ('input' | 'kind' | 'startAt')[];
  factoryVersion?: number;
  params: { name: string; kind: 'board' | 'sprint' | 'epic' | 'jql' | 'text' | 'number' | 'unknown'; field?: string }[];
}

/** Shown before a proof starts, because the box cannot follow these. */
export type OtherUse = 'storage' | 'writes' | 'other-sites' | 'sql' | 'llm' | 'unknown-package';

/** A call that Atlassian is retiring and that we can't repair. We still say where it is. */
export interface ReportedCall {
  /** File, start byte, end byte and a hash of the text, like `CallFacts.id`. */
  id: string;
  file: string;
  line: number;
  method: string;
  /** The path as the catalogue writes it. */
  path: string;
  entryId: string;
  /** The reason we can only report this call, with the catalogue date when known. */
  reason?: { message: string; planFor: string | null };
}

export type FileIssue = 'skipped' | 'failed' | 'cut-short';

export interface ScanReport {
  /** At least one call to a replacement list, even if it uses the answer correctly. */
  usesMoved?: boolean;
  /** Always equal to `filesRead` plus the length of `skipped`. */
  filesFound: number;
  filesRead: number;
  /** Successful reads, including files with no calls. Older saved scans have only the count. */
  readPaths?: string[];
  /** Includes files set aside before the engine ran. Older reasons have no kind. */
  skipped: { path: string; why: string; kind?: FileIssue }[];
  calls: CallFacts[];
  /** Calls that stop and have no repair yet. Never left out, and never counted as fine. */
  reportOnly: ReportedCall[];
  /** Address text we could not trace to a request. The entry names a path, never an inferred method. */
  untraced?: { file: string; line: number; entryId: string; path: string }[];
  /** Counts by catalogue id beyond 50 rows per file or 500 per scan. */
  untracedMore?: Record<string, number>;
  /** Calls to Atlassian whose address is made at run time, so we can't tell which call it is. Always shown. */
  unreadable: { file: string; line: number; why: string }[];
  /** By call id. */
  entries: Record<string, EntryPoint>;
  otherAtlassianCalls: number;
  otherUses: OtherUse[];
}

/** What the data must test before equal answers mean anything. A closed list. */
export type Need = 'not-empty' | 'total-over-one-page' | 'two-pages' | 'walk-request-count' | 'zero-and-some' | 'fields-present' | 'scope-seen';

export type Level = 'cheap' | 'fallback';
export type RecipeId = 'A1' | 'A2' | 'A3' | 'A4' | 'A5' | 'A6' | 'A7' | 'A8' | 'A9' | 'A10' | 'A11' | 'W1' | 'C1';
export type RefusalId = 'X1' | 'X2' | 'X3' | 'X4' | 'X5' | 'X6' | 'X7' | 'X8' | 'X9' | 'X10' | 'X11' | 'X12';

export interface Patched {
  kind: 'patched';
  recipe: RecipeId;
  level: Level;
  files: SourceFile[];
  diff: string;
  patchSha256: string;
  needs: Need[];
  /** True when the repair asks Jira's count call, which Atlassian names "approximate". */
  usesApproximate: boolean;
  /**
   * What the hidden-item test must be caught on: `item` when the repaired code uses the list or counts pages, `count`
   * when it asks a count call. Never empty. Goes into `Pins`.
   */
  mustCatch: Hid['what'][];
  /** True when the total that the old call reported can reach the answer. Goes into `Pins`. */
  holdsTotal: boolean;
}

export interface Refused {
  kind: 'refused';
  code: RefusalId;
  message: string;
}

export type RepairOutcome = Patched | Refused;

// ---------------------------------------------------------------------------
// 2. One run in the sealed box
// ---------------------------------------------------------------------------

/**
 * Which read this is. `control` runs the repaired code again on played-back answers after we hide something on purpose.
 * It must come out different, or the checker cannot see a loss. There is at most one `control` for each kind in `hid`.
 * `swap` and `swap2` are judged on their own, as if they were `new` and `new2`.
 */
export type Which = 'old' | 'swap' | 'new' | 'old2' | 'old3' | 'swap2' | 'new2' | 'control';

/** Our own one-by-one count. Our code, never the maker's. */
export interface Walk {
  attemptId: string;
  who: string;
  targetSha256: string;
  /** Pages that failed or could not be read. Any is too many. */
  failures: number;
  items: number;
  uniqueIds: number;
  idsSha256: string;
  pages: number;
  /** Only `isLast` and `empty-page` are a real end. A page that just stops giving a token is not. */
  ended: 'isLast' | 'empty-page' | 'no-token' | 'cut';
  startedAt: string;
}

export type CallRole = 'old-call' | 'new-call' | 'count-call' | 'other';

export interface TapeEntry {
  n: number;
  method: 'GET' | 'POST';
  path: string;
  role: CallRole;
  /** Hash of the board, sprint or epic id, the query and the filters. */
  targetSha256: string;
  asked: 'user';
  codeAskedAs: 'user' | 'app';
  status: number;
  /** False when the body could not be read, even with status 200. */
  bodyValid: boolean;
  /** The total or count that Jira itself reported, if this answer had one. */
  total?: number;
  pageSize?: number;
  items: number;
  /** Items that no earlier page of the same call had. */
  newItems: number;
  fieldsSeen: string[];
  /** Workflow search only. */
  scopesSeen?: ('global' | 'project')[];
  /** Hash of the sorted item ids. */
  idsSha256: string;
  /** True when this page said it was the last one. */
  ended: boolean;
  bytes: number;
  sha256: string;
  ms: number;
}

export interface Refusal {
  method: string;
  path: string;
  reason: 'write' | 'other-site' | 'bad-path' | 'limit' | 'storage' | 'missing-part';
  detail: string;
  bodySha256?: string;
}

export interface Limits {
  cpuMs: number;
  wallMs: number;
  memBytes: number;
  maxCalls: number;
  maxLog: number;
  maxTimers: number;
  maxRequestBytes: number;
  maxResultBytes: number;
}

/** One read and its hidden-item tests share one page call of 25 seconds, so a read gets 15. */
export const LIMITS: Limits = {
  cpuMs: 8_000,
  wallMs: 15_000,
  memBytes: 100_663_296,
  maxCalls: 200,
  maxLog: 40,
  maxTimers: 1_000,
  maxRequestBytes: 65_536,
  maxResultBytes: 2_000_000,
};

export interface BoxRun {
  state: 'ok' | 'threw' | 'stopped';
  /** The answer as tagged JSON. See `Tagged`. */
  tagged?: string;
  errorName?: string;
  errorMessage?: string;
  stoppedBy?: keyof Limits;
  tape: TapeEntry[];
  refusals: Refusal[];
  cpuMs: number;
  peakBytes: number;
}

/**
 * Every value that leaves the box is a short list that starts with its kind, so a missing value, null, empty text
 * and 0 can never be mixed up: `["s","text"]`, `["n","4641"]`, `["n","-0"]`, `["n","NaN"]`, `["b",true]`, `["z"]` for
 * null, `["u"]` for missing, `["d","2026-12-13T00:00:00.000Z"]`, `["a",[...]]` and `["o",[["key",value],...]]`.
 * Anything else is `["x","what it was"]`, and that can never be called the same.
 */
export type Tagged =
  | ['s', string]
  | ['n', string]
  | ['b', boolean]
  | ['z']
  | ['u']
  | ['d', string]
  | ['a', Tagged[]]
  | ['o', [string, Tagged][]]
  | ['x', string];

export interface RunRecord {
  which: Which;
  attemptId: string;
  /** Hash of the exact files the box ran. */
  executedSha256: string;
  patchSha256?: string;
  argsSha256: string;
  /** The frozen clock and the fixed random seed. The same for every read of one attempt. */
  now: number;
  seed: number;
  state: 'ok' | 'error' | 'cut';
  /**
   * The tagged answer, exactly as it left the box. Kept only while the proof is open, only for the person who asked,
   * and left out when it is over 200 KB. Never sent to the page.
   */
  answerText?: string;
  /** Hash of the exact text from `canonical`. Always there when `state` is `ok` and the answer can be compared. */
  answerSha256?: string;
  /** Why this answer can't be compared, for example "a Map". */
  notComparable?: string;
  error?: string;
  cutWhy?: 'time' | 'calls' | 'rate' | 'points' | 'memory' | 'size';
  /** Salted hash of site, account and scopes. */
  who: string;
  usedOld: boolean;
  usedNew: boolean;
  /** A count call is in the tape. */
  usedCount: boolean;
  /** Every status outside 200 to 299 and every unreadable body, even when the code hid it. */
  failures: { role: CallRole; path: string; status: number; kind: 'status' | 'bad-body' }[];
  wantedWrites: { method: string; path: string; bodySha256: string }[];
  /** Every other refusal by the box. */
  refusals: Refusal[];
  /** Every board, sprint, epic, query and filter the old, new and count calls asked about. */
  targetsSha256: string[];
  /** The last total or count that Jira reported to the code through the old call or the count call. */
  jiraTotal?: number;
  /** Only on `control`. See `Hid`. */
  hid?: Hid;
  readStorage: boolean;
  codeAskedAs: 'user' | 'app' | 'both';
  covers: Need[];
  requests: number;
  items: number;
  pointsEstimate: number;
  ms: number;
  startedAt: string;
}

/**
 * What our own door hid before it played the answers back. `item`: one item is gone from every list that held it. The
 * door tries the first item, then the last, then the others, until the answer changes (at most 100 tries or 3 seconds),
 * and writes down the one that was noticed, or the first one if none was. `count`: every count is one less, and the
 * lists are left alone. A count of 0 is never hidden.
 */
export interface Hid {
  what: 'item' | 'count';
  inCall: string;
  role: CallRole;
  /** 1 is the first item. For `count` it is the number before we changed it. */
  position: number;
  tried: number;
  itemSha256: string;
}

// ---------------------------------------------------------------------------
// 3. The verdict
// ---------------------------------------------------------------------------

export interface Pins {
  attemptId: string;
  who: string;
  argsSha256: string;
  now: number;
  seed: number;
  /** Calls we could not read, plus files the function needs that we skipped or could not read. */
  unread: number;
  scope: 'code' | 'call';
  oldExecutedSha256: string;
  swapExecutedSha256: string;
  newExecutedSha256: string;
  sourceSha256: string;
  patchSha256: string;
  targetSha256: string;
  /** True when the total that the old call reported can reach the answer. Then our own count must be there and agree. */
  holdsTotal: boolean;
  /**
   * What a `control` must be caught on. `item` when the code uses the list, `count` when the repair asks a count call.
   * Never empty.
   */
  mustCatch: Hid['what'][];
}

export interface FirstDifference {
  path: string;
  old: string;
  new: string;
}

export interface NotComparable {
  why: string;
}

export type Result = 'SAME' | 'DIFFERENT' | 'NOT PROVEN';

export type ReasonId =
  | 'not-pinned'
  | 'read-missing'
  | 'read-failed'
  | 'tried-to-change-jira'
  | 'reads-saved-settings'
  | 'old-call-gone'
  | 'wrong-question'
  | 'not-comparable'
  | 'data-moved'
  | 'our-count-failed'
  | 'our-count-disagrees'
  | 'need-not-tested'
  | 'control-not-caught'
  | 'same'
  | 'different-twice'
  | 'difference-not-repeated';

export type CautionId = 'asked-as-you-not-as-the-app' | 'count-is-approximate' | 'call-only';

/** Did the checker notice the item we hid on purpose? */
export type ControlState = 'caught' | 'not-caught' | 'not-run';

export interface Verdict {
  result: Result;
  reason: ReasonId;
  /** One plain sentence for the person. */
  say: string;
  cautions: CautionId[];
  scope: 'code' | 'call';
  control: ControlState;
  firstDifference?: FirstDifference;
}

// ---------------------------------------------------------------------------
// 4. The receipt
// ---------------------------------------------------------------------------

/** The public page that checks a receipt. The receipt goes after the `#`, so it is never sent to the page's server. */
export const CHECKER_URL = 'https://beforeitbreaks.vercel.app/r#';
export const MAX_RECEIPT_LENGTH = 800;

/** The named sample on the home page, from the first site's receipt square. */
export const SHOWCASE =
  'AQRiaWIxAE0Kc2FtcGxlIGFwcIgVp18gtER1Q7Lb94J4OB21DU1C_hD0wPQGv6JJVwYkghuMfmkGeT6Ja0jmSA4-ESjOI2fPKdifeTHH5WH6GZL2TU9SPvmK' +
  'dnap2-TvuXVtvdz_P7ina1IOGl-UTNwHk7vf28ddLDqWUHKt8orf6jybPSRjS-ZDryrkDSUknM-xArN2m6LfTMVHw118-zU02k2g67URI1lvzppsayIunuVa' +
  'd9hx3sYNxIiz3stad9hx3sYNxIiz3stad9hx3sYNxIiz3ssAEiEAEiEAEiGHhgl_fLR5HAF1A-WWwXEyAaJ8zLMsNj4uY5ZPDXDx8MOhZowapMWAGNWWVs6i' +
  '_kqyevklrz06IyeaRcf_b_jEYFVDjAKrgKnNq-A48K8ZdG1oM76nkzUN';

export interface PullRequest {
  url: string;
  headSha: string;
}

export interface Receipt {
  v: 1;
  pullRequest?: PullRequest;
  keyName: string;
  scope: 'code' | 'call';
  control: ControlState;
  result: Result;
  reason: ReasonId;
  cautions: CautionId[];
  /** The name the maker typed, at most 24 characters. */
  app: string;
  sourceSha256: string;
  patchSha256: string;
  inputsSha256: string;
  siteHash: string;
  accountHash: string;
  /** Answer hashes, first 12 bytes. */
  old: string;
  new: string;
  old2: string;
  /** The numbers on screen, if there are any. */
  shown: { old: number | null; new: number | null; counted: number | null };
  /** First 8 bytes of `executedSha256`. */
  executed: { old: string; new: string };
  madeAt: number;
  /** Null when Atlassian has given no date. */
  callEnds: string | null;
  /** Ed25519, 64 bytes. */
  signature: string;
}

export type CheckWord = 'SAME ANSWER' | 'DIFFERENT ANSWER' | 'NOT PROVEN' | 'CHANGED AFTER SIGNING' | 'NOT SIGNED BY US';

export interface Check {
  word: CheckWord;
  pullRequest?: PullRequest;
  madeAt?: number;
  agedDays?: number;
  shown?: Receipt['shown'];
  scope?: 'code' | 'call';
  cautions: CautionId[];
}

// ---------------------------------------------------------------------------
// 5. The catalogue of retiring calls
// ---------------------------------------------------------------------------

export interface Entry {
  id: string;
  product?: string;
  replacements?: { method: string; path: string }[];
  family?: Family;
  method: string;
  path: string;
  replacement?: { method: string; path: string };
  dates: { source: 'spec' | 'changelog' | 'header'; date: string; words: string; url: string; readAt: string }[];
  /** The date in the live answer or the spec. "After 1 November" in a notice is a lower bound, never a due date. */
  planFor: string | null;
  datesDisagree: boolean;
  lost: ('total' | 'startAt' | 'default-fields' | 'scope')[];
  countCall?: string;
  status: 'retiring' | 'overdue' | 'gone' | 'withdrawn' | 'unknown';
}

export interface Catalogue {
  builtAt: string;
  entries: Entry[];
}

// ---------------------------------------------------------------------------
// 6. What the page can ask the backend
// ---------------------------------------------------------------------------

export type ScanSource =
  | { kind: 'sample' }
  | { kind: 'pull-request'; url: string }
  | { kind: 'repo'; url: string; ref: string }
  | { kind: 'files'; files: SourceFile[] };

/** What one read gives the page. The answer itself never goes to the page. */
export interface StepResult {
  run: Omit<RunRecord, 'answerText'>;
  shown: number | null;
}

export type BestInput =
  | { args: unknown[]; label: string; items: number; pointsEstimate: number }
  | { none: 'empty-site' | 'one-page' | 'too-big' | 'too-slow'; largest?: number };

/**
 * How the backend ends every sentence about a space that takes no work item of ours. The page knows such a sentence
 * by this ending, and opens the list of spaces in place of a stop.
 */
export const OTHER_SPACE = 'Pick another space.';

/** The list stops after three pages of up to 100 names, including forks and archives. */
export const REPOSITORY_PAGES = 3;

type RepositoryLimit = { error: 'limited'; retryAt?: string };

/** A finder result has no saved scan id. The ordinary scan opens the exact commit on request. */
export type RepositoryResult =
  | { commit: string; count: number; moved?: number; untraced?: boolean; earliest: string | null; partial: boolean }
  | RepositoryLimit
  | { error: 'empty-repo' | 'network' | 'not-found' | 'too-big' | 'no-code' | 'timeout' };

export interface PageCalls {
  listRepositories(input: { owner: string; page: number }): Promise<
    { projects: string[]; skipped: number; more: boolean } | RepositoryLimit | { error: 'missing' | 'network' }
  >;
  scanRepository(input: { project: string }): Promise<RepositoryResult>;
  /** `skipped`: code files the page left out that may be the maker's own. Files only. */
  startScan(input: { source: ScanSource; skipped?: number }): Promise<{
    scanId: string;
    report: ScanReport;
    pullRequest?: PullRequest & { versions: Record<string, { holdsTotal: boolean; usesApproximate: boolean } | { refused: string }> };
  }>;
  getRepair(input: { scanId: string; callId: string; level: Level }): Promise<RepairOutcome>;
  bestInput(input: { scanId: string; callId: string }): Promise<BestInput>;
  startProof(input: {
    scanId: string;
    callId: string;
    args: unknown[];
    level: Level;
    /** The name that goes on the receipt, at most 24 characters. */
    app: string;
  }): Promise<{ proofId: string; pointsEstimate: number } | { refused: 'too-many-points' | 'too-slow'; pointsEstimate: number; limit: number }>;
  /**
   * `new` also gives the `control` reads that were saved with it. Asking for `control` later is a live demonstration: it
   * reads the repaired code once more, hides something again, and saves nothing. With `position`, the place of an item
   * counted from 1, it hides that one item, or plays the count one lower when the code never read that item.
   */
  runStep(input: { proofId: string; which: Which; position?: number }): Promise<StepResult & { controls?: StepResult[] }>;
  /** Stop asking for pages at `done`. Only `complete` means we counted the whole list. */
  walkStep(input: { proofId: string }): Promise<{ done: boolean; complete: boolean; items: number }>;
  finishProof(input: { proofId: string }): Promise<{
    verdict: Verdict;
    swap: Verdict;
    receipt?: string;
    /** How many calls have an address that only the run could show. It is here when the run did show them all. */
    watched?: number;
    /** An unsigned comparison with the IDs we counted. There is no earlier Jira answer. */
    moved?: { result: 'agrees' | 'differs'; app: number; repaired: number; counted: number } | { result: 'NOT PROVEN'; why: string };
  }>;
  makePractice(input: { projectId: string; batchId?: string }): Promise<{ batchId: string; made: number; ready: boolean }>;
  removePractice(input: {
    batchId: string;
  }): Promise<{ batchId: string; removed: number; left: { key: string; why: string }[] }>;
  /** Download the repair with its note and the files it changes. */
  getPatch(input: { scanId: string; callId: string; level: Level }): Promise<{
    name: string; diff: string; patchSha256: string; note: string; addsPermission: boolean; changed: SourceFile[];
  }>;
  /** Find up to 50 Jira spaces where I can create work. Use an empty search to start. */
  listSpaces(input: { search: string }): Promise<{ id: string; name: string; key: string }[]>;
  /** List my agent's calls still waiting for a decision. Times are in milliseconds since 1970. */
  pendingWork(input: Record<string, never>): Promise<{
    requestId: string; index: number; until: number; file: string; line: number;
    method: 'GET' | 'POST' | 'PUT' | 'DELETE'; path: string; reads: string[];
  }[]>;
  /** Preview one waiting call in the space I picked. */
  reviewWork(input: { requestId: string; index: number; projectId: string }): Promise<{
    proposalId: string; preview: string; until: number;
  }>;
  /** Preview a work item for a scan, with the check if I supplied one. */
  proposeWork(input: { scanId: string; callId: string; proofId?: string; projectId: string; level?: Level }): Promise<{
    proposalId: string; preview: string; until: number;
  }>;
  /** Create the item I saw. Give me its key and what Jira confirmed, or say why you stopped. */
  approveWork(input: { proposalId: string }): Promise<{ key: string; say: string } | { refused: string }>;
  /** Discard the proposal without writing to Jira. */
  rejectWork(input: { proposalId: string }): Promise<{ rejected: true }>;
  /** Read the item as me. Give me an openId only when a new check can close it. */
  openWork(input: { key: string }): Promise<{
    key: string; approvedAt: number; say: string; checked: boolean; openId?: string;
    originalProofId?: string; proofId?: string; commit?: string;
    proposedBy?: string; read?: string; approvedBy?: string; forAccount?: string;
  }>;
  /** Compare the shipped commit with the new check before offering to close. Without a proofId: my newest check of this repair. */
  checkShipped(input: { openId: string; proofId?: string; commit: string }): Promise<{
    closeId: string; until: number; preview: string;
  }>;
  /** Apply the close I approved and read the status back from Jira. */
  closeWork(input: { closeId: string }): Promise<{ key: string; say: string }>;
}
