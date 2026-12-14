import { describe, expect, it } from 'vitest';
import { plainOf } from '../src/difference.ts';

describe('the first difference, read for a person', () => {
  it('names the item of a list by its number, counted from 1', () => {
    expect(plainOf({ path: 'next[0].key', old: '"PLAT-33255"', new: '"PLAT-33256"' })).toEqual({ item: 1, old: 'PLAT-33255', new: 'PLAT-33256' });
    expect(plainOf({ path: 'keys[11]', old: '"DEMO-1"', new: '"DEMO-2"' }).item).toBe(12);
    // The last list in the place is the one a person looks at.
    expect(plainOf({ path: 'pages[2].issues[4].fields.summary', old: '"a"', new: '"b"' }).item).toBe(5);
  });

  it('names no item when the place is not in a list', () => {
    expect(plainOf({ path: 'total', old: '4641', new: '50' })).toEqual({ item: null, old: '4641', new: '50' });
    expect(plainOf({ path: 'the whole answer', old: 'a list of 2', new: 'not there' }).item).toBeNull();
  });

  it('keeps the quote marks when they are the difference', () => {
    expect(plainOf({ path: 'total', old: '4641', new: '"4641"' })).toMatchObject({ old: '4641', new: '"4641"' });
    expect(plainOf({ path: 'due', old: 'null', new: '"null"' })).toMatchObject({ old: 'null', new: '"null"' });
  });

  it('shows text as it is, also with a quote mark or page code inside', () => {
    expect(plainOf({ path: 'name', old: '"say \\"hi\\""', new: '"<b>"' })).toMatchObject({ old: 'say "hi"', new: '<b>' });
    expect(plainOf({ path: 'name', old: '"cut off', new: '"x"' })).toMatchObject({ old: '"cut off', new: '"x"' });
    expect(plainOf({ path: 'name', old: '"bad \\q"', new: '"x"' })).toMatchObject({ old: 'bad \\q', new: 'x' });
  });
});
