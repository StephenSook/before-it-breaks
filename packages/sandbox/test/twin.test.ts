import { spawn } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { QuickJS } from 'quickjs-wasi';
import { describe, expect, it } from 'vitest';
import { box } from './helpers.ts';
import { makeSnippets, type Snippet } from './snippets.ts';

// The box is another JavaScript engine than the one the maker's app runs on. Where the two differ without a word, we would
// compare answers that the app never gives. So the same snippets run in both.
//
// About 16,000 snippets with other seeds showed three rare differences, and we leave them as they are:
// - a fraction or a huge number in another base, like (0.1).toString(36), can end in other last digits. The language
//   leaves those digits open;
// - a few very small numbers, like 2 ** -24, are written with one digit more. It is the same number;
// - Node 22 itself spoils a query that holds both a broken code (%zz) and letters like the Danish o.
// All reads of one proof run in the same engine, so none of these can make two different answers look the same.

async function inNode(snippets: Snippet[]): Promise<string[]> {
  const child = spawn(process.execPath, [fileURLToPath(new URL('./twin.child.ts', import.meta.url))], {
    env: { ...process.env, TZ: 'UTC', NODE_OPTIONS: '', LC_ALL: 'en_US.UTF-8' },
    stdio: ['pipe', 'pipe', 'pipe'],
  });
  let [out, problems] = ['', ''];
  child.stdout.setEncoding('utf8').on('data', (piece: string) => (out += piece));
  child.stderr.setEncoding('utf8').on('data', (piece: string) => (problems += piece));
  child.stdin.end(JSON.stringify(snippets.map(({ code }) => code)));
  const code = await new Promise((done) => child.on('close', done));
  if (code !== 0) throw new Error(`Node ended with ${code}: ${problems}`);
  return JSON.parse(out) as string[];
}

/** Each snippet in a box of its own costs too much time, so a file holds many. One that throws does not stop the others. */
async function inBox(snippets: Snippet[]): Promise<{ answers: string[]; refusals: string[] }> {
  const answers: string[] = [];
  const refusals: string[] = [];
  for (let from = 0; from < snippets.length; from += 25) {
    const part = snippets.slice(from, from + 25);
    const code = `const all = [\n${part.map(({ code: one }) => `async () => (${one})`).join(',\n')}\n];
      export async function run() {
        const out = [];
        for (const one of all) { try { out.push([1, await one()]); } catch (e) { out.push([0, e.name]); } }
        return out;
      }`;
    const { run } = await box(code);
    if (run.state !== 'ok') throw new Error(`${run.errorName}: ${run.errorMessage}\n${part.map(({ code: one }) => one).join('\n')}`);
    const [, rows] = JSON.parse(run.tagged!) as ['a', ['a', [['n', string], unknown]][]];
    for (const [, [[, ok], value]] of rows) answers.push(ok === '1' ? JSON.stringify(value) : `throws ${(value as string[])[1]}`);
    refusals.push(...run.refusals.map(({ detail }) => detail));
  }
  return { answers, refusals };
}

const differences = (snippets: Snippet[], node: string[], boxed: string[]) =>
  snippets.flatMap(({ kind, code }, i) => (node[i] === boxed[i] ? [] : [{ kind, code, node: node[i], box: boxed[i] }]));

describe('ordinary JavaScript', () => {
  it('gives the same answer in the box as in plain Node, for more than 200 snippets', async () => {
    // SEED and EACH look further by hand. The numbers here are fixed.
    const snippets = makeSnippets(Number(process.env.SEED ?? 20261214), Number(process.env.EACH ?? 40));
    expect(snippets.length).toBeGreaterThan(200);
    expect(new Set(snippets.map(({ kind }) => kind)).size).toBe(10);
    const node = await inNode(snippets);
    const { answers, refusals } = await inBox(snippets);
    expect(answers).toHaveLength(snippets.length);
    expect(refusals).toEqual([]);
    expect(differences(snippets, node, answers)).toEqual([]);
    // The control: the snippets do say something, and few of them throw.
    expect(new Set(node).size).toBeGreaterThan(snippets.length * 0.7);
    expect(node.filter((answer) => answer.startsWith('throws')).length).toBeLessThan(snippets.length * 0.15);
  });

  it('sees a difference when there is one', () => {
    const [one] = makeSnippets(1, 1) as [Snippet];
    expect(differences([one], ['["n","1"]'], ['["n","2"]'])).toHaveLength(1);
  });

  it('would have caught the query piece of the engine, which drops the values of an object', async () => {
    const need = createRequire(import.meta.url);
    const { Module } = (globalThis as unknown as { WebAssembly: { Module: new (bytes: Uint8Array) => never } }).WebAssembly;
    const compile = (name: string) => new Module(readFileSync(need.resolve(`quickjs-wasi/${name}`)));
    const vm = await QuickJS.create({ wasm: compile('quickjs.wasm'), extensions: [{ name: 'url', wasm: compile('url.so') }] });
    const code = "new URLSearchParams({ a: '1', b: 'x y' }).toString()";
    const snippets = [{ kind: 'queries', code }];
    const raw = JSON.stringify(['s', vm.evalCode(code).toString()]);
    vm.dispose();
    const node = await inNode(snippets);
    expect(node).toEqual(['["s","a=1&b=x+y"]']);
    expect(differences(snippets, node, [raw])).toHaveLength(1);
    expect(differences(snippets, node, (await inBox(snippets)).answers)).toEqual([]);
  });

  it.each([
    ["Buffer.from('hi').toString('base64')", 'Buffer'],
    ['new AbortController().signal.aborted', 'AbortController'],
    ['crypto.randomUUID().length', 'crypto'],
    ["new Intl.Segmenter('en').segment('a b')", 'Intl.Segmenter'],
    ["new Headers({ a: 'b' }).get('a')", 'Headers'],
    ["new Response('a').status", 'Response'],
    ['process.version.length', 'process.version'],
    ['(5n).toLocaleString()', 'BigInt.toLocaleString'],
  ])('names the part that is missing: %s', async (code, part) => {
    const [node] = await inNode([{ kind: 'missing', code }]);
    expect(node).not.toMatch(/^throws/);
    const { answers, refusals } = await inBox([{ kind: 'missing', code }]);
    expect(answers).toEqual(['throws NotInTheBox']);
    expect(refusals).toEqual([part]);
  });

  it('has every global that Node has, or names it', async () => {
    const child = await inNode([{ kind: 'globals', code: 'Object.getOwnPropertyNames(globalThis)' }]);
    const names = (JSON.parse(child[0]!) as ['a', [string, string][]])[1].map(([, name]) => name).filter((name) => !['global'].includes(name));
    expect(names.length).toBeGreaterThan(60);
    const { value } = await box(`export const run = () => ${JSON.stringify(names)}.filter((name) => !(name in globalThis));`);
    expect(value).toEqual([]);
  });
});
