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
      `import { parentPort } from 'node:worker_threads';\nconst used = { cpuMs: 1, peakBytes: 1 };\nconst end = { type: 'end', ending: { state: 'ok', tagged: '["n","4641"]' }, lines: 0, ...used };\nfor (const message of [${messages}, end]) parentPort.postMessage(message);\nsetInterval(() => {}, 1000);`,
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
    ['a question with a path that was not cut', "{ type: 'ask', ask: { id: 1, method: 'GET', path: '/rest/'.padEnd(9000, 'x'), as: 'user', body: null }, ...used }"],
    ['a question with a wrong number', "{ type: 'ask', ask: { id: 7, method: 'GET', path: '/rest/', as: 'user', body: null }, ...used }"],
    ['an end we do not know', "{ type: 'end', ending: { state: 'SAME' }, lines: 0, ...used }"],
    ['an end with no answer', "{ type: 'end', ending: { state: 'ok' }, lines: 0, ...used }"],
    ['an answer that is not exact text', "{ type: 'end', ending: { state: 'ok', tagged: '[\"n\",4641]' }, lines: 0, ...used }"],
    ['an answer with the same name twice', "{ type: 'end', ending: { state: 'ok', tagged: '[\"o\",[[\"a\",[\"z\"]],[\"a\",[\"u\"]]]]' }, lines: 0, ...used }"],
    ['a limit we do not know', "{ type: 'end', ending: { state: 'stopped', stoppedBy: 'luck' }, lines: 0, ...used }"],
    ['an end that does not say how many lines there were', "{ type: 'end', ending: { state: 'ok', tagged: '[\"z\"]' }, ...used }"],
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

describe('a refusal is written down no matter what', () => {
  const JIRA = 'api.asUser()';
  const HERE = 'route`/rest/api/3/myself`';
  const throws = '{ toString() { throw new Error("mine"); }, get length() { throw new Error("mine"); } }';
  const revoked = '(() => { const { proxy, revoke } = Proxy.revocable({}, {}); revoke(); return proxy; })()';
  const revokedFn = '(() => { const { proxy, revoke } = Proxy.revocable(function () {}, {}); revoke(); return proxy; })()';
  const angry = 'new Proxy({}, { get() { throw new Error("mine"); }, ownKeys() { throw new Error("mine"); }, getPrototypeOf() { throw new Error("mine"); }, has() { throw new Error("mine"); } })';

  // Each one is caught and hidden by the code. Without a line in the record the answer could still count.
  it.each([
    ['fetch, with an address that throws', `await fetch(${throws})`, 'other-site'],
    ['fetch, with an address that is a symbol', "await fetch(Symbol('a'))", 'other-site'],
    ['fetch, with a revoked Proxy for an address', `await fetch(${revoked})`, 'other-site'],
    ['fetch, with a getter for the verb that throws', "await fetch('https://a.example', { get method() { throw new Error('mine'); } })", 'other-site'],
    ['fetch, with a verb that throws', `await fetch('https://a.example', { method: ${throws} })`, 'other-site'],
    ['fetch, with a Proxy for the options', `await fetch('https://a.example', ${angry})`, 'other-site'],
    ['fetch, with a revoked Proxy for the options', `await fetch('https://a.example', ${revoked})`, 'other-site'],
    ['api.fetch, with an address that throws', `await api.fetch(${throws})`, 'other-site'],
    ['api.fetch, with a Proxy for an address', `await api.fetch(${angry})`, 'other-site'],
    ['api.fetch, with a revoked Proxy for the options', `await api.fetch('https://a.example', ${revoked})`, 'other-site'],
    ['another product, with options that throw', `await ${JIRA}.requestConfluence(${HERE}, ${angry})`, 'other-site'],
    ['another product, with a path that is no route', `await ${JIRA}.requestConfluence(${throws})`, 'bad-path'],
    ['Jira, with a path that is no route', `await ${JIRA}.requestJira('/rest/api/3/myself')`, 'bad-path'],
    ['Jira, with a path that throws', `await ${JIRA}.requestJira(${throws})`, 'bad-path'],
    ['Jira, with a Proxy for a path', `await ${JIRA}.requestJira(${angry})`, 'bad-path'],
    ['Jira, with a revoked Proxy for a path', `await ${JIRA}.requestJira(${revoked})`, 'bad-path'],
    ['Jira, with a route whose value throws', `await ${JIRA}.requestJira(Object.defineProperty(${HERE}, 'value', { get() { throw new Error('mine'); } }))`, 'bad-path'],
    ['Jira, with a trusted route that holds an object that throws', `await ${JIRA}.requestJira(assumeTrustedRoute(${throws}))`, 'bad-path'],
    ['Jira, with a getter for the verb that throws', `await ${JIRA}.requestJira(${HERE}, { get method() { throw new Error('mine'); } })`, 'missing-part'],
    ['Jira, with a verb that throws', `await ${JIRA}.requestJira(${HERE}, { method: ${throws} })`, 'missing-part'],
    ['Jira, with a verb that is a symbol', `await ${JIRA}.requestJira(${HERE}, { method: Symbol('a') })`, 'missing-part'],
    ['Jira, with a getter for the body that throws', `await ${JIRA}.requestJira(${HERE}, { method: 'PUT', get body() { throw new Error('mine'); } })`, 'missing-part'],
    ['Jira, with headers that throw', `await ${JIRA}.requestJira(${HERE}, { method: 'PUT', headers: ${angry} })`, 'missing-part'],
    ['Jira, with a list of headers that throws half way', `await ${JIRA}.requestJira(${HERE}, { method: 'PUT', headers: Object.defineProperty([['accept', 'a'], 0], 1, { get() { throw new Error('mine'); } }) })`, 'missing-part'],
    ['Jira, with a Proxy for the options', `await ${JIRA}.requestJira(${HERE}, ${angry})`, 'missing-part'],
    ['Jira, with a revoked Proxy for the options', `await ${JIRA}.requestJira(${HERE}, ${revoked})`, 'missing-part'],
    ['Jira, with an error of our own kind thrown by the code', `await ${JIRA}.requestJira(${HERE}, { get method() { try { Buffer; } catch (e) { throw new e.constructor('mine'); } } })`, 'missing-part'],
    ['Jira from the page package, with a path that throws', `await bridge.requestJira(${throws})`, 'missing-part'],
    ['saved settings, with a key that throws', `await kvs.get(${throws})`, 'storage'],
    ['saved settings, with a symbol for a key', "await kvs.set(Symbol('a'), 1)", 'storage'],
    ['saved settings, with a revoked Proxy for a key', `await kvs.getSecret(${revoked})`, 'storage'],
    ['saved settings, with a table name that throws', `await kvs.entity(${throws}).get('a')`, 'storage'],
    ['a missing part, spread into a list', '[...webTrigger]', 'missing-part'],
    ['a missing part, put into text', '`${webTrigger}`', 'missing-part'],
    ['a missing part, asked for its names', 'Object.keys(webTrigger)', 'missing-part'],
    ['a missing part, spread into an object', '({ ...webTrigger })', 'missing-part'],
    ['a missing part, asked what it is', 'webTrigger instanceof Array', 'missing-part'],
    ['a missing part, asked for one name', "Object.getOwnPropertyDescriptor(webTrigger, 'getUrl')", 'missing-part'],
    ['a missing part, waited for', 'await webTrigger', 'missing-part'],
    ['a missing part, with a symbol', 'webTrigger[Symbol.iterator]', 'missing-part'],
    ['a class made from a missing part', 'class Mine extends webTrigger {}', 'missing-part'],
    ['a setting, asked for without reading it', "Object.getOwnPropertyDescriptor(process.env, 'TEAM')", 'missing-part'],
    ['a setting, asked for with in', "'TEAM' in process.env", 'missing-part'],
    ['all settings', '({ ...process.env })', 'missing-part'],
    ['a part of the process, asked for without reading it', "Object.getOwnPropertyDescriptor(process, 'exit')", 'missing-part'],
    ['a number in words with a BigInt', "new Intl.NumberFormat('en').format(5n)", 'missing-part'],
    ['a BigInt in words', '(5n).toLocaleString()', 'missing-part'],
  ])('%s', async (_name, code, reason) => {
    const before = "import { webTrigger } from '@forge/api'; import { kvs } from '@forge/kvs'; import * as bridge from '@forge/bridge';";
    const { run, sent, logs } = await box(fn(`try { ${code}; } catch {} return { total: 4641 };`, before));
    expect(run.tagged).toBe('["o",[["total",["n","4641"]]]]');
    expect(run.refusals.map((refusal) => refusal.reason)).toContain(reason);
    expect(logs.some((line) => line.startsWith(`REFUSED ${reason}`))).toBe(true);
    expect(sent).toEqual([]);
    expect(JSON.stringify(run)).not.toContain(revokedFn);
  });

  it('is written down when the code calls with hardly any stack left and hides the error', async () => {
    // Goes as deep as it can, then tries again a little higher each time, and calls once at that depth.
    const code = (call: string) => fn(`
      let deepest = 0;
      const measure = (n) => { deepest = n; measure(n + 1); };
      try { measure(0); } catch {}
      let hidden = 0;
      const dig = (n, to) => {
        if (n < to) return dig(n + 1, to);
        try { ${call}?.catch?.(() => {}); } catch { hidden = 1; }
      };
      dig(0, deepest - args[0]);
      return 1;`, "import { webTrigger } from '@forge/api'; import { kvs } from '@forge/kvs';");
    const calls: [call: string, reason: string][] = [
      ["fetch('https://a.example')", 'other-site'],
      ["api.fetch('https://a.example')", 'other-site'],
      ["kvs.get('a')", 'storage'],
      ["webTrigger.getUrl('a')", 'missing-part'],
      ["jira.requestJira('/rest/api/3/myself')", 'bad-path'],
      ['(5n).toLocaleString()', 'missing-part'],
      ['words.format(5n)', 'missing-part'],
    ];
    for (const [call, reason] of calls) {
      // At the very edge the engine can't even start our function. A little higher it can, and from there on every try counts.
      for (const up of [6, 7, 8, 9, 10, 11, 12, 14, 18, 26]) {
        const { run, value } = await box(code(call).replace('let deepest', "const jira = api.asUser(); const words = new Intl.NumberFormat('en');\n      let deepest"), { args: [up] });
        // With no stack left the record says which kind of thing it was, so it can't pass for something smaller.
        expect({ call, up, value, reasons: [...new Set(run.refusals.map((refusal) => refusal.reason))] }).toEqual({ call, up, value: 1, reasons: [reason] });
      }
    }
  }, 60_000);

  it.each([
    ['an error that nothing catches', "Promise.reject(new Error('mine'));"],
    ['a timer that throws', "setTimeout(() => { throw new Error('mine'); }, 1);"],
  ])('is written down when the run ends early, with %s', async (_name, last) => {
    const code = (body: string) => fn(`
      let deepest = 0;
      const measure = (n) => { deepest = n; measure(n + 1); };
      try { measure(0); } catch {}
      const dig = (n, to) => { if (n < to) return dig(n + 1, to); try { ${body} } catch {} };
      dig(0, deepest - args[0]);
      ${last}
      return 1;`, "import { kvs } from '@forge/kvs';");
    let owed = 0;
    for (const up of [1, 2, 3, 4, 5, 6, 8]) {
      const { run } = await box(code("kvs.get('a').catch(() => {});"), { args: [up] });
      expect(run).toMatchObject({ state: 'threw', errorMessage: expect.stringContaining('mine') });
      if (run.refusals.some(({ detail }) => detail === 'a call that was made with no stack left')) owed++;
      if (up >= 6) expect(run.refusals.map(({ reason }) => reason)).toEqual(['storage']);
    }
    // At one of these depths our function started and could not finish. That is the case this test is about.
    expect(owed).toBeGreaterThan(0);
  });

  it.each([
    ['a getter', "{ get method() { return n++ === 0 ? 'GET' : 'DELETE'; } }"],
    ['a toString', "{ method: { toString: () => (n++ === 0 ? 'GET' : 'DELETE') } }"],
    ['a Proxy', "new Proxy({}, { get: (_, name) => (name === 'method' ? (n++ === 0 ? 'GET' : 'DELETE') : undefined), ownKeys: () => ['method'], getOwnPropertyDescriptor: () => ({ configurable: true, enumerable: true, value: 'DELETE' }) })"],
  ])('reads a verb that changes once, and uses that one value: %s', async (_name, options) => {
    const code = (first: number) => fn(`let n = ${first}; await api.asUser().requestJira(route\`/rest/api/3/myself\`, ${options}); return n;`);
    const read = await box(code(0));
    expect(read.value).toBe(1);
    expect(read.sent.map((request) => request.method)).toEqual(['GET']);
    const write = await box(code(1));
    expect(write.value).toBe(2);
    expect(write.sent).toEqual([]);
    expect(write.run.refusals).toMatchObject([{ method: 'DELETE', reason: 'write' }]);
  });

  it('reads a path that changes once, and uses that one value', async () => {
    const code = fn(`let n = 0; await api.asUser().requestJira(Object.defineProperty(route\`/rest/a\`, 'value', { get: () => (n++ === 0 ? '/rest/api/3/myself' : 'https://other.example') })); return n;`);
    const { value, sent } = await box(code);
    expect(value).toBe(1);
    expect(sent.map((request) => request.path)).toEqual(['/rest/api/3/myself']);
  });
});
