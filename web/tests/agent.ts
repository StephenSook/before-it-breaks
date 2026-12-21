import { generateKeyPairSync, randomBytes } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { SignJWT } from 'jose';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { CHECKER_URL } from '../../packages/contracts/src/index.ts';
import { RECORDED_SET } from '../recorded.ts';
import type { samples } from './samples.ts';

const appId = 'ari:cloud:ecosystem::app/19d68ee0-6bcf-4267-b66d-f8e806285716';
const cloudId = '02cfe711-47c9-46f3-ae22-9af9259c75be';
const issuer = 'forge/invocation-token';
const jwks = 'https://forge.cdn.prod.atlassian-dev.net/.well-known/jwks.json';
const base = 'https://api.atlassian.com/ex/jira/' + cloudId + '/rest/api/3/issue/';
const linkPath = '/remotelink?globalId=before-it-breaks%3Areceipt';
const itemPath = '?fields=issuetype';
const item = (key = 'AW26-11') => Response.json({ id: '21930', key, fields: { issuetype: { name: 'private type' } } });
const named = (text: string, key = 'AW26-11') => 'Work item ' + key + '\n' + text;
const rpc = '/a2a/json-rpc';
const installed = '/atlassian/installed';
const none = 'This work item has no signed Before It Breaks receipt. Open Before It Breaks on it and run the check.';
const recheck = 'Open this work item. Run a fresh live check of the same repair on your code. If it passes, check the commit you shipped before closing.';
const retry = 'Open Before It Breaks on this work item and check the fix again.';
const keys = generateKeyPairSync('rsa', { modulusLength: 2048 });

function fit(changes: object = {}, key = keys.privateKey) {
  const exp = Math.floor(new Date().getTime() / 1000) + 300;
  return new SignJWT({
    aud: appId, iss: issuer, exp, app: { id: appId, installationId: 'install' },
    context: { cloudId }, principal: 'person', ...changes,
  }).setProtectedHeader({ alg: 'RS256', kid: 'local' }).sign(key);
}

const link = (receipt: string) => ({
  globalId: 'before-it-breaks:receipt', relationship: 'Before It Breaks receipt',
  object: { title: 'DIFFERENT ANSWER - private title', url: CHECKER_URL + receipt },
});
const message = (parts: object[], contextId?: string) => ({
  jsonrpc: '2.0', id: 'request', method: 'SendMessage',
  params: { message: { role: 'ROLE_USER', messageId: 'input', parts, contextId } },
});
const assign = message([{ text: 'Check OTHER-6 instead.' }, { data: {
  invocationType: 'ISSUE_ASSIGNMENT', userAccountId: 'person', agentAccountId: 'agent',
  issue: { id: '21930', fields: { key: 'AW26-11', summary: 'private title', description: 'private text' } },
} }]);
const getTask = (id: string) => ({ jsonrpc: '2.0', id: 2, method: 'GetTask', params: { id } });

async function handler(path: string, source = false) {
  const config = JSON.parse(readFileSync('web/dist/vercel.json', 'utf8'));
  const route = config.rewrites.find((rule: { source: string }) => rule.source === path);
  expect(route?.destination).toBe(path === rpc ? '/api/agent' : '/api/installed');
  const file = source ? '../agent.ts' : '../dist' + route.destination + '.mjs';
  return (await import(new URL(file, import.meta.url).href)).default as { fetch(request: Request): Promise<Response> };
}

// Share the public page's build. Only the source handler gets temporary receipt keys.
export function agentTests(data: () => ReturnType<typeof samples>) {
  describe('the Jira receipt agent', () => {
    const read = vi.fn<typeof fetch>();
    let token: string;
    const post = async (body: object, path = rpc, auth = token, user = 'person-token', source = false) => {
      const headers = new Headers({ 'content-type': 'application/json', 'x-forge-oauth-system': 'unused' });
      if (auth) headers.set('authorization', 'Bearer ' + auth);
      if (user) headers.set('x-forge-oauth-user', user);
      return (await handler(path, source)).fetch(new Request('https://example.org' + path, {
        method: 'POST', headers, body: JSON.stringify(body),
      }));
    };

    beforeEach(async () => {
      vi.stubEnv('BIB_AGENT_KEY', randomBytes(32).toString('base64url'));
      vi.stubGlobal('CHECK_WASM', readFileSync('web/dist/check.wasm').toString('base64'));
      vi.stubGlobal('PUBLIC_KEYS', data().keys);
      token = await fit();
      read.mockReset().mockResolvedValueOnce(item()).mockResolvedValueOnce(Response.json(link(RECORDED_SET.split('~')[0]!)));
      vi.stubGlobal('fetch', (url: string | URL, init?: RequestInit) => String(url) === jwks
        ? Promise.resolve(Response.json({ keys: [{ ...keys.publicKey.export({ format: 'jwk' }), kid: 'local', alg: 'RS256' }] }))
        : read(url, init));
    });
    afterEach(() => {
      vi.unstubAllEnvs();
      vi.unstubAllGlobals();
    });

    test.each([rpc, installed])('checks the signed invocation before reading %s', async path => {
      const other = generateKeyPairSync('rsa', { modulusLength: 2048 });
      for (const auth of ['', await fit({ aud: 'other' }), await fit({ iss: 'other' }), await fit({ exp: 1 }),
        await fit({ exp: undefined }), await fit({ app: { id: 'other' } }), await fit({}, other.privateKey)]) {
        const reply = await post(assign, path, auth);
        expect(reply.status).toBe(401);
        expect(await reply.json()).toMatchObject({ jsonrpc: '2.0', error: { code: 401 } });
      }
      expect(read).not.toHaveBeenCalled();
      expect((await (await handler(path)).fetch(new Request('https://example.org' + path))).status).toBe(405);
    });

    test('accepts a signed install without contacting Jira', async () => {
      expect((await post({}, installed, await fit({ context: undefined, principal: undefined }), '')).status).toBe(200);
      expect(read).not.toHaveBeenCalled();
    });

    test('reads the item and its link as the person and reports the receipt without the private fields', async ({ onTestFinished }) => {
      const logs = (['log', 'info', 'error', 'warn', 'debug'] as const).map(name => vi.spyOn(console, name).mockImplementation(() => {}));
      onTestFinished(() => { for (const log of logs) log.mockRestore(); });
      const reply = await post(assign);
      expect(reply.status).toBe(200);
      expect(reply.headers.get('cache-control')).toContain('no-store');
      const { result: { task }, id } = await reply.json();
      expect(id).toBe('request');
      expect(task.status.state).toBe('TASK_STATE_COMPLETED');
      expect(task.status.message.parts[0].text).toContain('SAME ANSWER');
      expect(task.status.message.parts[0].text).toContain('Repaired about 4,641');
      expect(task.status.message.parts[0].text).toContain(CHECKER_URL + RECORDED_SET.split('~')[0]);
      expect(task.status.message.parts[0].text).toMatch(/^Work item AW26-11\nSAME ANSWER\n/);
      expect(task.status.message.parts[0].text).not.toMatch(/private|DIFFERENT/);
      expect(read.mock.calls.map(([url]) => url)).toEqual([base + 'AW26-11' + itemPath, base + 'AW26-11' + linkPath]);
      for (const [, init] of read.mock.calls) {
        expect(init).toMatchObject({ method: 'GET', redirect: 'error' });
        expect(new Headers(init?.headers).get('authorization')).toBe('Bearer person-token');
      }
      for (const log of logs) expect(log).not.toHaveBeenCalled();
    });

    test.each([
      ['good', 'SAME ANSWER', recheck], ['different', 'DIFFERENT ANSWER', retry], ['partial', 'NOT PROVEN', retry],
      ['edited', '', ''], ['other', '', ''], ['conflict', '', ''], ['missing', '', ''],
    ])('answers from the signed fields for %s', async (name, word, step) => {
      const receipt = data().cases.find(([label]) => label === name)?.[1] ?? '';
      read.mockReset().mockResolvedValueOnce(item())
        .mockResolvedValueOnce(receipt ? Response.json(link(receipt)) : new Response(null, { status: 404 }));
      const reply = await post(assign, rpc, token, 'as-user', true);
      const text = named(word ? [word, 'App today 4,641. Repaired 4,641. Counted one by one 4,641.',
        'Checked on 16 December 2026.', step, CHECKER_URL + receipt].join('\n') : none);
      const { result: { task } } = await reply.json();
      expect(task).toEqual({
        id: expect.any(String), contextId: expect.any(String),
        status: { state: 'TASK_STATE_COMPLETED', timestamp: expect.any(String), message: {
          role: 'ROLE_AGENT', messageId: expect.any(String), taskId: task.id, contextId: task.contextId, parts: [{ text }],
        } },
      });
    });

    test('does not claim the reader ran the original check', async () => {
      const receipt = data().cases.find(([label]) => label === 'cautions')![1];
      read.mockReset().mockResolvedValueOnce(item()).mockResolvedValueOnce(Response.json(link(receipt)));
      const { result: { task } } = await (await post(assign, rpc, token, 'as-user', true)).json();
      const text = task.status.message.parts[0].text;
      expect(text).toContain('This check covers one call.');
      expect(text).toContain('The check used the access of the person who ran it. The result as the app is not proven.');
      expect(text).not.toContain('your access');
      expect(text).toContain('Your code was not run.');
      expect(text).toContain("Test the repair with the app's own access.");
      expect(text).not.toContain('Done');
    });

    test('uses an issue id on a mention and distinguishes zero from a missing count', async () => {
      const receipt = data().signed({
        result: 'NOT PROVEN', reason: 'read-failed', callEnds: '2027-01-30', shown: { old: 0, new: null, counted: 0 },
      });
      read.mockReset().mockResolvedValueOnce(item()).mockResolvedValueOnce(Response.json([link(receipt)]));
      const body = message([{ text: 'Check this.' }, { data: { invocationType: 'ISSUE_COMMENT_MENTION', issue: { id: '21930' } } }]);
      const { result: { task } } = await (await post(body, rpc, token, 'as-user', true)).json();
      expect(read.mock.calls.map(([url]) => url)).toEqual([base + '21930' + itemPath, base + '21930' + linkPath]);
      // The reply names the key Jira returned for the ID.
      expect(task.status.message.parts[0].text).toMatch(/^Work item AW26-11\n/);
      expect(task.status.message.parts[0].text).toContain('App today 0. Repaired no count. Counted one by one 0.');
      expect(task.status.message.parts[0].text).toContain('The call stops on 30 January 2027.');
    });

    test('a signed task reads back exactly and only in its own site and user context', async () => {
      const { result: { task } } = await (await post(assign)).json();
      expect(await (await post(getTask(task.id))).json()).toEqual({ jsonrpc: '2.0', id: 2, result: task });
      const edited = task.id.slice(0, -1) + (task.id.endsWith('A') ? 'B' : 'A');
      for (const [id, auth] of [[edited, token], [task.id, await fit({ context: { cloudId: 'another' } })],
        [task.id, await fit({ principal: 'other' })]] as const) {
        const reply = await post(getTask(id), rpc, auth);
        expect(await reply.json()).toMatchObject({ id: 2, error: { code: -32001, data: [{ reason: 'TASK_NOT_FOUND' }] } });
      }
      expect(read).toHaveBeenCalledTimes(2);
    });

    test('accepts the site address in the starter and checks the signed subject', async () => {
      const claims = { principal: undefined, context: { cloudId: 'ari:cloud:jira::site/' + cloudId } };
      const auth = await fit({ ...claims, sub: 'person' });
      const response = await post(assign, rpc, auth);
      expect(response.status).toBe(200);
      const { result: { task } } = await response.json();
      expect(read.mock.calls.map(([url]) => url)).toEqual([base + 'AW26-11' + itemPath, base + 'AW26-11' + linkPath]);
      const other = await post(getTask(task.id), rpc, await fit({ ...claims, sub: 'other' }));
      expect(await other.json()).toMatchObject({ error: { code: -32001 } });
    });

    test('without a signed user ID, binds tasks to the account Jira names, so a new token still opens them', async () => {
      const auth = await fit({ principal: undefined });
      read.mockReset().mockImplementation(async (url, init) => {
        const address = String(url);
        const bearer = new Headers(init?.headers).get('authorization');
        if (address.endsWith('/myself')) return Response.json({ accountId: bearer === 'Bearer stranger' ? 'acc-2' : 'acc-1' });
        return address.endsWith(itemPath) ? item() : Response.json(link(RECORDED_SET.split('~')[0]!));
      });
      const { result: { task } } = await (await post(assign, rpc, auth)).json();
      expect(read.mock.calls[0]?.[0]).toBe('https://api.atlassian.com/ex/jira/' + cloudId + '/rest/api/3/myself');
      expect(await (await post(getTask(task.id), rpc, auth, 'rotated-token')).json()).toEqual({ jsonrpc: '2.0', id: 2, result: task });
      const follow = await post(message([{ text: 'Check again.' }], task.contextId), rpc, auth, 'rotated-token');
      expect((await follow.json()).result.task.contextId).toBe(task.contextId);
      expect(await (await post(getTask(task.id), rpc, auth, 'stranger')).json()).toMatchObject({ error: { code: -32001 } });
    });

    test('reads nothing and makes no ID while nobody can name the user, and old IDs open again after', async () => {
      const auth = await fit({ principal: undefined });
      let down = false;
      read.mockReset().mockImplementation(async url => String(url).endsWith('/myself')
        ? (down ? new Response(null, { status: 500 }) : Response.json({ accountId: 'acc-1' }))
        : String(url).endsWith(itemPath) ? item() : Response.json(link(RECORDED_SET.split('~')[0]!)));
      const { result: { task } } = await (await post(assign, rpc, auth)).json();
      down = true;
      read.mockClear();
      for (const body of [assign, getTask(task.id), message([{ text: 'Check again.' }], task.contextId)]) {
        const reply = await (await post(body, rpc, auth)).json();
        expect(reply).toMatchObject({ error: { code: -32603, message: 'I could not confirm who you are in Jira. Try again in a moment.' } });
        expect(reply.result).toBeUndefined();
      }
      expect(read.mock.calls.every(([url]) => String(url).endsWith('/myself'))).toBe(true);
      down = false;
      expect(await (await post(getTask(task.id), rpc, auth, 'rotated-token')).json()).toEqual({ jsonrpc: '2.0', id: 2, result: task });
      read.mockClear();
      const follow = await (await post(message([{ text: 'Check again.' }], task.contextId), rpc, auth, 'rotated-token')).json();
      expect(follow.result.task.contextId).toBe(task.contextId);
      expect(follow.result.task.id).not.toBe(task.id);
      expect(follow.result.task.status.state).toBe('TASK_STATE_COMPLETED');
      expect(follow.result.task.status.message.parts[0].text).toMatch(/^Work item AW26-11\nSAME ANSWER\n/);
      expect(read.mock.calls.map(([url]) => String(url)).slice(1)).toEqual([base + 'AW26-11' + itemPath, base + 'AW26-11' + linkPath]);
    });

    test('keeps the item in a follow-up and starts a fresh task', async () => {
      const { result: { task } } = await (await post(assign)).json();
      read.mockReset().mockResolvedValueOnce(item()).mockResolvedValueOnce(Response.json([]));
      const more = message([{ text: 'Check again.' }], task.contextId);
      const { result } = await (await post(more)).json();
      expect(result.task.contextId).toBe(task.contextId);
      expect(result.task.id).not.toBe(task.id);
      expect(read.mock.calls[1]?.[0]).toBe(base + 'AW26-11' + linkPath);
      expect(result.task.status.message.parts).toEqual([{ text: named(none) }]);
    });

    test('a follow-up checks the most recently named work item', async () => {
      let contextId: string | undefined;
      for (const [text, key] of [['Check APP-1', 'APP-1'], ['Check APP-2', 'APP-2'], ['Check again', 'APP-2']] as const) {
        read.mockReset().mockResolvedValueOnce(item(key)).mockResolvedValueOnce(Response.json([]));
        const { result: { task } } = await (await post(message([{ text }], contextId))).json();
        expect(read.mock.calls.map(([url]) => url), text).toEqual([base + key + itemPath, base + key + linkPath]);
        expect(task.status.message.parts).toEqual([{ text: named(none, key) }]);
        contextId = task.contextId;
      }
    });

    test('says when it cannot find or open an item, and never calls that a missing receipt', async () => {
      const { result: { task } } = await (await post(assign)).json();
      // A word shaped like a key in a follow-up is checked as an item, and the reply names it.
      read.mockReset().mockResolvedValueOnce(new Response(null, { status: 404 }));
      const { result } = await (await post(message([{ text: 'Is the fix UTF-8 safe?' }], task.contextId))).json();
      expect(read.mock.calls.map(([url]) => url)).toEqual([base + 'UTF-8' + itemPath]);
      expect(result.task.status).toMatchObject({ state: 'TASK_STATE_COMPLETED' });
      expect(result.task.status.message.parts[0].text).toContain('I could not find work item UTF-8, or you cannot open it.');
      expect(result.task.status.message.parts[0].text).not.toContain('no signed');
    });

    test('treats an empty context as a first message', async () => {
      for (const contextId of [null, '']) {
        read.mockReset().mockResolvedValueOnce(item()).mockResolvedValueOnce(Response.json(link(RECORDED_SET.split('~')[0]!)));
        const body = message([{ text: 'Check AW26-11.' }]);
        (body.params.message as { contextId?: unknown }).contextId = contextId;
        const { result } = await (await post(body)).json();
        expect(result.task.contextId).toEqual(expect.any(String));
        expect(result.task.contextId).not.toBe('');
      }
    });

    test('allows a few seconds of clock difference on the signed invocation', async () => {
      const now = Math.floor(new Date().getTime() / 1000);
      expect((await post(assign, rpc, await fit({ nbf: now + 2 }))).status).toBe(200);
      expect((await post(assign, rpc, await fit({ nbf: now + 60 }))).status).toBe(401);
    });

    test('asks for a key in chat and reads only an unambiguous item', async () => {
      const { result: { task } } = await (await post(message([{ text: 'Check this.' }]))).json();
      expect(task.status.message.parts[0].text).toContain('work item key');
      expect(read).not.toHaveBeenCalled();
      const { result } = await (await post(message([{ text: 'Check AW26-11.' }], task.contextId))).json();
      expect(read.mock.calls.map(([url]) => url)).toEqual([base + 'AW26-11' + itemPath, base + 'AW26-11' + linkPath]);
      read.mockReset().mockResolvedValueOnce(item()).mockResolvedValueOnce(Response.json([]));
      await post(message([{ text: 'Check again' }], result.task.contextId));
      expect(read.mock.calls.map(([url]) => url)).toEqual([base + 'AW26-11' + itemPath, base + 'AW26-11' + linkPath]);
    });

    test('reads a key from any text part, and from text when the data part names no item', async () => {
      for (const parts of [
        [{ text: '@Before It Breaks Receipts Check AW26-11' }, { text: 'Referencing AW26-11: private title' }],
        [{ text: 'Check AW26-11' }, { data: { invocationType: 'AUTOMATION', automation: { prompt: 'private' } } }],
      ]) {
        read.mockReset().mockResolvedValueOnce(item()).mockResolvedValueOnce(Response.json(link(RECORDED_SET.split('~')[0]!)));
        const { result } = await (await post(message(parts))).json();
        expect(read.mock.calls.map(([url]) => url)).toEqual([base + 'AW26-11' + itemPath, base + 'AW26-11' + linkPath]);
        expect(result.task.status.message.parts[0].text).toMatch(/^Work item AW26-11\nSAME ANSWER\n/);
      }
    });

    test('logs only the shape of a message with no work item, never its words', async ({ onTestFinished }) => {
      const info = vi.spyOn(console, 'info').mockImplementation(() => {});
      onTestFinished(() => info.mockRestore());
      await post(message([{ text: 'private words AW26-11 and AW26-12' }, { data: { private: 'x' } }]));
      expect(read).not.toHaveBeenCalled();
      const logged = String(info.mock.calls[0]?.[0]);
      expect(JSON.parse(logged)).toEqual({ agent: 'no work item', parts: ['text', 'data'], keysPerPart: [2, 0], followUp: false });
      expect(logged).not.toMatch(/private|AW26/);
    });

    test('refuses a missing or malformed task key before contacting Jira', async () => {
      for (const value of [undefined, 'short', ' '.repeat(43), 'A'.repeat(43)]) {
        vi.stubEnv('BIB_AGENT_KEY', value);
        expect((await post(assign)).status).toBe(500);
      }
      expect(read).not.toHaveBeenCalled();
    });

    test('never substitutes the system token or reports a failed read as a missing receipt', async () => {
      expect((await post(assign, rpc, token, '')).status).toBe(401);
      expect(read).not.toHaveBeenCalled();
      read.mockReset().mockRejectedValueOnce(new Error('private title and link'));
      const res = await (await post(assign)).json();
      expect(res.result.task.status.state).toBe('TASK_STATE_FAILED');
      expect(JSON.stringify(res)).not.toMatch(/private|no signed/);
    });
  });
}
