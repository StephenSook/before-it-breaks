// Every sentence the page says. Screens hold no text of their own, so one test can count and check all of it.
import type { Need, OtherUse, ReasonId, RefusalId, StepResult, Verdict } from '@bib/contracts';
import type { Origin } from './calls.ts';
export { UNTRACED } from './untraced.ts';

export const number = (n: number): string => n.toLocaleString('en-US');
export const plural = (n: number, one: string, many: string): string => (n === 1 ? one : many);

const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];

/** `2027-01-30` becomes `30 January 2027`. Atlassian's dates are days in UTC, so no time zone can move them. */
export function day(isoDay: string): string {
  const [year, month, date] = isoDay.slice(0, 10).split('-').map(Number);
  const name = MONTHS[(month ?? 0) - 1];
  if (!year || !name || !date) return isoDay;
  return `${date} ${name} ${year}`;
}

/** The same day without its year, as long as it lies in the year of `now`: `13 December`. */
export function dayNear(isoDay: string, now: number): string {
  const whole = day(isoDay);
  const year = ` ${new Date(now).getUTCFullYear()}`;
  return whole.endsWith(year) ? whole.slice(0, -year.length) : whole;
}

/** `2026-12-14T15:00:09.000Z` becomes `15:00 UTC`. */
export function clock(iso: string): string {
  const at = new Date(iso);
  if (Number.isNaN(at.getTime())) return iso;
  return `${at.toISOString().slice(11, 16)} UTC`;
}

/** The one thing to do next. Each has one button text. */
export type Next = 'again' | 'practice' | 'work' | 'change' | 'other-app';

export const NEXT: Record<Next, string> = {
  again: 'Check again',
  practice: 'Add 60 practice items',
  work: 'Make a work item',
  change: 'See the change',
  'other-app': 'Check another app',
};

/** Why a result is NOT PROVEN. `not-finished` is the page's own: a step that gave no reply. */
export type NotProven = Exclude<ReasonId, 'same' | 'different-twice'> | 'not-finished';

/** One line on what happened and one next step. A reason with no line fails the type check. */
export const WHY: Record<NotProven, { say: string; next: Next }> = {
  'not-pinned': { say: 'Some code was unreadable.', next: 'work' },
  'read-missing': { say: 'One read did not finish.', next: 'again' },
  'read-failed': { say: 'A read failed, so there is nothing to compare.', next: 'again' },
  'tried-to-change-jira': { say: 'This code tried to change Jira. We sent none of it.', next: 'work' },
  'reads-saved-settings': { say: "This code reads its own saved settings. We can't see those.", next: 'work' },
  'old-call-gone': { say: 'Atlassian has switched this call off here.', next: 'change' },
  'wrong-question': { say: 'The old and the new code asked different questions.', next: 'again' },
  'not-comparable': { say: "The answer holds a value we can't compare.", next: 'work' },
  'data-moved': { say: 'The data moved while we were checking.', next: 'again' },
  'our-count-failed': { say: 'Our own count did not finish.', next: 'again' },
  'our-count-disagrees': { say: "Our own count and Jira's total do not match.", next: 'again' },
  'need-not-tested': { say: 'The answers match, but this board is too small to test it.', next: 'practice' },
  'control-not-caught': { say: 'We hid one item and the answer did not change.', next: 'again' },
  'difference-not-repeated': { say: 'The new code differed once, then not again.', next: 'again' },
  'not-finished': { say: 'One step gave no reply in 30 seconds.', next: 'again' },
};

/** Said when the old call answers nothing but 404 or 401 while the new call brings items. Only then is it shown as off. */
export const OLD_SILENT = 'This old call no longer answers.';

const failedWith = (reads: StepResult[], status: number): StepResult | undefined =>
  reads.find(({ run }) => run.failures.some((failure) => failure.status === status));

/** The old call answered nothing but 404 or 401, the way a call does that is gone, or a board that this person can't open. */
const oldIsSilent = (reads: StepResult[]): boolean => {
  const olds = reads.filter(({ run }) => run.which.startsWith('old'));
  const calls = (run: StepResult['run']) => run.failures.filter(({ role }) => role === 'old-call');
  return olds.length > 0 && olds.every(({ run }) => run.items === 0 && calls(run).length > 0 && calls(run).every(({ status }) => status === 404 || status === 401));
};

/**
 * The line for this result. The reason gives the general line. What the reads show can make it exact:
 * a board the person can't open, Jira asking us to slow down, a read that ran out of time or points.
 */
export function why(reason: NotProven, reads: (StepResult & { origin?: Origin })[], needs: readonly Need[] = []): { say: string; next: Next } {
  if (reason === 'need-not-tested' && needs.includes('walk-request-count')) {
    return { say: 'Each page starts over. Larger lists can need too many requests.', next: 'change' };
  }
  const line = WHY[reason];
  // Nothing here happened on this site, so no line about this site may stand there.
  if (reason === 'old-call-gone' && reads.some(({ origin }) => origin === 'simulated')) return { say: PLAY.say, next: 'change' };
  if (reason === 'old-call-gone') {
    const gone = reads.find(({ run }) => run.failures.some((failure) => failure.role === 'old-call' && failure.status === 410));
    return gone ? { ...line, say: `This site answered 410 at ${clock(gone.run.startedAt)}. ${line.say}` } : line;
  }
  if (reason !== 'read-missing' && reason !== 'read-failed') return line;
  const cut = reads.find(({ run }) => run.state === 'cut')?.run.cutWhy;
  if (failedWith(reads, 429) || cut === 'rate') return { say: 'Jira asked us to slow down. Wait a minute.', next: 'again' };
  if (oldIsSilent(reads)) {
    // Only items from the new call show that this person can open the board. Then it is the old call that is silent.
    const news = reads.filter(({ run }) => run.which === 'new' || run.which === 'new2');
    if (news.some(({ run }) => run.state === 'ok' && run.failures.length === 0 && run.items > 0)) return { say: OLD_SILENT, next: 'change' };
    if (news.some(({ run }) => run.failures.some(({ role, status }) => role === 'new-call' && status === 404))) return { say: "You can't open this board.", next: 'again' };
  }
  if (failedWith(reads, 403)) return { say: "You can't open this board.", next: 'again' };
  if (cut === 'time') return { say: 'Jira took too long to answer.', next: 'again' };
  if (cut === 'points') return { say: 'This check would use too many Jira points.', next: 'practice' };
  if (cut !== undefined) return { say: 'This code asked for more than our checker allows.', next: 'work' };
  const failedNew = reads.filter(({ run }) => (run.which === 'new' || run.which === 'new2') && run.state !== 'ok');
  const failedOld = reads.some(({ run }) => run.which.startsWith('old') && (run.state !== 'ok' || run.failures.length > 0));
  if (reason === 'read-failed' && failedNew.length >= 2 && !failedOld) return { say: 'The repaired code failed, twice.', next: 'again' };
  return line;
}

export const AGENT = {
  scan: 'Ask the agent',
  check: 'Ask the agent about this check',
  sample: 'Check the sample app on my Jira and give me the receipt.',
  own: 'What breaks next in my app?',
  explain: (id: string) => `Explain the check with proof id ${id}. Repeat the say field and the receipt link word for word.`,
  failed: 'Rovo did not open. Try Ask Rovo in the top bar.',
} as const;

export const VERDICT = { SAME: 'Same answer', DIFFERENT: 'Different answer', 'NOT PROVEN': 'Not proven' } as const;

/** The two lines for code that asks as the app. We can only ask as the person. */
export const ASKED = { you: 'Asked as you', app: 'Asked as the app' } as const;

export const DIFFERENT = 'Do not ship this change.';

/** For code we can't run, the proof is about the calls. Every screen that shows such a result ends with this. */
export const NOT_RUN = 'Your code was not run.';
export const callOnly = (verdict: Pick<Verdict, 'result'>): string =>
  `${{ SAME: 'The calls agree.', DIFFERENT: 'The calls differ.', 'NOT PROVEN': 'The calls are not proven.' }[verdict.result]} ${NOT_RUN}`;

/** What stands on every screen of a check that asked Jira nothing. */
export const ORIGIN = { recorded: 'Recorded. No live request.', simulated: 'Simulated. No live request.' } as const;

/** The day when the old call is gone, played before it comes. */
export const PLAY = {
  go: 'Play the day it stops',
  say: 'On that day the old call answers 410.',
  noWork: 'This was only played. No work item is made from it.',
} as const;

/**
 * A repair of our own sample that a person broke on purpose, to see a live check catch it. The first line stands on
 * every screen of that check and its result.
 */
export const PLANT = {
  label: 'We broke this repair on purpose.',
  ask: 'Can it catch a bad repair?',
  go: { 'lost-row': 'Lose one row', 'page-length': 'Show the page length as the total', 'other-board': 'Ask another board', 'parent-null': 'Use parent = null' },
  /** After the name of the item that the broken repair lost. */
  missing: 'is missing',
  testParent: 'Test it: break the repair',
  filter: 'parent = null',
  short: (n: number) => `The short way counts ${number(n)}.`,
  noWork: 'This repair was broken on purpose. No work item is made from it.',
} as const;

/** The way on for code that our checker can't run. */
export const CALLS = {
  go: 'Compare the calls only',
  query: 'Type the query that your code sends.',
  id: 'Type the number of the board, sprint or epic.',
} as const;

export const afterSwitchOff = (answer: number, counted: number, scope: Verdict['scope']): string =>
  `${scope === 'call' ? 'The new call' : 'Your repair'} answered ${number(answer)}. We counted ${number(counted)} one by one and caught the hidden item.`;

/** A signed result from an earlier day. It never stands without its date. */
export const before = ({ result, madeAt }: { result: 'SAME' | 'DIFFERENT'; madeAt: number }): string =>
  `Signed on ${day(new Date(madeAt).toISOString())}: ${VERDICT[result].toLowerCase()}.`;

export const OPEN = {
  name: 'Before It Breaks',
  ask: 'Will your Jira app still give the right answer?',
  sample: 'Show me on a sample app',
  own: 'Public repository',
  pull: 'Check a fix',
  repositories: 'Check all repositories',
  receipts: 'Receipts',
  pullAsk: 'Check a fix you already have',
  pullLabel: 'Public GitHub pull request',
  pullSays: 'We compare the fix with your old code and a one-by-one count on your Jira.',
  badAddress: 'Type the address of a public repository.',
  check: 'Check',
  folder: 'Pick a folder',
  folderSays: 'The files go to our app inside Atlassian. Our copy is gone within 3 days.',
  choose: 'Choose the folder',
  back: 'Back',
  tooBig: 'That folder is over 500 KB of code. Pick a smaller one.',
  noCode: 'We found no JavaScript or TypeScript in that folder.',
} as const;

export const RECEIPTS = {
  title: 'Your receipts in Jira',
  source: 'From Teamwork Graph, read as you.',
  reading: 'Reading receipts...',
  empty: 'No work item has one of our receipts yet.',
  /** Items the search found that show no row: no signed receipt link, a link we could not read, or not in Teamwork Graph yet. */
  left: (n: number) => `${n} more not shown.`,
} as const;

export const REPOSITORIES = {
  title: 'Check all my repositories',
  owner: 'GitHub user or organization',
  results: 'Jira calls to check',
  retiring: (n: number) => `${number(n)} retiring`,
  moved: (n: number) => `${number(n)} already moved`,
  find: 'Find calls',
  scope: 'Up to 30 public repositories, latest pushes first. We skip forks and archived repositories.',
  privacy: 'JavaScript and TypeScript only. No Jira reads. No saved results.',
  listing: 'Looking up repositories...',
  empty: 'No public repositories to check.',
  capped: 'First 30 by latest push.',
  listingCapped: 'Only the first 300 repositories were listed.',
  skipped: (n: number) => `Skipped ${number(n)} ${plural(n, 'fork or archive', 'forks or archives')}.`,
  progress: (done: number, total: number) => `${done} of ${total}`,
  none: (n: number) => `${n} ${plural(n, 'repository', 'repositories')} had none in the JavaScript and TypeScript we read.`,
  repo: 'Repository',
  calls: 'Calls',
  stops: 'Earliest date',
  date: (iso: string, passed: boolean) => passed ? stopsOn(iso, true).replace(/^p/, 'P') : day(iso),
  check: 'Check this one',
  undated: 'No date yet',
  partial: 'Some code could not be read.',
  reading: 'Reading...',
  waiting: 'Waiting',
  stopped: 'Not checked',
  invalid: 'Type a GitHub user or organization name.',
  missing: 'We could not find that GitHub name. Check the spelling.',
  limited: 'GitHub is limiting requests. Try again later.',
  limit: (retryAt?: string): string => {
    if (!retryAt) return REPOSITORIES.limited;
    const time = retryAt.slice(11, 19).replace(/:00$/, '');
    return `GitHub is limiting requests. Try again after ${time} UTC.`;
  },
  network: 'We could not reach GitHub. Try again.',
  unreadable: 'Could not read this one.',
  failed: 'We could not finish the search. Try again.',
  'too-big': 'Too big.',
  'no-code': 'No readable JavaScript or TypeScript.',
  'empty-repo': 'Empty repository.',
  'not-found': 'Repository unavailable. Check that it is public.',
} as const;

/** The first fact on the page. It follows the calendar and the catalogue, and never promises a date that has passed. */
export function schedule(facts: { count: number; date: string; passed: boolean } | null): string {
  if (facts === null) return '';
  const calls = `${facts.count} ${plural(facts.count, 'call', 'calls')}`;
  if (facts.passed) return `${calls} ${plural(facts.count, 'is', 'are')} past ${plural(facts.count, 'its', 'their')} date.`;
  return `${calls} ${plural(facts.count, 'stops', 'stop')} working on ${day(facts.date)}.`;
}

export const MOVED = {
  title: 'Already moved, and the total is gone',
  paging: 'Already moved, still paging with startAt',
  token: 'The new address uses nextPageToken for paging.',
  firstPage: 'The new search ignores startAt. You may get only the first page today.',
  ask: 'Check the total on your Jira?',
  waiting: 'Counting the items on your Jira.',
  says: (app: number, counted: number) => `Your app says ${number(app)}. We counted ${number(counted)}.`,
  repaired: (total: number) => `Repaired: ${number(total)}.`,
  agrees: 'Your count agrees.',
  differs: 'Your count differs.',
} as const;

export const FIND = {
  reading: 'Reading the app.',
  /** Under the picture of the files while they are read. Only a number that the page really holds. */
  sent: (n: number): string => `${number(n)} ${plural(n, 'file', 'files')} sent.`,
  choose: 'Choose the repair',
  check: 'Check this fix',
  noVersion: "We could not read the pull request's version.",
  other: NEXT['other-app'],
  noRepo: 'We could not read that repository. Check the address, or upload the folder.',
  nothing: 'Nothing in this app stops working.',
  skipped: (n: number) => `We skipped ${number(n)} code ${plural(n, 'file', 'files')}.`,
  noCode: 'We read no code.',
  noCodeWhy: 'We read JavaScript and TypeScript only.',
  notClean: "So we can't say this app is fine.",
  pick: 'Calls that stop',
  next: 'Check the next call',
  list: 'All calls',
  backlog: 'How much work is in the backlog?',
  noEpic: 'How much work has no epic?',
  epic: 'An epic groups smaller tasks.',
  position: (at: number, total: number) => `Call ${number(at)} of ${number(total)}.`,
  noRepair: ['We have no repair for this one yet.', 'We have no repair for these yet.'],
} as const;

/** The headline of the result. It never says "nothing" while a call could not be read. */
export function found(stops: number, all: number, date: string | null, passed: boolean, product: 'Jira' | 'Atlassian' = 'Jira'): string {
  const calls = `${stops} of ${all} ${product} ${plural(all, 'call', 'calls')}`;
  if (date === null) return `${calls} ${plural(stops, 'is', 'are')} being retired.`;
  if (passed) return `${calls} ${plural(stops, 'is', 'are')} past ${plural(stops, 'its', 'their')} date, ${day(date)}.`;
  return `${calls} ${plural(stops, 'stops', 'stop')} working on ${day(date)}.`;
}

/**
 * Every file is counted: read, skipped, and calls we could not read. Files that are not code are not counted as skipped:
 * a README left out is not code that we missed. Details lists every one.
 */
export function counted(read: number, skipped: number, unreadable: number): string {
  const parts = [`${number(read)} ${plural(read, 'file', 'files')} read`];
  if (skipped > 0) parts.push(`${number(skipped)} skipped`);
  if (unreadable > 0) parts.push(`${number(unreadable)} ${plural(unreadable, 'call', 'calls')} we could not read`);
  return `${parts.join(', ')}.`;
}

/** Files that stayed on the person's computer because they may hold a key. Said in the open, never only in Details. */
export const notSent = (n: number): string => `We did not send ${number(n)} ${plural(n, 'file', 'files')} that may hold a key.`;

export const couldNotRead = (n: number): string => `We could not read ${number(n)} Jira ${plural(n, 'call', 'calls')}.`;

export const PICK = {
  looking: 'Looking for a board with enough work.',
  ask: 'How should the repair count?',
  askPlain: 'Ask your Jira about this board?',
  fast: 'Fast. Atlassian calls this count approximate, and it can lag after an edit',
  every: 'Counts every item. Slower',
  go: 'Ask my Jira',
  asYou: 'We ask as you, so we see only what you can see.',
  refused: 'Not changed',
  writing: 'Writing the repair.',
} as const;

/** Only a live read of the person's code can say how it ran. */
export const runDetails = (scope: Verdict['scope'], origin: Origin, ran: boolean): string =>
  scope === 'code' && origin === 'live' && ran ? 'Your function ran in a read-only box inside Forge. It read Jira as you.' : PICK.asYou;

/** Things the code does that our checker can't follow. Named in Details before the proof, with what that means. */
export const USES: Record<OtherUse, string> = {
  storage: 'saved settings',
  writes: 'changes to Jira',
  'other-sites': 'other sites',
  sql: 'a database',
  llm: 'an AI model',
  'unknown-package': "a package we don't have",
};

export const estimate = (points: number): string => `about ${number(points)} Jira points`;

/** The board we will ask, with its size and its cost, before anything is spent. */
export const board = (label: string, items: number, points: number): [string, string, string] => [
  'We will ask',
  label,
  `${number(items)} ${plural(items, 'item', 'items')}, ${estimate(points)}.`,
];

export const NO_INPUT = {
  'empty-site': 'This Jira has no backlog with work in it.',
  'one-page': "Every backlog here fits on one page. That can't test the repair.",
  pull: 'This fix needs a backlog with more than one page.',
  'too-big': 'Every backlog here would use too many Jira points.',
  'too-slow': 'This list is too long to read in time. Try a smaller list.',
} as const;

/** The same reasons after a search that reached a fixed limit. They speak only of the boards we checked. */
export const NO_INPUT_CHECKED: Record<keyof typeof NO_INPUT, string> = {
  'empty-site': 'None of them has a backlog with work in it.',
  'one-page': "Each of their backlogs fits on one page. That can't test the repair.",
  pull: NO_INPUT.pull,
  'too-big': 'Each of their backlogs would use too many Jira points.',
  'too-slow': NO_INPUT['too-slow'],
};

/** Why there is nothing to check. When the search did not cover the whole site, it starts with what it covered. */
export const noInputSay = (none: keyof typeof NO_INPUT, checked?: string): string =>
  checked ? `${checked} ${NO_INPUT_CHECKED[none]}` : NO_INPUT[none];

/**
 * The same reasons for whoever pressed the sample, when a space can take practice items. It is their first screen on a
 * new Jira, so it asks for the one thing to do, and it stays true to what is there.
 */
export const TRY_IT = {
  'empty-site': 'This Jira has no backlog with work yet. Add 60 items to try it?',
  'one-page': 'Every backlog here fits on one page. Add 60 items to try it?',
  'too-big': 'Every backlog here is too big for one check. Add 60 items to try it?',
  'too-slow': NO_INPUT['too-slow'],
} as const;

export const tooManyPoints = (estimate: number, limit: number): string =>
  `This check would use about ${number(estimate)} Jira points. The limit is ${number(limit)}.`;

const PROVE_OURS = 'Counted one by one';

// Only the backend sends this message. Keep it out of the page bundle.
export const PRACTICE_FILTERED = "None of this space's boards shows new items. Its boards filter by team or label.";

export const PRACTICE = {
  making: (made: number): string => `Made ${number(made)} of 60.`,
  noSpace: 'To try this here, create a Scrum space.',
  noBacklog: 'Your boards here have no backlog.',
  permission: 'You need permission to add work items to',
  deletion: 'To clean up, you need permission to delete work items in',
  role: 'In company-managed spaces, choose a role with this permission under Space settings > People. Or ask your Jira admin.',
  deleteRole: 'In company-managed spaces, check Space settings > People for the Administrators role. Or ask your Jira admin.',
  slow: 'Waiting for Jira to confirm the next items.',
  stalled: 'Jira has not confirmed any more items. Try again or remove the practice items.',
  late: 'Jira is still counting. Wait again, or remove the practice items.',
  counting: 'Jira can need two minutes after many changes.',
  removing: 'Removing unchanged practice items.',
  cleanup: 'Practice items',
  change: 'Change',
  receipt: 'See a recorded check',
  pull: 'Sample pull request',
  earlier: 'Sample, 16 December 2026',
  pick: 'Which space gets the 60 practice items?',
  /** Stands beside the button, before the press. */
  notices: 'Jira may notify people in this space.',
  space: (board: string, items: number): string => `${board}: ${number(items)} ${plural(items, 'item', 'items')} now`,
  waiting: 'Waiting until Jira counts them all.',
  before: 'Before',
  ways: { old: 'Old call', new: 'New call', count: "Jira's count", walk: PROVE_OURS },
  wait: 'Wait again',
  finish: 'Finish the practice items',
  remove: 'Remove the practice items',
  countedBefore: 'Counted before the practice items were removed.',
  tally: (removed: number, left: number | null): string =>
    left === null ? `Removed ${number(removed)}. Check Jira.` : `Removed ${number(removed)}. We left ${number(left)}.`,
  removed: (removed: number, left: number | null): string =>
    left === null ? `Removed ${number(removed)}. Check the label for any other items.` :
    left === 0 ? `Removed ${number(removed)} practice items.` : `Removed ${number(removed)}. We left ${number(left)}, and here is why.`,
} as const;

/** Keep the name apart from our words. It can contain the words of another refusal. */
export function actionFor(why: string | null): { title?: string; name?: string; action: string } {
  const denied = /^You may not (add work items to|delete work items in) (.+)\.$/s.exec(why ?? '');
  if (denied?.[2]) {
    const name = denied[2];
    return denied[1] === 'add work items to'
      ? { title: PRACTICE.permission, name, action: PRACTICE.role }
      : { title: PRACTICE.deletion, name, action: PRACTICE.deleteRole };
  }
  if (why?.startsWith('This space has no board with a backlog.')) return { title: PRACTICE.noBacklog, action: PRACTICE.noSpace };
  if (!why || why.startsWith('You have no board yet.')) return { action: PRACTICE.noSpace };
  return { action: why };
}

export function practiceAdvice(why: string | null): string {
  const { title, name, action } = actionFor(why);
  if (!title) return action;
  return name ? `${title} ${name}. ${action}` : `${title} ${action}`;
}

/** In the status line of a check: the day this call stops, or that the day has passed. */
export const stopsOn = (isoDay: string, passed: boolean): string => (passed ? `past its date, ${day(isoDay)}` : `stops ${day(isoDay)}`);

export const PROVE = {
  review: 'Review',
  askStopped: 'What stopped this check?',
  /** The day that this person's own Jira sent with the old answer. */
  sent: (on: string): string => `Jira sent: stops ${on}`,
  /** Time left before the catalogue date. */
  left: (days: number): string => `${number(days)} ${plural(days, 'day', 'days')} left`,
  stop: 'Stop',
  askTotal: 'How many items are in this backlog?',
  unit: (which: string, each: number) => {
    const items = plural(each, 'item', 'items');
    return which === '4' ? `${items} with no epic` : which === '2' ? `backlog ${items}` : items;
  },
  match: (total: number, which: string): string => `${number(total)} ${PROVE.unit(which, total)} in both versions.`,
  agree: 'Both versions agree.',
  askPlain: 'Do the old code and the new code agree?',
  /** The time of the first read, with its label. One status fact, like `50 rows`. */
  checked: (time: string): string => `Checked ${time}`,
  old: 'App today',
  swap: 'New address, no repair',
  swapResult: 'New address only',
  fixed: 'Repaired',
  pull: { old: 'Old', swap: 'Address only', fixed: "The pull request's version" },
  noTotal: 'No total',
  shortPage: (rows: number, total: number): string => `Your app would show ${number(rows)} of ${number(total)}.`,
  outOfSight: (n: number): string => `${number(n)} out of sight`,
  rows: (n: number): string => `${number(n)} ${plural(n, 'row', 'rows')}`,
  noNumber: 'Answered',
  failed: 'Failed',
  off: 'Off',
  asking: 'Asking your Jira',
  slow: 'Still asking. Jira can be slow.',
  ours: PROVE_OURS,
  ourCount: 'Our count',
  afterRemoval: {
    total: 'How many backlog items?', noEpic: 'Items without epics?', plain: 'Do both agree?',
    old: 'Old', swap: 'Address only', count: 'Recount',
  },
  /**
   * The key to the pictures of the board: what one square stands for. A stranger can't read them without it.
   * On the screen it is a drawn square and `scaleMark`, which costs the screen none of its words. This is read out.
   */
  scale: (each: number): string => each === 1 ? '1 square, 1 item' : `1 square, up to ${number(each)} items`,
  scaleMark: (each: number): string => each === 1 ? '= 1' : `≤ ${number(each)}`,
  /** One press for the whole proof: the answers again, both tests, then the receipt. */
  play: 'Play the proof',
  /**
   * The same test with an item that the person picks on the board of the repaired answer. The first line is the one
   * line of guidance. The other two are the board's name and the place the keys stand on, for a screen reader.
   */
  pick: 'Click any square.',
  pickLabel: 'Item to hide',
  place: (item: number): string => `Item ${number(item)}`,
  hide: 'Test it: hide one item',
  hiding: 'Hiding one item',
  lower: 'Test it: lower the count',
  putBack: 'Put it back',
  firstDifference: 'First difference',
  answerField: 'Answer field',
  /** Which item of a list differs, said the way a person counts. */
  firstItem: 'First item',
  item: 'Item',
  was: 'Old',
  is: 'New',
} as const;

/**
 * Asked once on our sample, before its second answer is shown: what a person expects of the change that Atlassian
 * names. The two answers to pick from are the number the app gives today and `PROVE.noTotal`.
 */
export const GUESS = {
  ask: 'Atlassian says: change the address. What will your app say?',
  right: 'You were right.',
  wrong: 'Not what you said.',
} as const;

/** Both tests replay one fresh read of Jira. The changes stay in the replay. */
export const TEST = {
  item: 'We hid one item from the repaired code.',
  pull: "We hid one item from the pull request's version.",
  /** The row is gone and the total did not move, so a look at the number alone would have passed. */
  itemSameTotal: (shown: number, caught: boolean) => `Both totals stayed at ${number(shown)}.${caught ? ' The item check noticed.' : ''}`,
  count: 'We played the count back one lower.',
  counted: 'The code only counted this item.',
  caught: 'Caught.',
  notCaught: 'The answer did not change. Not caught.',
  unavailable: 'Could not replay this test.',
} as const;

type Replay = { what: 'item' | 'count'; sameTotal: boolean; shown: number | null; caught: boolean; key?: string | null };

/** The sentence for one test with its last word, the way it is read out. */
export const tested = (test: Replay, picked?: number, pull = false): [string, string] => {
  const { what, sameTotal, caught } = test;
  const around = aroundKey(test, pull);
  const item = sameTotal && test.shown !== null ? `We hid one item. ${TEST.itemSameTotal(test.shown, caught)}` : pull ? TEST.pull : TEST.item;
  return [around ? `${around[0]} ${test.key}${around[1]}` : what === 'count' ? (picked === undefined ? TEST.count : TEST.counted) : item, caught ? TEST.caught : TEST.notCaught];
};

/**
 * The same sentence about the hidden item, as the words before and after its key. The key is the
 * person's own data, so a screen sets it apart. Null for a test that has no key to name.
 */
export const aroundKey = ({ what, sameTotal, key, shown, caught }: Replay, pull = false): [string, string] | null =>
  what !== 'item' || key == null ? null : sameTotal && shown !== null ? ['We hid', `. ${TEST.itemSameTotal(shown, caught)}`] : ['We hid', pull ? " from the pull request's version." : ' from the repaired code.'];

/**
 * A repair that gives the same answer before the day its call stops. The days are counted from today and that day.
 * The line is also the button that saves that day as a calendar file, and its name says so.
 */
export const EARLY = {
  ready: (days: number): string => `Ready ${number(days)} ${plural(days, 'day', 'days')} early`,
  file: 'before-it-breaks.ics',
  failed: 'Calendar unavailable.',
} as const;

/** The name of that button. The day stands without its year: the status line of the same screen has the whole date. */
export const addToCalendar = (isoDay: string): string => `Add ${day(isoDay).replace(/ \d{4}$/, '')} to my calendar`;

export const CHANGE = {
  ask: 'What changes in your code?',
  today: 'Today',
  fixed: 'Repaired',
  added: 'Added',
  removed: 'Removed',
  approximate: 'Atlassian calls this count approximate.',
  get: 'Get the patch',
  saved: 'Patch saved.',
  receipt: 'Show the receipt',
  receiptLabel: 'Receipt',
  hand: 'Hand it over',
} as const;

export const RECEIPT = {
  ask: 'Who can check this?',
  answer: 'Any phone can check it.',
  signed: 'Signed by our app. It shows this receipt was not changed. It does not prove our app is right.',
  open: 'Open the checker page',
  hand: 'Hand it over',
  none: 'This result has no receipt.',
  square: 'A square code that holds the receipt',
  print: 'Keep it flat. 8 cm or larger.',
  failed: 'The square code did not load.',
} as const;

export const HAND = {
  loading: 'Loading the handover...',
  failed: 'The handover did not load.',
  ask: 'Where should this go?',
  work: 'Make a Jira work item',
  track: 'Track the fix in Jira.',
  save: 'Download the code changes.',
  propose: 'Request review in',
  see: 'View',
  approve: 'Approve',
  reject: 'Cancel',
  /** The last screen of a work item: the word before its key, and what happens next. */
  made: 'Made',
  /** The same call already had an item in this space. Nothing was made and Jira kept that item's own text. */
  kept: 'Already in Jira',
  next: 'Close it after a new check.',
  rejected: 'Cancelled. Nothing was made.',
  /** The pull request: the way to it, the way to one that is open already, and its last screen. */
  pull: 'Open a pull request',
  seePull: 'See the pull request',
  pulled: 'Pull request',
  pullNext: 'A person reviews it. We never merge.',
  /** Asked when the page was not opened from a space. */
  space: 'Which space gets the work item?',
  /** Before the name of the space that is chosen, and the way to another one. */
  in: 'In',
  change: 'Change',
  search: 'Search for a space',
  /** A search that found none says only that. It never says that no space can take a work item. */
  noMatch: 'No space has that name.',
  noSpaces: 'You can make work items in no space here.',
  /** A call that an agent found. It is only a proposal until a person approves it. */
  agent: 'From your agent. Not approved.',
  review: 'Review',
  patch: CHANGE.get,
  noSpace: 'Open this page from a space to make a work item.',
  again: 'Start again',
} as const;

export const STOP = {
  allow: 'Jira is asking for your yes. Press Allow access.',
  noReply: WHY['not-finished'].say,
  failed: 'Our app did not answer.',
  retry: 'Try again',
  slow: 'Still working. This can take a moment.',
  gone: 'Atlassian disabled some calls here.',
} as const;

export const DETAILS = {
  open: 'Details',
  proofId: 'Proof id',
  copy: 'Copy',
  copied: 'Copied.',
  copyByHand: 'Copy the selected text.',
  approximate: 'Jira calls this count approximate.',
  countMatch: 'The one-by-one count must match for SAME.',
  again: HAND.again,
  question: 'The question',
  oldAddress: 'Old address',
  newAddress: 'New address',
  reads: 'Each read',
  /** One read as a line: how it ended, what it asked and got, how long it took, and its number when it has one. */
  read: (state: string, requests: number, items: number, ms: number, shown?: number | null): string =>
    `${state}, ${requests} ${plural(requests, 'request', 'requests')}, ${items} ${plural(items, 'item', 'items')}, ${ms} ms${shown == null ? '' : `, ${number(shown)}`}`,
  source: "Atlassian's words",
  readOn: 'Read on',
  noSource: 'We have no words from Atlassian for this call.',
  skipped: 'Files we skipped',
  held: 'Tick a file to send it after all.',
  sendTicked: 'Send the ticked files',
  unreadable: 'Calls we could not read',
  /** Addresses that the code makes while it runs. Only a check in which every request was seen says this. */
  watched: (calls: number): string => `We can't read the address of ${number(calls)} ${plural(calls, 'call', 'calls')} in this code. We watched every request of this check, and none went to another call that stops.`,
  points: 'Jira points, estimated',
  playback: 'We read Jira again. Only the replay hides an item.',
  /** What the code does that our checker has no way to run. If the checked code needs it, the result is NOT PROVEN. */
  cantFollow: "Our checker can't run",
  thenNotProven: 'If this code needs one, the result is not proven.',
  patch: 'Patch',
  recipe: 'Recipe',
} as const;

/** What Jira sent for the old and the new address, in Details. Names, numbers and headers only. */
export const SENT = {
  open: 'What Jira sent',
  status: 'Status',
  fields: 'Fields at the top',
  missing: 'Not in the new answer',
  rows: 'Rows',
  headers: 'Shutdown headers',
  ms: 'Each request, ms',
  hash: 'Answer hash, as on the receipt',
  none: 'none',
  /** A header whose value has a form that we do not know. Its name is ours, its value stays with us. */
  hidden: 'not shown',
  /** Names at the top that Atlassian's pages do not list. */
  unknown: (n: number): string => `${number(n)} not shown`,
  more: (n: number): string => `and ${number(n)} more`,
} as const;

/**
 * The daily read of Atlassian's own lists. It answers the question first, and never counts a list as read that was not.
 */
export const WATCH = {
  go: 'What changed at Atlassian',
  ask: 'What changed at Atlassian?',
  /** The answer when no change waits, before the day since which that is so. Without a day it stands alone. */
  nothing: 'Nothing new since',
  nothingPlain: 'Nothing new.',
  dropped: (n: number) => n === 1 ? '1 older change is no longer available.' : `${number(n)} older changes are no longer available.`,
  /** How many of the lists were read on the newest day, before that day. `all` is said only when some were not. */
  lists: (read: number, all: number): string => `${number(read)} of Atlassian's${read === all ? '' : ` ${number(all)}`} lists, read`,
  today: 'today',
  /** After the name of a list that was not read with the others, before the day of its last read. */
  lastReadOn: ', last read',
  /** Read out before the day that is struck through, and before the day that stands now. */
  was: 'Was',
  now: 'Now',
  /** Where a change has no day: nothing is made up. */
  noDate: 'No date',
  saw: 'We saw it',
  seen: 'Seen',
  sources: 'Lists we read',
  lastRead: 'Last read',
  failed: 'Not read on',
  old: 'This list was not read for two days.',
  back: OPEN.back,
} as const;

/** Atlassian's lists by the names a person knows. A list that is not here keeps the name it came with. */
export const LISTS: Record<string, string> = {
  'jira-platform-v3': 'Jira',
  'jira-software': 'Jira Software',
  jsm: 'Service Management',
  'jsm-ops': 'Service Management Operations',
  'confluence-v1': 'Confluence (old)',
  'confluence-v2': 'Confluence (new)',
  bitbucket: 'Bitbucket',
  feed: 'Changelog',
};

/** Atlassian's notice about searches over history. Every other notice that reaches a filter is about links and worklogs. */
const HISTORY_NOTICE = 'CHANGE-3652';

/** What a filter searches that a change reaches: history, or links and worklogs. One that does both counts as history. */
export type Reach = 'history' | 'limits';
export const reachOf = ({ changes }: { changes: string[] }): Reach => (changes.includes(HISTORY_NOTICE) ? 'history' : 'limits');

/**
 * A person's saved filters that a quiet change at Atlassian reaches. Nobody gets an error from such a change: the
 * filter just finds less. So the page says how many filters, which ones, and from which day. It never says how much
 * will be lost, and it never says that a lower count is because of the change.
 */
export const FILTERS = {
  ask: 'Your saved filters',
  count: 'Count now',
  reading: 'Reading your filters.',
  asking: PROVE.asking,
  /** Read out with each filter in place of its mark. */
  kinds: { history: 'History', limits: 'Links or worklogs' },
  noFilters: 'You have no saved filters.',
  unread: 'We could not read your filters.',
  /** Before the day of a notice, while that day is still to come, and once it has come. */
  from: 'From',
  since: 'Since',
  /** Said only when a count is lower than the one before and the new limit has started. Items can also be deleted. */
  fewer: 'Fewer items.',
  started: "Atlassian's new limit started on",
  kept: 'We keep each count for 90 days.',
  firstTen: 'We count the first 10 filters.',
  more: 'More filters that are reached',
  counted: (n: number): string => `Counted ${number(n)} ${plural(n, 'filter', 'filters')}.`,
} as const;

const filtersOf = (read: number, cut: boolean): string => `${cut ? 'the first' : 'your'} ${number(read)} ${plural(read, 'filter', 'filters')}`;
const looks = (n: number): string => `${plural(n, 'looks', 'look')} at history.`;
const searches = (n: number): string => `${plural(n, 'searches', 'search')} links or worklogs.`;

/**
 * The sentences with the numbers: how many of the filters we read are reached, by kind. `cut` is true when we did not
 * read every filter, and then nothing is said about "your" filters as a whole.
 */
export function filtersSay({ history, limits, read, cut }: { history: number; limits: number; read: number; cut: boolean }): string[] {
  if (read === 0) return [cut ? FILTERS.unread : FILTERS.noFilters];
  if (history + limits === 0) return [read === 1 && !cut ? 'Your filter is not hit.' : `None of ${filtersOf(read, cut)} is hit.`];
  if (history === 0) return [`${number(limits)} of ${filtersOf(read, cut)} ${searches(limits)}`];
  return [`${number(history)} of ${filtersOf(read, cut)} ${looks(history)}`, ...(limits > 0 ? [`${number(limits)} ${searches(limits)}`] : [])];
}

/**
 * The same in one short line, for a screen that is about something else: how many filters, before the day from which
 * the change holds. Only for at least one filter that is reached.
 */
export const filtersLine = (reached: number, started: boolean): string => `${number(reached)} saved ${plural(reached, 'filter', 'filters')}, ${started ? 'since' : 'from'}`;

/** How many filters we did not read. Without a number from Jira, only that there are more. */
export const filtersLeft = (notRead: number | null): string =>
  notRead === null ? 'More were not read.' : `${number(notRead)} more ${plural(notRead, 'was', 'were')} not read.`;

/** Refusals come from the engine with their fixed sentence. The page adds only where to go next. */
export const REFUSED_NEXT: Record<RefusalId, Next> = {
  X1: 'work', X2: 'work', X3: 'work', X4: 'work', X5: 'work', X6: 'other-app',
  X7: 'work', X8: 'work', X9: 'work', X10: 'work', X11: 'work', X12: 'other-app',
};

/** Words the product never uses about a result. */
export const NEVER = /\b(safe|certified|guaranteed?)\b/i;

/** Counts words the way the screen rule does: anything with a letter in it is a word. Numbers alone are data. */
export function countWords(text: string): number {
  return text.split(/\s+/).filter((part) => /\p{L}/u.test(part)).length;
}
