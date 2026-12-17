import { createPrivateKey, sign } from 'node:crypto';
import { fetch } from '@forge/api';
import { bytes } from '../input/http.ts';
import { Plain } from '../plain.ts';

const keyRefused = 'GitHub refused the app key.';
const notSetUp = 'Pull requests are not set up on this copy of the app.';
const unavailable = 'Could not confirm the change with GitHub. Check the branch before trying again.';
const gone = 'GitHub could not find the repository.';
const removed = 'Install the GitHub App on this repository first.';
const cap = 2_000_000;

function signed() {
  // A copy deployed without the variable has no key at all: GitHub never saw it, so it did not refuse it.
  const value = process.env.GITHUB_APP?.trim() ?? '';
  if (value === '') throw new Plain(notSetUp);
  try {
    const { id, pem } = JSON.parse(value) as { id: number; pem: string };
    if (!Number.isSafeInteger(id) || id < 1 || typeof pem !== 'string') throw new Error();
    const key = createPrivateKey(pem);
    if (key.asymmetricKeyType !== 'rsa') throw new Error();
    const iat = Math.floor(Date.now() / 1000) - 60;
    const encode = (value: object) => Buffer.from(JSON.stringify(value)).toString('base64url');
    const text = encode({ alg: 'RS256', typ: 'JWT' }) + '.' + encode({ iss: id, iat, exp: iat + 540 });
    return { id, jwt: text + '.' + sign('RSA-SHA256', Buffer.from(text), key).toString('base64url') };
  } catch {
    throw new Plain(keyRefused);
  }
}

export class GitFailure extends Plain {
  constructor(readonly status: number, message = unavailable, readonly limited = false) { super(message); }
}

function slow(wait: string | null, reset: string | null) {
  const when = wait ? (/^\d+$/.test(wait) ? Date.now() + Number(wait) * 1000 : Date.parse(wait))
    : reset ? Number(reset) * 1000 : NaN;
  const date = new Date(when);
  const time = Number.isFinite(date.getTime()) ? ' until ' + date.toISOString().slice(0, 19).replace('T', ' ') + ' UTC' : '';
  return 'GitHub says to slow down' + time + '.';
}

async function call<T>(method: 'GET' | 'POST' | 'PATCH', path: string, auth: string, data?: object, missing = gone, parent?: AbortSignal): Promise<T> {
  parent?.throwIfAborted();
  const controller = new AbortController();
  const { signal } = controller;
  const stop = () => controller.abort();
  parent?.addEventListener('abort', stop, { once: true });
  const timer = setTimeout(stop, 10_000);
  const deadline = new Promise<never>((_, reject) => {
    signal.addEventListener('abort', () => reject(new GitFailure(0)), { once: true });
  });
  const send = async () => {
    const response = await fetch('https://api.github.com' + path, {
      method, redirect: 'manual', signal,
      headers: {
        'User-Agent': 'before-it-breaks', 'X-GitHub-Api-Version': '2022-11-28',
        Authorization: 'Bearer ' + auth, Accept: 'application/vnd.github+json', 'Content-Type': 'application/json',
      },
      ...(data ? { body: JSON.stringify(data) } : {}),
    });
    const { status, headers } = response;
    const body = 'body' in response && response.body instanceof ReadableStream ? response.body : undefined;
    if (status !== (method === 'POST' ? 201 : 200) || !body || Number(headers.get('content-length')) > cap) {
      void body?.cancel().catch(() => {});
      const wait = headers.get('retry-after');
      if (status === 429 || (status === 403 && (wait || headers.get('x-ratelimit-remaining') === '0'))) {
        throw new GitFailure(status, slow(wait, headers.get('x-ratelimit-reset')), true);
      }
      if (status === 404) throw new GitFailure(status, missing);
      if (status === 401 && missing === gone) throw new GitFailure(status, 'Check that the GitHub App is still installed.');
      if (status === 401 || status === 403) throw new GitFailure(status, keyRefused);
      throw new GitFailure(status);
    }
    const chunks: Uint8Array[] = [];
    let used = 0;
    for await (const part of bytes(body, signal)) {
      used += part.byteLength;
      if (used > cap) throw new GitFailure(status);
      chunks.push(part);
    }
    return JSON.parse(Buffer.concat(chunks).toString()) as T;
  };
  try {
    return await Promise.race([send(), deadline]);
  } catch (error) {
    throw error instanceof GitFailure ? error : new GitFailure(0);
  } finally {
    clearTimeout(timer);
    parent?.removeEventListener('abort', stop);
    controller.abort();
  }
}

type Grant = { token: string; repositories: { id: number; full_name: string }[]; permissions: Record<string, string> };
type Installation = { id: number; app_id: number; app_slug: string; suspended_at?: string | null };

export async function connect(project: string, signal?: AbortSignal) {
  if (!/^[\w-]+\/[\w.-]+$/.test(project) || !/[\w-]/.test(project.split('/')[1]!)) throw new Plain(gone);
  const root = '/repos/' + project;
  const { id, jwt } = signed();
  const install = await call<Installation>('GET', root + '/installation', jwt, undefined, removed, signal);
  if (!Number.isSafeInteger(install?.id) || install.id < 1 || install.app_id !== id || install.suspended_at ||
      typeof install.app_slug !== 'string' || !/^[\w-]+$/.test(install.app_slug)) throw new Plain(removed);
  async function authorize(level: 'read' | 'write') {
    const permissions = { contents: level, pull_requests: level };
    const grant = await call<Grant>('POST', '/app/installations/' + install.id + '/access_tokens', level === 'read' ? jwt : signed().jwt,
      { repositories: [project.split('/')[1]], permissions }, removed, signal);
    const repo = grant?.repositories?.[0];
    const access = grant?.permissions;
    if (!repo || !Array.isArray(grant.repositories) || grant.repositories.length !== 1 ||
        typeof repo.full_name !== 'string' || repo.full_name.toLowerCase() !== project.toLowerCase() ||
        !Number.isSafeInteger(repo.id) || repo.id < 1 || typeof grant.token !== 'string' || !/^\S+$/.test(grant.token) ||
        access?.contents !== level || access.pull_requests !== level ||
        Object.keys(access).some(key => !Object.hasOwn(permissions, key) && (key !== 'metadata' || access.metadata !== 'read'))) {
      throw new Plain(keyRefused);
    }
    return { repoId: repo.id, token: grant.token };
  }

  const reader = await authorize('read');
  let writer: ReturnType<typeof authorize> | undefined;
  function address(path: string) {
    if (path && (!path.startsWith('/') || path.includes('..') || /[\\#\s]|%2e/i.test(path))) throw new Plain(gone);
    return root + path;
  }
  async function write<T>(method: 'POST' | 'PATCH', path: string, data: object) {
    const url = address(path);
    // Only the approved path writes. Concurrent blob writes share a single grant.
    const grant = await (writer ??= authorize('write'));
    if (grant.repoId !== reader.repoId) throw new Plain(keyRefused);
    return call<T>(method, url, grant.token, data, gone, signal);
  }
  return {
    project, repoId: reader.repoId, bot: install.app_slug + '[bot]',
    async get<T>(path: string): Promise<T> {
      const read = () => call<T>('GET', address(path), reader.token, undefined, gone, signal);
      try { return await read(); }
      catch (error) {
        if (!(error instanceof GitFailure && (!error.status || error.status >= 500))) throw error;
        return read();
      }
    },
    post: <T>(path: string, data: object) => write<T>('POST', path, data),
    patch: <T>(path: string, data: object) => write<T>('PATCH', path, data),
  };
}

export type GitHub = Awaited<ReturnType<typeof connect>>;
