import type { CallFacts, Catalogue, PageCalls, RunRecord, Tagged, Verdict, Walk } from '@bib/contracts';
import { movedEntries } from '../../../packages/catalogue/src/index.ts';
import type { Asked, Kept, Proof } from '../store/index.ts';

export type MovedResult = NonNullable<Awaited<ReturnType<PageCalls['finishProof']>>['moved']>;

// Use the existing pair of addresses to recognize the new call and its matching count.
export function knownEntry(catalogue: Catalogue, facts: CallFacts | undefined) {
  const key = facts?.call.entryId;
  const original = facts?.alreadyMoved ? movedEntries(catalogue.entries).find((one) => one.id === key)?.replaces : key;
  return catalogue.entries.find(({ id }) => id === original);
}

// We have no earlier total to look for. Never guess from a coincidentally equal number.
export function movedTotalAt(answer: Tagged): string[] | null {
  if (answer[0] === 'n') return [];
  if (answer[0] !== 'o') return null;
  const totals = answer[1].filter(([name, value]) =>
    /^(total|count|totalIssues|found|totalCount|totalResults|totalFound)$/i.test(name) && value[0] === 'n');
  return totals.length === 1 ? [totals[0]![0]] : null;
}

export const noComparison: Verdict = {
  result: 'NOT PROVEN', reason: 'wrong-question', say: 'There is no earlier Jira answer to compare.',
  scope: 'code', control: 'not-run', cautions: ['count-is-approximate'],
};

export function compareMoved(
  { pins, origin, planted }: Proof, { old, new: fixed }: { old?: Kept; new?: Kept },
  asked: Asked | undefined, walk: Walk | undefined,
): MovedResult {
  const failed = (why: string): MovedResult => ({ result: 'NOT PROVEN', why });
  if (origin !== 'live' || planted || pins.unread || pins.scope !== 'code' || !old || !fixed || !asked?.walkPath ||
      !asked.targetSha256 || !walk || walk.who !== pins.who || walk.attemptId !== pins.attemptId ||
      walk.targetSha256 !== asked.targetSha256 || walk.failures || walk.pages < 1 ||
      !['isLast', 'empty-page'].includes(walk.ended) || walk.items !== walk.uniqueIds) {
    return failed('We could not count every ID on the same list.');
  }
  const valid = (run: RunRecord, which: 'old' | 'new' | 'control') =>
    run.which === which && run.state === 'ok' && run.answerSha256 && !run.notComparable &&
    run.who === pins.who && run.attemptId === pins.attemptId && run.now === pins.now && run.seed === pins.seed &&
    run.argsSha256 === pins.argsSha256 && run.codeAskedAs === old.run.codeAskedAs &&
    run.executedSha256 === (which === 'old' ? pins.oldExecutedSha256 : pins.newExecutedSha256) &&
    run.patchSha256 === (which === 'old' ? undefined : pins.patchSha256) &&
    run.usedNew && !run.usedOld && run.usedCount === (which !== 'old') &&
    !run.readStorage && !run.refusals.length && !run.wantedWrites.length && !run.failures.length &&
    run.targetsSha256.length === 1 && run.targetsSha256[0] === asked.targetSha256;
  if (!valid(old.run, 'old') || !valid(fixed.run, 'new') || !old.page || !fixed.page || old.page.ids !== fixed.page.ids ||
      old.page.last !== fixed.page.last || old.run.items !== fixed.run.items || old.run.items > walk.uniqueIds) {
    return failed('The two reads did not give us the same list as you.');
  }
  if (walk.uniqueIds === old.run.items) return failed('Try a list with more than one page.');
  if (old.page.last) return failed('The list changed while we counted it. Try again.');
  const app = old.shown;
  const repaired = fixed.shown;
  if (old.run.items < 1 || !asked.totalAt || app === null || repaired === null || repaired !== fixed.run.jiraTotal ||
      !Number.isSafeInteger(app) || app < 0 || !Number.isSafeInteger(repaired) || repaired < 0) {
    return failed('We could not read one total from each answer.');
  }
  // Jira's count was asked before ours. When the two are not the same, the list changed or Jira is late, so no number is sure.
  if (repaired !== walk.uniqueIds) return failed('The list changed while we counted it. Try again.');
  const caught = pins.mustCatch.includes('count') && pins.mustCatch.every((what) =>
    fixed.controls?.some(({ run, shown }) => {
      const hide = run.hid;
      if (!valid(run, 'control') || !hide || hide.what !== what || !hide.inCall || hide.tried < 1 ||
          run.answerSha256 === fixed.run.answerSha256) return false;
      return what === 'item'
        ? hide.role === 'new-call' && run.items === fixed.run.items - 1 && run.jiraTotal === repaired
        : hide.role === 'count-call' && hide.position === repaired && run.jiraTotal === repaired - 1 && shown === repaired - 1;
    }));
  if (!caught) return failed('The repair missed a change we made to the answer.');
  const counted = walk.uniqueIds;
  return { result: app === counted ? 'agrees' : 'differs', app, counted, repaired };
}
