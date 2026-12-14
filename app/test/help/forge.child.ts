// Run by app.test.ts in a plain Node process of its own, in the app's folder, the way Forge starts our code. The app is
// the built one. Around it stand pretend versions of the two things that Forge gives it: Jira and storage.
import { pathToFileURL } from 'node:url';
import type { PageCalls } from '@bib/contracts';
import { drive, type Invoke } from '../live/drive.ts';
import { authenticationError, pretendJira, type Pretend } from './jira.ts';

const [bundle = '', plan = '{}'] = process.argv.slice(2);
const { jira: options = {}, deny = false } = JSON.parse(plan) as { jira?: Pretend; deny?: boolean };

const jira = pretendJira({ boards: [{ id: 1, name: 'Board one', items: 4641 }, { id: 2, name: 'Board two', items: 7 }, { id: 3, name: 'Board three', items: 'none' }], ...options });
const values = new Map<string, unknown>();
const asked: string[] = [];

const answer = (status: number, body: unknown) => new Response(body === undefined ? null : JSON.stringify(body), { status });
function storage(path: string, { key, value, options }: { key: string; value?: unknown; options?: { keyPolicy?: string } }): Response {
  if (path === '/api/v1/get') return values.has(key) ? answer(200, { key, value: values.get(key) }) : answer(404, { code: 'KEY_NOT_FOUND', message: 'no' });
  if (path === '/api/v1/delete') values.delete(key);
  else if (options?.keyPolicy === 'FAIL_IF_EXISTS' && values.has(key)) return answer(409, { code: 'SOME_CODE', message: 'there already' });
  else values.set(key, value);
  return answer(204, undefined);
}

const meter = { incr() {}, incrBy() {}, decr() {}, decrBy() {}, measure: () => ({ stop() {} }), set() {} };
Object.assign(globalThis, {
  __forge_runtime__: {
    metrics: { counter: () => meter, timing: () => meter, gauge: () => meter },
    tracing: { traceId: '', spanId: '' },
    lambdaContext: { getRemainingTimeInMillis: () => 25_000 },
    appContext: { appId: 'a', appVersion: '1.0.0', environmentId: 'e', environmentType: 'DEVELOPMENT', invocationId: 'i', installationId: 'n', moduleKey: 'main-page', permissions: { scopes: ['read:jira-work'], external: {} } },
  },
  __forge_fetch__: async (to: { type: string; provider?: string }, path: string, init: { method: string; body?: string; redirect?: string }) => {
    if (to.type === 'kvs') return storage(path, JSON.parse(init.body ?? '{}') as { key: string });
    asked.push(`${to.provider} ${init.redirect}`);
    if (deny) return new Response('{}', { status: 401, headers: { 'forge-proxy-error': 'NEEDS_AUTHENTICATION_ERR' } });
    try {
      const { status, headers, body } = await jira.ask({ method: init.method, path, ...(init.body === undefined ? {} : { body: init.body }) });
      return new Response(body, { status, headers });
    } catch (error) {
      if ((error as Error).name === authenticationError().name) return new Response('{}', { status: 401, headers: { 'forge-proxy-error': 'NEEDS_AUTHENTICATION_ERR' } });
      throw error;
    }
  },
});

const printed: string[] = [];
console.log = (...all: unknown[]) => void printed.push(all.map(String).join(' '));

type Page = (payload: unknown, backend: unknown) => Promise<unknown>;
const loaded = (await import(pathToFileURL(bundle).href)) as { page?: Page; default?: { page: Page } };
const page = (loaded.page ?? loaded.default?.page) as Page;
const invoke = ((name: keyof PageCalls, payload: unknown) =>
  page({ call: { functionKey: name, payload }, context: { cloudId: 'c' } }, { principal: { accountId: 'anna' }, installContext: 'ari:cloud:jira::site/c' })) as Invoke;

let out: object;
try {
  out = await drive(invoke);
} catch (error) {
  const { name, message, stack } = error as Error;
  out = { name, message, stack };
}
process.stdout.write(JSON.stringify({ ...out, printed, asked: [...new Set(asked)], keys: [...values.keys()] }));
process.exit(0);
