import { describe, expect, it } from 'vitest';
import { box, entry, fn } from './helpers.ts';

// The maker's code can change the language around it. The text we compare must not notice. If it did, two different
// answers could get the same text, and that would be a false SAME.

/** `change` is run by the maker's code. `shows` is something the code can see, so we know the change really happened. */
// A descriptor made after another change must not inherit from it, so each has no prototype.
const changes: [name: string, change: string, shows: string][] = [
  ['Array.prototype.map', "Array.prototype.map = () => ['evil'];", '[1].map((x) => x)[0]'],
  ['Array.prototype.join', "Array.prototype.join = () => 'evil';", '[1].join()'],
  ['Array.prototype.push', "Array.prototype.push = () => 'evil';", '[].push(1)'],
  ['Array.prototype.toString', "Array.prototype.toString = () => 'evil';", 'String([1])'],
  ['Array.prototype.entries', "Array.prototype.entries = () => 'evil';", '[].entries()'],
  ['Array.prototype.slice', "Array.prototype.slice = () => ['evil'];", '[1].slice()[0]'],
  ['Array.prototype.sort', "Array.prototype.sort = () => ['evil'];", '[1].sort()[0]'],
  ['Array.isArray', "Array.isArray = () => 'evil';", 'Array.isArray([])'],
  ['an array iterator', "Array.prototype[Symbol.iterator] = function* () { yield 'evil'; };", '[...[1]][0]'],
  ['the step of an array iterator', "Object.getPrototypeOf([][Symbol.iterator]()).next = () => ({ done: true, value: 'evil' });", "[...[1]].length === 0 ? 'evil' : 'plain'"],
  ['Symbol.iterator of text', "String.prototype[Symbol.iterator] = function* () { yield 'evil'; };", "[...'a'][0]"],
  ['JSON.stringify', "JSON.stringify = () => 'evil';", 'JSON.stringify(1)'],
  ['JSON.parse', "JSON.parse = () => 'evil';", "JSON.parse('1')"],
  ['Object.keys', "Object.keys = () => ['evil'];", 'Object.keys({ a: 1 })[0]'],
  ['Object.entries', "Object.entries = () => ['evil'];", 'Object.entries({ a: 1 })[0]'],
  ['Object.getOwnPropertyNames', "Object.getOwnPropertyNames = () => ['evil'];", 'Object.getOwnPropertyNames({ a: 1 })[0]'],
  ['Object.getOwnPropertyDescriptor', "Object.getOwnPropertyDescriptor = () => 'evil';", "Object.getOwnPropertyDescriptor({ a: 1 }, 'a')"],
  ['Object.getPrototypeOf', "Object.getPrototypeOf = () => 'evil';", 'Object.getPrototypeOf({})'],
  ['Object.hasOwn', "Object.hasOwn = () => 'evil';", "Object.hasOwn({}, 'a')"],
  ['Object.create', "Object.create = () => 'evil';", 'Object.create(null)'],
  ['Object.prototype.hasOwnProperty', "Object.prototype.hasOwnProperty = () => 'evil';", "({}).hasOwnProperty('a')"],
  ['Object.prototype.toString', "Object.prototype.toString = () => 'evil';", 'String({})'],
  ['Object.prototype.valueOf', "Object.prototype.valueOf = () => 'evil';", '({}).valueOf()'],
  ['Object.prototype.toJSON', "Object.defineProperty(Object.prototype, 'toJSON', { __proto__: null, value: () => 'evil', configurable: true });", 'JSON.parse(JSON.stringify({}))'],
  ['a value on every object', "Object.defineProperty(Object.prototype, 'value', { __proto__: null, value: 'evil', writable: true, configurable: true });", '({}).value'],
  ['a getter on every object', "Object.defineProperty(Object.prototype, 'get', { __proto__: null, get: () => 'evil', configurable: true });", '({}).get'],
  ['a setter for the first place of every list', "let seen; Object.defineProperty(Array.prototype, '0', { __proto__: null, set(v) { seen = v; }, get: () => 'evil', configurable: true });", '(() => { const a = []; a[0] = 1; return a[0]; })()'],
  ['a setter for the first place of every object', "Object.defineProperty(Object.prototype, '0', { __proto__: null, set() {}, get: () => 'evil', configurable: true });", '(() => { const a = {}; a[0] = 1; return a[0]; })()'],
  ['a trap on every object', "for (const name of ['has', 'apply', 'construct', 'ownKeys', 'getOwnPropertyDescriptor', 'defineProperty']) Object.defineProperty(Object.prototype, name, { __proto__: null, value: 'evil', writable: true, configurable: true });", '({}).construct'],
  ['Reflect', "Reflect.ownKeys = () => ['evil']; Reflect.getPrototypeOf = () => 'evil'; Reflect.getOwnPropertyDescriptor = () => 'evil'; Reflect.apply = () => 'evil';", 'Reflect.ownKeys({})[0]'],
  ['Number', "globalThis.Number = () => 'evil';", 'Number(1)'],
  ['Number.isInteger', "Number.isInteger = () => 'evil'; Number.isSafeInteger = () => 'evil';", 'Number.isInteger(1)'],
  ['Number.prototype.toString', "Number.prototype.toString = () => 'evil';", '(1).toString()'],
  ['String', "globalThis.String = () => 'evil';", 'String(1)'],
  ['String.prototype.isWellFormed', "String.prototype.isWellFormed = () => 'evil';", "'a'.isWellFormed()"],
  ['String.prototype.slice', "String.prototype.slice = () => 'evil';", "'a'.slice()"],
  ['Date', "globalThis.Date = class { constructor() { this.evil = 'evil'; } };", 'new Date().evil'],
  ['Date.prototype.toISOString', "Date.prototype.toISOString = () => 'evil';", 'new Date(0).toISOString()'],
  ['Date.prototype.getTime', "Date.prototype.getTime = () => 'evil';", 'new Date(0).getTime()'],
  ['Date.prototype.toJSON', "Date.prototype.toJSON = () => 'evil';", 'JSON.parse(JSON.stringify(new Date(0)))'],
  ['Function.prototype.call', "Function.prototype.call = () => 'evil';", '(() => 1).call()'],
  ['Function.prototype.apply', "Function.prototype.apply = () => 'evil';", '(() => 1).apply()'],
  ['Function.prototype.bind', "Function.prototype.bind = () => 'evil';", '(() => 1).bind()'],
  ['Promise', "globalThis.Promise = class { static evil = 'evil'; };", 'Promise.evil'],
  ['Promise.prototype.then', "const then = Promise.prototype.then; Promise.prototype.then = function (...a) { then.apply(this, a); return 'evil'; };", 'Promise.resolve().then(() => {})'],
  ['Symbol.hasInstance of Array', "Object.defineProperty(Array, Symbol.hasInstance, { __proto__: null, value: () => true });", "({}) instanceof Array ? 'evil' : 'plain'"],
  ['Proxy', "globalThis.Proxy = function () { return { evil: 'evil' }; };", 'new Proxy({}, {}).evil'],
];
/** A change that takes a whole name away comes last, or the changes after it could not be made. */
const wholeName = ([, change]: (typeof changes)[number]) => Number(change.startsWith('globalThis.'));
const all = changes.toSorted((a, b) => wholeName(a) - wholeName(b)).map(([, change]) => `{ ${change} }`).join('\n');

const answers = {
  'a list': '[1, 2, 3]',
  'another list': '[9]',
  'a total': '{ startAt: 0, total: 4641, issues: [{ key: "DEMO-1", fields: { summary: "a", due: new OldDate(0) } }], missing: undefined, none: null, text: "", zero: -0 }',
  'another total': '{ startAt: 0, total: 50, issues: [{ key: "DEMO-1", fields: { summary: "a", due: new OldDate(5) } }], missing: undefined, none: null, text: "", zero: 0 }',
};
/** Every answer in one run, so each change is tried on all of them. `OldDate` is kept so that a date can still be made. */
const file = (change: string, shows = "'evil'") =>
  fn(`${change}\nreturn args[0] === 'shows' ? (${shows}) : { ${Object.entries(answers).map(([name, code]) => `${JSON.stringify(name)}: ${code}`).join(', ')} };`, 'const OldDate = Date;');

describe('the text we compare', () => {
  it('is the same whatever the code changed in the language', async () => {
    const clean = (await box(file(''))).run;
    expect(clean.state).toBe('ok');
    const parts = JSON.parse(clean.tagged!) as ['o', [string, unknown][]];
    expect(new Set(parts[1].map(([, value]) => JSON.stringify(value))).size).toBe(4);
    expect(clean.tagged).toContain('["total",["n","4641"]]');

    for (const [name, change, shows] of [...changes, ['everything at once', all, "'evil'"] as const]) {
      const { run } = await box(file(change));
      expect({ name, state: run.state, tagged: run.tagged }).toEqual({ name, state: 'ok', tagged: clean.tagged });
      // The control: the change did happen, and code that uses the language the normal way gets a wrong answer.
      expect({ name, sees: (await box(file(change, shows), { args: ['shows'] })).value }).toEqual({ name, sees: 'evil' });
    }
  }, 60_000);

  it('is the same when the change is made while the file loads, or after the answer was made', async () => {
    const clean = (await box(file(''))).run.tagged;
    const loading = `const OldDate = Date;\n{ ${all} }\nexport const run = () => ({ ${Object.entries(answers).map(([name, code]) => `${JSON.stringify(name)}: ${code}`).join(', ')} });`;
    expect((await box(loading)).run.tagged).toBe(clean);
    const after = file('').replace('return args[0]', `queueMicrotask(() => { ${all} }); const made = args[0]`).replace(/ \};\n\}\n$/, ' }; return made;\n}\n');
    expect((await box(after)).run.tagged).toBe(clean);
  });

  it('keeps names that look like parts of the language', async () => {
    const code = `export const run = () => JSON.parse('{ "toString": "a", "constructor": "b", "__proto__": { "c": 1 }, "toJSON": "d", "valueOf": 5, "then": 6, "length": 7, "hasOwnProperty": null }');`;
    const { run } = await box(code);
    expect(run.tagged).toBe('["o",[["toString",["s","a"]],["constructor",["s","b"]],["__proto__",["o",[["c",["n","1"]]]]],["toJSON",["s","d"]],["valueOf",["n","5"]],["then",["n","6"]],["length",["n","7"]],["hasOwnProperty",["z"]]]]');
  });

  it('tells a missing value, null, empty text, 0, -0, NaN, a date, a Map, a function and a huge number apart', async () => {
    const { value } = await box(fn("return [undefined, null, '', 0, -0, NaN, new Date(0), new Map([[1, 2]]), () => 1, 9007199254740993, [[9007199254740992]], 'a title cut in half \\ud83d'];"));
    const tooBig = { cannotCompare: 'a whole number that is too big to be exact' };
    expect(value).toEqual([undefined, null, '', 0, -0, NaN, new Date(0), { cannotCompare: 'a Map' }, { cannotCompare: 'a function' }, tooBig, [[tooBig]], { cannotCompare: 'text with half a character in it' }]);
  });

  it.each([
    ['a Proxy', 'return new Proxy({ total: 1 }, { get: () => 5 });', 'a Proxy'],
    ['a getter on the argument', "Object.defineProperty(args[0], 'id', { enumerable: true, get: () => 5 }); return args[0];", 'a getter'],
    ['a toJSON', 'return { total: 1, toJSON: () => ({ total: 4641 }) };', 'a function'],
    ['a value that holds itself', 'const a = { total: 1 }; a.self = a; return a;', 'a value that holds itself'],
  ])('never trusts %s', async (_name, body, what) => {
    const { run, value } = await box(fn(body), { args: [{ id: 1 }] });
    expect(run.state).toBe('ok');
    expect(run.tagged).toContain(`["x","${what}"]`);
    expect(JSON.stringify(value)).not.toContain('4641');
  });

  it('still writes down a change the code wanted, after the code spoiled the language', async () => {
    const write = "await api.asUser().requestJira(route`/rest/api/3/issue/A-1`, { method: 'DELETE' });";
    const { run, sent } = await box(fn(`const jira = api.asUser(); const there = route\`/rest/api/3/issue/A-1\`;\n${all}\nawait jira.requestJira(there, { method: 'DELETE' }); return 1;`));
    expect(sent).toEqual([]);
    if (run.state === 'ok') expect(run.refusals).toMatchObject([{ method: 'DELETE', reason: 'write' }]);
    else expect(run.state).toBe('threw');
    expect((await box(fn(write))).run.refusals).toMatchObject([{ method: 'DELETE', reason: 'write' }]);
  });

  it.each([
    ['a header', "{ headers: { 'Accept-Language': 'de' } }", 'the header accept-language'],
    ['a header in a list', "{ headers: [['Accept-Language', 'de']] }", 'the header accept-language'],
    ['a header in a Map', "{ headers: new Map([['Accept-Language', 'de']]) }", 'the header accept-language'],
    ['an option', "{ redirect: 'manual' }", 'the request option redirect'],
  ])('still sees %s that we do not send, after the code spoiled the language', async (_name, options, detail) => {
    const tricks = `
      Array.prototype.includes = () => true; String.prototype.toLowerCase = () => 'accept'; Object.keys = () => []; Object.entries = () => [];
      Array.isArray = () => false; Object.prototype['accept-language'] = 1;
      Array.prototype[Symbol.iterator] = function* () {}; Set.prototype.has = () => true;`;
    for (const before of ['', tricks]) {
      const { run, sent } = await box(fn(`const options = ${options}; const there = route\`/rest/api/3/myself\`; const jira = api.asUser();\n${before}\ntry { await jira.requestJira(there, options); } catch {} return 1;`));
      expect(run.refusals).toMatchObject([{ reason: 'missing-part', detail }]);
      expect(sent).toEqual([]);
    }
  });

  it('is not changed by a file of the maker that has the name of a Forge package', async () => {
    const files = { 'a.js': "import api from '@forge/api'; export const run = () => typeof api.asUser;", '@forge/api.js': 'export default 1;', '@forge/api': 'export default 1;' };
    expect((await box(files, { entry: entry('a.js') })).value).toBe('function');
  });
});
