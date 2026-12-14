import { createRequire } from 'node:module';
import { describe, expect, it } from 'vitest';
import type { SourceFile } from '@bib/contracts';
import { runInBox } from '../src/index.ts';
import { box, entry, fn, NOW, openDoor } from './helpers.ts';

// Our stand-ins beside the real Forge packages. When a new version of a package brings a new name, this fails, and then
// the box can't quietly say "no such export" about something that is there.

const need = createRequire(import.meta.url);
const names = (real: object) => Object.keys(real).filter((name) => name !== '__esModule').sort();
const inBox = async (name: string) =>
  (await box(`import * as all from '${name}'; export const run = () => Object.keys(all);`)).value as string[];

describe('the stand-ins have every name of the real packages', () => {
  it.each(['@forge/api', '@forge/kvs', '@forge/resolver'])('%s', async (name) => {
    const real = names(need(name) as object);
    expect(real.length).toBeGreaterThan(1);
    const ours = await inBox(name);
    expect(real.filter((one) => !ours.includes(one))).toEqual([]);
  });

  it('@forge/bridge', async () => {
    // The real one looks for the page it lives in.
    const page = globalThis as { __bridge?: unknown; window?: unknown };
    page.__bridge = { callBridge: async () => ({}) };
    page.window = globalThis;
    try {
      const real = names(need('@forge/bridge') as object);
      expect(real.length).toBeGreaterThan(20);
      const ours = await inBox('@forge/bridge');
      expect(real.filter((one) => !ours.includes(one))).toEqual([]);
    } finally {
      delete page.__bridge;
      delete page.window;
    }
  });

  it('the things you get from api, asUser and asApp', async () => {
    type Methods = Record<string, unknown>;
    const real = (need('@forge/api') as { default: Methods & { asUser(): Methods; asApp(): Methods } }).default;
    const { value } = await box("import api from '@forge/api'; export const run = () => [api, api.asUser(), api.asApp()].map((x) => Object.keys(x).sort());");
    expect(value).toEqual([real, real.asUser(), real.asApp()].map((one) => Object.keys(one).sort()));
  });
});

describe('route', () => {
  type Route = (parts: TemplateStringsArray, ...values: unknown[]) => { value: string };
  const { route } = need('@forge/api') as { route: Route };
  const values = ['a', 'a b', 'A-1', 5, 'é', '..', '%2e%2e', '.%2E', 'a/b', 'a\\b', 'a?b', 'a#b', 'a=b&c', '', null, undefined, '%2E%2E', 'a..b'];
  const templates = ['`/rest/api/3/issue/${v}`', '`/rest/api/3/search?jql=${v}&a=1`', '`/rest/${v}/b?c=${v}`', '`/a?${new URLSearchParams({ v })}`', '`/a/${route`/b/c`}/d?e=${route`/f`}`'];

  it('gives the same path as the real one, or the same error', async () => {
    const real = templates.flatMap((template) =>
      values.map((v) => {
        try {
          return (new Function('route', 'v', `return route${template}.value`) as (r: Route, v: unknown) => string)(route, v);
        } catch (error) {
          return `throws ${(error as Error).message}`;
        }
      }));
    const { value } = await box(
      fn(`const out = [];
        const values = ${JSON.stringify(values.map((v) => v ?? (v === null ? null : '__undefined')))}.map((v) => (v === '__undefined' ? undefined : v));
        ${templates.map((template) => `for (const v of values) { try { out.push(route${template}.value); } catch (e) { out.push('throws ' + e.message); } }`).join('\n')}
        return out;`),
    );
    expect(value).toEqual(real);
    expect(real.filter((one) => one.startsWith('throws')).length).toBeGreaterThan(5);
  });
});

describe('the resolver', () => {
  it('calls the function that was asked for, with its payload and context', async () => {
    const files = {
      'src/index.js': `import Resolver from '@forge/resolver'; import { total } from './total.js';
        const resolver = new Resolver();
        resolver.define('total', async ({ payload, context }) => ({ total: await total(payload.boardId), key: context.extension.key, account: context.accountId, gone: undefined }));
        export const handler = resolver.getDefinitions();`,
      'src/total.js': "import api, { route } from '@forge/api'; export const total = async (id) => (await (await api.asUser().requestJira(route`/rest/agile/1.0/board/${id}/backlog`)).json()).total;",
    };
    const args = [{ call: { functionKey: 'total', payload: { boardId: 12 } }, context: { extension: { key: 'page' } } }, { principal: { accountId: 'me' } }];
    const { run, sent } = await box(files, { entry: entry('src/index.js', 'handler'), args, say: () => ({ total: 4641 }) });
    expect(sent[0]?.path).toBe('/rest/agile/1.0/board/12/backlog');
    // The real one sends its answer through JSON, so a missing value is gone.
    expect(run.tagged).toBe('["o",[["total",["n","4641"]],["key",["s","page"]],["account",["s","me"]]]]');
    const wrong = await box(files, { entry: entry('src/index.js', 'handler'), args: [{ call: { functionKey: 'nope' } }] });
    expect(wrong.run).toMatchObject({ state: 'threw', errorMessage: "Resolver has no definition for 'nope'." });
  });
});

describe('older app code', () => {
  it('that takes storage from @forge/api loads, and counts as reading saved settings', async () => {
    const { run, value } = await box("import api, { storage, route } from '@forge/api'; export const run = async () => (await storage.get('team')) ?? 'none';");
    expect(value).toBe('none');
    expect(run.refusals).toMatchObject([{ reason: 'storage', detail: 'get team' }]);
  });

  it('that only imports it, and never uses it, is not held against it', async () => {
    const { run } = await box("import { storage } from '@forge/api'; import { kvs } from '@forge/kvs'; export const run = () => 1;");
    expect(run).toMatchObject({ state: 'ok', refusals: [] });
  });
});

describe('a whole page of Jira items', () => {
  it('can be compared at 50 items, and at 100 the run ends with the limit for an answer', async () => {
    // About the size of a real item with every usual field.
    const item = (i: number) => ({ id: String(i), key: `DEMO-${i}`, fields: Object.fromEntries(Array.from({ length: 180 }, (_, f) => [`customfield_${10000 + f}`, f % 3 ? null : 'x'.repeat(290)])) });
    const page = async (size: number) => {
      const { door } = openDoor(() => ({ startAt: 0, total: 4641, issues: Array.from({ length: size }, (_, i) => item(i)) }));
      const files: SourceFile[] = [{ path: 'a.js', text: "import api, { route } from '@forge/api'; export const run = async () => (await api.asUser().requestJira(route`/rest/agile/1.0/board/1/backlog`)).json();" }];
      return runInBox({ files, entry: entry('a.js'), args: [], now: NOW, seed: 1, door });
    };
    expect(await page(50)).toMatchObject({ state: 'ok' });
    expect(await page(100)).toMatchObject({ state: 'stopped', stoppedBy: 'maxResultBytes' });
  });
});
