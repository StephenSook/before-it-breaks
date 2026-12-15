import { describe, expect, it } from 'vitest';
import { saidBy, wantsAccess } from '../src/calls.ts';

// What a person reads when a call to our backend fails.
describe('the sentence of a failure', () => {
  const ours = 'We found no Jira calls in the code we read.';

  it('is ours, also after the words that Forge puts before it in a real Jira', () => {
    expect(saidBy(new Error(ours))).toBe(ours);
    expect(saidBy(new Error(`There was an error invoking the function - ${ours}`))).toBe(ours);
  });

  it('is never a code, a line of a program or page code', () => {
    for (const message of ['404', 'TypeError: x is not a function', '<b>Something went wrong here.</b>', 'There was an error invoking the function - 500', '']) {
      expect(saidBy(new Error(message))).toBeUndefined();
    }
  });

  it('is never Jira asking for access', () => {
    const access = Object.assign(new Error('Authentication required'), { code: 'NEEDS_AUTHENTICATION_ERR' });
    expect(wantsAccess(access)).toBe(true);
    expect(wantsAccess(new Error(ours))).toBe(false);
  });
});
