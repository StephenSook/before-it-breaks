import { execFile } from 'node:child_process';
import { mkdtemp, readdir, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { useBoxFolder } from '../src/index.ts';
import { BOX_FILES } from '../src/parts.ts';
import { box, fn } from './helpers.ts';

const at = (path: string) => fileURLToPath(new URL(path, import.meta.url));

describe('the built files, as they go along with the app', () => {
  let folder = '';
  beforeAll(async () => {
    folder = await mkdtemp(join(tmpdir(), 'box-build-'));
    await promisify(execFile)(process.execPath, [at('../build.mjs'), folder], { env: { ...process.env, NODE_OPTIONS: '' } });
  });
  afterAll(async () => {
    useBoxFolder(undefined);
    await rm(folder, { recursive: true, force: true });
  });

  it('are five files and a licence, and hold no folder of this computer', async () => {
    expect((await readdir(folder)).sort()).toEqual([...Object.values(BOX_FILES), 'box-engine.LICENSE.txt'].sort());
    const worker = await readFile(join(folder, BOX_FILES.worker), 'utf8');
    expect(worker).not.toMatch(/[A-Z]:[\\/]{1,2}\w|\/home\/|\/Users\//);
    expect(worker).not.toMatch(/^import .* from "(?!node:)/m);
  });

  it('give the same answer and the same refusals as the sources', async () => {
    const code = fn(`
      const r = await api.asUser().requestJira(route\`/rest/api/3/search?jql=\${'a b'}\`);
      await api.asUser().requestJira(route\`/rest/api/3/issue/A-1\`, { method: 'PUT', body: '{}' });
      try { Buffer; } catch {}
      return { body: await r.json(), n: Math.random(), q: new URLSearchParams({ a: '1' }).toString(), d: new Date(), l: (1234.5).toLocaleString('de-DE'), m: new Map() };`);
    const from = async (where: string | undefined) => {
      useBoxFolder(where);
      return box(code);
    };
    const [sources, built] = [await from(undefined), await from(folder)];
    expect(sources.run.state).toBe('ok');
    expect(built.run.tagged).toBe(sources.run.tagged);
    expect(built.run.refusals).toEqual(sources.run.refusals);
    expect(built.run.refusals.map(({ reason }) => reason)).toEqual(['write', 'missing-part']);
    expect((await box(fn('for (;;);'), { limits: { cpuMs: 300 } })).run).toMatchObject({ state: 'stopped', stoppedBy: 'cpuMs' });
  });

  it('say so when they are not there', async () => {
    useBoxFolder(join(folder, 'gone'));
    await expect(box(fn('return 1;'))).rejects.toThrow(/ENOENT/);
    useBoxFolder(folder);
    expect((await box(fn('return 1;'))).value).toBe(1);
  });
});

describe('our own code around the box', () => {
  it('starts no process and runs no text as code outside the box', async () => {
    const sources = (await readdir(at('../src'), { recursive: true })).filter((name) => name.endsWith('.ts'));
    expect(sources.length).toBeGreaterThan(10);
    const uses: Record<string, string[]> = {};
    for (const name of sources) {
      const text = await readFile(join(at('../src'), name), 'utf8');
      const rules = { 'child process': /child_process/, vm: /node:vm/, thread: /node:worker_threads/, eval: /\beval\(|new Function\(/ };
      for (const [what, rule] of Object.entries(rules)) if (rule.test(text)) (uses[what] ??= []).push(name.replaceAll('\\', '/'));
    }
    // Only the thread that holds the box.
    expect(uses).toEqual({ thread: ['box.ts', 'worker.ts'] });
  });
});
