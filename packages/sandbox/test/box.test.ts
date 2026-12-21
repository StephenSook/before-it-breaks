import { describe, expect, it } from 'vitest';
import { FACTORY_VERSION } from '@bib/contracts';
import { runInBox } from '../src/index.ts';
import { box, entry, fn, NOW, openDoor } from './helpers.ts';

describe('running a function', () => {
  it.each([undefined, 0])('refuses a stale factory plan with version %s', async version => {
    const factory = { ...entry(), factory: ['input' as const], ...(version === undefined ? {} : { factoryVersion: version }) };
    const { run } = await box('export const run = id => () => id;', { entry: factory, args: ['7'] });
    expect(run).toMatchObject({ state: 'threw', errorName: 'NotInTheBox' });
    expect(run.tagged).toBeUndefined();
  });

  it('requires the factory itself to return a callable closure', async () => {
    const factory = { ...entry(), factory: ['input' as const], factoryVersion: FACTORY_VERSION };
    for (const code of ['export const run = id => id;', 'export const run = async id => () => id;']) {
      const { run } = await box(code, { entry: factory, args: ['7'] });
      expect(run).toMatchObject({ state: 'threw', errorName: 'NotInTheBox' });
      expect(run.tagged).toBeUndefined();
    }
  });

  it('never runs a module function in place of a nested function with the same name', async () => {
    const code = 'export const run = () => 123; function list() { const run = () => 456; return run; }';
    const { run } = await box(code, { entry: { ...entry(), nonModule: true } });
    expect(run).toMatchObject({ state: 'threw', errorName: 'NotInTheBox', errorMessage: 'We could not tell which function the app runs.' });
  });

  it('gives the function its arguments and gives its answer back as exact text', async () => {
    const { run } = await box(fn('return { id: args[0].id, list: args[1], nothing: undefined, when: new Date(0) };'), { args: [{ id: 12 }, ['a', null]] });
    expect(run.state).toBe('ok');
    expect(run.tagged).toBe('["o",[["id",["n","12"]],["list",["a",[["s","a"],["z"]]]],["nothing",["u"]],["when",["d","1970-01-01T00:00:00.000Z"]]]]');
    expect(run.refusals).toEqual([]);
    expect(run.cpuMs).toBeGreaterThan(0);
    expect(run.peakBytes).toBeGreaterThan(1_000_000);
  });

  it('follows imports between files, also without an ending, to a folder and to JSON', async () => {
    const files = {
      'src/index.js':
        "import { a } from './lib/a'; import * as b from '../shared'; import c from './c.json'; import { d } from './lib/d.js'; export default () => [a, b.b, c.c, d];",
      'src/lib/a.ts': "export { b as a } from '../../shared/index.js';",
      'src/lib/d.ts': "export const d = 'd';",
      'shared/index.js': "export const b = 'b';",
      'src/c.json': '{ "c": [1, 2], "__proto__": { "x": 1 } }',
    };
    const { run, value } = await box(files, { entry: entry('./src/index.js', 'default') });
    expect(run.state).toBe('ok');
    expect(value).toEqual(['b', 'b', [1, 2], 'd']);
  });

  it('calls a function that the file keeps to itself, and changes nothing else', async () => {
    const files = { 'a.js': 'const count = (n) => n + 1;\nexport const other = 5; // the last line has no end' };
    expect((await box(files, { entry: entry('a.js', 'count', false), args: [4] })).value).toBe(5);
    // The control: without saying so, it can't be reached.
    expect((await box(files, { entry: entry('a.js', 'count', true), args: [4] })).run).toMatchObject({ state: 'threw', errorMessage: 'The function count' });
  });

  it.each([
    ['a file that is not there', { 'src/index.js': "import './gone'; export const run = () => 1;" }, 'the file ./gone is not in the files we were given'],
    [
      'two files that fit',
      { 'src/index.js': "import './a'; export const run = () => 1;", 'src/a.ts': '', 'src/a.js': '' },
      'the file ./a could be src/a.ts or src/a.js',
    ],
    ['a path out of the app', { 'src/index.js': "import '../../secret.js'; export const run = () => 1;" }, 'the file ../../secret.js is outside the app'],
    ['a package', { 'src/index.js': "import _ from 'lodash'; export const run = () => 1;" }, 'the package lodash'],
    ['a part of Node', { 'src/index.js': "import fs from 'node:fs'; export const run = () => 1;" }, 'the package node:fs'],
    ['a part that a Forge package does not have', { 'src/index.js': "import { nope } from '@forge/api'; export const run = () => 1;" }, 'nope from @forge/api'],
  ])('refuses %s by name', async (_name, files, detail) => {
    const { run, logs } = await box(files as unknown as Record<string, string>);
    expect(run.state).toBe('threw');
    expect(run.refusals).toEqual([{ method: '', path: '', reason: 'missing-part', detail }]);
    expect(logs).toContain(`REFUSED missing-part: ${detail}`);
  });

  it('says what the code threw', async () => {
    const threw = async (body: string) => (await box(fn(body))).run;
    expect(await threw("throw new TypeError('no board')")).toMatchObject({ state: 'threw', errorName: 'TypeError', errorMessage: 'no board' });
    expect(await threw("throw 'just text'")).toMatchObject({ state: 'threw', errorName: 'Error', errorMessage: 'just text' });
    expect(await threw('throw undefined')).toMatchObject({ state: 'threw', errorMessage: 'undefined' });
    expect(await threw('throw { get message() { throw 1 }, toString() { throw 2 } }')).toMatchObject({ state: 'threw', errorMessage: 'something that is not text' });
    expect((await threw(`throw new Error('x'.repeat(1e6))`)).errorMessage?.length).toBeLessThan(700);
  });

  it('says where the code does not parse', async () => {
    expect((await box('export const run = () => {')).run).toMatchObject({ state: 'threw', errorName: 'SyntaxError' });
  });

  it('does not call it an answer when a promise failed and nobody caught it', async () => {
    const { run } = await box(fn("Promise.reject(new Error('lost')); return 1;"));
    expect(run).toMatchObject({ state: 'threw', errorMessage: 'Nothing in the code caught this error. lost' });
    expect((await box(fn("Promise.reject(new Error('lost')).catch(() => {}); return 1;"))).value).toBe(1);
  });

  it('says so when the code waits for something that never comes', async () => {
    expect((await box(fn('await new Promise(() => {});'))).run).toMatchObject({ state: 'threw', errorName: 'NeverFinished' });
  });

  it('refuses arguments, a clock and a seed that it can not hold exactly', async () => {
    const input = { files: [], entry: entry(), args: [], now: NOW, seed: 1, door: openDoor().door };
    await expect(runInBox({ ...input, now: NaN })).rejects.toThrow('whole numbers');
    await expect(runInBox({ ...input, seed: 0.5 })).rejects.toThrow('whole numbers');
    await expect(runInBox({ ...input, args: 'a' as never })).rejects.toThrow('must be a list');
    await expect(runInBox({ ...input, limits: { cpuMs: 0 } })).rejects.toThrow('cpuMs');
  });
});

describe('what the box does not have', () => {
  it('writes down every use of saved settings, and reads come back empty', async () => {
    const { run, value } = await box(`import { kvs, WhereConditions } from '@forge/kvs';
      export async function run() {
        const first = await kvs.get('board');
        await kvs.set('board', 5);
        const { results } = await kvs.entity('team').query().index('a').where(WhereConditions.equalTo(1)).limit(5).getMany();
        return [first, await kvs.get('board'), results.length];
      }`);
    expect(value).toEqual([undefined, 5, 0]);
    expect(run.refusals.map((r) => `${r.reason} ${r.detail}`)).toEqual(['storage get board', 'storage set board', 'storage query team/']);
  });

  it('writes down a setting of the app that we do not know', async () => {
    const { run, value } = await box(fn("return [process.env.TEAM || 'none', process.env.NODE_ENV, typeof process];"));
    expect(value).toEqual(['none', 'production', 'object']);
    expect(run.refusals).toMatchObject([{ reason: 'missing-part', detail: 'process.env.TEAM' }]);
  });

  it.each(['Buffer', 'AbortController', 'crypto', 'WebAssembly', 'Atomics', 'navigator', 'require', 'module'])(
    'names %s as soon as the code looks at it',
    async (name) => {
      const { run, value } = await box(fn(`try { return typeof ${name}; } catch (e) { return e.name; }`));
      expect(value).toBe('NotInTheBox');
      expect(run.refusals).toMatchObject([{ reason: 'missing-part', detail: name }]);
    },
  );

  it('lets an unused part of a Forge package be imported', async () => {
    const { run } = await box("import { webTrigger, authorize } from '@forge/api'; import { view } from '@forge/bridge'; export const run = () => 1;");
    expect(run).toMatchObject({ state: 'ok', refusals: [] });
    const used = await box("import { webTrigger } from '@forge/api'; export const run = () => webTrigger.getUrl('a');");
    expect(used.run.refusals).toMatchObject([{ detail: 'webTrigger from @forge/api.getUrl' }]);
  });
});

describe('the same every time', () => {
  const busy = fn(`
    const ids = [];
    for (let i = 0; i < 20; i++) ids.push(Math.random().toString(36).slice(2));
    const r = await api.asUser().requestJira(route\`/rest/api/3/issue/\${ids[0]}\`);
    const order = [];
    await Promise.all([30, 10, 20].map((ms) => new Promise((done) => setTimeout(() => { order.push(ms); done(); }, ms))));
    return { ids, now: Date.now(), made: new Date(), ms: performance.now(), zone: new Date().getTimezoneOffset(), body: await r.json(), order,
      sorted: ids.toSorted(() => Math.random() - 0.5), text: String(new Date()), local: new Date().toLocaleString('en-GB'),
      zoneName: Intl.DateTimeFormat().resolvedOptions().timeZone };`);

  it('gives the same text, byte for byte, for the same files, inputs, clock, seed and answers', async () => {
    const runs = [];
    for (let i = 0; i < 3; i++) runs.push(await box(busy));
    expect(runs[0]?.run.state).toBe('ok');
    expect(new Set(runs.map((r) => r.run.tagged)).size).toBe(1);
    expect(runs[0]?.value).toMatchObject({ now: NOW, made: new Date(NOW), ms: 0, zone: 0, order: [10, 20, 30], local: '14/12/2026, 12:00:00', zoneName: 'UTC' });
  });

  it('gives other numbers for another seed and another time for another clock', async () => {
    const [first, seed, high, clock] = [await box(busy), await box(busy, { seed: 2 }), await box(busy, { seed: 2 ** 40 + 1 }), await box(busy, { now: NOW + 1000 })];
    const ids = (tried: typeof first) => JSON.stringify((tried.value as { ids: string[] }).ids);
    expect(new Set([ids(first), ids(seed), ids(high)]).size).toBe(3);
    expect(ids(clock)).toBe(ids(first));
    expect((clock.value as { now: number }).now).toBe(NOW + 1000);
  });

  it('gives well spread random numbers', async () => {
    const { value } = await box(fn('const bins = new Array(10).fill(0); for (let i = 0; i < 20000; i++) bins[Math.floor(Math.random() * 10)]++; return bins;'));
    for (const bin of value as number[]) expect(Math.abs(bin - 2000)).toBeLessThan(250);
  });
});
