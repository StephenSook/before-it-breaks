// Development and tests only. Every state the page must be able to show, each named, each played from golden rows.
import type { ReasonId, RefusalId } from '@bib/contracts';
import type { PlayRow } from './golden.ts';
import { film, type Case } from './pretend.ts';

const because = (reason: ReasonId, also: (row: PlayRow) => boolean = () => true) => (row: PlayRow): boolean => row.verdict.reason === reason && also(row);
const failedWith = (status: number) => (row: PlayRow): boolean => row.reads.some(({ run }) => run.failures.some((failure) => failure.status === status));
const cut = (why: string) => (row: PlayRow): boolean => row.reads.some(({ run }) => run.cutWhy === why);
const hasAllReads = (row: PlayRow): boolean => ['old', 'new', 'old2', 'old3'].every((which) => row.reads.some(({ run }) => run.which === which));

const unreadLines = (length: number): Case => ({
  shows: `${length} unread addresses behind the checked function`,
  row: because('not-pinned', hasAllReads),
  scan: { unreadable: Array.from({ length }, (_, i) => ({ file: 'src/backlog.ts', line: 30 + i, why: 'Unknown address' })) },
});

const REFUSALS = ['X1', 'X2', 'X3', 'X4', 'X5', 'X6', 'X7', 'X8', 'X9', 'X10', 'X11', 'X12'] as const satisfies RefusalId[];

/** A daily read with two changes that wait, one that a person has marked, and one page that was not read lately. */
const SOURCES = [
  { name: 'jira-platform-v3', lastRead: '2026-12-14T04:10:00Z', failedAt: null, stale: false },
  { name: 'jira-software', lastRead: '2026-12-14T04:10:00Z', failedAt: null, stale: false },
  { name: 'jsm', lastRead: '2026-12-11T04:10:00Z', failedAt: '2026-12-14T04:10:00Z', stale: true },
  { name: 'feed', lastRead: '2026-12-14T04:11:00Z', failedAt: null, stale: false },
];
const WATCHED = {
  sources: SOURCES,
  since: '2026-12-13T04:10:00Z',
  changes: [
    {
      id: 'c1', key: 'GET /rest/agile/1.0/board/{boardId}/backlog', source: 'jira-software', kind: 'moved date',
      before: { date: '2027-01-30', words: 'Removed after 30 January 2027.' }, after: { date: '2027-03-01', words: 'Removed after 1 March 2027.' },
      words: 'We are extending the deprecation period for the board issue operations.', url: 'https://developer.atlassian.com/cloud/jira/software/changelog/', observedAt: '2026-12-13T04:10:00Z', status: 'waits for a person' as const,
    },
    {
      id: 'c2', key: 'GET /rest/api/3/workflow', source: 'feed', kind: 'new retirement',
      before: null, after: { date: null, words: 'This operation is deprecated.' },
      words: 'The workflow search operation is deprecated. Use the new workflows search.', url: 'https://developer.atlassian.com/cloud/jira/platform/changelog/', observedAt: '2026-12-12T04:10:00Z', status: 'waits for a person' as const,
    },
    {
      id: 'c3', key: 'POST /rest/api/3/expression/eval', source: 'jira-platform-v3', kind: 'edited words',
      before: { date: '2025-05-01', words: 'Deprecated.' }, after: { date: '2025-05-01', words: 'Deprecated. Use evaluate.' },
      words: 'Use the evaluate operation.', url: 'https://developer.atlassian.com/cloud/jira/platform/changelog/', observedAt: '2026-12-02T04:10:00Z', status: 'seen' as const,
    },
  ],
};

/** Every page the daily read reads, and more changes than one screen holds. */
const EVERY_SOURCE = ['jira-platform-v3', 'jira-software', 'jsm', 'jsm-ops', 'confluence-v1', 'confluence-v2', 'bitbucket', 'feed'].map((name) => ({ name, lastRead: '2026-12-14T04:10:00Z', failedAt: null, stale: false }));
const MANY = {
  sources: EVERY_SOURCE,
  since: '2026-12-14T04:11:00Z',
  more: 3,
  changes: [
    {
      id: 'm1', key: 'CHANGE-3193', source: 'feed', kind: 'withdrawn',
      before: { date: '2026-11-01', words: 'The offset pagination of the audit records operation will be removed on 1 November 2026.' }, after: { date: null, words: 'Removal of offset pagination is no longer planned.' },
      words: 'Removal of offset pagination is no longer planned.', url: 'https://developer.atlassian.com/changelog/#CHANGE-3193', observedAt: '2026-12-14T04:11:00Z', status: 'waits for a person' as const,
    },
    {
      id: 'm2', key: 'GET /rest/servicedeskapi/servicedesk/{serviceDeskId}/requesttype/{requestTypeId}/field', source: 'jsm', kind: 'moved date',
      before: { date: '2027-09-30', words: 'This operation stops working on 30 September 2027.' }, after: { date: '2027-11-30', words: 'This operation stops working on 30 November 2027.' },
      words: 'This operation stops working on 30 November 2027. Use the request type fields operation of the new service management API, which returns the same fields with their valid values and the default value of each field, page by page.', url: 'https://developer.atlassian.com/cloud/jira/service-desk/swagger.v3.json', observedAt: '2026-12-14T04:10:00Z', status: 'waits for a person' as const,
    },
    ...WATCHED.changes.map((change) => ({ ...change, status: 'waits for a person' as const })),
    {
      id: 'm6', key: 'DELETE /rest/api/3/issue/{issueIdOrKey}/remotelink', source: 'jira-platform-v3', kind: 'new retirement',
      before: null, after: { date: '2027-06-01', words: 'Removed after 1 June 2027.' },
      words: 'Removed after 1 June 2027.', url: 'https://developer.atlassian.com/cloud/jira/platform/swagger-v3.v3.json', observedAt: '2026-12-01T04:10:00Z', status: 'waits for a person' as const,
    },
  ],
};

/** A daily read with nothing new, for the cases that are about a person's saved filters. */
const QUIET = { sources: EVERY_SOURCE, since: '2026-12-13T21:56:50Z', changes: [] };
const HISTORY = ['CHANGE-3652'];
const LINKS = ['CHANGE-3657'];
const saved = (n: number, name: string, changes: string[] = HISTORY, own = false) => ({ id: String(10_000 + n), name, changes, own, counts: [] as { count: number; at: string }[] });
/** Four filters that a change reaches: two of the person's own, and one that searches links. */
const REACHED = [
  saved(1, 'Sprint history: what was In Progress', HISTORY, true),
  saved(2, 'Reopened after release', HISTORY, true),
  saved(3, 'Status changes this quarter'),
  saved(4, 'Blocked by another team', LINKS),
];
/** What Jira counts for them in December, and after the day the limit starts. */
const DECEMBER = { at: '2026-12-14T15:00:00.000Z', counts: { '10001': 2104, '10002': 318, '10003': 12_640, '10004': 57 } };
const JANUARY = { at: '2027-01-12T10:00:00.000Z', counts: { '10001': 1377, '10002': 318, '10003': 9_815, '10004': 61 } };
const MANY_REACHED = [
  ...REACHED,
  ...['Bugs that were critical', 'Was assigned to me', 'Moved between teams', 'Left the sprint late', 'Changed priority after planning', 'Linked to incidents', 'Time logged last month', 'Was in review twice', 'Epics that changed owner', 'Worklogs by contractor'].map(
    (name, n) => saved(5 + n, name, /Linked|logged|Worklogs/.test(name) ? LINKS : HISTORY),
  ),
];
/** Names as people write them: very long, without a space, in other scripts, with marks that mean something in a page. */
const ODD = [
  saved(1, 'Everything that was ever in progress for the platform team and then went back to the backlog, by quarter, without the items that were cancelled (do not delete, used by the monthly report)', HISTORY, true),
  saved(2, 'release/2026.12-hotfix_candidates_that_changed_status_after_code_freeze_and_were_reopened_by_qa', HISTORY, true),
  saved(3, 'Za\u017c\u00f3\u0142\u0107 \u958b\u767a \u05d1\u05d3\u05d9\u05e7\u05d4 \u0627\u062e\u062a\u0628\u0627\u0631'),
  saved(4, '<script>alert(1)</script> & "quotes" <b>bold</b>', LINKS),
  saved(5, '   ', HISTORY),
];

/** A site with many spaces. By letter a service desk comes first, and the board that was checked lies further down. */
const MANY_SPACES = [
  { id: '10004', name: 'Account Help Desk', key: 'AHD', desk: true },
  { id: '10005', name: 'Customer Support', key: 'CS', desk: true },
  ...['Design System', 'Finance Operations', 'Growth', 'Hiring', 'Infrastructure', 'Marketing', 'Mobile Apps', 'Payments', 'Platform Tools', 'Quality', 'Research', 'Sales Tools', 'Web'].map((name, n) => ({
    id: String(10010 + n),
    name,
    key: name.split(' ').map((word) => word[0]).join('').toUpperCase() + (name.includes(' ') ? '' : name.slice(1, 3).toUpperCase()),
  })),
];

/** The two reasons the engine gives for a call that it can only name. The second is for an address that is no entry of the catalogue. */
const NOT_FORGE = { message: "This call doesn't go through Forge, so we can't check it on your Jira.", planFor: null };
const PART_READ = { message: "We can't read the whole address here.", planFor: '2027-03-31', entryId: 'GET /rest/api/3/search/{part}' };

export const CASES = {
  'work-no-form': { shows: 'A backend that sends the work item as plain text only', row: film, plainPreview: true },
  'work-odd-words': {
    shows: 'A work item that holds words from a file name and from an agent, written to look like page code and links',
    row: film,
    hostile: '<b>src</b>/[click|https://outside.invalid] <a href="javascript:alert(1)">x</a>.ts',
    pending: [{ requestId: '0a1b2c3d-0000-4000-8000-000000000001', index: 0, file: 'src/search.ts', line: 40, method: 'GET', path: '/rest/api/3/search', until: Date.parse('2026-12-14T15:20:00Z'), reads: ['total', 'issues'] }],
  },
  pull: { shows: 'The backend can open a pull request from the result', row: film, pull: 'ready' },
  'pull-asking': { shows: 'The answer about a pull request does not come', row: film, pull: 'asking' },
  'pull-open': { shows: 'This check has an open pull request already', row: film, pull: 'open' },
  'pull-other-open': { shows: 'The same patch has an open pull request from another check', row: film, pull: 'other-open' },
  'pull-mine-open': { shows: 'The same patch has an open pull request that this person opened from an earlier check', row: film, pull: 'mine-open' },
  'pull-refused': { shows: 'The backend can open no pull request from here', row: film, pull: 'refused' },
  'many-spaces': { shows: 'A site with many spaces, where a service desk comes first by letter', row: film, workSpaces: MANY_SPACES, home: 'PT' },
  'no-home': { shows: 'A checked board whose space takes no work item from this person', row: film, workSpaces: MANY_SPACES, home: null },
  'space-refused': { shows: 'The space of the checked board asks for fields that we do not fill, and so does the first of the list', row: film, workSpaces: MANY_SPACES, home: 'PT', misfits: ['PT', 'DS'] },
  'filters-none': { shows: 'No saved filter of this person is reached by a change', row: film, watch: QUIET, filters: { read: 12, notRead: 0, hits: [] } },
  'filters-one': { shows: 'One saved filter looks at history', row: film, watch: QUIET, filters: { read: 12, notRead: 0, hits: REACHED.slice(0, 1) }, countNow: DECEMBER },
  'filters-some': { shows: 'Three saved filters look at history and one searches links', row: film, watch: QUIET, filters: { read: 12, notRead: 0, hits: REACHED }, countNow: DECEMBER },
  'filters-many': { shows: 'More saved filters are reached than can be counted', row: film, watch: QUIET, filters: { read: 230, notRead: 0, hits: MANY_REACHED }, countNow: DECEMBER },
  'filters-odd-names': { shows: 'Saved filters with long and odd names', row: film, watch: QUIET, filters: { read: 40, notRead: 0, hits: ODD }, countNow: DECEMBER },
  'filters-lower': {
    shows: 'Filters that were counted in December are counted again after the limit started',
    row: film,
    watch: QUIET,
    filters: { read: 12, notRead: 0, hits: REACHED.map((hit) => ({ ...hit, counts: [{ count: DECEMBER.counts[hit.id as keyof typeof DECEMBER.counts], at: DECEMBER.at }] })) },
    countNow: JANUARY,
  },
  'filters-limit': { shows: 'A person can see more saved filters than we read', row: film, watch: QUIET, filters: { read: 1000, notRead: 204, hits: REACHED }, countNow: DECEMBER },
  'filters-hour-full': {
    shows: 'The points of this hour run out while filters are counted',
    row: film,
    watch: QUIET,
    filters: { read: 12, notRead: 0, hits: REACHED },
    countNow: { ...DECEMBER, stopsAfter: 2, says: 'You have asked Jira enough for this hour, so try again in 12 minutes.' },
  },
  'filters-allow': { shows: 'Jira asks for the yes of the person before the filters can be read', row: film, watch: QUIET, filters: { read: 0, notRead: 0, hits: [] }, filtersAllow: true },
  'filters-watch': { shows: 'Changes wait at Atlassian and saved filters are reached', row: film, watch: MANY, filters: { read: 12, notRead: 0, hits: REACHED } },
  watch: { shows: 'The daily read saw Atlassian change three things', row: film, watch: WATCHED },
  'watch-many': { shows: 'The daily read holds more changes than one screen, with long words and a change that has no day', row: film, watch: MANY },
  'watch-nothing-new': { shows: 'The daily read has no change to show, and one list that it could not read', row: film, watch: { sources: SOURCES, since: '2026-12-13T21:56:50Z', changes: [] } },
  'watch-all-read': { shows: 'The daily read has no change to show, and read every list today', row: film, watch: { sources: EVERY_SOURCE, since: '2026-12-13T21:56:50Z', changes: [] } },
  'watch-dated': {
    shows: 'All lists read on a previous day', row: film,
    watch: { ...QUIET, sources: EVERY_SOURCE.map(source => ({ ...source, lastRead: '2026-12-18T04:10:00Z' })) },
  },
  film: { shows: 'The sample app: three answers, our own count, the same answer', row: film },
  'no-day-sent': { shows: 'A Jira that sends no day with the old answer', row: film, sunset: false },
  'odd-day-sent': { shows: 'A Jira that sends something that is not a day', row: film, sunset: 'soon <b>' },
  'board-200': { shows: 'A 200 character board name', row: film, label: 'Platform support backlog '.repeat(8) },
  'board-255': { shows: 'A 255 character board name', row: film, label: 'W'.repeat(255) },
  'small-board': { shows: 'The same proof on a practice board of 60 items', row: film, board: 60 },
  'big-board': { shows: 'The same proof on a board too big for one square each', row: film, board: 40_000 },
  'asks-as-app': {
    shows: 'Code that asks as the app: two lines',
    row: (row) => row.verdict.result === 'SAME' && row.verdict.cautions.includes('asked-as-you-not-as-the-app'),
  },
  'call-only': { shows: 'Only the calls were compared', row: (row) => row.verdict.result === 'SAME' && row.verdict.scope === 'call' },
  different: { shows: 'The repaired code gives another answer, twice', row: because('different-twice', (row) => row.verdict.firstDifference !== undefined && hasAllReads(row)) },

  'different-item': {
    shows: 'The totals match and the first item of the list is another one',
    row: because('different-twice', (row) => /\[0\]/.test(row.verdict.firstDifference?.path ?? '') && row.reads.some(({ run, shown }) => run.which === 'new' && shown !== null)),
  },

  'unread-6': unreadLines(6),
  'unread-12': unreadLines(12),
  'unread-long-12': {
    shows: 'Twelve unread locations with long file names',
    row: because('not-pinned', hasAllReads),
    callUnread: [
      'src/frontend/components/BoardView.jsx:120',
      'src/frontend/hooks/useBacklog.js:18',
      'src/frontend/components/BoardList.jsx:42',
      'src/frontend/hooks/useBoardItems.js:28',
      'src/frontend/components/BoardRow.jsx:75',
      'src/frontend/hooks/useBoardCount.js:39',
      'src/frontend/components/BoardTabs.jsx:87',
      'src/frontend/hooks/useBoardPage.js:46',
      'src/frontend/components/BoardPanel.jsx:91',
      'src/frontend/hooks/useBoardFilter.js:63',
      'src/frontend/components/BoardMenu.jsx:105',
      'src/frontend/hooks/useBoardSearch.js:72',
    ],
  },
  'not-pinned': { shows: 'A part of the code could not be read', row: because('not-pinned', hasAllReads) },
  'read-missing': { shows: 'One read is missing', row: because('read-missing', (row) => hasAllReads(row) && !cut('rate')(row)) },
  'read-failed': { shows: 'A read failed', row: because('read-failed', (row) => hasAllReads(row) && !failedWith(403)(row) && !failedWith(429)(row)) },
  'tried-to-change-jira': { shows: 'The code tried to change Jira', row: because('tried-to-change-jira', hasAllReads) },
  'reads-saved-settings': { shows: 'The code reads its saved settings', row: because('reads-saved-settings', hasAllReads) },
  'old-call-gone': { shows: 'After the date: the old call answers 410', row: because('old-call-gone', hasAllReads) },
  'wrong-question': { shows: 'The old and new code asked different things', row: because('wrong-question', hasAllReads) },
  'not-comparable': { shows: 'An answer that cannot be compared', row: because('not-comparable', hasAllReads) },
  'data-moved': { shows: 'The data moved while we were checking', row: because('data-moved', hasAllReads) },
  'signed-before': { shows: 'The data moved, and the same question was signed on an earlier day', row: because('data-moved', hasAllReads), before: { result: 'SAME', madeAt: Date.parse('2026-12-11T09:30:00Z') } },
  'our-count-failed': { shows: 'Our own count did not finish', row: because('our-count-failed', (row) => hasAllReads(row) && row.walk !== null) },
  'our-count-disagrees': { shows: 'Our own count and the total differ', row: because('our-count-disagrees', hasAllReads) },
  'need-not-tested': { shows: 'One page only: too small to test the repair', row: because('need-not-tested', (row) => hasAllReads(row) && row.walk !== null) },
  'control-not-caught': { shows: 'The test that must fail did not fail', row: because('control-not-caught', hasAllReads) },
  'difference-not-repeated': { shows: 'A difference seen once', row: because('difference-not-repeated', (row) => hasAllReads(row) && row.reads.some(({ run }) => run.which === 'new2')) },
  'not-finished': { shows: 'A step gives no reply', row: film, fault: { on: 'runStep', which: 'new', kind: 'hang' } },

  'no-access-to-board': { shows: "A board the person can't open", row: (row) => row.verdict.reason === 'read-failed' && failedWith(403)(row) && hasAllReads(row) },
  'slow-down': { shows: 'Jira says slow down', row: (row) => cut('rate')(row) || failedWith(429)(row) },

  loading: { shows: 'The scan is running', row: film, fault: { on: 'startScan', kind: 'hang' } },
  'board-slow': { shows: 'The search for a board takes long', row: film, fault: { on: 'bestInput', kind: 'hang' } },
  slow: { shows: 'A read that takes long', row: film, fault: { on: 'runStep', which: 'swap', kind: 'slow' } },
  'allow-access': { shows: 'A person who has not allowed the app yet', row: film, fault: { on: 'startScan', kind: 'allow' } },
  'allow-access-in-proof': { shows: 'Jira asks for access in the middle of the proof', row: film, fault: { on: 'runStep', which: 'old', kind: 'allow' } },
  'backend-failed': { shows: 'The backend fails', row: film, fault: { on: 'getRepair', kind: 'throw', times: 1 } },
  'limit-reached': { shows: 'A limit is reached, and the backend says so in its own sentence', row: film, fault: { on: 'startProof', kind: 'throw', times: 1, says: "You have used this hour's checks. Try again in 12 minutes." } },
  'tests-used-up': { shows: 'The hidden item test was shown as often as one check allows', row: film, fault: { on: 'runStep', which: 'control', kind: 'throw', says: 'This check has shown its test 3 times. Run a new check to see it again.' } },
  'empty-site': { shows: 'An empty site, or no board', row: film, input: { none: 'empty-site' }, spaces: [] },
  'no-backlog': {
    shows: 'None of the boards has a backlog', row: film, input: { none: 'empty-site' }, spaces: [],
    noSpaceReason: 'This space has no board with a backlog. Pick another one.',
  },
  'no-delete': {
    shows: 'An empty backlog where the person cannot delete items', row: film, input: { none: 'empty-site' }, spaces: [],
    noSpaceReason: 'You may not delete work items in Demo.',
  },
  'one-page': { shows: 'Every backlog fits on one page', row: film, input: { none: 'one-page' } },
  'too-big': { shows: 'Every backlog is too big', row: film, input: { none: 'too-big' } },
  'practice-adding': { shows: 'Practice items are being added', row: film, input: { none: 'one-page' }, fault: { on: 'makePractice', kind: 'hang', skip: 1 } },
  'pick-a-space': {
    shows: 'No board to ask, on a page that was opened outside a space',
    row: film,
    input: { none: 'empty-site' },
    spaces: [{ projectId: '10001', name: 'Demo', board: 'Demo board', items: 0 }, { projectId: '10002', name: 'Za\u017c\u00f3\u0142\u0107 \u958b\u767a', board: 'Team board', items: 12 }],
  },
  'practice-two-calls': {
    shows: 'Practice items on an app with two calls, so the verdict has every action at once',
    row: film,
    shapes: ['S02', 'S01'],
    input: { none: 'empty-site' },
    spaces: [{ projectId: '10001', name: 'Demo', board: 'Demo board', items: 0 }],
  },
  'practice-not-counted': { shows: 'The practice items are made and Jira did not count them in time', row: film, input: { none: 'one-page' }, lags: true, practiceStops: 'Jira has not counted all 60 yet. Wait a minute.' },
  'practice-lags': { shows: 'The practice items are made and Jira has not counted them all', row: film, input: { none: 'one-page' }, lags: true, fault: { on: 'makePractice', kind: 'hang', skip: 2 } },
  'too-many-points': { shows: 'The check would use too many points', row: film, tooManyPoints: true },

  'nothing-found': { shows: 'An app with no retiring call', row: film, shapes: [], scan: { filesRead: 14, otherAtlassianCalls: 5 } },
  'stops-no-repair': {
    shows: 'Two calls stop and we have no repair for them',
    row: film,
    shapes: [],
    scan: { filesRead: 14, otherAtlassianCalls: 5, reportOnly: ['GET /rest/api/3/workflow', 'GET /rest/api/3/field/{fieldId}/context/defaultValue'] },
  },
  'named-1': { shows: 'One call that does not go through Forge, beside one we can repair', row: film, scan: { reasons: [{ ...NOT_FORGE, count: 1 }] } },
  'named-12': { shows: 'Twelve calls we can only name, for two reasons, beside one we can repair', row: film, scan: { reasons: [{ ...NOT_FORGE, count: 9 }, { ...PART_READ, count: 3 }] } },
  'named-40': {
    shows: 'Forty calls we can only name, for two reasons and some with none, beside one we can repair',
    row: film,
    scan: { reportOnly: ['GET /rest/api/3/workflow', 'GET /rest/api/3/field/{fieldId}/context/defaultValue'], reasons: [{ ...NOT_FORGE, count: 30 }, { ...PART_READ, count: 8 }] },
  },
  'one-of-each': { shows: 'One call we can repair beside one we can only name', row: film, scan: { reportOnly: ['GET /rest/api/3/workflow'] } },
  'no-code': { shows: 'A folder with no code we read', row: film, shapes: [], scan: { filesRead: 0, otherAtlassianCalls: 0, skipped: [{ path: 'main.py', why: 'not JavaScript or TypeScript' }, { path: 'README.md', why: 'not code' }] } },
  'files-skipped': {
    shows: 'Some files were skipped',
    row: film,
    scan: { skipped: [{ path: 'dist/index.min.js', why: 'built code' }, { path: 'vendor/big.js', why: 'over 200 KB' }, { path: 'docs/notes.md', why: 'not code' }] },
  },
  'calls-not-read': {
    shows: 'Calls we could not read, beside one we could',
    row: film,
    scan: { unreadable: [{ file: 'src/lists.js', line: 5, why: 'the address is made while the code runs' }, { file: 'src/more.js', line: 18, why: 'the address is made while the code runs' }] },
  },
  'only-calls-not-read': {
    shows: 'Calls we could not read, and nothing else',
    row: film,
    shapes: [],
    scan: { filesRead: 6, unreadable: [{ file: 'src/lists.js', line: 5, why: 'the address is made while the code runs' }] },
  },
  'two-calls': { shows: 'Two calls stop', row: film, shapes: ['S02', 'S01'] },
  'offset-search': { shows: 'New search with old paging beside a retiring call', row: film, shapes: ['S14', 'S02'], scan: { otherAtlassianCalls: 1 }, sunset: false },
  'many-calls': { shows: 'Twelve calls stop', row: film, shapes: ['S02', 'S01', 'S03', 'S04', 'S05', 'S06', 'S07', 'S08', 'S09', 'S10', 'S11', 'S12'] },
  'other-uses': { shows: 'Code that also saves settings and writes', row: film, scan: { uses: ['storage', 'writes'] } },
  'odd-names': { shows: "A file name that looks like page code, and other people's letters", row: film, scan: { rename: 'src/<img src=x onerror=alert(1)>/Zazółć гесла バックログ 📦.ts' } },
  'refused-typed': { shows: 'A repair we refuse, for a call whose query only its maker knows', row: film, refuse: 'X4', shapes: ['S08'] },
  'work-differs': { shows: 'Jira saved the work item with another title and due date', row: film, workSays: 'Saved but different: title, due date.' },
  'work-not-checked': { shows: 'The work item was made and could not be read back', row: film, workSays: 'Could not check. Look in Jira before you try again.' },
  'work-from-agent': {
    shows: 'A call that an agent proposed waits for a yes or a no',
    row: film,
    pending: [{ requestId: '0a1b2c3d-0000-4000-8000-000000000001', index: 0, until: Date.parse('2026-12-14T15:20:00Z'), file: 'src/search.ts', line: 40, method: 'GET', path: '/rest/api/3/search', reads: ['total', 'issues'] }],
  },
  'work-refused': { shows: 'The work item is refused', row: film, workRefused: true },
  ...(Object.fromEntries(REFUSALS.map((code) => [`refused-${code}`, { shows: `A repair we refuse, ${code}`, row: film, refuse: code }])) as Record<`refused-${(typeof REFUSALS)[number]}`, Case>),
} satisfies Record<string, Case>;

export type CaseName = keyof typeof CASES;
