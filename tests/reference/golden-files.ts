// Reads the golden files and checks, at run time, that each one has exactly the fields its type says.
// No package for this: a check is a function that returns nothing when the value is right and a sentence when it is not.
import { readdirSync, readFileSync } from 'node:fs';
import type {
  CallFacts,
  CallRole,
  CautionId,
  ControlState,
  EntryPoint,
  Family,
  Hid,
  Level,
  Need,
  Pins,
  ReasonId,
  RecipeId,
  RefusalId,
  Result,
  RunRecord,
  SourceFile,
  Walk,
  Which,
} from '@bib/contracts';

export type Part<T> = T extends unknown[] ? T : T extends object ? { [K in keyof T]?: Part<T[K]> } : T;

export interface GoldenShape {
  id: string;
  name: string;
  recipe: RecipeId;
  family: Family;
  files: SourceFile[];
  facts: Part<CallFacts>;
  entry: EntryPoint;
  needs: Need[];
  /** For each level, because the fallback counts pages where the cheap repair asks a count call. */
  mustCatch: { cheap: Hid['what'][]; fallback: Hid['what'][] | null };
  holdsTotal: boolean;
  /** The repairs in the order in which we offer them. */
  offer: Level[];
  swap: SourceFile[];
  cheap: SourceFile[];
  fallback: SourceFile[] | null;
  args: unknown[];
  mock: { dataset: 'backlog-4641' | 'sprint-231' | 'search-mixed' | 'workflows'; pageSize: number };
}

export interface GoldenRefusal {
  id: RefusalId;
  name: string;
  files: SourceFile[];
  want: { code: RefusalId; message: string };
}

export interface GoldenVerdict {
  id: string;
  name: string;
  pins: Pins;
  needs: Need[];
  runs: RunRecord[];
  walk: Walk | null;
  want: { result: Result; reason: ReasonId; control: ControlState; cautions: CautionId[] };
}

type Check = (value: unknown, at: string) => string[];

const text: Check = (value, at) => (typeof value === 'string' && value !== '' ? [] : [`${at} must be text`]);
const anyText: Check = (value, at) => (typeof value === 'string' ? [] : [`${at} must be text`]);
const flag: Check = (value, at) => (typeof value === 'boolean' ? [] : [`${at} must be true or false`]);
const count: Check = (value, at) => (Number.isSafeInteger(value) && Number(value) >= 0 ? [] : [`${at} must be a whole number`]);
const hash: Check = (value, at) => (typeof value === 'string' && /^[0-9a-f]{64}$/.test(value) ? [] : [`${at} must be a SHA-256`]);
const time: Check = (value, at) => (typeof value === 'string' && !Number.isNaN(Date.parse(value)) ? [] : [`${at} must be a time`]);
const anything: Check = () => [];
const maybe = (check: Check): Check & { optional: true } => Object.assign((value: unknown, at: string) => check(value, at), { optional: true as const });
const orNull = (check: Check): Check => (value, at) => (value === null ? [] : check(value, at));
const list = (check: Check): Check => (value, at) => (Array.isArray(value) ? value.flatMap((item, i) => check(item, `${at}[${i}]`)) : [`${at} must be a list`]);
/** `words` must hold every word of the type and no other, so the types and these checks cannot drift apart. */
const oneOf = <T extends string>(words: Record<T, true>): Check => (value, at) => (typeof value === 'string' && Object.hasOwn(words, value) ? [] : [`${at} has an unknown word: ${String(value)}`]);
/** `fields` must name every field of the type. A field that the type does not know is an error. */
const exactly = <T>(fields: { [K in keyof Required<T>]: Check }, allOptional = false): Check => (value, at) => {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return [`${at} must be an object`];
  const checks = Object.entries(fields) as [string, Check & { optional?: true }][];
  const unknown = Object.keys(value).filter((name) => !Object.hasOwn(fields, name));
  return [
    ...unknown.map((name) => `${at}.${name} is not in the type`),
    ...checks.flatMap(([name, check]) => {
      if (Object.hasOwn(value, name)) return check((value as Record<string, unknown>)[name], `${at}.${name}`);
      return allOptional || check.optional ? [] : [`${at}.${name} is missing`];
    }),
  ];
};
const partOf = <T>(fields: { [K in keyof Required<T>]: Check }): Check => exactly<T>(fields, true);

const need = oneOf<Need>({ 'not-empty': true, 'total-over-one-page': true, 'two-pages': true, 'walk-request-count': true, 'zero-and-some': true, 'fields-present': true, 'scope-seen': true });
const hides = oneOf<Hid['what']>({ item: true, count: true });
const family = oneOf<Family>({ 'board-issues': true, search: true, 'workflow-search': true, confluence: true });
const refusalId = oneOf<RefusalId>({ X1: true, X2: true, X3: true, X4: true, X5: true, X6: true, X7: true, X8: true, X9: true, X10: true, X11: true, X12: true });
const files = list(exactly<SourceFile>({ path: text, text }));
type Params = CallFacts['params'];

const facts = partOf<CallFacts>({
  alreadyMoved: flag,
  id: text,
  file: text,
  line: count,
  call: partOf<CallFacts['call']>({
    method: oneOf({ GET: true, POST: true }),
    family,
    path: text,
    entryId: text,
    which: oneOf<CallFacts['call']['which']>({ '1': true, '2': true, '3': true, '4': true, '5': true, '6': true, '7': true, '8': true, search: true, 'workflow-search': true, confluence: true }),
  }),
  caller: oneOf<CallFacts['caller']>({ requestConfluence: true, requestJira: true, 'bridge.requestJira': true, fetch: true, wrapper: true }),
  as: oneOf<CallFacts['as']>({ user: true, app: true, unknown: true }),
  route: oneOf<CallFacts['route']>({ 'route-tag': true, 'trusted-route': true, string: true, 'url-params': true, 'not-readable': true }),
  params: partOf<Params>({
    startAt: partOf<Params['startAt']>({ kind: oneOf<Params['startAt']['kind']>({ none: true, zero: true, fixed: true, 'moves-in-loop': true, 'from-caller': true }), value: count }),
    maxResults: partOf<Params['maxResults']>({ kind: oneOf<Params['maxResults']['kind']>({ none: true, fixed: true, 'from-caller': true }), value: count }),
    jql: partOf<Params['jql']>({ kind: oneOf<Params['jql']['kind']>({ none: true, fixed: true, built: true, 'from-caller': true }), bounded: oneOf({ yes: true, no: true, unknown: true }) }),
    fields: partOf<Params['fields']>({ kind: oneOf<Params['fields']['kind']>({ none: true, fixed: true, built: true }), names: list(text) }),
    expand: list(text),
    validateQuery: text,
    properties: list(text),
  }),
  reads: partOf<CallFacts['reads']>({
    total: oneOf<CallFacts['reads']['total']>({ no: true, number: true, 'loop-end-only': true, 'zero-check-only': true, 'guarded-fallback': true }),
    startAt: flag,
    maxResults: flag,
    isLast: flag,
    issues: oneOf<CallFacts['reads']['issues']>({ no: true, items: true, length: true }),
    fieldPaths: list(text),
    bodyEscapes: oneOf<CallFacts['reads']['bodyEscapes']>({ no: true, returned: true, spread: true, stringified: true, 'sent-to-page': true }),
  }),
  loop: partOf<CallFacts['loop']>({
    kind: oneOf<CallFacts['loop']['kind']>({ none: true, while: true, do: true, for: true, recursion: true, parallel: true }),
    stops: list(oneOf<CallFacts['loop']['stops'][number]>({ total: true, 'short-page': true, 'empty-page': true, isLast: true, cap: true })),
    cap: count,
  }),
  fallbackValue: text,
  scopes: list(text),
  refusalFacts: partOf<CallFacts['refusalFacts']>({ writesThenSearches: flag, alsoDataCenter: flag, connectSignIn: flag }),
  unread: list(text),
});

export const shape = exactly<GoldenShape>({
  id: text,
  name: text,
  recipe: oneOf<RecipeId>({ A1: true, A2: true, A3: true, A4: true, A5: true, A6: true, A7: true, A8: true, A9: true, A10: true, A11: true, W1: true, C1: true }),
  family,
  files,
  facts,
  entry: exactly<EntryPoint>({
    file: text,
    fn: text,
    exported: flag,
    nonModule: maybe(flag),
    enclosingFn: maybe(text),
    factory: maybe(list(oneOf<NonNullable<EntryPoint['factory']>[number]>({ input: true, kind: true, startAt: true }))),
    factoryVersion: maybe(count),
    params: list(
      exactly<EntryPoint['params'][number]>({
        name: text,
        field: maybe(text),
        kind: oneOf<EntryPoint['params'][number]['kind']>({ board: true, sprint: true, epic: true, jql: true, text: true, number: true, unknown: true }),
      }),
    ),
  }),
  needs: list(need),
  mustCatch: exactly<GoldenShape['mustCatch']>({ cheap: list(hides), fallback: orNull(list(hides)) }),
  holdsTotal: flag,
  offer: list(oneOf<Level>({ cheap: true, fallback: true })),
  swap: files,
  cheap: files,
  fallback: orNull(files),
  args: list(anything),
  mock: exactly<GoldenShape['mock']>({
    dataset: oneOf<GoldenShape['mock']['dataset']>({ 'backlog-4641': true, 'sprint-231': true, 'search-mixed': true, workflows: true }),
    pageSize: count,
  }),
});

export const refusal = exactly<GoldenRefusal>({ id: refusalId, name: text, files, want: exactly<GoldenRefusal['want']>({ code: refusalId, message: text }) });

const role = oneOf<CallRole>({ 'old-call': true, 'new-call': true, 'count-call': true, other: true });
const which = oneOf<Which>({ old: true, swap: true, new: true, old2: true, old3: true, swap2: true, new2: true, control: true });

export const run = exactly<RunRecord>({
  which,
  attemptId: text,
  executedSha256: hash,
  patchSha256: maybe(hash),
  argsSha256: hash,
  now: count,
  seed: count,
  state: oneOf<RunRecord['state']>({ ok: true, error: true, cut: true }),
  answerText: maybe(text),
  answerSha256: maybe(text), // two rows hold a broken one on purpose
  notComparable: maybe(text),
  error: maybe(text),
  cutWhy: maybe(oneOf<NonNullable<RunRecord['cutWhy']>>({ time: true, calls: true, rate: true, points: true, memory: true, size: true })),
  who: hash,
  usedOld: flag,
  usedNew: flag,
  usedCount: flag,
  failures: list(exactly<RunRecord['failures'][number]>({ role, path: text, status: count, kind: oneOf({ status: true, 'bad-body': true }) })),
  wantedWrites: list(exactly<RunRecord['wantedWrites'][number]>({ method: text, path: text, bodySha256: hash })),
  refusals: list(
    exactly<RunRecord['refusals'][number]>({
      method: text,
      path: text,
      reason: oneOf<RunRecord['refusals'][number]['reason']>({ write: true, 'other-site': true, 'bad-path': true, limit: true, storage: true, 'missing-part': true }),
      detail: text,
      bodySha256: maybe(hash),
    }),
  ),
  targetsSha256: list(hash),
  jiraTotal: maybe(count),
  hid: maybe(exactly<Hid>({ what: hides, inCall: anyText, role, position: count, tried: count, itemSha256: hash })),
  readStorage: flag,
  codeAskedAs: oneOf<RunRecord['codeAskedAs']>({ user: true, app: true, both: true }),
  covers: list(need),
  requests: count,
  items: count,
  pointsEstimate: count,
  ms: count,
  startedAt: time,
});

export const REASONS: Record<ReasonId, true> = {
  'not-pinned': true,
  'read-missing': true,
  'read-failed': true,
  'tried-to-change-jira': true,
  'reads-saved-settings': true,
  'old-call-gone': true,
  'wrong-question': true,
  'not-comparable': true,
  'data-moved': true,
  'our-count-failed': true,
  'our-count-disagrees': true,
  'need-not-tested': true,
  'control-not-caught': true,
  same: true,
  'different-twice': true,
  'difference-not-repeated': true,
};

const pinsFields: { [K in keyof Required<Pins>]: Check } = {
  attemptId: text,
  who: hash,
  argsSha256: hash,
  now: count,
  seed: count,
  unread: count,
  scope: oneOf<Pins['scope']>({ code: true, call: true }),
  oldExecutedSha256: hash,
  swapExecutedSha256: hash,
  newExecutedSha256: hash,
  sourceSha256: hash,
  patchSha256: anyText, // one row leaves it empty on purpose
  targetSha256: hash,
  holdsTotal: flag,
  mustCatch: list(hides),
};

export const verdictRow = exactly<GoldenVerdict>({
  id: text,
  name: text,
  pins: exactly<Pins>(pinsFields),
  needs: list(need),
  runs: list(run),
  walk: orNull(
    exactly<Walk>({
      attemptId: text,
      who: hash,
      targetSha256: hash,
      failures: count,
      items: count,
      uniqueIds: count,
      idsSha256: hash,
      pages: count,
      ended: oneOf<Walk['ended']>({ isLast: true, 'empty-page': true, 'no-token': true, cut: true }),
      startedAt: time,
    }),
  ),
  want: exactly<GoldenVerdict['want']>({
    result: oneOf<Result>({ SAME: true, DIFFERENT: true, 'NOT PROVEN': true }),
    reason: oneOf<ReasonId>(REASONS),
    control: oneOf<ControlState>({ caught: true, 'not-caught': true, 'not-run': true }),
    cautions: list(oneOf<CautionId>({ 'asked-as-you-not-as-the-app': true, 'count-is-approximate': true, 'call-only': true })),
  }),
});

const GOLDEN = new URL('../golden/', import.meta.url);
const read = (name: string): unknown => JSON.parse(readFileSync(new URL(name, GOLDEN), 'utf8'));
const byNumber = (a: string, b: string) => Number(/\d+/.exec(a)) - Number(/\d+/.exec(b));
const folder = (name: string) => readdirSync(new URL(name, GOLDEN)).sort(byNumber);

/** The files as they are on disk. Check them before you trust their type. */
export const shapeFiles = folder('shapes/');
export const refusalFiles = folder('refusals/');
export const shapes = shapeFiles.map((name) => read(`shapes/${name}`) as GoldenShape);
export const refusals = refusalFiles.map((name) => read(`refusals/${name}`) as GoldenRefusal);
export const verdicts = read('verdicts.json') as GoldenVerdict[];
