import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import type { SourceFile } from '@bib/contracts';
import { bot, githubApp, reply, sampleProject } from './github.ts';

const hash = (text: string) => createHash('sha1').update(text).digest('hex');
const blob = (text: string) => hash('blob ' + Buffer.byteLength(text) + '\0' + text);
export const base = hash('original');
export const moved = hash('human edit');
export const site = 'https://tickets.atlassian.net';
const sampleFile = (name: string) => readFileSync(new URL('../../../sample/' + name, import.meta.url), 'utf8');
export const samplePackage = { path: 'package.json', text: sampleFile('package.json') };
type Entry = { path: string; sha: string; type: string; mode: string };
type Commit = { sha: string; message: string; tree: { sha: string }; parents: { sha: string }[] };

export function gitData(files: SourceFile[], project = sampleProject, marker?: string) {
  const app = githubApp(project);
  const { repo } = app;
  const branches = new Map([['main', base]]);
  const blobs = new Map<string, string>();
  const original = new Map<string, Entry>();
  function add(path: string, text: string) {
    blobs.set(blob(text), text);
    original.set(path, { path, sha: blob(text), mode: path.endsWith('backlog.js') ? '100755' : '100644', type: 'blob' });
  }
  for (const file of files) add(file.path, file.text);
  if (marker !== undefined) add('.before-it-breaks', marker);
  if (project === sampleProject) {
    add('README.md', sampleFile('README.md'));
    add(samplePackage.path, samplePackage.text);
  } else add('README.md', 'Leave this alone.');
  const treeId = hash('base tree');
  const trees = new Map([[treeId, original]]);
  const commits = new Map<string, Commit>([[base, { sha: base, message: '', tree: { sha: treeId }, parents: [] }]]);
  function pull(number: number, ref: string, sha: string) {
    return {
      number, state: 'open', created_at: new Date(Date.now()).toISOString(), closed_at: null as string | null,
      merged: false, merged_at: null as string | null, user: { login: bot, type: 'Bot' },
      head: { ref, sha, repo }, base: { ref: 'main', sha: base, repo }, title: '', body: '',
      html_url: 'https://github.com/' + project + '/pull/' + number,
    };
  }
  const pulls: ReturnType<typeof pull>[] = [];
  const comments: { number: number; body: string; login?: string }[] = [];
  const writes: string[] = [];
  const mode = { move: false, edit: false, remove: false, lose: '', offline: false, fork: false };
  const refOf = (name: string, sha: string) => ({ ref: 'refs/heads/' + name, object: { type: 'commit', sha } });
  app.respond = (method, address, data) => {
    const url = new URL(address || '/', 'https://api.github.com');
    const path = decodeURIComponent(url.pathname);
    const id = path.split('/').at(-1)!;
    if (mode.offline) throw new Error('No reply');
    if (method === 'GET') {
      if (path === '/') return reply(200, { ...repo, private: false });
      if (path.startsWith('/git/ref/heads/')) {
        const name = path.slice('/git/ref/heads/'.length);
        const sha = branches.get(name);
        return sha ? reply(200, refOf(name, sha)) : reply(404, {});
      }
      if (path.startsWith('/git/matching-refs/heads/bib')) {
        return reply(200, [...branches].filter(([name]) => name.startsWith('bib/')).map(([name, sha]) => refOf(name, sha)));
      }
      if (path.startsWith('/git/commits/') && commits.has(id)) return reply(200, commits.get(id));
      if (path.startsWith('/git/trees/') && trees.has(id) && url.searchParams.get('recursive') === '1') {
        return reply(200, { sha: id, tree: [...trees.get(id)!.values()], truncated: false });
      }
      if (path.startsWith('/issues/') && id === 'comments') {
        const number = Number(path.split('/')[2]);
        const per = Number(url.searchParams.get('per_page') ?? '30');
        const at = (Number(url.searchParams.get('page') ?? '1') - 1) * per;
        const found = comments.filter(c => c.number === number).slice(at, at + per);
        return reply(200, found.map(({ body, login = bot }) => ({ body, user: { login } })));
      }
      if (path === '/pulls') {
        const head = url.searchParams.get('head')?.split(':')[1];
        const state = url.searchParams.get('state') ?? 'open';
        if (comments.length && state === 'open' && mode.lose === 'recount') return reply(503, {});
        if (state === 'closed' && mode.lose === 'reservations') return reply(403, {});
        const per = Number(url.searchParams.get('per_page') ?? '30');
        const at = (Number(url.searchParams.get('page') ?? '1') - 1) * per;
        const found = pulls.filter(row => (!head || row.head.ref === head) && (state === 'all' || row.state === state));
        return reply(200, found.slice(at, at + per));
      }
      if (path.startsWith('/pulls/')) {
        const row = pulls.find(p => p.number === Number(id));
        if (row) return reply(200, row);
      }
      return reply(404, {});
    }
    writes.push(method + ' ' + path);
    const input = data as Record<string, string>;
    if (method === 'PATCH' && path.startsWith('/pulls/') && input.state === 'closed') {
      const row = pulls.find(p => p.number === Number(id));
      if (!row || mode.lose === 'close') return reply(403, {});
      if (row.state === 'open') row.closed_at = new Date(Date.now()).toISOString();
      row.state = 'closed';
      return reply(200, row);
    }
    if (method !== 'POST') return reply(405, {});
    if (path.startsWith('/issues/') && id === 'comments') {
      const number = Number(path.split('/')[2]);
      if (!pulls.some(p => p.number === number) || !input.body || mode.lose === 'comment') return reply(403, {});
      comments.push({ number, body: input.body });
      return reply(201, { id: comments.length, body: input.body });
    }
    if (path === '/git/blobs' && input.encoding === 'base64') {
      const text = Buffer.from(input.content!, 'base64').toString();
      blobs.set(blob(text), text);
      return reply(201, { sha: blob(text) });
    }
    if (path === '/git/trees') {
      const { base_tree, tree } = data as { base_tree: string; tree: Entry[] };
      const parent = trees.get(base_tree);
      if (!parent || tree.some(e => !blobs.has(e.sha) || e.type !== 'blob')) return reply(422, {});
      const copy = new Map(parent);
      for (const entry of tree) copy.set(entry.path, entry);
      const sha = hash(JSON.stringify([...copy]));
      trees.set(sha, copy);
      return reply(201, { sha, tree });
    }
    if (path === '/git/commits') {
      const { message, tree, parents } = data as { message: string; tree: string; parents: string[] };
      if (!trees.has(tree) || parents.length !== 1 || !commits.has(parents[0]!)) return reply(422, {});
      const committer = { date: new Date(Date.now()).toISOString() };
      const sha = hash(JSON.stringify([data, committer]));
      const commit = { sha, message, tree: { sha: tree }, parents: parents.map(sha => ({ sha })), committer };
      commits.set(sha, commit);
      if (mode.move) branches.set('main', moved);
      if (mode.remove) app.removed = true;
      return reply(201, commit);
    }
    if (path === '/git/refs') {
      const name = input.ref!.slice('refs/heads/'.length);
      if (!input.ref?.startsWith('refs/heads/bib/') || branches.has(name) || !commits.has(input.sha!)) return reply(422, {});
      branches.set(name, mode.edit ? moved : input.sha!);
      if (mode.fork) {
        const fork = pull(999, name, input.sha!);
        fork.head.repo = { ...repo, id: 1000, full_name: 'other/tools' };
        pulls.push(fork);
      }
      if (mode.lose === 'ref-offline') mode.offline = true;
      if (mode.lose === 'ref' || mode.offline) throw new Error('lost');
      return reply(201, refOf(name, input.sha!));
    }
    if (path === '/pulls') {
      const { head, base: target, title, body } = data as Record<string, string>;
      if (!head || !branches.has(head) || !target || !branches.has(target) ||
          pulls.some(p => p.state === 'open' && p.head.ref === head && p.head.repo.id === repo.id)) return reply(422, {});
      const row = { ...pull(pulls.length + 1, head, branches.get(head)!), title: title!, body: body! };
      pulls.push(row);
      if (mode.lose === 'offline') mode.offline = true;
      if (mode.lose === 'pull' || mode.offline) throw new Error('lost');
      return reply(201, row);
    }
    return reply(405, {});
  };
  return { app, branches, pulls, comments, blobs, original, trees, commits, writes, mode, add, pull };
}
