// The verdict, in JavaScript, written from the rules table. Tests use it until the Rust version lands.
// One function per rule, in the order of the table. The first rule that answers wins. Any doubt is NOT PROVEN.
import { canonical, firstDifference } from './canonical.mjs';

const OLD = ['old', 'old2', 'old3'];
const SWAP = ['swap', 'swap2'];
const NEW = ['new', 'new2'];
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

/** `rules` is there for one test: take a rule out, and the golden table must notice. */
export function verdict(pins, needs, runs, walk, rules = RULES) {
  const facts = gather(pins, needs, runs, walk);
  for (const rule of rules) {
    const found = rule(facts);
    if (!found) continue;
    const out = { ...found, cautions: cautions(facts), scope: pins.scope, control: controlState(facts) };
    if (found.result === 'DIFFERENT') out.firstDifference = firstDifference(facts.first('old').answerText, facts.first('new').answerText);
    return out;
  }
  throw new Error('The last rule always answers.');
}

function gather(pins, needs, runs, walk) {
  // The read with the hidden item counts in no rule but its own.
  const reads = runs.filter((run) => run.which !== 'control');
  const controls = runs.filter((run) => run.which === 'control');
  // We work out every answer again from the text. A stored hash is never trusted.
  const answers = new Map(runs.map((run) => [run, typeof run.answerText === 'string' ? canonical(run.answerText) : null]));
  return {
    pins,
    needs: [...new Set(['not-empty', ...needs])],
    walk: walk ?? null,
    reads,
    controls,
    olds: reads.filter((run) => OLD.includes(run.which)),
    news: reads.filter((run) => NEW.includes(run.which)),
    first: (which) => reads.find((run) => run.which === which),
    answer: (run) => answers.get(run),
    text: (run) => answers.get(run)?.text,
  };
}

// 1
function notPinned({ pins }) {
  if (pins.unread > 0) return notProven('not-pinned', 'We could not read part of this code, so we did not check it.');
  if (PINNED.some((name) => !pins[name])) return notProven('not-pinned', 'Something in this check was not written down first. Start a new check.');
}

// 2
function readMissing({ pins, reads, first }) {
  const say = (what) => notProven('read-missing', `${what} Start a new check.`);
  if (!first('old') || !first('new') || !first('old2')) return say('One of the reads is missing.');
  if (new Set(reads.map((run) => run.which)).size !== reads.length) return say('One of the reads is there twice.');
  if (reads.some((run) => run.state === 'cut')) return say('One of the reads was cut short.');
  if (reads.some((run) => run.attemptId !== pins.attemptId)) return say('One of the reads is from another check.');
  if (reads.some((run) => run.who !== pins.who)) return say('The person or the permissions changed between the reads.');
  if (reads.some((run) => run.argsSha256 !== pins.argsSha256)) return say('One of the reads used another input.');
  if (reads.some((run) => run.executedSha256 !== pinnedBytes(pins, run.which))) return say('One of the reads ran other code than the code we wrote down.');
}

function pinnedBytes(pins, which) {
  if (OLD.includes(which)) return pins.oldExecutedSha256;
  if (SWAP.includes(which)) return pins.swapExecutedSha256;
  return pins.newExecutedSha256;
}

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
function oldCallGone({ olds }) {
  if (olds.some((run) => run.failures.some((failure) => failure.status === 410))) {
    return notProven('old-call-gone', 'Jira has switched the old call off here, so there is nothing left to compare with.');
  }
}

// 5
function readFailed({ reads }) {
  const bad = reads.filter((run) => run.state !== 'ok' || typeof run.answerText !== 'string' || run.failures.length > 0 || run.refusals.length > 0);
  if (bad.length === 0) return;
  const onlyNew = bad.every((run) => NEW.includes(run.which));
  return notProven('read-failed', onlyNew ? 'Only the new code failed. Look at its error, then check again.' : 'A read failed, so equal answers would prove nothing. Check again.');
}

// 6
function wrongQuestion({ pins, reads }) {
  const say = (what) => notProven('wrong-question', `${what} Start a new check.`);
  for (const run of reads) {
    const old = OLD.includes(run.which);
    if (old ? !run.usedOld || run.usedNew : !run.usedNew || run.usedOld) return say(old ? 'The old code did not use the old call.' : 'The new code did not use only the new call.');
    if (run.targetsSha256.length === 0 || run.targetsSha256.some((target) => target !== pins.targetSha256)) return say('One read asked about another board, query or filter.');
  }
}

// Between 6 and 7: an answer with no exact text can never be called the same.
function notComparable({ reads, answer }) {
  const odd = reads.map(answer).find((found) => !found.ok);
  if (odd) return notProven('not-comparable', `We cannot compare this answer, because ${odd.why}.`);
}

// 7
function dataMoved({ olds, text }) {
  if (new Set(olds.map(text)).size > 1) return notProven('data-moved', 'The data moved while we were checking. Check again.');
}

// 8
function ourCountFailed({ pins, walk }) {
  if (!pins.holdsTotal) return;
  const say = (what) => notProven('our-count-failed', `${what} Check again.`);
  if (!walk) return say('We did not count the items ourselves.');
  if (walk.ended !== 'isLast') return say('Our own count stopped before the end.');
  if (walk.items !== walk.uniqueIds) return say('Our own count met the same item twice.');
}

// 9
function ourCountDisagrees({ pins, walk, first, text }) {
  if (!pins.holdsTotal) return;
  const totals = totalsIn(JSON.parse(text(first('old'))));
  if (totals.length > 0 && totals.every((total) => total === String(walk.uniqueIds))) return;
  return notProven('our-count-disagrees', `We counted ${walk.uniqueIds} ourselves, and the old code gave another number. Check again.`);
}

/** Every number under the name `total`, or the answer itself when it is one number. */
function totalsIn(node) {
  const found = [];
  const look = ([kind, held], name) => {
    if (kind === 'n' && (name === 'total' || node[0] === 'n')) found.push(held);
    if (kind === 'a') held.forEach((item) => look(item, ''));
    if (kind === 'o') held.forEach(([inner, value]) => look(value, inner));
  };
  look(node, '');
  return found;
}

const newAgrees = ({ news, first, text }) => news.every((run) => text(run) === text(first('old')));

// 10. Only the old reads can show that the data tested a need: each need is about the call being replaced.
function needNotTested(facts) {
  if (!newAgrees(facts)) return;
  const missing = facts.needs.filter((need) => !facts.olds.every((run) => run.covers.includes(need)));
  if (missing.length > 0) return notProven('need-not-tested', `The answers match, but this data never tested ${missing.map((need) => NEED_WORDS[need]).join(', ')}. Pick a bigger one.`);
}

const NEED_WORDS = {
  'not-empty': 'a list with items in it',
  'total-over-one-page': 'a total bigger than one page',
  'two-pages': 'a second page',
  'zero-and-some': 'both an empty list and a full one',
  'fields-present': 'every field the code reads',
  'scope-seen': 'both kinds of workflow',
};

// 10b
function controlNotCaught(facts) {
  const state = controlState(facts);
  if (!newAgrees(facts) || state === 'caught') return;
  if (state === 'not-run') return notProven('control-not-caught', 'We did not run the test that must fail. Check again.');
  const [run] = facts.controls;
  const unchanged = run.hid !== undefined && facts.text(run) === facts.text(facts.first('new'));
  return notProven(
    'control-not-caught',
    unchanged
      ? "We hid one item and the answer did not change, so this check can't see a lost item."
      : 'The test that must fail did not run the way it should. Check again.',
  );
}

function controlState({ pins, controls, first, answer, text }) {
  if (controls.length === 0) return 'not-run';
  const [run] = controls;
  const ran =
    controls.length === 1 &&
    run.state === 'ok' &&
    run.failures.length === 0 &&
    run.refusals.length === 0 &&
    run.hid !== undefined &&
    run.attemptId === pins.attemptId &&
    run.who === pins.who &&
    run.argsSha256 === pins.argsSha256 &&
    run.executedSha256 === pins.newExecutedSha256;
  if (!ran || !answer(run)?.ok || !first('new') || !answer(first('new'))?.ok) return 'not-caught';
  return text(run) === text(first('new')) ? 'not-caught' : 'caught';
}

// 11
function sameAnswer(facts) {
  if (newAgrees(facts)) return { result: 'SAME', reason: 'same', say: 'The old code and the new code gave the same answer.' };
}

// 12
function differentTwice({ first, text }) {
  const [one, two] = [first('new'), first('new2')];
  if (one && two && text(one) === text(two) && text(one) !== text(first('old'))) {
    return { result: 'DIFFERENT', reason: 'different-twice', say: 'The new code gave another answer, twice. Do not ship this change.' };
  }
}

// 13
function differenceNotRepeated() {
  return notProven('difference-not-repeated', 'We saw a difference, but it did not come back the same way twice. Check again.');
}

function cautions({ pins, reads }) {
  const out = [];
  if (reads.some((run) => run.codeAskedAs !== 'user')) out.push('asked-as-you-not-as-the-app');
  if (pins.scope === 'call') out.push('call-only');
  return out;
}
