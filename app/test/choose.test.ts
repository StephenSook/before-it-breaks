import { describe, expect, it } from 'vitest';
import type { RunRecord } from '@bib/contracts';
import { mayStart, nextStep, worthAnotherTry } from '../src/proof/choose.ts';

describe('the order of a check', () => {
  const read = (answer = 'a', state: RunRecord['state'] = 'ok') => ({ state, answerSha256: answer }) as RunRecord;
  it('old, swap, new, old2, our count, old3, swap2, and new2 only for a difference or a failure', () => {
    const order = (fresh: RunRecord, holdsTotal: boolean) => {
      const reads: Parameters<typeof nextStep>[0] = {};
      const steps = [];
      let walked = false;
      for (;;) {
        const step = nextStep(reads, walked, { holdsTotal });
        steps.push(step);
        if (step === 'finish') return steps.join(' ');
        if (step === 'walk') walked = true;
        else {
          expect(mayStart(step, reads)).toBe(true);
          reads[step] = step === 'new' || step === 'new2' ? fresh : read();
        }
      }
    };
    expect(order(read(), true)).toBe('old swap new old2 walk old3 swap2 finish');
    expect(order(read(), false)).toBe('old swap new old2 old3 swap2 finish');
    expect(order(read('b'), false)).toBe('old swap new old2 old3 swap2 new2 finish');
    expect(order(read('a', 'error'), false)).toBe('old swap new old2 old3 swap2 new2 finish');
  });

  it('does not start a read before the ones that it follows', () => {
    expect((['old', 'swap', 'new', 'old2', 'old3', 'swap2', 'new2', 'control'] as const).filter((which) => mayStart(which, {}))).toEqual(['old']);
    expect(mayStart('old2', { old: read() })).toBe(false);
    expect(mayStart('old3', { old: read(), new: read() })).toBe(false);
  });

  it('tries again by itself only when the data moved, and at most five times', () => {
    expect([1, 4, 5].map((tries) => worthAnotherTry({ reason: 'data-moved' }, tries))).toEqual([true, true, false]);
    expect((['different-twice', 'read-failed', 'same', 'need-not-tested'] as const).map((reason) => worthAnotherTry({ reason }, 1))).toEqual([false, false, false, false]);
  });
});
