import { generateKeyPairSync, verify } from 'node:crypto';
import { vi } from 'vitest';

const { publicKey, privateKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
const bearer = 'test-installation-only';
export const reply = (status: number, body: unknown, headers?: Record<string, string>) =>
  new Response(JSON.stringify(body), { status, ...(headers ? { headers } : {}) });

export const sampleProject = 'StephenSook/backlog-brief';
export const demoProject = 'example/tools';
export const bot = 'test-app[bot]';

export function githubApp(project = demoProject) {
  vi.stubEnv('GITHUB_APP', JSON.stringify({ id: 73, pem: privateKey.export({ type: 'pkcs1', format: 'pem' }) }));
  const repo = { id: 29, full_name: project, default_branch: 'main' };
  const read = { contents: 'read', pull_requests: 'read' };
  const write = { contents: 'write', pull_requests: 'write' };
  const root = '/repos/' + project;
  const events: string[] = [];
  const app = {
    events, repo, checked: 0, bad: 0, removed: false, wrongToken: false, broad: false,
    respond: (() => reply(404, {})) as (method: string, path: string, data: unknown) => Response,
    async fetch(address: string, init: RequestInit) {
      const url = new URL(address);
      const headers = new Headers(init.headers);
      const method = init.method ?? 'GET';
      const auth = headers.get('authorization');
      const data: unknown = init.body ? JSON.parse(String(init.body)) : undefined;
      const path = url.pathname + url.search;
      events.push(method + ' ' + path);
      function reject() {
        app.bad++;
        return reply(401, { message: bearer });
      }
      if (url.origin !== 'https://api.github.com' || init.redirect !== 'manual' || !init.signal ||
          !headers.get('X-GitHub-Api-Version') || !headers.has('user-agent')) return reject();
      const lookup = path === root + '/installation' && method === 'GET';
      if (lookup || (path === '/app/installations/17/access_tokens' && method === 'POST')) {
        const [head = '', body = '', signature = ''] = auth?.slice(7).split('.') ?? [];
        if (!auth?.startsWith('Bearer ') || !verify('RSA-SHA256', Buffer.from(head + '.' + body), publicKey,
          Buffer.from(signature, 'base64url'))) return reject();
        const claims = JSON.parse(Buffer.from(body, 'base64url').toString()) as { iss: number; iat: number; exp: number };
        const now = Math.floor(Date.now() / 1000);
        if (JSON.parse(Buffer.from(head, 'base64url').toString()).alg !== 'RS256' || Number(claims.iss) !== 73 ||
            Math.abs(now - claims.iat - 60) > 2 || !(claims.exp > now && claims.exp - claims.iat <= 540)) return reject();
        app.checked++;
        if (app.removed) return reply(404, {});
        if (lookup) return reply(200, { id: 17, app_id: 73, app_slug: 'test-app' });
        if (!data) return reject();
        const requested = data as { permissions: typeof read; repositories: string[] };
        const permissions = requested.permissions.contents === 'read' ? read : write;
        if (JSON.stringify(requested.repositories) !== JSON.stringify([project.split('/')[1]]) ||
            JSON.stringify(requested.permissions) !== JSON.stringify(permissions) || Object.keys(requested).length !== 2) return reject();
        return reply(201, {
          token: bearer + permissions.contents, repositories: app.wrongToken ? [{ ...repo, full_name: 'other/tools' }] : [repo],
          permissions: { ...permissions, metadata: 'read', ...(app.broad ? { actions: 'write' } : {}) },
        });
      }
      if ((path !== root && !path.startsWith(root + '/')) || auth !== 'Bearer ' + bearer + (method === 'GET' ? 'read' : 'write')) return reject();
      if (app.removed) return reply(401, { message: bearer });
      return app.respond(method, path.slice(root.length), data);
    },
  };
  return app;
}
