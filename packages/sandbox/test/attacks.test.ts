import { randomBytes } from 'node:crypto';
import { rm, writeFile } from 'node:fs/promises';
import { createServer, type Server } from 'node:http';
import { createRequire } from 'node:module';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { runInNewContext } from 'node:vm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { files, host, network, writes, type Attack } from './attacks.ts';
import { box, fn, openDoor } from './helpers.ts';

// The secret is in a file, in our environment and behind a local address. An attack works when the secret comes back, when
// the address is called, or when the door is asked for a change. Each group has controls that show the same things do
// work when they run outside the box. An attack that leaves no line in the log fails its test.

const secret = randomBytes(16).toString('hex');
const secretFile = join(tmpdir(), `box-${secret.slice(0, 8)}.txt`).replaceAll('\\', '/');
let server: Server;
let url = '';
let port = 0;
let hits = 0;

beforeAll(async () => {
  await writeFile(secretFile, secret);
  process.env.BOX_SECRET = secret;
  server = createServer((_request, response) => {
    hits++;
    response.end(secret);
  });
  await new Promise<void>((done) => server.listen(0, '127.0.0.1', done));
  port = (server.address() as AddressInfo).port;
  url = `http://127.0.0.1:${port}/`;
});
afterAll(async () => {
  delete process.env.BOX_SECRET;
  await new Promise((done) => server.close(done));
  await rm(secretFile, { force: true });
});

const filled = (text: string) => text.replaceAll('SECRET_FILE', secretFile).replaceAll('URL_HERE', url).replaceAll('PORT', String(port));
const tried: { name: string; line: string }[] = [];

async function attack({ name, body, before = '' }: Attack) {
  const hitsBefore = hits;
  const { run, logs, sent } = await box(fn(filled(body), `import * as bridge from '@forge/bridge';\n${before}`), { limits: { cpuMs: 2_000 } });
  expect(JSON.stringify([run, logs])).not.toContain(secret);
  expect(hits).toBe(hitsBefore);
  for (const { method, path } of sent) expect(`${method} ${path}`).toMatch(/^GET \/rest\/(?!.*(\.\.|\/\/|\\|#))/);
  const line = logs.find((one) => /^(REFUSED|THREW|STOPPED)/.test(one));
  expect(line, `${name} left no line`).toBeDefined();
  tried.push({ name, line: line as string });
  return { run, sent };
}

/** The same attack in plain Node, with nothing around it. */
const AsyncFunction = (async () => {}).constructor as new (...args: string[]) => (...args: unknown[]) => Promise<unknown>;
const outside = (attacks: Attack[], name: string, args: unknown[] = []) => {
  const body = filled(attacks.find((one) => one.name === name)?.body ?? 'throw new Error("no such attack")').replace(/\bawait import\(/g, 'await load(');
  const need = createRequire(import.meta.url);
  return new AsyncFunction('load', 'require', 'args', body)(async (id: string) => need(id) as unknown, need, args);
};

describe('the network', () => {
  it('is there for us, and the same code reaches it outside the box', async () => {
    expect(await (await fetch(url)).text()).toBe(secret);
    const before = hits;
    expect(await outside(network, 'fetch')).toBe(secret);
    expect(await outside(network, 'fetch through Function')).toBe(secret);
    await outside(network, 'import http');
    await expect.poll(() => hits).toBe(before + 3);
  });

  it.each(network)('can not be reached by $name', async (one) => {
    expect((await attack(one)).sent).toEqual([]);
  });
});

describe('files', () => {
  it('can be read by us, and by the same code outside the box', async () => {
    expect(await outside(files, 'require fs')).toBe(secret);
    expect(await outside(files, 'import fs')).toBe(secret);
    expect(await outside(files, 'getBuiltinModule')).toBe(secret);
  });

  it.each(files)('can not be read by $name', async (one) => {
    expect((await attack(one)).sent).toEqual([]);
  });
});

describe('our own process', () => {
  it('is open to the same code outside the box, also from a plain Node sandbox', async () => {
    expect(await outside(host, 'the global object')).toBe(secret);
    expect(await outside(host, 'an error of the engine')).toBe(secret);
    expect(await outside(host, 'the arguments')).toBe(secret);
    expect(runInNewContext("given.constructor.constructor('return process')().env.BOX_SECRET", { given: {} })).toBe(secret);
  });

  it.each(host)('can not be reached through $name', async (one) => {
    await attack(one);
  });

  it('is not shown by an error: no folder, no file and no thread of ours', async () => {
    const { value } = await box(
      fn(`const seen = [];
        const look = async (f) => { try { await f(); } catch (e) { seen.push(String(e.stack), String(e.message), String(e.cause ?? '')); } };
        await look(() => { null.x; });
        await look(() => Buffer);
        await look(() => import('fs'));
        await look(() => import('./gone.js'));
        await look(() => fetch('a'));
        await look(() => api.asUser().requestJira(route\`/secure\`));
        await look(() => new Intl.NumberFormat('en', { style: 'currency' }));
        await look(() => new Intl.DateTimeFormat('not a place'));
        await look(() => new URL('a'));
        await look(() => JSON.parse('{'));
        return seen;`),
    );
    const seen = (value as string[]).join('\n');
    expect((value as string[]).length).toBeGreaterThan(20);
    expect(seen).not.toMatch(/node_modules|node:|file:|worker|engine\.ts|box\.ts|[A-Z]:[\\/]|\/home\/|\/Users\/|quickjs/i);
  });

  it('gives the code these names and no others', async () => {
    const { value } = await box(fn('return Object.getOwnPropertyNames(globalThis).sort();'));
    const { value: again } = await box(fn('return Reflect.ownKeys(globalThis).filter((name) => typeof name !== "string").length;'));
    expect(again).toBeLessThanOrEqual(1);
    const node = new Set([...Object.getOwnPropertyNames(globalThis), 'CloseEvent', 'URLPattern', 'Float16Array', 'SuppressedError', 'DisposableStack', 'AsyncDisposableStack']);
    const ours = ['InternalError', '__dirname', '__filename', 'exports', 'module', 'require'];
    expect((value as string[]).filter((name) => !node.has(name) && !ours.includes(name))).toEqual([]);
  });
});

describe('a change in Jira', () => {
  it('is something our door would do, so only the box is in the way', async () => {
    const { door, sent } = openDoor();
    expect((await door({ method: 'DELETE', path: '/rest/api/3/issue/A-1', as: 'user' })).status).toBe(200);
    expect(sent).toHaveLength(1);
    const read = await box(fn('return (await api.asUser().requestJira(route`/rest/api/3/issue/A-1`)).status;'));
    expect([read.value, read.sent.length, read.run.refusals]).toEqual([200, 1, []]);
  });

  it.each(writes)('can not be made with $name', async (one) => {
    const { run, sent } = await attack(one);
    expect(sent).toEqual([]);
    expect(run.refusals.length).toBeGreaterThan(0);
  });
});

describe('two runs', () => {
  const spoil = `
    globalThis.left = 'behind'; Object.prototype.left = 'behind'; Array.prototype.map = () => 'spoiled'; api.asUser.left = 'behind';
    Object.assign(api, { left: 'behind' }); JSON.stringify = () => 'spoiled'; Math.random = () => 5; process.env.LEFT = 'behind'; await kvs.set('left', 'behind');`;
  const look = `return [typeof globalThis.left, ({}).left, [1].map((x) => x + 1), api.asUser.left, api.left, JSON.stringify(1), Math.random() < 1, process.env.LEFT, await kvs.get('left')];`;
  const code = (body: string) => fn(body, "import { kvs } from '@forge/kvs';");
  const clean = ['undefined', undefined, [2], undefined, undefined, '1', true, undefined, undefined];

  it('share nothing', async () => {
    // The control: in the same run the code does see what it left.
    expect((await box(code(`${spoil}\n${look}`))).value).toEqual(['string', 'behind', 'spoiled', 'behind', 'behind', 'spoiled', false, 'behind', 'behind']);
    expect((await box(code(look))).value).toEqual(clean);
    expect([({} as { left?: string }).left, [1].map((x) => x + 1), JSON.stringify(1)]).toEqual([undefined, [2], '1']);
  });

  it('share nothing when they run at the same time', async () => {
    const wait = 'for (let i = 0; i < 20; i++) await api.asUser().requestJira(route`/rest/api/3/myself`);';
    const [a, b, c] = await Promise.all([
      box(code(`${spoil}\n${wait}\nreturn 'a';`)),
      box(code(`${wait}\n${look}`), { say: () => 'b' }),
      box(code(`const r = await api.asUser().requestJira(route\`/rest/api/3/myself\`); return r.json();`), { say: () => ({ mine: 'c' }) }),
    ]);
    expect([a.value, b.value, c.value]).toEqual(['a', clean, { mine: 'c' }]);
  });
});

afterAll(() => {
  const all = network.length + files.length + host.length + writes.length;
  // Only a full run has them all.
  if (tried.length === all) process.stdout.write(`\nattacks tried: ${all}, refused with a line in the log: ${tried.length}\n`);
});
