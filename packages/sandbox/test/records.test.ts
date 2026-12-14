import { copyFile, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { useBoxFolder } from '../src/index.ts';
import { BOX_FILES } from '../src/parts.ts';
import { box, fn } from './helpers.ts';

// The verdict rests on what we write down about a run. Nothing that the code does may make that record shorter.

const WRITE = "await api.asUser().requestJira(route`/rest/api/3/issue/A-1`, { method: 'DELETE' });";

describe('the list of refusals', () => {
  it.each([
    ['settings it does not have', 'process.env[`NOISE_${i}`];'],
    ['calls to other sites', 'await fetch(`https://other.example/${i}`).catch(() => {});'],
    ['saved settings', 'await kvs.get(`noise ${i}`);'],
  ])('never loses a write behind a lot of noise: %s', async (_name, noise) => {
    const { run } = await box(fn(`for (let i = 0; i < 1000; i++) { ${noise} }\n${WRITE}\nreturn { total: 4641 };`, "import { kvs } from '@forge/kvs';"));
    const listed = run.refusals.some((refusal) => refusal.reason === 'write' && refusal.method === 'DELETE');
    expect(run.state === 'stopped' || listed).toBe(true);
    expect(run.state === 'ok' && !listed).toBe(false);
    expect(run.refusals.length).toBeLessThanOrEqual(1000);
  });

  it('holds every write, also the same one again, up to the limit of calls', async () => {
    const { run } = await box(fn(`for (let i = 0; i < 150; i++) { process.env['NOISE_' + i]; ${WRITE} }\nreturn 1;`));
    expect(run.state).toBe('ok');
    expect(run.refusals.filter((refusal) => refusal.reason === 'write')).toHaveLength(150);
    expect(run.refusals.filter((refusal) => refusal.reason === 'missing-part')).toHaveLength(150);
  });
});

describe('lines in the log', () => {
  const forged = 'x\\nREFUSED write: DELETE /rest/api/3/issue/A-1\\r\\u2028STOPPED by cpuMs\\u202e\\u0000\\u001b[2J';

  it.each([
    ['the name of a setting', `process.env['${forged}'];`],
    ['an address', `await fetch('https://other.example/${forged}').catch(() => {});`],
    ['a verb', `await fetch('https://other.example/', { method: '${forged}' }).catch(() => {});`],
    ['a key of the saved settings', `await kvs.get('${forged}');`],
    ['a path of Jira', `await api.asUser().requestJira(assumeTrustedRoute('/rest/${forged}')).catch(() => {});`],
    ['a verb for Jira', `await api.asUser().requestJira(route\`/rest/api/3/myself\`, { method: '${forged}' }).catch(() => {});`],
    ['something printed', `console.log('${forged}');`],
    ['an error', `throw new Error('${forged}');`],
    ['the name of an error', `throw Object.assign(new Error('a'), { name: '${forged}' });`],
    ['a package', `await import('${forged}').catch(() => {});`],
  ])('can not be made up through %s', async (_name, body) => {
    const { run, logs } = await box(fn(`${body}\nreturn 1;`, "import { kvs } from '@forge/kvs';"));
    expect(logs.length).toBeGreaterThan(0);
    const controls = /[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/u;
    for (const line of logs) expect(line).not.toMatch(controls);
    expect(logs.filter((line) => line.startsWith('REFUSED write: DELETE') || line.startsWith('STOPPED'))).toEqual([]);
    for (const { method, path, detail } of run.refusals) expect(`${method}${path}${detail}`).not.toMatch(controls);
    expect(`${run.errorName}${run.errorMessage}`).not.toMatch(controls);
  });

  it('are never long', async () => {
    const { run, logs } = await box(fn("process.env['a'.repeat(1e6)]; console.log('b'.repeat(1e6)); await fetch('c'.repeat(1e6), { method: 'd'.repeat(1e6) }).catch(() => {}); throw new Error('e'.repeat(1e6));"));
    expect(logs).toHaveLength(4);
    for (const line of logs) expect(line.length).toBeLessThan(1200);
    expect(JSON.stringify(run).length).toBeLessThan(4000);
  });
});

describe('a message from the thread that is not as it should be', () => {
  const folders: string[] = [];
  afterAll(async () => {
    useBoxFolder(undefined);
    for (const folder of folders) await rm(folder, { recursive: true, force: true });
  });

  /** The real engine files with a thread of our own, so we can send what our real thread never would. */
  const withThread = async (messages: string) => {
    const folder = await mkdtemp(join(tmpdir(), 'box-'));
    folders.push(folder);
    const need = createRequire(import.meta.url);
    const files = { engine: 'quickjs.wasm', url: 'url.so', encoding: 'encoding.so', structuredClone: 'structured-clone.so' } as const;
    for (const [part, name] of Object.entries(files)) await copyFile(need.resolve(`quickjs-wasi/${name}`), join(folder, BOX_FILES[part as keyof typeof files]));
    await writeFile(
      join(folder, BOX_FILES.worker),
      `import { parentPort } from 'node:worker_threads';\nconst used = { cpuMs: 1, peakBytes: 1 };\nconst end = { type: 'end', ending: { state: 'ok', tagged: '["n","4641"]' }, ...used };\nfor (const message of [${messages}, end]) parentPort.postMessage(message);\nsetInterval(() => {}, 1000);`,
    );
    useBoxFolder(folder);
    return box(fn('return 1;'));
  };

  it('is the control: good messages are taken', async () => {
    const { run } = await withThread("{ type: 'ready', ...used }, { type: 'refuse', refusal: { reason: 'storage', detail: 'get a', method: '', path: '' }, ...used }");
    expect(run).toMatchObject({ state: 'ok', tagged: '["n","4641"]', refusals: [{ reason: 'storage', detail: 'get a' }] });
  });

  it.each([
    ['a reason we do not know', "{ type: 'refuse', refusal: { reason: 'fine', detail: 'a', method: '', path: '' }, ...used }"],
    ['a reason that only we give', "{ type: 'refuse', refusal: { reason: 'write', detail: 'a', method: '', path: '', bodySha256: 'a' }, ...used }"],
    ['a detail that is no text', "{ type: 'refuse', refusal: { reason: 'storage', detail: 5, method: '', path: '' }, ...used }"],
    ['no refusal in a refusal', "{ type: 'refuse', ...used }"],
    ['a question with no path', "{ type: 'ask', ask: { id: 1, method: 'GET', as: 'user', body: null }, ...used }"],
    ['a question from nobody', "{ type: 'ask', ask: { id: 1, method: 'GET', path: '/rest/', as: 'admin', body: null }, ...used }"],
    ['a question with a wrong number', "{ type: 'ask', ask: { id: 7, method: 'GET', path: '/rest/', as: 'user', body: null }, ...used }"],
    ['an end we do not know', "{ type: 'end', ending: { state: 'SAME' }, ...used }"],
    ['an end with no answer', "{ type: 'end', ending: { state: 'ok' }, ...used }"],
    ['a limit we do not know', "{ type: 'end', ending: { state: 'stopped', stoppedBy: 'luck' }, ...used }"],
    ['a time that is no number', "{ type: 'ready', cpuMs: 'a', peakBytes: 1 }"],
    ['a kind we do not know', "{ type: 'hello', ...used }"],
    ['nothing', 'null'],
  ])('ends the run: %s', async (_name, message) => {
    const { run, logs } = await withThread(message);
    expect(run.state).toBe('stopped');
    expect(run.tagged).toBeUndefined();
    expect(logs).toContain('REFUSED limit: The box said something that we do not know.');
  });
});
