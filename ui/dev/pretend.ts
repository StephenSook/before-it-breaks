// Development and tests only. A pretend backend that plays run records from the golden files.
// It is never part of the built page: `test/bundle.test.ts` builds the page and looks for it.
import { CHECKER_URL, type BestInput, type CallFacts, type OtherUse, type PageCalls, type RefusalId, type RepairOutcome, type ScanReport, type StepResult, type Which } from '@bib/contracts';
import type { Backend, More, Plant, SavedFilters, Space, Watch } from '../src/calls.ts';
import type { Block, Inline, Paragraph, WorkForm } from '../src/form.ts';
import type { Golden, PlayRow, PlayShape } from './golden.ts';

type Sent = NonNullable<More['runStep']['sent']>;

/** Makes one call go wrong. `skip` lets that many calls through first. `times` is how often it goes wrong. */
/** `says` is the plain sentence that the backend sends with the failure, for example when a limit is reached. Without it the failure is a bare code. */
export type Fault = { on: keyof PageCalls; which?: Which | undefined; kind: 'allow' | 'throw' | 'hang' | 'slow'; times?: number; skip?: number; says?: string };

export interface Case {
  /** In plain words, what this case shows. */
  shows: string;
  /** Picks the golden row whose reads are played. The first row that fits is used. */
  row?: (row: PlayRow) => boolean;
  /** The golden shapes that the scan finds. The first one is the call that gets repaired. */
  shapes?: string[];
  /** Unread locations reported by the call being repaired. */
  callUnread?: string[];
  scan?: Partial<Pick<ScanReport, 'filesFound' | 'filesRead' | 'skipped' | 'unreadable' | 'otherAtlassianCalls'>> & { uses?: OtherUse[]; rename?: string; /** Catalogue ids of calls that stop and have no repair. */ reportOnly?: string[]; /** More such calls, each group with the reason the engine gives for it. */ reasons?: { message: string; planFor: string | null; count: number; entryId?: string }[] };
  refuse?: RefusalId;
  input?: { none: 'empty-site' | 'one-page' | 'too-big' };
  tooManyPoints?: boolean;
  fault?: Fault;
  workRefused?: boolean;
  /** Plays the row as if the board held this many items. Every total moves by the same amount. */
  board?: number;
  label?: string;
  /** What the daily read of Atlassian's pages holds. Without it the backend can't give one, as a real one could not. */
  watch?: Watch;
  /** The person's saved filters, as our backend read them. Without it the backend has no calls about filters. */
  filters?: SavedFilters;
  /** Jira asks for the person's yes before the filters can be read. */
  filtersAllow?: boolean;
  /**
   * What a count gives now: the moment, and the number for each filter by its id. After `stopsAfter` counts the
   * backend answers with `says`, the way it does when the hour's points are used up.
   */
  countNow?: { at: string; counts: Record<string, number>; stopsAfter?: number; says?: string };
  /** A backend from before the form: a proposal comes with its plain text only. */
  plainPreview?: boolean;
  /** Words that somebody else wrote and that end up in a work item: a file name, and the name an agent gives itself. */
  hostile?: string;
  /** What Jira confirmed about the new work item, when it is not the plain success. */
  workSays?: string;
  /** Calls that the person's agent proposed and that wait for a decision. */
  pending?: Awaited<ReturnType<PageCalls['pendingWork']>>;
  /** A result of the same question that was signed on an earlier day. It comes back with a check that proves nothing. */
  before?: { result: 'SAME' | 'DIFFERENT'; madeAt: number };
  /** The spaces that can take practice items, for a page that was opened outside a space. */
  spaces?: Space[];
  /** Why none of these spaces can take practice items. */
  noSpaceReason?: string;
  /** The sentence the backend sends when the practice items are made and not all counted in time. */
  practiceStops?: string;
  /** Jira does not count the practice items at once: the 60 are made and the ways to count them lag behind. */
  lags?: boolean;
  /**
   * What the backend says about a pull request. `ready`: it can open one. `asking`: its answer does not come.
   * `open`: this check has one already. `other-open`: this patch has one that another person opened. `mine-open`: this
   * patch has one that the same person opened from an earlier check. `refused`: it can't.
   * Without it the backend has no pull request calls at all.
   */
  pull?: 'ready' | 'asking' | 'open' | 'other-open' | 'mine-open' | 'refused';
  /** The spaces that can take a work item, in Jira's own order by name. Each may be a service desk. */
  workSpaces?: { id: string; name: string; key: string; desk?: boolean }[];
  /** The key of the space that the checked board lies in. `null` is a board whose space takes no work item from this person. */
  home?: string | null;
  /** The keys of the spaces whose own form asks for fields that we do not fill. Jira takes no work item of ours there. */
  misfits?: string[];
  /** The day that Jira sends with the old answer. `false` sends none, the way a site with no such header does. */
  sunset?: string | false;
}

const plain = (row: PlayRow): boolean => row.reads.every(({ run }) => run.codeAskedAs === 'user') && row.verdict.scope === 'code';

/** The film's row: every read agrees, as the person, with the approximate count named and nothing else to warn about. */
export const film = (row: PlayRow): boolean => row.verdict.result === 'SAME' && plain(row) && row.verdict.cautions.join() === 'count-is-approximate' && row.walk !== null;

/** Reads of the address-only version. Most rows judge only the repair, so these come from the row that judges the swap. */
function swapReads(golden: Golden, row: PlayRow): Partial<Record<Which, StepResult>> {
  const own = (which: Which): StepResult | undefined => row.reads.find(({ run }) => run.which === which && run.state === 'ok');
  const mine = { swap: own('swap'), swap2: own('swap2') };
  if (mine.swap && mine.swap2) return { swap: mine.swap, swap2: mine.swap2 };
  const judged = golden.rows.find((other) => other.verdict.reason === 'different-twice' && other.reads.some(({ run, shown }) => run.which === 'new' && shown === null && run.items > 0));
  if (!judged) return {};
  const as = (from: Which, which: Which): StepResult | undefined => {
    const read = judged.reads.find(({ run }) => run.which === from);
    return read && { ...read, run: { ...read.run, which } };
  };
  const swap = as('new', 'swap');
  const swap2 = as('new2', 'swap2');
  return { ...(swap ? { swap } : {}), ...(swap2 ? { swap2 } : {}) };
}

/** One read with every total moved down by `by`. A page never holds more rows than the board has items. */
function moved(read: StepResult, by: number): StepResult {
  const total = read.run.jiraTotal === undefined ? undefined : read.run.jiraTotal - by;
  const shown = read.shown === null ? null : read.shown - by;
  const most = total ?? shown ?? read.run.items;
  return { ...read, shown, run: { ...read.run, items: Math.min(read.run.items, most), ...(total === undefined ? {} : { jiraTotal: total }) } };
}

/** The spaces of the pretend site: the one our sample board lies in, and one with other people's letters. */
const SPACES = [{ id: '10001', name: 'Demo', key: 'DEMO' }, { id: '10002', name: 'Za\u017c\u00f3\u0142\u0107 \u958b\u767a', key: 'ZK' }];

/** The record of a pull request, the way our backend gives it once one is open. */
const PULLED = { number: 12, url: 'https://github.com/example/backlog-brief/pull/12', branch: 'bib/821b8c7e6906-7960', commit: '9d2e4f6a8b0c1d3e5f7a9b1c3d5e7f9a1b3c5d7e', patchSha256: '821b8c7e6906'.padEnd(64, '0'), at: Date.parse('2026-12-14T15:02:00Z') };

/** The parts of a work item's document, the way our backend builds them. */
const line = (...parts: (string | Inline)[]): Paragraph => ({ type: 'paragraph', content: parts.map((part) => (typeof part === 'string' ? { type: 'text', text: part } : part)) });
const steps = (...all: Paragraph[]): Block => ({ type: 'orderedList', content: all.map((step) => ({ type: 'listItem', content: [step] })) });
const fold = (title: string, ...content: Paragraph[]): Block => ({ type: 'expand', attrs: { title }, content });
const DO_THIS: Block = { type: 'heading', attrs: { level: 3 }, content: [{ type: 'text', text: 'Do this' }] };
const answers = (row: string[]): Block => ({
  type: 'table',
  attrs: { isNumberColumnEnabled: false, layout: 'default' },
  content: [['App today', 'New address without a repair', 'Repaired', 'Counted one by one'], row].map((values, n) => ({
    type: 'tableRow',
    content: values.map((value) => ({ type: n === 0 ? ('tableHeader' as const) : ('tableCell' as const), content: [line(value)] })),
  })),
});
/** A receipt link of the length that our backend sends as a card. */
const RECEIPT = `${CHECKER_URL}${'pretend-receipt-'.padEnd(400, 'a1B2c3D4')}`;

/** The three headers that a live Jira sends with a call that will stop. */
const SHUTDOWN = [{ name: 'deprecation' }, { name: 'sunset' }, { name: 'link' }] as const;

/** The most ids that Jira gives in one page of our own count. */
const WALK_PAGE = 5_000;

const wait = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms));
const never = (): Promise<never> => new Promise(() => {});
const allow = (): Error => Object.assign(new Error('Authentication required'), { code: 'NEEDS_AUTHENTICATION_ERR' });

/** A backend for the page, made of recorded reads. `speed` is how long each call takes, in ms. */
export function pretend(golden: Golden, play: Case, speed = 0): Backend {
  const base = golden.rows.find(play.row ?? film);
  if (!base) throw new Error(`No golden row fits this case: ${play.shows}`);
  const shapes = (play.shapes ?? ['S02']).map((id) => {
    const shape = golden.shapes.find((one) => one.id === id);
    if (!shape) throw new Error(`No golden shape ${id}`);
    return shape;
  });
  const refusal = golden.refusals.find(({ code }) => code === play.refuse);
  /** Everything one check plays: the row with its reads, its tests and our own count. */
  let practiceMade = 0;
  const load = (row: PlayRow) => {
    const reads: Partial<Record<Which, StepResult>> = { ...swapReads(golden, row) };
    for (const read of row.reads) if (read.run.which !== 'control') reads[read.run.which] ??= read;
    // A row that ends before the second new read has none. Asked again, the same read comes back.
    if (reads.new && !reads.new2) reads.new2 = { ...reads.new, run: { ...reads.new.run, which: 'new2' } };
    let controls = row.reads.filter(({ run }) => run.which === 'control');
    let walk = row.walk;
    const total = practiceMade === 60 ? 60 : play.board;
    if (total !== undefined) {
      const by = (reads.old?.shown ?? total) - total;
      for (const which of Object.keys(reads) as Which[]) reads[which] = moved(reads[which] as StepResult, by);
      controls = controls.map((read) => moved(read, by));
      walk = walk && { ...walk, items: walk.items - by, uniqueIds: walk.uniqueIds - by };
    }
    return { row, reads, controls, walk };
  };
  let { row, reads, controls, walk } = load(base);
  /** A fault that the person put into the repair of the sample. The backend plays a row that such a repair gives. */
  let planted: Plant | undefined;
  /** True while the day after the date is played. No read of it is a question to Jira, and each says so. */
  let played = false;
  const broken: Record<Plant, (row: PlayRow) => boolean> = {
    'lost-row': (one) => /\[0\]/.test(one.verdict.firstDifference?.path ?? '') && one.reads.some(({ run, shown }) => run.which === 'new' && shown !== null),
    'page-length': (one) => one.verdict.firstDifference?.path === 'total' && /^\d+$/.test(one.verdict.firstDifference.new),
    'other-board': (one) => one.verdict.reason === 'wrong-question',
    'parent-null': () => false, // No golden row has the no-epic question.
  };
  let walked = 0;
  let counted = 0;
  let pulled = false;
  let faults = play.fault?.times ?? (play.fault?.kind === 'allow' ? 1 : Infinity);
  let skip = play.fault?.skip ?? 0;

  const answer = async <T>(on: keyof Backend, which: Which | undefined, value: () => T): Promise<T> => {
    const fault = play.fault;
    if (fault && fault.on === on && (fault.which === undefined || fault.which === which) && (skip -= 1) < 0 && faults > 0) {
      faults -= 1;
      if (fault.kind === 'hang') return never();
      if (fault.kind === 'slow') await wait(20_000);
      if (fault.kind === 'allow') throw allow();
      // A real Jira puts Forge's own words before every sentence that our backend sends.
      if (fault.kind === 'throw') throw new Error(fault.says === undefined ? 'PRETEND_FAULT' : `There was an error invoking the function - ${fault.says}`);
    }
    if (speed > 0) await wait(speed);
    return value();
  };

  const callsOf = (): CallFacts[] => {
    const rename = play.scan?.rename;
    const facts = shapes.map((shape: PlayShape) => (rename === undefined ? shape.facts : { ...shape.facts, file: rename }));
    const first = facts[0];
    // A refused call is found by the scan like any other. Its file is the refusal's own.
    if (refusal && first) return [{ ...first, file: refusal.files[0]?.path ?? first.file }];
    if (first && play.callUnread) facts[0] = { ...first, unread: play.callUnread };
    return facts;
  };

  /** The preview the way the backend writes it: the warning first when a check is attached, then the space, the title and the text. */
  const proposal = (checked: boolean, projectId: string) => {
    const space = (play.workSpaces ?? SPACES).find(({ id }) => id === projectId) ?? { id: projectId, key: 'DEMO', name: 'Demo' };
    const destination = `Space ${space.name} (${space.key}). Task. Assigned to you. Due 2027-01-23 UTC.`;
    const call = callsOf()[0];
    const address = `${call?.call.method ?? 'GET'} ${call?.call.path ?? '/rest/agile/1.0/board/{boardId}/backlog'}`;
    const lines = [
      ...(checked ? ['You just counted this space. Its count may change.'] : []),
      destination,
      `Replace ${address}`,
      `${call?.file ?? 'src/backlog.ts'}:${call?.line ?? 21}`,
      address,
      'Plan for 2027-01-30 UTC.',
      checked ? 'SAME ANSWER on 14 Dec 2026 UTC for snapshot 0a1b2c3d4e5f.' : 'NOT PROVEN. No finished check attached.',
      'Ship this to each version your customers still use.',
    ];
    const shown = (read: StepResult | undefined): string => (read === undefined ? 'not checked' : read.shown === null ? 'no total' : read.shown.toLocaleString('en-US'));
    const file = play.hostile ?? call?.file ?? 'src/backlog.ts';
    const form: WorkForm = {
      warning: checked ? 'You just counted this space. Its count may change.' : null,
      destination, space,
      title: `Replace a Jira call that stops on 30 Jan 2027 (${file}:${call?.line ?? 21})`,
      description: {
        type: 'doc',
        version: 1,
        content: [
          line('Atlassian stops ', { type: 'text', text: address, marks: [{ type: 'code' }] }, ` on 30 January 2027. ${checked ? 'The repaired code gives the same answer on this Jira.' : 'Nothing was checked.'}`),
          ...(checked ? [answers([shown(reads.old), shown(reads.swap), shown(reads.new), walk ? walk.uniqueIds.toLocaleString('en-US') : 'not counted']), line('Receipt ', { type: 'inlineCard', attrs: { url: RECEIPT } })] : []),
          DO_THIS,
          checked
            ? steps(line('Download the patch from Before It Breaks and apply it.'), line('Ship it to every version your customers still use.'), line('Run a new check, then close this item from the panel.'))
            : steps(line('Review the call in your code.'), line('Run a check on this Jira before you ship a repair.'), line('After you ship the repair, close this item from the panel.')),
          fold('Where the date comes from', line({ type: 'text', text: 'Atlassian changelog', marks: [{ type: 'link', attrs: { href: 'https://developer.atlassian.com/changelog/#CHANGE-3193' } }] }, ' (read 13 Dec 2026). ', 'No wording available.')),
          fold(
            'What we did not check',
            line(checked ? 'SAME ANSWER on 14 Dec 2026 UTC for snapshot 0a1b2c3d4e5f.' : 'NOT PROVEN. No finished check for snapshot 0a1b2c3d4e5f.'),
            ...(checked ? [line('The Jira count is approximate.')] : []),
            line('We did not run a type check.'),
            ...(checked ? [line('We asked Jira as you. We did not ask as the app.')] : []),
          ),
        ],
      },
    };
    return { proposalId: 'proposal-1', until: 900_000, preview: lines.join('\n'), ...(play.plainPreview ? {} : { form }) };
  };
  /** What our backend does with a space that needs other fields: no preview, and one sentence, with Forge's own words before it. */
  const fits = (projectId: string): void => {
    const space = (play.workSpaces ?? SPACES).find(({ id }) => id === projectId);
    if (space && play.misfits?.includes(space.key)) throw new Error('There was an error invoking the function - This space needs different fields. Pick another space.');
  };
  const fromAgent = () => ({
    proposalId: 'proposal-2',
    until: 900_000,
    preview: [
      'Space Demo (DEMO). Task. Assigned to you. No due date.',
      'Replace GET /rest/api/3/search',
      'src/search.ts:40',
      'GET /rest/api/3/search',
      'Proposed through Before It Breaks MCP (client name unknown) for the assignee.',
      'Reported reads: total, issues.',
      'NOT PROVEN. Only call facts supplied. No patch or receipt. Close this item in Jira.',
    ].join('\n'),
    ...(play.plainPreview
      ? {}
      : {
          form: {
            warning: null,
            destination: 'Space Demo (DEMO). Task. Assigned to you. No due date.',
            title: 'Replace a Jira call that Atlassian is retiring (src/search.ts:40)',
            description: {
              type: 'doc',
              version: 1,
              content: [
                line('Atlassian is retiring ', { type: 'text', text: 'GET /rest/api/3/search', marks: [{ type: 'code' }] }, '. Nothing was checked.'),
                DO_THIS,
                steps(line('Find the reported call in your code.'), line('Run a check on this Jira before you ship a repair.'), line('After you ship the repair, close this item in Jira.')),
                fold('Where the date comes from', line('No source text available.')),
                fold(
                  'What we did not check',
                  line(`Proposed through ${play.hostile ?? 'Before It Breaks MCP (client name unknown)'} for the assignee.`),
                  line('Reported reads: total, issues.'),
                  line('NOT PROVEN. Only call facts supplied. No patch or receipt.'),
                  line('See the Before It Breaks panel for the person and time of approval.'),
                ),
              ],
            },
          } satisfies WorkForm,
        }),
  });

  const report = (): ScanReport => {
    const calls = callsOf();
    const filesRead = play.scan?.filesRead ?? (refusal ? refusal.files.length : new Set(shapes.flatMap((shape) => shape.files.map(({ path }) => path))).size);
    const skipped = play.scan?.skipped ?? [];
    const reportOnly: ScanReport['reportOnly'] = [
      ...(play.scan?.reportOnly ?? []).map((entryId, i) => {
        const [method = '', path = ''] = entryId.split(' ');
        return { id: `named-${i}`, file: 'src/rules.ts', line: 12 + i, method, path, entryId };
      }),
      // Calls the engine can only name, with its own reason. Each group lies in a file of its own.
      ...(play.scan?.reasons ?? []).flatMap(({ message, planFor, count, entryId = 'GET /rest/api/3/workflow' }, group) =>
        Array.from({ length: count }, (_, i) => {
          const [method = '', path = ''] = entryId.split(' ');
          return { id: `reason-${group}-${i}`, file: `src/client-${group + 1}.ts`, line: 8 + i * 7, method, path, entryId, reason: { message, planFor } };
        }),
      ),
    ];
    return {
      filesFound: play.scan?.filesFound ?? filesRead + skipped.length,
      filesRead,
      skipped,
      calls,
      reportOnly,
      unreadable: play.scan?.unreadable ?? [],
      entries: Object.fromEntries(calls.map((call, i) => [call.id, shapes[i]?.entry ?? { file: call.file, fn: 'unknown', exported: true, params: [] }])),
      otherAtlassianCalls: play.scan?.otherAtlassianCalls ?? 2,
      otherUses: play.scan?.uses ?? [],
    };
  };

  const old = reads.old;
  const points = row.pointsEstimate;
  const input: BestInput = play.input ?? {
    args: shapes[0]?.args ?? [],
    label: play.label ?? 'Demo board backlog, Atlassian sample data',
    items: old?.run.jiraTotal ?? old?.run.items ?? 0,
    pointsEstimate: points,
  };

  return {
    listRepositories: ({ owner }) => answer('listRepositories', undefined, () => ({
      projects: ['small', 'backlog-brief', 'large'].map(name => owner + '/' + name), skipped: 2, more: false,
    })),
    scanRepository: ({ project }) => answer('scanRepository', undefined, () => {
      if (project.endsWith('/large')) return { error: 'too-big' as const };
      const count = project.endsWith('/small') ? 0 : 1;
      return { count, commit: PULLED.commit, earliest: count ? '2027-01-30' : null, partial: false };
    }),
    startScan: ({ source }) =>
      answer('startScan', undefined, () => {
        if (source.kind === 'repo' && /missing|404/.test(source.url)) throw new Error('404');
        if (source.kind === 'repo' && /busy/.test(source.url)) throw new Error('GitHub is busy, so try again later or upload the folder.');
        const scan = { scanId: 'scan-1', report: report() };
        if (source.kind !== 'pull-request') return scan;
        if (!source.url.includes('/pull/')) throw new Error('Paste the link to a public GitHub pull request.');
        const versions = Object.fromEntries(scan.report.calls.map(({ id }) => [id, { holdsTotal: true, usesApproximate: true }]));
        return { ...scan, pullRequest: { url: source.url, headSha: PULLED.commit, versions } };
      }),
    getRepair: ({ level }) =>
      answer('getRepair', undefined, (): RepairOutcome => {
        if (refusal) return { kind: 'refused', code: refusal.code, message: refusal.message };
        const shape = shapes[0];
        if (!shape) throw new Error('This case has no call to repair.');
        return level === 'fallback' && shape.fallback ? shape.fallback : shape.cheap;
      }),
    bestInput: () => answer('bestInput', undefined, () => (practiceMade >= 60 && play.input ? { args: [], label: 'Practice items', items: 60, pointsEstimate: 70 } : input)),
    startProof: (asked) =>
      answer('startProof', undefined, () => {
        walked = 0;
        planted = (asked as { planted?: Plant }).planted;
        played = (asked as { play410?: boolean }).play410 === true;
        const gone = (one: PlayRow): boolean => one.verdict.reason === 'old-call-gone' && ['old', 'new', 'old2', 'old3'].every((which) => one.reads.some(({ run }) => run.which === which));
        const found = played ? golden.rows.find(gone) : planted === undefined ? base : golden.rows.find(broken[planted]);
        if (!found) throw new Error(`No golden row shows the fault ${planted}.`);
        ({ row, reads, controls, walk } = load(found));
        if (play.tooManyPoints) return { refused: 'too-many-points' as const, pointsEstimate: 12_400, limit: 10_000 };
        return { proofId: crypto.randomUUID(), pointsEstimate: played ? 0 : points, ...(played ? { origin: 'simulated' as const } : {}) };
      }),
    runStep: ({ which, position }) =>
      answer('runStep', which, () => {
        const read = which === 'control' ? reads.new : reads[which];
        if (!read) throw new Error(`The golden row ${row.id} has no ${which} read.`);
        const sunset = play.sunset ?? '2027-01-30';
        const mark = { ...(planted === undefined ? {} : { planted }), ...(played ? { origin: 'simulated' as const } : {}) };
        if (which === 'control') {
          // As our backend does it: an item that the repaired code read is hidden and named by its key. For one that it
          // never read the count is played one lower. A place that holds no item gives no test at all.
          const item = controls.find(({ run }) => run.hid?.what === 'item');
          if (position === undefined) {
            const at = item?.run.hid?.position;
            return { ...read, ...mark, controls, ...(at ? { picked: { position: at, key: `DEMO-${at}` } } : {}) };
          }
          const count = controls.find(({ run }) => run.hid?.what === 'count');
          if (item?.run.hid && position <= read.run.items) return { ...read, ...mark, controls: [{ ...item, run: { ...item.run, hid: { ...item.run.hid, position } } }], picked: { position, key: `DEMO-${position}` } };
          return { ...read, ...mark, controls: count && position <= (read.shown ?? 0) ? [count] : [], picked: { position } };
        }
        // What a live Jira sent for the call of this read, as our backend gives it. A played check has none. The hash is
        // the one of the receipt, which is not the plain hash of the read, so here it is that one turned round.
        const told = (headers: Sent['headers'], fields: string[], ms: number): { sent?: Sent } =>
          played ? {} : { sent: { requests: [{ status: read.run.failures[0]?.status ?? 200, ms }], fields, others: 0, rows: Math.min(read.run.items, 50), headers, hash: read.run.answerSha256 === undefined ? null : [...read.run.answerSha256.slice(0, 12)].reverse().join('') } };
        if (which === 'old') {
          const headers = sunset === false ? [] : [{ ...SHUTDOWN[0], value: '@1777593600' }, { ...SHUTDOWN[1], value: sunset === '2027-01-30' ? 'Sat, 30 Jan 2027 00:00:00 GMT' : null }, { ...SHUTDOWN[2], value: '<https://developer.atlassian.com/changelog/#CHANGE-3193>; rel="deprecation"; type="text/html"' }];
          return { ...read, ...mark, ...(sunset === false ? {} : { sunset }), ...told(headers, ['expand', 'startAt', 'maxResults', 'total', 'issues'], 412) };
        }
        return which === 'new' ? { ...read, ...mark, controls, ...told([], ['expand', 'issues', 'isLast', 'nextPageToken'], 388) } : { ...read, ...mark };
      }),
    walkStep: () =>
      answer('walkStep', undefined, () => {
        if (!walk) throw new Error(`The golden row ${row.id} has no count of our own.`);
        // As our backend does it: one page of up to 5,000 ids in each step. So most boards are counted in one answer.
        walked += 1;
        if (walked * WALK_PAGE < walk.items) return { done: false, complete: false, items: walked * WALK_PAGE };
        const complete = walk.pages > 0 && walk.failures === 0 && walk.items === walk.uniqueIds && (walk.ended === 'isLast' || walk.ended === 'empty-page');
        return { done: true, complete, items: walk.uniqueIds };
      }),
    finishProof: () =>
      answer('finishProof', undefined, () => {
        const judged = golden.rows.find((other) => other.verdict.reason === 'different-twice' && other.reads.some(({ run, shown }) => run.which === 'new' && shown === null));
        // A repair that was broken on purpose is never signed, and every sentence about it says so first.
        if (planted !== undefined) return { verdict: { ...row.verdict, say: `We broke this repair on purpose. ${row.verdict.say}` }, swap: judged?.verdict ?? row.verdict, planted };
        const signed = row.verdict.result === 'NOT PROVEN' || played ? {} : { receipt: `pretend-receipt-${row.id}` };
        const earlier = row.verdict.result === 'NOT PROVEN' && play.before ? { before: { receipt: 'pretend-receipt-before', ...play.before } } : {};
        return { verdict: row.verdict, swap: judged?.verdict ?? row.verdict, ...signed, ...earlier };
      }),
    makePractice: ({ batchId }) =>
      answer('makePractice', undefined, () => {
        practiceMade = Math.min(60, practiceMade + 30);
        // The list held 12 items before. The old call and the new one see the new items first, the count comes late.
        const now = 12 + practiceMade;
        const seen = { old: now, new: now, count: play.lags ? now - 9 : now, walk: practiceMade === 60 && !play.lags ? now : null };
        const stop = practiceMade === 60 && play.practiceStops !== undefined ? { stop: play.practiceStops } : {};
        return { batchId: batchId ?? 'batch-1', made: practiceMade, ready: practiceMade === 60 && !play.lags, before: 12, seen, ...stop };
      }),
    removePractice: ({ batchId }) =>
      answer('removePractice', undefined, () => {
        const removed = practiceMade - 2;
        practiceMade = 0;
        return { batchId, removed, left: [{ key: 'DEMO-7', why: 'changed' }, { key: 'DEMO-9', why: 'changed' }] };
      }),
    ...(play.watch === undefined
      ? {}
      : {
          getWatch: () => answer('startScan', undefined, () => structuredClone(play.watch as Watch)),
          markWatchSeen: ({ id }: { id: string }) => answer('startScan', undefined, () => (play.watch as Watch).changes.some((change) => change.id === id)),
        }),
    ...(play.filters === undefined
      ? {}
      : {
          quietFilters: async () => {
            if (speed > 0) await wait(speed);
            if (play.filtersAllow) throw allow();
            return structuredClone(play.filters as SavedFilters);
          },
          countFilter: async ({ id }: { id: string }) => {
            if (speed > 0) await wait(speed);
            const { at = '2026-12-14T15:00:00.000Z', counts = {}, stopsAfter = Infinity, says = 'PRETEND_FAULT' } = play.countNow ?? {};
            if ((counted += 1) > stopsAfter) throw new Error(says);
            const first = play.filters?.hits.find((hit) => hit.id === id)?.counts[0];
            return { id, counts: [...(first === undefined ? [] : [first]), { count: counts[id] ?? 0, at }] };
          },
        }),
    practiceSpaces: ({ mineOnly }) =>
      answer('practiceSpaces', undefined, () => {
        if (mineOnly) return { spaces: [] };
        const spaces = play.spaces ?? [{ projectId: '10000', name: 'Demo', board: 'Demo board', items: 12 }];
        return spaces.length > 0 ? { spaces } : { spaces, why: play.noSpaceReason ?? 'You have no board yet. Make a space with a backlog first.' };
      }),
    ...(play.pull === undefined
      ? {}
      : {
          pullState: () => answer('getPatch', undefined, () => (play.pull === 'open' || pulled ? { ...PULLED, state: 'open' as const } : { refused: 'No pull request saved for this check.' })),
          previewPull: () =>
            play.pull === 'asking' ? never() : answer('getPatch', undefined, () => {
              if (play.pull === 'refused') return { refused: 'Scan a GitHub branch or open the sample first.', say: 'Scan a GitHub branch or open the sample first.' };
              const said = 'This site already has an open pull request for this patch. Your patch file is ready.';
              if (play.pull === 'other-open') return { refused: said, say: said };
              if (play.pull === 'mine-open') return { refused: said, say: said, mine: { number: PULLED.number, url: play.hostile ?? PULLED.url, branch: PULLED.branch } };
              const shape = shapes[0];
              const diff = shape?.cheap.kind === 'patched' ? shape.cheap.diff : '';
              const title = `Jira repair checked on ${(old?.shown ?? 0).toLocaleString('en-US')} items: SAME ANSWER`;
              const body = `The original and repaired code gave the same answer on ${(old?.shown ?? 0).toLocaleString('en-US')} items on live Jira at 14 Dec 2026, 15:00 UTC.\n\nA person must review the change before merging.`;
              return {
                proposalId: '0a1b2c3d-0000-4000-8000-00000000000a',
                preview: ['example/backlog-brief', 'main at 5f0c1d2', PULLED.branch, title, body, 'For commit 5f0c1d2.', diff].join('\n'),
                until: Date.parse('2100-01-01T00:00:00Z'),
                branch: PULLED.branch,
                repo: 'example/backlog-brief',
                base: 'main',
                patch: { name: 'before-it-breaks.patch', diff, patchSha256: PULLED.patchSha256, note: 'For commit 5f0c1d2.', addsPermission: false, changed: [] },
                say: 'Check the full patch and branch before you approve.',
              };
            }),
          openPull: () => answer('getPatch', undefined, () => ((pulled = true), PULLED)),
        }),
    workSpaces: (asked) =>
      answer('listSpaces', undefined, () => {
        const all: NonNullable<Case['workSpaces']> = play.workSpaces ?? SPACES;
        const plain = ({ id, name, key }: (typeof all)[number]) => ({ id, name, key });
        if ('boardId' in asked) return { home: all.filter(({ key }) => key === (play.home === undefined ? 'DEMO' : play.home)).map(plain)[0] ?? null, spaces: [] };
        const found = all.filter(({ name }) => name.toLowerCase().includes(asked.search.trim().toLowerCase()));
        return { home: null, spaces: [...found.filter(({ desk }) => !desk), ...found.filter(({ desk }) => desk)].slice(0, 50).map(plain) };
      }),
    getPatch: () => answer('getPatch', undefined, (): never => {
      throw new Error('The pretend backend has no patch file of its own.');
    }),
    listSpaces: () => answer('listSpaces', undefined, () => (play.workSpaces ?? SPACES).map(({ id, name, key }) => ({ id, name, key }))),
    pendingWork: () => answer('pendingWork', undefined, () => play.pending ?? []),
    reviewWork: ({ projectId }) => answer('reviewWork', undefined, () => (fits(projectId), fromAgent())),
    proposeWork: ({ proofId, projectId }) => answer('proposeWork', undefined, () => (fits(projectId), proposal(proofId !== undefined, projectId))),
    approveWork: () => answer('approveWork', undefined, () => (play.workRefused ? { refused: 'This change was already approved once.' } : { key: 'DEMO-4642', say: play.workSays ?? 'Saved as approved.' })),
    openWork: ({ key }) => answer('openWork', undefined, () => ({ key, approvedAt: 0, checked: false, openId: 'open-1', say: 'Run a new check. Enter the commit you shipped.' })),
    checkShipped: ({ commit }) => answer('checkShipped', undefined, () => ({ closeId: 'close-1', until: 900_000, preview: `Close DEMO-4642 for commit ${commit}?` })),
    closeWork: () => answer('closeWork', undefined, () => ({ key: 'DEMO-4642', say: 'Saved as approved.' })),
    rejectWork: () => answer('rejectWork', undefined, () => ({ rejected: true as const })),
  };
}
