import { expect } from 'vitest';
import type { Person } from '../src/proof/check.ts';
import { ownerOf } from '../src/proof/check.ts';
import { ANNA, bench, rust, sample, saveApp } from './help/app.ts';
import { panelOf } from '../src/deliver/panel.ts';
import type { Delivery } from '../src/deliver/work-item.ts';
import type { AfterEnd } from '../src/store/kv.ts';

export const projectId = '10240';
export const key = 'WORK-41';
export const reply = (status: number, data: unknown) => ({ status, body: JSON.stringify(data), headers: {} });
export const mail = 'fixture-only@example.invalid';
export const token = 'pretend-token-for-log-check';

export async function openCheck(env: Delivery) {
  const view = await panelOf(env, {}, { key, page: null });
  if (view.is !== 'ours' || view.next.step !== 'check') throw new Error('Expected a new check on the panel');
  return view.next;
}

export async function desk(files = sample, after?: AfterEnd) {
  const tools = bench(rust, { items: 101 }, after);
  const scan = await saveApp(tools, ANNA, files);
  const owner = ownerOf(await tools.store.salt(), ANNA);
  const posts: string[] = [];
  const events: string[] = [];
  const fields: Record<string, unknown> = {};
  const env: Delivery = { tools, person: ANNA, kv: tools.kv, version: 'test' };
  const as = (person: Person) => ({ ...env, person });
  const mode = { lost: false, failed: false, changed: false, done: false, updated: '2026-12-14T12:00:00Z' };
  tools.jira.before = ({ method, path, body }) => {
    if (path.startsWith('/rest/api/3/project/')) return reply(200, { id: path.split('/').at(-1), name: 'Demo', key: 'DEMO' });
    if (path.includes('/createmeta/')) return reply(200, path.endsWith('/issuetypes')
      ? { issueTypes: [{ name: 'Task', id: '9', subtask: false }] }
      : { fields: ['summary', 'description', 'assignee', 'duedate'].map(fieldId => ({ fieldId })) });
    if (path === '/rest/agile/1.0/board/1') return reply(200, { location: { projectId: Number(projectId) } });
    if (method === 'PUT' && path === '/rest/api/3/issue/' + key + '/properties/before-it-breaks-receipt') {
      const updated = tools.jira.log.some(r => r.method === 'PUT' && r.path === path);
      return reply(updated ? 200 : 201, {});
    }
    if (method === 'POST') {
      posts.push(body!);
      events.push('post');
      if (path.endsWith('/transitions')) {
        mode.done = true;
        return reply(204, {});
      }
      expect(path).toBe('/rest/api/3/issue');
      Object.assign(fields, (JSON.parse(body!) as { fields: object }).fields);
      if (mode.lost) throw new Error(mail + token);
      return reply(201, { key });
    }
    if (path.includes('/issue/' + key)) {
      if (path.endsWith('/transitions')) return reply(200, { transitions: [{ id: '32', to: { id: '7', statusCategory: { key: 'done' } } }] });
      events.push('read');
      if (mode.failed) return reply(403, { message: mail + token });
      const status = { id: mode.done ? '7' : '1', statusCategory: { key: mode.done ? 'done' : 'new' } };
      const changes = mode.changed ? { summary: mail, assignee: null, description: { text: token } } : {};
      return reply(200, { key, fields: { ...fields, status, updated: mode.updated, ...changes }, properties: { checked: true } });
    }
  };
  return { env, tools, posts, events, fields, mode, as, owner, input: { ...scan, projectId } };
}
