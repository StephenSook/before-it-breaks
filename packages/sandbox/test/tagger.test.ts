import { types } from 'node:util';
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import type { Tagged } from '@bib/contracts';
import { makeTagger } from '../src/inside/tagger.ts';

/** In the box the engine names each object. In Node we ask `node:util`, which code can't fake either. */
const kind = (value: object): string =>
  types.isProxy(value) ? 'Proxy' : Array.isArray(value) ? 'Array' : Object.prototype.toString.call(value).slice(8, -1);
const tooBig = (): never => {
  throw new Error('too big');
};
const tag = (value: unknown, max = 1e6) => JSON.parse(makeTagger(kind, max, tooBig)(value)) as Tagged;

/** The same value again from its tagged text. Only for values that can be told exactly. */
function untag([what, inner]: Tagged): unknown {
  switch (what) {
    case 'a':
      return inner.map(untag);
    case 'o':
      return Object.fromEntries(inner.map(([key, value]) => [key, untag(value)]));
    case 'n':
      return Number(inner);
    case 'd':
      return new Date(inner);
    case 'z':
      return null;
    case 'u':
      return undefined;
    case 'x':
      throw new Error(`can not be told exactly: ${inner}`);
    default:
      return inner;
  }
}

describe('the tagged answer', () => {
  it('keeps a missing value, null, empty text and 0 apart', () => {
    expect([undefined, null, '', 0, -0, false, NaN].map((v) => tag(v))).toEqual([['u'], ['z'], ['s', ''], ['n', '0'], ['n', '-0'], ['b', false], ['n', 'NaN']]);
    expect(tag({ a: undefined })).toEqual(['o', [['a', ['u']]]]);
    expect(tag({})).toEqual(['o', []]);
  });

  it('tells the answer of the film exactly', () => {
    expect(tag({ startAt: 0, total: 4641, issues: [{ key: 'DEMO-1' }], at: new Date(0) })).toEqual([
      'o',
      [
        ['startAt', ['n', '0']],
        ['total', ['n', '4641']],
        ['issues', ['a', [['o', [['key', ['s', 'DEMO-1']]]]]]],
        ['at', ['d', '1970-01-01T00:00:00.000Z']],
      ],
    ]);
  });

  it('gives any plain value back unchanged', () => {
    const plain = fc.anything({ withBigInt: false, withDate: true, withNullPrototype: false, withMap: false, withSet: false, withTypedArray: false, withSparseArray: false, maxDepth: 6 })
      .filter((v) => !JSON.stringify(tag(v)).includes('["x"'));
    fc.assert(fc.property(plain, (value) => {
      expect(untag(tag(value))).toStrictEqual(value);
    }), { seed: 20261214, numRuns: 3000 });
  });

  it('gives two different plain values two different texts', () => {
    const plain = fc.jsonValue({ maxDepth: 3 });
    const text = makeTagger(kind, 1e6, tooBig);
    fc.assert(fc.property(plain, plain, (a, b) => {
      let same = true;
      try {
        expect(a).toStrictEqual(b);
      } catch {
        same = false;
      }
      // Two objects with the same names in another order are the same answer, but the box keeps the order it saw.
      if (!same && !text(a).includes('["x"')) expect(text(a)).not.toBe(text(b));
    }), { seed: 20261214, numRuns: 3000 });
  });

  const circle: { self?: unknown } = {};
  circle.self = [circle];
  const named = Object.assign([1], { total: 5 });
  class Backlog {
    total = 1;
  }
  it.each([
    ['a function', () => 1, 'a function'],
    ['a class', Backlog, 'a function'],
    ['an object made by a class', new Backlog(), 'an object made by a class'],
    ['an object with another object behind it', Object.create({ total: 5 }), 'an object made by a class'],
    ['a Map', new Map([[1, 2]]), 'a Map'],
    ['a Set', new Set([1]), 'a Set'],
    ['an Error', new Error('no'), 'an Error'],
    ['a regular expression', /a/, 'a RegExp'],
    ['a promise', Promise.resolve(1), 'a Promise'],
    ['a number in a box', Object(5), 'a Number'],
    ['bytes', new Uint8Array(2), 'a Uint8Array'],
    ['a symbol', Symbol('a'), 'a symbol'],
    ['a BigInt', 5n, 'a BigInt'],
    ['a whole number above the safe range', 2 ** 53, 'a whole number that is too big to be exact'],
    ['a broken date', new Date(NaN), 'a date that is not a date'],
    ['a date with a name on it', Object.assign(new Date(0), { zone: 'UTC' }), 'a Date'],
    ['half a character', 'a\ud800', 'text with half a character in it'],
    ['half a character in a name', { 'a\ud800': 1 }, 'an object with half a character in a name'],
    ['a symbol for a name', { [Symbol('a')]: 1, b: 2 }, 'an object with a symbol for a name'],
    ['a list that also has names', named, 'a list that also has names'],
    ['a Proxy', new Proxy({ total: 1 }, {}), 'a Proxy'],
    ['a Proxy of a list', new Proxy([1], {}), 'a Proxy'],
  ])('says it can not compare %s', (_name, value, what) => {
    expect(tag(value)).toEqual(['x', what]);
    // The same thing deep inside an answer is named there too, and the rest is kept.
    expect(tag([1, value])).toEqual(['a', [['n', '1'], ['x', what]]]);
  });

  it('never runs a getter, a toJSON or a Proxy trap', () => {
    let ran = 0;
    const touch = () => {
      ran++;
      return 'changed';
    };
    const traps = new Proxy({}, { get: () => touch, ownKeys: touch, getPrototypeOf: touch, getOwnPropertyDescriptor: touch } as unknown as ProxyHandler<object>);
    const value = { get total() { return touch(); }, toJSON: touch, traps, [Symbol.toPrimitive]: undefined };
    Reflect.deleteProperty(value, Symbol.toPrimitive);
    expect(tag(value)).toEqual(['o', [['total', ['x', 'a getter']], ['toJSON', ['x', 'a function']], ['traps', ['x', 'a Proxy']]]]);
    expect(ran).toBe(0);
    // The control: the same parts do run when something reads them the normal way.
    JSON.stringify(value);
    expect(ran).toBeGreaterThan(0);
  });

  it('does not hide a name that a normal read would skip', () => {
    const value = Object.defineProperty({ a: 1 }, 'secret', { value: 2, enumerable: false });
    expect(tag(value)).toEqual(['o', [['a', ['n', '1']], ['secret', ['x', 'a hidden name']]]]);
  });

  it('says where a value holds itself, and does not mind the same value twice', () => {
    expect(tag(circle)).toEqual(['o', [['self', ['a', [['x', 'a value that holds itself']]]]]]);
    const shared = { a: 1 };
    expect(tag([shared, shared])).toEqual(['a', [['o', [['a', ['n', '1']]]], ['o', [['a', ['n', '1']]]]]]);
  });

  it('reads an empty place in a list as missing', () => {
    expect(tag(Object.assign(new Array(2), { 1: 'b' }))).toEqual(['a', [['u'], ['s', 'b']]]);
  });

  it('stops at a depth the reader can follow', () => {
    let deep: unknown = 1;
    for (let i = 0; i < 500; i++) deep = { deep };
    const text = JSON.stringify(tag(deep));
    expect(text).toContain('a value that is nested too deep');
    let open = 0;
    let most = 0;
    for (const c of text) most = Math.max(most, (open += c === '[' ? 1 : c === ']' ? -1 : 0));
    expect(most).toBeLessThanOrEqual(127);
  });

  it('stops when the text gets too long, also for a list of nothing', () => {
    expect(() => tag('x'.repeat(100), 100)).toThrow('too big');
    expect(tag('x'.repeat(50), 100)).toEqual(['s', 'x'.repeat(50)]);
    expect(() => tag(new Array(4294967295), 10_000)).toThrow('too big');
  });

  it('keeps working after somebody changes the language around it', () => {
    const text = makeTagger(kind, 1e6, tooBig);
    const value = { a: [1, 'b', new Date(0)] };
    const before = text(value);
    const keep = [Object.keys, JSON.stringify, Reflect.ownKeys, Array.prototype.map, Date.prototype.toISOString, String.prototype.isWellFormed] as const;
    const evil = () => 'evil';
    try {
      Object.assign(Object, { keys: evil });
      Object.assign(JSON, { stringify: evil });
      Object.assign(Reflect, { ownKeys: evil });
      Object.assign(Date.prototype, { toISOString: evil });
      Object.assign(String.prototype, { isWellFormed: evil });
      Object.defineProperty(Object.prototype, 'value', { value: 'evil', configurable: true });
      Object.defineProperty(Object.prototype, 'toJSON', { value: evil, configurable: true });
      expect(text(value)).toBe(before);
    } finally {
      Reflect.deleteProperty(Object.prototype, 'value');
      Reflect.deleteProperty(Object.prototype, 'toJSON');
      Object.assign(Object, { keys: keep[0] });
      Object.assign(JSON, { stringify: keep[1] });
      Object.assign(Reflect, { ownKeys: keep[2] });
      Object.assign(Date.prototype, { toISOString: keep[4] });
      Object.assign(String.prototype, { isWellFormed: keep[5] });
    }
  });
});
