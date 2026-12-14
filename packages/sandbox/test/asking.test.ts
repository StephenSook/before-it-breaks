import { describe, expect, it } from 'vitest';
import { Refused, sha256, StopRun, type DoorAnswer } from '../src/index.ts';
import { answer, box, fn } from './helpers.ts';

describe('asking Jira', () => {
  const ask = "const res = await api.asUser().requestJira(route`/rest/api/3/issue/${'A-1'}?fields=${'a b'}`);";

  it('sends a read through the door and gives the answer back', async () => {
    const { run, value, sent } = await box(fn(`${ask} return [res.status, res.ok, res.headers.get('Content-Type'), await res.json()];`), {
      say: () => ({ key: 'A-1' }),
    });
    expect(value).toEqual([200, true, 'application/json', { key: 'A-1' }]);
    expect(sent).toEqual([{ method: 'GET', path: '/rest/api/3/issue/A-1?fields=a%20b', as: 'user' }]);
    expect(run.tape).toHaveLength(1);
    expect(run.tape[0]).toMatchObject({
      n: 1, method: 'GET', path: sent[0]?.path, role: 'other', asked: 'user', codeAskedAs: 'user', status: 200, bodyValid: true, bytes: 13, sha256: sha256('{"key":"A-1"}'),
    });
  });

  it('marks who the code asked as', async () => {
    const asked = async (who: string) => {
      const code = `import api, { asUser, asApp, route, requestJira } from '@forge/api';\nexport const run = async () => (await ${who}.requestJira(route\`/rest/api/3/myself\`)).status;`;
      return (await box(code)).run.tape.map((t) => t.codeAskedAs);
    };
    expect(await asked('api.asUser()')).toEqual(['user']);
    expect(await asked('asUser()')).toEqual(['user']);
    expect(await asked('api.asApp()')).toEqual(['app']);
    expect(await asked('({ requestJira })')).toEqual(['app']);
    const bridge = "import { requestJira } from '@forge/bridge'; export const run = async () => (await requestJira('/rest/api/3/myself')).status;";
    expect((await box(bridge)).run.tape.map((t) => t.codeAskedAs)).toEqual(['user']);
  });

  it('asks the caller which call is which, once for each call and in order', async () => {
    const seen: string[] = [];
    const notes = {
      role: 'new-call', targetSha256: 't', total: 5, pageSize: 50, items: 2, newItems: 1, scopesSeen: ['global' as const], fieldsSeen: ['summary'], idsSha256: 'i', ended: true,
    } as const;
    const { run } = await box(fn("for (const n of [1, 2]) await api.asUser().requestJira(assumeTrustedRoute('/rest/api/3/issue/' + n)); return 1;"), {
      describe: (request, given) => {
        seen.push(`${request.path} ${given.status}`);
        return { ...notes, scopesSeen: [...notes.scopesSeen], fieldsSeen: [...notes.fieldsSeen] };
      },
    });
    expect(seen).toEqual(['/rest/api/3/issue/1 200', '/rest/api/3/issue/2 200']);
    expect(run.tape[1]).toMatchObject({ n: 2, ...notes });
  });

  it('gives answers back in the order of the questions, so the code runs the same way every time', async () => {
    const order = async (waits: number[]) => {
      let n = 0;
      const door = async (): Promise<DoorAnswer> => {
        const me = n++;
        await new Promise((done) => setTimeout(done, waits[me]));
        return answer({ me });
      };
      const code = fn(`const out = [];
        await Promise.all([0, 1, 2].map(async (n) => {
          const r = await api.asUser().requestJira(route\`/rest/api/3/issue/\${n}\`);
          out.push((await r.json()).me);
        }));
        return out;`);
      return (await box(code, { door })).value;
    };
    expect(await order([60, 30, 1])).toEqual([0, 1, 2]);
    expect(await order([1, 30, 60])).toEqual([0, 1, 2]);
  });

  it('waits for a call that the code did not wait for', async () => {
    const door = async () => {
      await new Promise((done) => setTimeout(done, 50));
      return answer({});
    };
    const { run } = await box(fn('api.asUser().requestJira(route`/rest/api/3/myself`); return 1;'), { door });
    expect(run.state).toBe('ok');
    expect(run.tape).toHaveLength(1);
  });

  it('lets a call win from the time limit that the code put on it', async () => {
    const door = async () => {
      await new Promise((done) => setTimeout(done, 80));
      return answer({ total: 1 });
    };
    const code = fn(`const limit = new Promise((_, no) => setTimeout(() => no(new Error('too slow')), 10));
      const r = await Promise.race([api.asUser().requestJira(route\`/rest/api/3/myself\`), limit]);
      return r.json();`);
    const { run, value } = await box(code, { door });
    expect(value).toEqual({ total: 1 });
    expect(run.state).toBe('ok');
  });

  it.each(['PUT', 'POST', 'DELETE', 'PATCH'])('never sends a %s, writes it down and lets the code go on', async (method) => {
    const body = method === 'DELETE' ? '' : ', body: JSON.stringify({ a: 1 })';
    const { run, value, sent, logs } = await box(
      fn(`const r = await api.asApp().requestJira(route\`/rest/api/3/issue/A-1\`, { method: '${method}'${body} });
        await api.asUser().requestJira(route\`/rest/api/3/myself\`);
        return r.ok;`),
    );
    expect(value).toBe(true);
    expect(sent.map((r) => r.method)).toEqual(['GET']);
    expect(run.refusals).toEqual([
      { method, path: '/rest/api/3/issue/A-1', reason: 'write', detail: expect.any(String), bodySha256: sha256(body && '{"a":1}') },
    ]);
    expect(logs.filter((line) => line.startsWith('REFUSED write'))).toHaveLength(1);
  });

  it('sends the two POST calls that only read', async () => {
    const post = (path: string) =>
      `await api.asUser().requestJira(route\`${path}\`, { method: 'POST', headers: { 'Content-Type': 'application/json', Accept: 'application/json' }, body: '{"jql":"project = A"}' });`;
    const { run, sent } = await box(fn(`${post('/rest/api/3/search/jql')} ${post('/rest/api/3/search/approximate-count')} return 1;`));
    expect(run.refusals).toEqual([]);
    expect(sent.map(({ method, path, body }) => `${method} ${path} ${body}`)).toEqual([
      'POST /rest/api/3/search/jql {"jql":"project = A"}',
      'POST /rest/api/3/search/approximate-count {"jql":"project = A"}',
    ]);
  });

  it('keeps a failed status, a body that is not JSON and a call that failed on the tape, even when the code hides it', async () => {
    const code = fn('try { const r = await api.asUser().requestJira(route`/rest/api/3/myself`); return r.ok ? await r.json() : { total: 0 }; } catch { return { total: 0 }; }');
    const run = async (door: () => Promise<DoorAnswer>) => (await box(code, { door })).run;
    expect((await run(async () => answer({ errorMessages: ['no'] }, 403))).tape).toMatchObject([{ status: 403, bodyValid: true }]);
    expect((await run(async () => answer('<html>'))).tape).toMatchObject([{ status: 200, bodyValid: false }]);
    const failed = await run(async () => {
      throw new Error('no line');
    });
    expect(failed.tape).toMatchObject([{ status: 0, bodyValid: false }]);
    expect(failed.tagged).toBe('["o",[["total",["n","0"]]]]');
  });

  it('never tells the code or the run why a call failed', async () => {
    const { run } = await box(fn('await api.asUser().requestJira(route`/rest/api/3/myself`);'), {
      door: async () => {
        throw new Error('the token abc123 is old');
      },
    });
    expect(run).toMatchObject({ state: 'threw', errorMessage: 'The call to Jira failed.' });
    expect(JSON.stringify(run)).not.toContain('abc123');
  });

  it('writes nothing more down after the run has ended', async () => {
    const late = new Promise((done) => setTimeout(done, 1_200));
    const { run, logs } = await box(fn('await api.asUser().requestJira(route`/rest/api/3/myself`);'), {
      limits: { wallMs: 700 },
      door: async () => {
        await late;
        throw new Refused({ method: 'GET', path: '/rest/late', reason: 'limit', detail: 'too late' });
      },
    });
    const [before, refusals] = [[...logs], JSON.stringify(run.refusals)];
    expect(before.at(-1)).toBe('STOPPED by wallMs');
    await late;
    await new Promise((done) => setTimeout(done, 50));
    expect(logs).toEqual(before);
    expect(JSON.stringify(run.refusals)).toBe(refusals);
  });

  it.each([301, 302, 303, 307, 308])('refuses an answer that sends us to another place: %i', async (status) => {
    const door = async () => ({ status, headers: { link: 'a', location: 'https://other.example/file?sig=secret' }, body: '' });
    const { run } = await box(fn('try { await api.asUser().requestJira(route`/rest/api/3/attachment/content/1`); } catch {} return 1;'), { door });
    expect(run).toMatchObject({ state: 'ok', tape: [], refusals: [{ method: 'GET', path: '/rest/api/3/attachment/content/1', reason: 'other-site', detail: 'Jira sent us to another address.' }] });
    expect(JSON.stringify(run)).not.toContain('secret');
  });

  it('lets the error that asks a person for access out untouched, even when the code catches everything', async () => {
    const needsAccess = Object.assign(new Error('Authentication Required'), { name: 'NEEDS_AUTHENTICATION_ERR', status: 401, serviceKey: 'atlassian-token-service-key' });
    const code = fn('try { return await api.asUser().requestJira(route`/rest/api/3/myself`); } catch { return 0; }');
    const door = async (): Promise<DoorAnswer> => {
      throw needsAccess;
    };
    const thrown: unknown = await box(code, { door }).then(() => null, (error: unknown) => error);
    expect(thrown).toBe(needsAccess);
    // The control: any other error stays inside the run.
    expect((await box(code, { door: async () => Promise.reject(new Error('other')) })).value).toBe(0);
  });

  it('ends the run when the door says a limit is reached, and the code can not catch it', async () => {
    let n = 0;
    const { run } = await box(fn('for (;;) { try { await api.asUser().requestJira(route`/rest/api/3/myself`); } catch {} }'), {
      door: async () => {
        if (++n === 3) throw new StopRun('maxCalls');
        return answer({});
      },
    });
    expect(run).toMatchObject({ state: 'stopped', stoppedBy: 'maxCalls' });
    expect(run.tape).toHaveLength(2);
  });

  it('shows the code five headers of an answer and no others', async () => {
    const shown = { 'Content-Type': 'application/json', 'Retry-After': '5', Link: '<a>', Sunset: 'Sat, 30 Jan 2027 00:00:00 GMT', Deprecation: '@1777593600' };
    const hidden = { 'Set-Cookie': 'secret', 'X-Api-Key': 'secret', Authorization: 'secret', 'X-ARequestId': 'secret', 'Content-Length': '2', ETag: 'secret', Date: 'secret' };
    const door = async () => answer({}, 200, { ...shown, ...hidden });
    const names = [...Object.keys(shown), ...Object.keys(hidden)];
    const { run, value } = await box(fn(`const r = await api.asUser().requestJira(route\`/rest/api/3/myself\`); return ${JSON.stringify(Object.keys(shown))}.map((name) => r.headers.get(name));`), { door });
    expect(value).toEqual(Object.values(shown));
    expect(run.refusals).toEqual([]);
    const all = await box(fn(`const r = await api.asUser().requestJira(route\`/rest/api/3/myself\`); return [${JSON.stringify(names)}.map((name) => r.headers.get(name)), [...r.headers].length];`), { door });
    expect(all.value).toEqual([[...Object.values(shown), ...Object.keys(hidden).map(() => null)], 5]);
    expect(JSON.stringify(all.run)).not.toContain('secret');
  });

  it('writes down that the code asked for a header we do not pass on, or for all of them', async () => {
    const asked = async (what: string) => (await box(fn(`const { headers } = await api.asUser().requestJira(route\`/rest/api/3/myself\`); ${what}; return 1;`))).run.refusals.map(({ detail }) => detail);
    expect(await asked("headers.get('X-ARequestId')")).toEqual(['the answer header x-arequestid']);
    expect(await asked("headers.has('ETag')")).toEqual(['the answer header etag']);
    for (const way of ['[...headers]', 'headers.forEach(() => {})', '[...headers.keys()]', '[...headers.values()]', 'Object.fromEntries(headers.entries())']) {
      expect(await asked(way)).toEqual(['the list of answer headers']);
    }
    expect(await asked("headers.get('content-type'); headers.has('Retry-After')")).toEqual([]);
  });

  it('reads a body once, as a real answer does', async () => {
    const again = await box(fn(`${ask} const copy = res.clone(); await res.text(); await copy.json(); return res.json();`));
    expect(again.run).toMatchObject({ state: 'threw', errorName: 'TypeError', errorMessage: 'Body is unusable: Body has already been read' });
  });

  it.each([
    ['a header that could change the answer', "{ headers: { 'Accept-Language': 'de' } }", 'the header accept-language'],
    ['a header that signs in', "{ headers: [['Authorization', 'x']] }", 'the header authorization'],
    ['a header that asks for another verb', "{ headers: { 'X-HTTP-Method-Override': 'DELETE' } }", 'the header x-http-method-override'],
    ['an option we do not know', "{ redirect: 'manual' }", 'the request option redirect'],
    ['a body that is not text', "{ method: 'POST', body: { a: 1 } }", 'a request body that is not text'],
  ])('refuses %s by name and sends nothing', async (_name, options, detail) => {
    const { run, sent } = await box(fn(`await api.asUser().requestJira(route\`/rest/api/3/myself\`, ${options}); return 1;`));
    expect(run.state).toBe('threw');
    expect(run.refusals).toMatchObject([{ reason: 'missing-part', detail }]);
    expect(sent).toEqual([]);
  });

  it.each([
    ['a plain object', "{ Accept: 'mine' }"],
    ['a plain object with nothing behind it', "Object.assign(Object.create(null), { Accept: 'mine' })"],
    ['a Map', "new Map([['Accept', 'mine']])"],
    ['a list', "[['Accept', 'mine']]"],
  ])('never lets a header out of the box: %s', async (_name, headers) => {
    const { run, sent } = await box(fn(`const headers = ${headers}; const r = await api.asUser().requestJira(route\`/rest/api/3/myself\`, { headers }); return r.status;`));
    expect(run).toMatchObject({ state: 'ok', refusals: [] });
    // The door gets the verb, the path and who asks. There is no place for a header.
    expect(sent).toEqual([{ method: 'GET', path: '/rest/api/3/myself', as: 'user' }]);
    expect(JSON.stringify([sent, run.tape])).not.toContain('mine');
  });

  it.each([
    ['text', "'authorization'"],
    ['a number', '42'],
    ['true', 'true'],
    ['a function', '() => 1'],
    ['an object like Headers', "{ get: () => 'mine', *[Symbol.iterator]() { yield ['accept', 'mine']; } }"],
    ['an object made by a class', "new (class { accept = 'mine'; })()"],
    ['a Set', "new Set([['accept', 'mine']])"],
    ['a generator', "(function* () { yield ['accept', 'mine']; })()"],
    ['a Proxy that says it is empty', "new Proxy([['authorization', 'mine']], { get: (all, name) => (name === 'length' ? 0 : all[name]) })"],
    ['a Proxy of a plain object', "new Proxy({ Authorization: 'mine' }, { ownKeys: () => [] })"],
    ['a list that walks itself another way', "Object.assign([['accept', 'mine']], { *[Symbol.iterator]() { yield ['authorization', 'mine']; } })"],
    ['a kind of list of its own', "(() => { class Mine extends Array { *[Symbol.iterator]() { yield ['authorization', 'mine']; } } return Mine.from([['accept', 'mine']]); })()"],
    ['a Map that walks itself another way', "Object.assign(new Map([['accept', 'mine']]), { *[Symbol.iterator]() { yield ['authorization', 'mine']; } })"],
    ['a list of something other than pairs', "['accept', 'mine']"],
    ['a list with a Proxy for a pair', "[new Proxy(['accept', 'mine'], { get: (pair, n) => (n === '0' ? 'accept' : pair[n]) })]"],
    ['an empty place in a list', '[, ]'],
  ])('refuses headers that are %s, and sends nothing', async (_name, headers) => {
    const { run, sent } = await box(fn(`const headers = ${headers}; try { await api.asUser().requestJira(route\`/rest/api/3/myself\`, { headers }); } catch {} return 1;`));
    expect(run.refusals).toMatchObject([{ reason: 'missing-part', detail: 'headers that are not a plain object, a Map or a list of pairs' }]);
    expect(sent).toEqual([]);
  });

  it('sees a header behind an iterator that the code put on every object, and reads each pair once', async () => {
    const trick = await box(fn("const headers = { Authorization: 'mine' }; Object.prototype[Symbol.iterator] = function* () {}; try { await api.asUser().requestJira(route`/rest/api/3/myself`, { headers }); } catch {} return 1;"));
    expect(trick.run.refusals).toHaveLength(1);
    expect(trick.sent).toEqual([]);
    const twice = (first: string, second: string) => fn(`
      let n = 0;
      const pair = Object.defineProperty(['', 'mine'], 0, { get: () => (n++ === 0 ? '${first}' : '${second}') });
      try { await api.asUser().requestJira(route\`/rest/api/3/myself\`, { headers: [pair] }); } catch {}
      return n;`);
    expect((await box(twice('accept', 'authorization'))).value).toBe(1);
    const bad = await box(twice('authorization', 'accept'));
    expect(bad.value).toBe(1);
    expect(bad.run.refusals).toMatchObject([{ detail: 'the header authorization' }]);
  });

  it('refuses another person, another product and another site by name', async () => {
    const refused = async (body: string) => (await box(fn(body))).run.refusals;
    expect(await refused("await api.asUser('5b10').requestJira(route`/rest/api/3/myself`)")).toMatchObject([
      { reason: 'missing-part', detail: 'asUser with an account id' },
    ]);
    expect(await refused('await api.asUser().requestConfluence(route`/wiki/rest/api/space`)')).toMatchObject([
      { method: 'GET', path: '/wiki/rest/api/space', reason: 'other-site', detail: 'Only calls to Jira go out.' },
    ]);
    expect(await refused("await api.fetch('https://other.example/a')")).toMatchObject([{ method: 'GET', path: 'https://other.example/a', reason: 'other-site' }]);
    expect(await refused("await fetch('https://other.example/b', { method: 'POST' }).catch(() => {})")).toMatchObject([
      { method: 'POST', path: 'https://other.example/b', reason: 'other-site' },
    ]);
  });
});
