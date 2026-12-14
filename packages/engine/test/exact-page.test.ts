import { expect, it } from 'vitest';
import { runInBox } from '@bib/sandbox';
import { mockDoor } from '../../../tests/mock-jira/index.ts';
import { untag } from '../../../tests/reference/index.mjs';
import { loadEngine } from '../src/index.ts';

it.each([
  { method: 'GET', start: 0, items: 4641 },
  { method: 'POST', start: 10, items: 5000 },
])('fills a $method page before starting a fresh count of IDs', async ({ method, start, items }) => {
  const engine = await loadEngine();
  const get = method === 'GET';
  const call = get
    ? 'route`/rest/agile/1.0/board/7/backlog?maxResults=25&fields=summary`'
    : 'route`/rest/api/3/search`, { method: "POST", body: JSON.stringify(input) }';
  const files = [{ path: 'read.js', text: `import api, { route } from '@forge/api';
export async function read(input) {
  const res = await api.asUser().requestJira(${call});
  return res.json();
}` }];
  const report = engine.scan(files);
  const id = report.calls[0]!.id;
  const patch = engine.repair(files, id, 'fallback');
  if (patch.kind !== 'patched') throw new Error(patch.message);
  const args = [{ startAt: start, maxResults: 25, fields: ['summary'], jql: 'project = DEMO' }];
  const door = mockDoor({ items });
  const run = await runInBox({
    files: engine.toJs(patch.files), entry: report.entries[id]!, args, door, seed: 1, now: 0, limits: { maxCalls: 4 },
  });
  const requests = door.log.map(({ body, query }) => body ? JSON.parse(body) : query);
  expect(requests[0]).toMatchObject(get ? { maxResults: '25', fields: 'summary' } : { maxResults: 25, fields: ['summary'] });
  if (get) {
    expect(requests[1]).toEqual({ maxResults: '5000', fields: 'id' });
    expect(requests).toHaveLength(2);
  } else {
    expect(requests[1].nextPageToken).toBe('t25');
    const count = { maxResults: 5000, fields: ['id'], jql: 'project = DEMO' };
    expect(requests.slice(2)).toEqual([count, { ...count, nextPageToken: 't5000' }]);
  }
  expect(run.state).toBe('ok');
  const page = untag(JSON.parse(run.tagged!)) as { issues: { fields: unknown }[] };
  expect(page).toMatchObject({ startAt: start, maxResults: 25, total: items });
  expect(page.issues).toHaveLength(25);
  expect(page.issues[0]?.fields).toEqual({ summary: 'Item ' + (start + 1) });
  expect(page.issues[24]?.fields).toEqual({ summary: 'Item ' + (start + 25) });
}, 30_000);
