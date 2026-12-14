import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { beforeAll, describe, expect, it } from 'vitest';
import { parse } from 'yaml';

const root = fileURLToPath(new URL('../../', import.meta.url));
const app = fileURLToPath(new URL('../', import.meta.url));

interface Module {
  key: string;
  function?: string;
  resource?: string;
  resolver?: { function: string };
  handler?: string;
  tools?: string[];
  name?: string;
  title?: string;
  runtime?: { memoryMB: number };
}
interface Manifest {
  modules: Record<string, Module[]>;
  resources: { key: string; path: string }[];
  permissions: { scopes: string[]; external: { fetch: { backend: { address: string }[] } } };
  app: { rovo: { tag: string; description: string; keywords: string[] } };
}

const manifestText = readFileSync(`${app}manifest.yml`, 'utf8');
const manifest = parse(manifestText) as Manifest;
const modules = (kind: string): Module[] => manifest.modules[kind] ?? [];

/** Starts the built files the way Forge does: a new Node process in the app's own folder. */
function inForgeFolder(code: string): unknown {
  const script = `import(${JSON.stringify(new URL('../src/dist/index.js', import.meta.url).href)}).then(async (app) => {
    const out = await (async () => { ${code} })();
    process.stdout.write(JSON.stringify(out));
  });`;
  return JSON.parse(execFileSync(process.execPath, ['--input-type=module', '-e', script], { cwd: app, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }));
}

beforeAll(() => {
  execFileSync(process.execPath, ['scripts/build-app.mjs'], { cwd: root, stdio: 'pipe' });
}, 600_000);

describe('the built app', () => {
  it('answers the page with the engine version from Rust and the commit', () => {
    const answer = inForgeFolder(`return app.page({ call: { functionKey: 'engineVersion' }, context: {} })`);
    expect(answer).toEqual({ engine: '0.1.0', commit: expect.stringMatching(/^[0-9a-f]{7,}(\+changes)?$/) });
  });

  it('says "not built yet" for each of the five tools, in its own name', () => {
    const answers = inForgeFolder(`return {
      'check-calls': await app.checkCalls({}), 'get-repair': await app.getRepair({}), 'check-repair': await app.checkRepair({}),
      'get-proof': await app.getProof({}), 'propose-work': await app.proposeWork({}) }`) as Record<string, unknown>;
    expect(Object.keys(answers)).toHaveLength(5);
    for (const [tool, answer] of Object.entries(answers)) {
      expect(answer).toEqual({ built: false, say: `${tool} is not built yet. Nothing was done.` });
    }
  });

  it('says "not built yet" for every call in PageCalls, and leaves none out', () => {
    const contracts = readFileSync(`${root}packages/contracts/src/index.ts`, 'utf8');
    const planned = /export interface PageCalls \{\n([\s\S]*?)\n\}/.exec(contracts)?.[1] ?? '';
    const names = [...planned.matchAll(/^ {2}(\w+)\(input/gm)].map((found) => found[1] ?? '');
    expect(names).toContain('startScan');
    expect(names.length).toBeGreaterThanOrEqual(12);
    const answers = inForgeFolder(`const out = {};
      for (const functionKey of ${JSON.stringify([...names, 'noSuchCall'])}) {
        out[functionKey] = await app.page({ call: { functionKey, payload: {} }, context: {} }).then(() => 'answered', (error) => error.message);
      }
      return out;`) as Record<string, string>;
    for (const name of names) expect(answers[name]).toBe(`${name} is not built yet. Nothing was done.`);
    expect(answers['noSuchCall']).toContain('no definition');
  });

  it('says "not built yet" in the log for the queue and the daily watch', () => {
    const said = inForgeFolder(`const said = []; console.warn = (line) => said.push(line); await app.work({}); await app.watch({}); return said;`);
    expect(said).toEqual(['The background queue is not built yet. Nothing was done.', 'The daily watch is not built yet. Nothing was done.']);
  });

  it('builds a page that Jira can open: no script inside the HTML, and only addresses beside it', () => {
    const html = readFileSync(`${app}static/page/index.html`, 'utf8');
    const links = [...html.matchAll(/(?:src|href)="([^"]*)"/g)].map((link) => link[1]);
    expect(links.length).toBeGreaterThan(1);
    expect(links.filter((link) => !link?.startsWith('./'))).toEqual([]);
    const blocked = /<script(?![^>]*\ssrc=)[^>]*>|<style|\sstyle=|\son\w+=/i;
    for (const bad of ['<script>go()</script>', '<style>', '<p style="x">', '<p onclick="x">']) expect(bad).toMatch(blocked);
    expect(html).not.toMatch(blocked);
  });

  it('has every file and every function the manifest names', () => {
    const names = inForgeFolder(`return Object.keys(app)`) as string[];
    const functions = modules('function');
    expect(functions.length).toBeGreaterThan(0);
    expect(functions.map((f) => f.handler).sort()).toEqual(names.map((name) => `dist/index.${name}`).sort());
    for (const { path } of manifest.resources) expect(existsSync(app + path), path).toBe(true);
    expect(existsSync(`${app}static/page/index.html`)).toBe(true);
  });
});

describe('the manifest', () => {
  it('points only at functions, resources and tools that exist', () => {
    const functions = new Set(modules('function').map((f) => f.key));
    const resources = new Set(manifest.resources.map((r) => r.key));
    const used = new Set<string>();
    for (const [kind, list] of Object.entries(manifest.modules)) {
      if (kind === 'function') continue;
      for (const module of list) {
        const key = module.function ?? module.resolver?.function;
        if (key !== undefined) used.add(key);
        if (module.resource !== undefined) expect(resources, `${kind} ${module.key}`).toContain(module.resource);
      }
    }
    expect([...used].sort()).toEqual([...functions].sort());
    expect(modules('action').map((a) => a.key)).toEqual(modules('rovo:mcp')[0]?.tools);
  });

  it('has the modules and the five tools we planned', () => {
    expect(Object.keys(manifest.modules).sort()).toEqual(
      ['action', 'consumer', 'function', 'global:fullPage', 'jira:globalPage', 'jira:issuePanel', 'rovo:mcp', 'scheduledTrigger'].sort(),
    );
    expect(modules('rovo:mcp')[0]?.tools).toEqual(['check-calls', 'get-repair', 'check-repair', 'get-proof', 'propose-work']);
  });

  it('is for Jira only and asks for no unsafe permission', () => {
    expect(manifestText).not.toMatch(/confluence|unsafe/i);
    const asked = [...Object.keys(manifest.modules), ...manifest.permissions.scopes];
    expect(asked).toContain('jira:globalPage');
    expect(asked.filter((name) => /bitbucket|compass|manage:|admin/i.test(name))).toEqual([]);
  });

  it('gives the function that will run the proofs 1,024 MB, and no other function', () => {
    const own = modules('function').filter((f) => f.runtime !== undefined);
    expect(own.map((f) => [f.key, f.runtime?.memoryMB])).toEqual([['page', 1024]]);
  });

  it('asks for no permission that nothing in the plan uses', () => {
    expect(manifest.permissions.scopes.filter((scope) => scope.includes('workflow'))).toEqual([]);
  });

  it('names every outside address we will need', () => {
    expect(manifest.permissions.external.fetch.backend.map((b) => b.address).sort()).toEqual([
      'api.github.com',
      'bitbucket.org',
      'codeload.github.com',
      'dac-changelogs.services.atlassian.com',
      'developer.atlassian.com',
      'github.com',
    ]);
  });

  it('keeps inside the limits for agent tools', () => {
    const { tag, description, keywords } = manifest.app.rovo;
    expect(tag.length).toBeLessThanOrEqual(8);
    expect(description.length).toBeLessThanOrEqual(100);
    expect(keywords.join('').length).toBeLessThanOrEqual(50);
    for (const name of [modules('rovo:mcp')[0]?.name ?? '']) expect(name.length).toBeLessThanOrEqual(30);
  });

  it('asks for exactly the permissions that docs/permissions.md explains', () => {
    const explained = [...readFileSync(`${root}docs/permissions.md`, 'utf8').matchAll(/^\| `([^`]+)` \| [^|\n]{10,} \|$/gm)].map((row) => row[1]);
    const asked = [...manifest.permissions.scopes, ...manifest.permissions.external.fetch.backend.map((b) => b.address)];
    expect(asked.length).toBeGreaterThan(10);
    expect(explained.sort()).toEqual(asked.sort());
  });
});
