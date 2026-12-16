// The verdict, in JavaScript, written from the rules table. Tests use it until the Rust version lands.
// One function per rule, in the order of the table. The first rule that answers wins. Any doubt is NOT PROVEN.
import { createHash } from 'node:crypto';
import { canonical, firstDifference } from './canonical.mjs';

const OLD = ['old', 'old2', 'old3'];
const NEW = ['new', 'new2'];
const NEEDED = ['old', 'new', 'old2', 'old3'];
const PINNED = [
  'attemptId',
  'who',
  'argsSha256',
  'oldExecutedSha256',
  'swapExecutedSha256',
  'newExecutedSha256',
  'sourceSha256',
  'patchSha256',
  'targetSha256',
];

const notProven = (reason, say) => ({ result: 'NOT PROVEN', reason, say });

/** The rules, in order. Each gets the same facts and gives an answer or nothing. */
export const RULES = [
  notPinned,
  readMissing,
  triedToChangeJira,
  readsSavedSettings,
  oldCallGone,
  readFailed,
  wrongQuestion,
  notComparable,
  dataMoved,
  ourCountFailed,
  ourCountDisagrees,
  needNotTested,
  controlNotCaught,
  sameAnswer,
  differentTwice,
  differenceNotRepeated,
];

/**
 * For the repair, `runs` holds old, new, old2, old3, the `control` reads and sometimes new2. For the address-only
 * version, call this again with its reads named `new` and `new2`. Reads named `swap` and `swap2` play no part here.
 * `rules` is there for one test: take a rule out, and the golden table must notice.
 */
export function verdict(pins, needs, runs, walk, rules = RULES) {
  const facts = gather(pins, needs, runs, walk);
  for (const rule of rules) {
    const found = rule(facts);
    if (!found) continue;
    const out = { ...found, cautions: cautions(facts), scope: pins.scope, control: controlState(facts) };
    const [old, changed] = [facts.first('old')?.answerText, facts.first('new')?.answerText];
    const difference = found.result === 'DIFFERENT' && old && changed ? firstDifference(old, changed) : null;
    return difference ? { ...out, firstDifference: difference } : out;
  }
  throw new Error('The last rule always answers.');
}

function gather(pins, needs, runs, walk) {
  const reads = runs.filter((run) => OLD.includes(run.which) || NEW.includes(run.which));
  return {
    pins,
    needs: [...new Set(['not-empty', ...needs])],
    walk: walk ?? null,
    reads,
    // The reads with something hidden count in no rule but their own.
    controls: runs.filter((run) => run.which === 'control'),
    olds: reads.filter((run) => OLD.includes(run.which)),
    news: reads.filter((run) => NEW.includes(run.which)),
    first: (which) => reads.find((run) => run.which === which),
  };
}

// 1
function notPinned({ pins }) {
  if (pins.unread > 0) return notProven('not-pinned', 'We could not read part of this code, so we did not check it.');
  if (pins.mustCatch.length === 0) return notProven('not-pinned', 'We do not know what to hide to test this check. Start a new check.');
  if (PINNED.some((name) => !pins[name])) return notProven('not-pinned', 'Something in this check was not written down first. Start a new check.');
}

// 2
function readMissing({ pins, reads }) {
  const say = (what) => notProven('read-missing', `${what} Start a new check.`);
  const count = (which) => reads.filter((run) => run.which === which).length;
  if (NEEDED.some((which) => count(which) === 0)) return say('One of the reads is missing.');
  if ([...NEEDED, 'new2'].some((which) => count(which) > 1)) return say('One of the reads is there twice.');
  if (reads.some((run) => run.state === 'cut')) return say('One of the reads was cut short.');
  if (reads.some((run) => run.attemptId !== pins.attemptId)) return say('One of the reads is from another check.');
  if (reads.some((run) => run.who !== pins.who)) return say('The person or the permissions changed between the reads.');
  if (reads.some((run) => run.argsSha256 !== pins.argsSha256)) return say('One of the reads used another input.');
  if (reads.some((run) => run.now !== pins.now || run.seed !== pins.seed)) return say('One of the reads used another clock or other random numbers.');
  if (reads.some((run) => run.executedSha256 !== (OLD.includes(run.which) ? pins.oldExecutedSha256 : pins.newExecutedSha256))) {
    return say('One of the reads ran other code than the code we wrote down.');
  }
  if (reads.some((run) => NEW.includes(run.which) && run.patchSha256 !== pins.patchSha256)) return say('One of the reads used another change.');
  if (reads.some((run) => run.state === 'ok' && !answerStands(run))) return say('We can no longer be sure of one of the answers.');
}

/** There must be a whole hash or a reason why there is none, and the text, when we still have it, must give that hash. */
function answerStands(run) {
  if (run.notComparable) return true;
  if (!/^[0-9a-f]{64}$/.test(run.answerSha256 ?? '')) return false;
  if (run.answerText === undefined) return true; // too big to keep, so the hash our own step wrote stands
  const found = canonical(run.answerText);
  return found.ok && hashOf(found.text) === run.answerSha256;
}

const hashOf = (text) => createHash('sha256').update(text).digest('hex');

// 3
function triedToChangeJira({ reads }) {
  const wanted = reads.flatMap((run) => run.wantedWrites.map((write) => `${write.method} ${write.path}`));
  if (wanted.length === 0) return;
  return notProven('tried-to-change-jira', `This code tried to change Jira. We sent none of it: ${[...new Set(wanted)].join(', ')}.`);
}

function readsSavedSettings({ reads }) {
  if (reads.some((run) => run.readStorage)) return notProven('reads-saved-settings', 'This code reads its own saved settings, which we cannot see.');
}

// 4
function oldCallGone({ reads }) {
  if (reads.some((run) => run.failures.some((failure) => failure.role === 'old-call' && failure.status === 410))) {
    return notProven('old-call-gone', 'Jira has switched the old call off here, so there is nothing left to compare with.');
  }
}

// 5
function readFailed({ reads, news }) {
  const bad = reads.filter((run) => run.state !== 'ok' || run.failures.length > 0 || run.refusals.length > 0);
  if (bad.length === 0) return;
  const onlyNew = bad.length === 2 && bad.every((run) => news.includes(run));
  return notProven('read-failed', onlyNew ? 'Only the new code failed, twice. Look at its error, then check again.' : 'A read failed, so equal answers would prove nothing. Check again.');
}

// 6
function wrongQuestion({ pins, reads, olds }) {
  const say = (what) => notProven('wrong-question', `${what} Start a new check.`);
  for (const run of reads) {
    if (olds.includes(run) ? !run.usedOld || run.usedNew : !run.usedNew || run.usedOld) return say('One of the reads did not use the call it should.');
    if (run.targetsSha256.length === 0 || run.targetsSha256.some((target) => target !== pins.targetSha256)) {
      return say('One of the reads asked about another board, query or filter.');
    }
  }
}

// 6b
function notComparable({ reads }) {
  const odd = reads.find((run) => run.notComparable);
  if (odd) return notProven('not-comparable', `We cannot compare this answer, because it holds ${odd.notComparable}.`);
}

// 7
function dataMoved({ olds }) {
  if (new Set(olds.map((run) => run.answerSha256)).size > 1) return notProven('data-moved', 'The data moved while we were checking. Check again.');
}

// 8
function ourCountFailed({ pins, walk, olds }) {
  if (!pins.holdsTotal) return;
  const say = (what) => notProven('our-count-failed', `${what} Check again.`);
  if (!walk) return say('We did not count the items ourselves.');
  if (walk.attemptId !== pins.attemptId || walk.who !== pins.who || walk.targetSha256 !== pins.targetSha256) return say('Our own count belongs to another check, person or board.');
  if (walk.failures > 0) return say('Our own count could not read every page.');
  if (walk.ended !== 'isLast' && walk.ended !== 'empty-page') return say('Our own count stopped before the end.');
  if (walk.items !== walk.uniqueIds) return say('Our own count met the same item twice.');
  if (olds.some((run) => run.jiraTotal === undefined)) return say('Jira gave no total in one of the reads.');
}

// 9
function ourCountDisagrees({ pins, walk, olds }) {
  if (!pins.holdsTotal || olds.every((run) => run.jiraTotal === walk.uniqueIds)) return;
  return notProven('our-count-disagrees', `We counted ${walk.uniqueIds} ourselves, and the old call gave another number. Check again.`);
}

const newAgrees = ({ news, first }) => news.every((run) => run.answerSha256 === first('old').answerSha256);

// 10
function needNotTested(facts) {
  if (!newAgrees(facts)) return;
  const missing = facts.needs.filter((need) => need === 'walk-request-count' || !facts.olds.every((run) => run.covers.includes(need)));
  if (!missing.includes('not-empty') && !notEmpty(facts)) missing.unshift('not-empty');
  const next = missing.includes('walk-request-count')
    ? 'Each page starts over.'
    : 'Pick a bigger one.';
  if (missing.length > 0) return notProven('need-not-tested', `The answers match, but this data never tested ${missing.map((need) => NEED_WORDS[need]).join(' or ')}. ${next}`);
}

/**
 * Every read must have seen something: an item, or a number of 1 or more from Jira. A code that only asks for a number
 * gets no items, and that is fine. But new code that uses the list or counts pages must have got items.
 */
function notEmpty({ pins, olds, news }) {
  const some = (run) => run.items > 0 || run.jiraTotal >= 1;
  const enough = pins.mustCatch.includes('item') ? (run) => run.items > 0 : some;
  return olds.every(some) && news.every((run) => run.covers.includes('not-empty') && enough(run));
}

const NEED_WORDS = {
  'not-empty': 'a list with items in it',
  'total-over-one-page': 'a total bigger than one page',
  'two-pages': 'a second page',
  'walk-request-count': 'extra requests on larger lists',
  'zero-and-some': 'both an empty list and a full one',
  'fields-present': 'every field the code reads',
  'scope-seen': 'both kinds of workflow',
};

// 10b
function controlNotCaught(facts) {
  if (!newAgrees(facts) || controlState(facts) === 'caught') return;
  const missed = facts.pins.mustCatch.filter((kind) => !caught(facts, kind));
  const ranWell = missed.every((kind) => hiddenRead(facts, kind));
  if (!ranWell) return notProven('control-not-caught', 'The test that must fail did not run the way it should. Check again.');
  return notProven(
    'control-not-caught',
    missed.includes('item')
      ? "We hid one item and the answer did not change, so this check can't see a lost item."
      : "We took one off the count and the answer did not change, so this check can't see a wrong total.",
  );
}

/** The one read that hid this kind of thing, if it really is the new code again with only that thing hidden. */
function hiddenRead({ pins, controls, first }, kind) {
  const [run, another] = controls.filter((one) => one.hid?.what === kind);
  const changed = first('new');
  if (!run || another || !changed) return undefined;
  const sameRun = ['attemptId', 'who', 'argsSha256', 'now', 'seed', 'executedSha256', 'patchSha256'].every((name) => run[name] === changed[name]);
  const { inCall, role, position, tried } = run.hid;
  const hidSomething = inCall !== '' && tried >= 1 && position >= 1 && (role === 'new-call' || role === 'count-call');
  return sameRun && sound(run, pins) && hidSomething && tookAway(kind, run, changed) ? run : undefined;
}

/** A read that stands on its own: it finished, it has a real answer, and it did nothing that the rules above refuse. */
function sound(run, pins) {
  return (
    run.state === 'ok' &&
    !run.notComparable &&
    answerStands(run) &&
    run.failures.length === 0 &&
    run.refusals.length === 0 &&
    run.wantedWrites.length === 0 &&
    !run.readStorage &&
    run.usedNew &&
    !run.usedOld &&
    run.targetsSha256.length > 0 &&
    run.targetsSha256.every((target) => target === pins.targetSha256)
  );
}

/** Another answer is not enough. The read itself must have got one item less, or a lower count from Jira. */
function tookAway(kind, run, changed) {
  if (kind === 'item') return run.items < changed.items;
  return changed.jiraTotal > 0 && run.jiraTotal < changed.jiraTotal;
}

function caught(facts, kind) {
  const [run, changed] = [hiddenRead(facts, kind), facts.first('new')];
  return run !== undefined && sound(changed, facts.pins) && run.answerSha256 !== changed.answerSha256;
}

function controlState(facts) {
  if (facts.controls.length === 0) return 'not-run';
  const { mustCatch } = facts.pins;
  return mustCatch.length > 0 && mustCatch.every((kind) => caught(facts, kind)) ? 'caught' : 'not-caught';
}

// 11
function sameAnswer(facts) {
  if (newAgrees(facts)) return { result: 'SAME', reason: 'same', say: 'The old code and the new code gave the same answer.' };
}

// 12
function differentTwice({ first }) {
  const [old, one, two] = [first('old'), first('new'), first('new2')];
  if (two && one.answerSha256 === two.answerSha256 && one.answerSha256 !== old.answerSha256) {
    return { result: 'DIFFERENT', reason: 'different-twice', say: 'The new code gave another answer, twice. Do not ship this change.' };
  }
}

// 13
function differenceNotRepeated() {
  return notProven('difference-not-repeated', 'We saw a difference, but it did not come back the same way twice. Check again.');
}

/** In the order of the type. */
function cautions({ pins, reads, news }) {
  const out = [];
  if (reads.some((run) => run.codeAskedAs !== 'user')) out.push('asked-as-you-not-as-the-app');
  if (news.some((run) => run.usedCount)) out.push('count-is-approximate');
  if (pins.scope === 'call') out.push('call-only');
  return out;
}
