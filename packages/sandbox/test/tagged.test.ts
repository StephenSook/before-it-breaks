import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { checkTagged } from '../src/tagged.ts';

describe('the text that comes back from the box', () => {
  it.each([
    ['["s","a"]', true], ['["s",""]', true], ['["n","4641"]', true], ['["n","-0"]', true], ['["n","NaN"]', true], ['["n","Infinity"]', true], ['["n","-Infinity"]', true],
    ['["n","1.5"]', true], ['["n","5.9604644775390625e-8"]', true], ['["n","-1e-7"]', true], ['["n","9007199254740991"]', true],
    ['["b",true]', true], ['["z"]', true], ['["u"]', true], ['["d","2026-12-13T00:00:00.000Z"]', true], ['["d","+010000-01-01T00:00:00.000Z"]', true],
    ['["a",[]]', true], ['["a",[["z"],["u"]]]', true], ['["o",[]]', true], ['["o",[["a",["z"]],["__proto__",["n","1"]]]]', true],
    ['["x","a Map"]', false], ['["a",[["o",[["a",["x","a Set"]]]]]]', false],
  ])('%s is good, and can be compared: %s', (text, comparable) => {
    expect(checkTagged(text)).toEqual({ comparable });
  });

  it.each([
    '', 'null', '5', '{}', '[]', '["s"]', '["s",5]', '["s","a","b"]', '["s","\\ud800"]', '["n",4641]', '["n",""]', '["n","abc"]', '["n","0x1f"]', '["n"," 1"]', '["n","1_000"]',
    '["n","9007199254740992"]', '["n","1e21"]', '["n","+1"]', '["n","01"]', '["b","true"]', '["b",1]', '["z",null]', '["u",1]', '["d","2026-12-13"]', '["d","no"]', '["d",5]',
    '["a"]', '["a",{}]', '["a",[5]]', '["a",[["s"]]]', '["o",{}]', '["o",[["a"]]]', '["o",[[5,["z"]]]]', '["o",[["a",["z"]],["a",["u"]]]]', '["o",[["a",["z"],1]]]', '["o",[["\\ud800",["z"]]]]',
    '["x"]', '["x",""]', '["x",5]', '["y","a"]', '["S","a"]', '["toString"]', '["s","a"] ', '["s", "a"]', '["s","a"]["z"]', `${'["a",['.repeat(64)}["z"]${']]'.repeat(64)}`,
  ])('%s is not', (text) => {
    expect(checkTagged(text)).toBeNull();
  });

  it('is good at the greatest depth that the reader can follow', () => {
    expect(checkTagged(`${'["a",['.repeat(60)}["z"]${']]'.repeat(60)}`)).toEqual({ comparable: true });
  });

  it('never throws', () => {
    const part = fc.constantFrom('[', ']', '"a"', '"s"', '"o"', '"n"', ',', '1', 'null', '{', '}', '"');
    fc.assert(fc.property(fc.array(part, { maxLength: 20 }), (parts) => {
      checkTagged(parts.join(''));
    }), { seed: 20261214, numRuns: 20_000 });
  });
});
