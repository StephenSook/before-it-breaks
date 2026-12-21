import { readFileSync } from 'node:fs';
import { beforeAll, expect, it } from 'vitest';
import { loadEngine, type Engine } from '@bib/engine';
import { applyPatch } from '../../../app/src/proof/patch.ts';
import { box } from './helpers.ts';

interface Recording {
  method: string;
  path: string;
  status: number;
  body: string;
}

const { answers: first }: { answers: Recording[] } = JSON.parse(readFileSync(new URL('../../../eval/confluence/answers-one-atlas-2026-12-21.json', import.meta.url), 'utf8'));
const { answers: second }: { answers: Recording[] } = JSON.parse(readFileSync(new URL('../../../eval/confluence/answers-one-atlas-2026-12-21-set2.json', import.meta.url), 'utf8'));
const answers = [...first, ...second];
const recorded = (path: string): Recording => {
  const row = answers.find(r => r.method === 'GET' && r.path === path);
  if (!row) throw Error(path);
  return row;
};
const v1 = '/wiki/rest/api/';
const v2 = '/wiki/api/v2/';
const content = answers.filter(r => /^\/wiki\/rest\/api\/content\/\d+($|\?)/.test(r.path));
const spaces = answers.filter(r => r.status === 200 && r.path.startsWith(v1 + 'space/'));
const lists = answers.filter(r => r.status === 200 && r.path.startsWith(v1 + 'content?') && r.path.includes('&title='));
let engine: Engine;
beforeAll(async () => { engine = await loadEngine(); });

function maker(path: string, use: string, options = '') {
  return [{ path: 'read.js', text: `import api, { route } from '@forge/api';
export async function read(id, spaceKey, title) {
  const response = await api.asUser().requestConfluence(route\`${path}\`${options});
  ${use}
}` }];
}

function repaired(files: ReturnType<typeof maker>) {
  const report = engine.scan(files);
  expect(report.reportOnly).toEqual([]);
  expect(report.calls).toHaveLength(1);
  const id = report.calls[0]!.id;
  const patch = engine.repair(files, id, 'cheap');
  if (patch.kind !== 'patched') throw Error(patch.message);
  expect(patch.diff).toMatch(/^NOT PROVEN.*recorded Confluence.*test site.*not yours/);
  if (report.calls[0]!.call.entryId.endsWith('content/{id}')) expect(patch.diff).toMatch(/Page and blog post IDs only/);
  expect(patch.diff.split('\n')[0]).toMatch(/Missing or invalid v2 fields return 502.*JSON names the field/);
  expect(engine.offer(files, id)).toEqual(['cheap']);
  expect(applyPatch(files, patch.diff)).toEqual(patch.files);
  const after = engine.scan(patch.files);
  expect([after.calls, after.reportOnly, after.unreadable]).toEqual([[], [], []]);
  return patch.files;
}

// Select the repair using the maker's scalar read. Only then expose the
// generated response to the test, without changing what the scanner saw.
function inspectResponse(path: string, read: string, options = '') {
  const use = 'const data = await response.json(); return ' + read + ';';
  const file = repaired(maker(path, use, options))[0]!;
  expect(file.text.split(use)).toHaveLength(2);
  return [{ ...file, text: file.text.replace(use, 'return [response.ok, response.status, await response.json()];') }];
}

// Supply only the exact responses for this run, inside the real box. Nothing can leave through the Jira door.
// The entry imports the same Forge object as the maker. The request tag and the maker's source stay intact.
const replay = `import api from '@forge/api';
import { read } from './read.js';
export async function run(tape, args) {
  const sent = [];
  api.asUser = () => ({ requestConfluence: async (route, options) => {
    const path = route.value;
    if (sent.length && sent[0].options !== (options ?? null)) throw Error('Request options were rebuilt');
    sent.push({ path, options: options ?? null });
    const row = tape.find(r => r.path === path && r.method === (options?.method || 'GET'));
    if (!row) throw Error('No recording for ' + path);
    return { status: row.status, ok: row.status === 200, json: async () => JSON.parse(row.body) };
  }});
  return [await read(...args), sent];
}`;

async function play(files: ReturnType<typeof maker>, rows: Recording[], args: unknown[], options: object | null = null) {
  const result = await box({ 'src/index.js': replay, 'src/read.js': files[0]!.text }, { args: [rows, args] });
  expect(result.run.state, JSON.stringify(result.logs)).toBe('ok');
  expect(result.run.refusals).toEqual([]);
  expect(result.sent).toEqual([]);
  const [value, sent] = result.value as [unknown, unknown[]];
  expect(sent).toEqual(rows.map(({ path }) => ({ path, options })));
  return value;
}

function pair(old: Recording) {
  const url = new URL(old.path, 'https://example.invalid');
  const expand = url.searchParams.get('expand') ?? '';
  const id = url.pathname.split('/').pop()!;
  const format = expand.includes('body.storage') ? 'storage' : expand.includes('body.view') ? 'view' : '';
  const suffix = id + (format ? '?body-format=' + format : '');
  const page = recorded(v2 + 'pages/' + suffix);
  const rows = page.status === 404 ? [page, recorded(v2 + 'blogposts/' + suffix)] : [page];
  return { id, expand, format, rows };
}

function listPair(old: Recording) {
  const url = new URL(old.path, 'https://example.invalid');
  const key = url.searchParams.get('spaceKey')!;
  // HR has a recorded page pair but no v2 space lookup. Supply just the ID from the archived page.
  const spacePath = v2 + 'spaces?keys=' + key;
  const space = key === 'HR'
    ? { method: 'GET', path: spacePath, status: 200, body: JSON.stringify({
      results: [{ id: JSON.parse(recorded(v2 + 'pages/1671211').body).spaceId }],
    }) }
    : recorded(spacePath);
  const title = url.searchParams.get('title')!;
  const pages = recorded(v2 + 'pages?space-id=' + JSON.parse(space.body).results[0].id + '&title=' + encodeURIComponent(title));
  return { args: [null, key, title], rows: [space, pages] };
}

const base = ['id', 'title', 'status', 'type'];
const version = ['version.number', 'version.message', 'version.minorEdit', 'version.when', 'version.by.accountId'];
const spaceFields = ['id', 'key', 'name', 'type', 'status'];
const reads = (fields: string[], object: string) => '[' + fields.map(field => object + '.' + field).join(', ') + ']';

function select(value: unknown, fields: string[]) {
  return fields.map(field => {
    const selected = field.split('.').reduce<unknown>((item, key) => (item as Record<string, unknown>)[key], value);
    expect(selected, field).toBeDefined();
    return selected;
  });
}

const supported = content.filter(r => r.status === 200 && !r.path.endsWith('expand=space'));
it.each(supported)('maps every supported content field at $path', async old => {
  const { rows, expand, format } = pair(old);
  const fields = [...base];
  if (!expand || expand.includes('version')) fields.push(...version);
  if (!expand) fields.push('space.id');
  if (format) fields.push('body.' + format + '.representation');
  if (format === 'storage') fields.push('body.storage.value');
  const files = maker(old.path, 'const data = await response.json(); return ' + reads(fields, 'data') + ';');
  expect(await play(repaired(files), rows, [])).toEqual(select(JSON.parse(old.body), fields));
});

it.each(spaces)('maps every space field at $path', async old => {
  const files = maker(old.path, 'const data = await response.json(); return ' + reads(spaceFields, 'data') + ';');
  const next = recorded(v2 + 'spaces?keys=' + old.path.split('/').pop());
  expect(await play(repaired(files), [next], [])).toEqual(select(JSON.parse(old.body), spaceFields));
});

it.each(lists)('maps each matching page and the result count at $path', async old => {
  const fields = old.path.includes('expand=version') ? [...base, ...version] : base;
  const files = maker(old.path, 'const data = await response.json(); return [data.size, data.results.map(item => ' + reads(fields, 'item') + ')];');
  const before = JSON.parse(old.body);
  expect(await play(repaired(files), listPair(old).rows, [])).toEqual([before.size, before.results.map((v: unknown) => select(v, fields))]);
});

const byId = v1 + 'content/${id}';
const byKey = v1 + 'space/${spaceKey}';
const byTitle = v1 + 'content?spaceKey=${spaceKey}&title=${title}';
const headers = { Accept: 'application/json', 'X-Reader': 'page lookup' };
const options = { method: 'GET', headers };
const storage = content.filter(r => r.path.endsWith('expand=body.storage,version'));

it.each(storage)('replays a body and version read at $path', async old => {
  const files = maker(byId + '?expand=body.storage,version', `if (!response.ok) return response.status;
  const data = await response.json();
  return [data.type, data.title, data.body?.storage?.value, data.version?.number];`, ', ' + JSON.stringify({ headers }));
  const { id, rows } = pair(old);
  expect(await play(repaired(files), rows, [id], options)).toEqual(await play(files, [old], [id], { headers }));
});

it.each(spaces)('replays a numeric space lookup at $path', async old => {
  const files = maker(byKey, "return (await response.json())['id'];");
  const key = old.path.split('/').pop()!;
  expect(await play(repaired(files), [recorded(v2 + 'spaces?keys=' + key)], [null, key])).toEqual(await play(files, [old], [null, key]));
});

it.each(lists)('replays a first result read at $path', async old => {
  const withVersion = old.path.endsWith('expand=version');
  const files = maker(byTitle + (withVersion ? '&expand=version' : ''), 'const data = await response.json(); return [data.results.length, data.results?.[0]?.id' + (withVersion ? ', data.results[0].version.number' : '') + '];');
  const { rows, args } = listPair(old);
  expect(await play(repaired(files), rows, args)).toEqual(await play(files, [old], args));
});

const missing = second.filter(r => r.path.startsWith(v1) && r.status === 404);
it.each(missing)('keeps the recorded failure at $path', async old => {
  const key = 'NOSUCHKEY42';
  const rows = old.path.startsWith(v1 + 'content/') ? pair(old).rows : [recorded(v2 + 'spaces?keys=' + key)];
  const field = old.path.includes('content?') ? 'size' : 'id';
  const files = maker(old.path, `const d = await response.json(); return [response.ok, response.status, d.${field} ?? null];`);
  expect(await play(repaired(files), rows, [])).toEqual([false, old.status, null]);
});

const extraContent = second.filter(r => r.path.startsWith(v1 + 'content/'));
it.each(extraContent)('replays a page read at $path', async old => {
  const { id, rows } = pair(old);
  const field = old.path.endsWith('body.storage') ? 'body.storage.value' : old.path.endsWith('version') ? 'version.number' : 'space.id';
  const files = maker(byId + old.path.slice((v1 + 'content/' + id).length),
    'if (!response.ok) return response.status; const d = await response.json(); return [d.title, d.status, d.' + field + '];');
  expect(await play(repaired(files), rows, [id])).toEqual(await play(files, [old], [id]));
});

const invalid = (field: string) => [false, 502, { statusCode: 502, field }];

it.each([
  ['space.id', 'spaceId', {}],
  ['space.id', 'spaceId', { spaceId: 'abc' }],
  ['space.id', 'spaceId', { spaceId: '9007199254740993' }],
  ['id', 'id', { id: 7 }],
  ['title', 'title', { title: false }],
  ['status', 'status', {}],
  ['version.by.accountId', 'version.authorId', { version: {} }],
  ['version.when', 'version.createdAt', { version: { createdAt: 5 } }],
  ['version.number', 'version.number', { version: { number: '3' } }],
  ['version.message', 'version.message', { version: null }],
  ['version.minorEdit', 'version.minorEdit', { version: { minorEdit: 'false' } }],
  ['body.storage.value', 'body.storage.value', { body: {} }],
  ['body.storage.representation', 'body.storage.representation', { body: { storage: { representation: 1 } } }],
  ['body.view.representation', 'body.view.representation', {}],
] as const)('names a missing or invalid v2 field for %s from %s', async (field, source, input) => {
  const format = field.split('.')[1];
  const bodyRead = field.startsWith('body.');
  const files = inspectResponse(byId + (bodyRead ? '?expand=body.' + format : ''), 'data.' + field);
  const page = recorded(v2 + 'pages/1671211');
  const path = page.path + (bodyRead ? '?body-format=' + format : '');
  const body = JSON.stringify(field === 'status' ? input : { status: 'current', ...input });
  expect(await play(files, [{ ...page, path, body }], ['1671211'])).toStrictEqual(invalid(source));
});

it('checks the space lookup and each projected list field before success', async () => {
  const { rows: [space, pages], args } = listPair(lists[0]!);
  const read = inspectResponse(byKey, 'data.id');
  const list = inspectResponse(byTitle + '&expand=version', 'data.results.map(row => row.version.by.accountId)');
  const broken = { ...space!, body: '{"results":[{"id":null}]}' };
  expect(await play(read, [broken], args)).toStrictEqual(invalid('id'));
  expect(await play(list, [broken], args)).toStrictEqual(invalid('id'));
  expect(await play(read, [{ ...space!, body: '{}' }], args)).toStrictEqual(invalid('results'));
  expect(await play(list, [space!, { ...pages!, body: '{"results":null}' }], args)).toStrictEqual(invalid('results'));
  const page = { ...pages!, body: '{"results":[{"status":"current","version":{}}]}' };
  expect(await play(list, [space!, page], args)).toStrictEqual(invalid('version.authorId'));
});

it('checks both body replies and allows omitted fields the maker never reads', async () => {
  const { rows, id } = pair(storage[0]!);
  const view = recorded(v2 + 'pages/' + id + '?body-format=view');
  const files = inspectResponse(byId + '?expand=body.storage,body.view', '[data.body.storage.value, data.body.view.representation]');
  const other = JSON.parse(view.body);
  delete other.body.view;
  expect(await play(files, [...rows, { ...view, body: JSON.stringify(other) }], [id])).toStrictEqual(invalid('body.view.representation'));
  delete other.version;
  expect(await play(files, [...rows, { ...view, body: JSON.stringify(other) }], [id])).toStrictEqual(invalid('version.number'));
  const page = { ...recorded(v2 + 'pages/1671211'), body: '{"status":"current","title":""}' };
  expect(await play(inspectResponse(byId, 'data.title'), [page], ['1671211'])).toStrictEqual([true, 200, { title: '' }]);
});

it.each(['trashed', 'draft', 'deleted', 'historical', 'any', 'unknown', null])('hides unconfirmed page and blog status %s', async status => {
  const files = repaired(maker(byId, 'if (!response.ok) return response.status; const data = await response.json(); return data.title;'));
  const page = recorded(v2 + 'pages/1671211');
  const body = JSON.stringify({ status, title: 'Hidden' });
  expect(await play(files, [{ ...page, body }], ['1671211'])).toBe(404);
  const blog = recorded(v2 + 'blogposts/1671211');
  expect(await play(files, [{ ...page, status: 404 }, { ...blog, status: 200, body }], ['1671211'])).toBe(404);
});

it.each(missing.filter(r => !r.path.startsWith(v1 + 'content/')))('replays a missing space at $path', async old => {
  const key = 'NOSUCHKEY42';
  const list = old.path.includes('content?');
  const files = maker(list ? byTitle : byKey, `const d = await response.json(); return [response.ok, response.status, d.${list ? 'size' : 'key'} ?? null];`);
  const args = [null, key, 'Anything'];
  const rows = [recorded(v2 + 'spaces?keys=' + key)];
  expect(await play(repaired(files), rows, args)).toEqual(await play(files, [old], args));
});

it('lets the maker read JSON and use a fallback on a hidden page or a double 404', async () => {
  const files = repaired(maker(byId, "const d = await response.json(); return d.title || 'Untitled';"));
  const hidden = recorded(v2 + 'pages/2097166');
  expect(await play(files, [hidden], ['2097166'])).toBe('Untitled');
  const blog = recorded(v2 + 'blogposts/2097166');
  expect(await play(files, [{ ...hidden, status: 404, body: '{}' }, blog], ['2097166'])).toBe('Untitled');
});

it('passes through the final page, blog and second body request errors', async () => {
  const files = repaired(maker(byId + '?expand=body.storage,body.view',
    'const d = await response.json(); return [response.ok, response.status, d.title];'));
  const { id, rows } = pair(storage[0]!);
  const page = rows[0]!;
  const failure = { ...page, status: 403, body: '{"title":"No access"}' };
  expect(await play(files, [failure], [id])).toEqual([false, 403, 'No access']);
  const blog = { ...failure, path: page.path.replace('pages/', 'blogposts/'), status: 404, body: '{"title":"Missing blog"}' };
  expect(await play(files, [{ ...page, status: 404 }, blog], [id])).toEqual([false, 404, 'Missing blog']);
  const view = { ...failure, path: page.path.replace('storage', 'view'), status: 429, body: '{"title":"Retry later"}' };
  expect(await play(files, [page, view], [id])).toEqual([false, 429, 'Retry later']);
});

it('passes through failed space and title queries with their JSON bodies', async () => {
  const { rows, args } = listPair(lists[0]!);
  const space = { ...rows[0]!, status: 403, body: '{"key":"blocked","size":-1}' };
  const pages = { ...rows[1]!, status: 503, body: '{"size":-2}' };
  const read = repaired(maker(byKey, 'const d = await response.json(); return [response.ok, response.status, d.key];'));
  const list = repaired(maker(byTitle, 'const d = await response.json(); return [response.ok, response.status, d.size];'));
  expect(await play(read, [space], args)).toEqual([false, 403, 'blocked']);
  expect(await play(list, [space], args)).toEqual([false, 403, -1]);
  expect(await play(list, [rows[0]!, pages], args)).toEqual([false, 503, -2]);
});

it('keeps a double 404 and only retries a missing page', async () => {
  const files = repaired(maker(byId, 'if (!response.ok) return response.status; const data = await response.json(); return data.title;'));
  const failure = (kind: string, status: number) => ({ method: 'GET', path: v2 + kind + '/1', status, body: '{}' });
  expect(await play(files, [failure('pages', 404), failure('blogposts', 404)], ['1'])).toBe(404);
  expect(await play(files, [failure('pages', 403)], ['1'])).toBe(403);
});

it.each(['~john.doe', '~123456:00000000-0000-0000-0000-000000000000', '~user@example.invalid'])(
  'encodes personal space key %s once in literal and interpolated requests', async key => {
    const space = {
      method: 'GET', path: v2 + 'spaces?keys=' + encodeURIComponent(key), status: 200,
      body: JSON.stringify({ results: [{ id: '42', key }] }),
    };
    const pages = { method: 'GET', path: v2 + 'pages?space-id=42&title=My%20Page', status: 200, body: '{"results":[]}' };
    for (const path of [byKey, v1 + 'space/' + key]) {
      const files = repaired(maker(path, 'const d = await response.json(); return d.key;'));
      expect(await play(files, [space], [null, key])).toBe(key);
    }
    for (const path of [byTitle, v1 + 'content?spaceKey=' + key + '&title=My%20Page']) {
      const files = repaired(maker(path, 'const d = await response.json(); return d.size;'));
      expect(await play(files, [space, pages], [null, key, 'My Page'])).toBe(0);
    }
  });

it('uses the checked content ID for both the page and blog request', async () => {
  const files = maker(byId, 'if (!response.ok) return response.status; const d = await response.json(); return [d.id, reads];');
  files[0]!.text = files[0]!.text.replace('const response =', `let reads = 0;
  id = { toString() { return ++reads === 1 ? '1671211' : '1671213'; } };
  const response =`);
  const page = recorded(v2 + 'pages/1671211');
  const blog = { ...page, path: v2 + 'blogposts/1671211' };
  expect(await play(repaired(files), [{ ...page, status: 404 }, blog], [])).toEqual(['1671211', 1]);
});

it('converts a boxed space key like the original route', async () => {
  const files = maker(byKey, 'if (!response.ok) return response.status; const d = await response.json(); return d.key;');
  files[0]!.text = files[0]!.text.replace('const response =', "spaceKey = new String('tk'); const response =");
  const original = await play(files, [recorded(v1 + 'space/tk')], []);
  expect(await play(repaired(files), [recorded(v2 + 'spaces?keys=tk')], [])).toBe(original);
});

it('converts a numeric title and a key once, in route order before options', async () => {
  const files = maker(v1 + 'content?title=${title}&spaceKey=${spaceKey}',
    'if (!response.ok) return response.status; const d = await response.json(); return [d.size, seen];',
    ', { headers: (seen.push("options"), {}) }');
  files[0]!.text = files[0]!.text.replace('const response =', `const seen = [];
  spaceKey = { toString() { seen.push('key'); return 'tk'; } };
  const response =`);
  const space = recorded(v2 + 'spaces?keys=tk');
  const id = JSON.parse(space.body).results[0].id;
  const pages = { ...space, path: v2 + 'pages?space-id=' + id + '&title=42', body: '{"results":[]}' };
  const args = [null, null, 42];
  const original = await play(files, [{ ...pages, path: v1 + 'content?title=42&spaceKey=tk', body: '{"size":0,"results":[]}' }], args, { headers: {} });
  expect(await play(repaired(files), [space, pages], args, { method: 'GET', headers: {} })).toEqual(original);
});

it('rejects key separators before sending a request', async () => {
  const files = repaired(maker(byKey, 'if (!response.ok) return response.status; const d = await response.json(); return d.key;'));
  for (const key of ['~a..b', '~a/b', '~a&keys=b', '~a?b', '~a#b']) {
    expect(await play(files, [], [null, key])).toBe(400);
  }
});

it('does not turn an empty space into a successful lookup', async () => {
  const files = repaired(maker(byKey, 'if (!response.ok) return response.status; const data = await response.json(); return data.key;'));
  expect(await play(files, [{ method: 'GET', path: v2 + 'spaces?keys=X', status: 200, body: '{"results":[]}' }], [null, 'X'])).toBe(404);
});

it('requests both formats only at the same version', async () => {
  const old = storage[0]!;
  const { id, rows } = pair(old);
  const view = recorded(v2 + 'pages/' + id + '?body-format=view');
  const files = repaired(maker(byId + '?expand=body.view,version,body.storage',
    'if (!response.ok) return false; const data = await response.json(); return [data.body.storage.value, data.body.view.representation, data.version.number];', ', ' + JSON.stringify(options)));
  const data = JSON.parse(old.body);
  expect(await play(files, [...rows, view], [id], options)).toEqual([data.body.storage.value, 'view', data.version.number]);
  const other = JSON.parse(view.body);
  expect(await play(files, [...rows, { ...view, body: JSON.stringify({ ...other, status: 'trashed' }) }], [id], options)).toBe(false);
  other.version.number++;
  expect(await play(files, [...rows, { ...view, body: JSON.stringify(other) }], [id], options)).toBe(false);
});

it('refuses a headers getter instead of reading it for each request', () => {
  const files = maker(byTitle, 'const d = await response.json(); return d.size;',
    ", { get headers() { return {}; }, method: 'GET' }");
  const report = engine.scan(files);
  expect(report.calls).toEqual([]);
  const site = report.reportOnly[0]!;
  expect(site.reason?.message).toMatch(/plain.*headers/);
  expect(engine.repair(files, site.id, 'cheap').kind).toBe('refused');
  expect(engine.offer(files, site.id)).toEqual([]);
});

it('projects only the observed field and preserves options', async () => {
  const old = content.find(r => r.path.endsWith('expand=version'))!;
  const { id, rows } = pair(old);
  const files = maker(byId + '?expand=version', 'const data = await response.json(); return data.version.number;', ', ' + JSON.stringify(options));
  const patched = repaired(files);
  expect(await play(patched, rows, [id], options)).toEqual(JSON.parse(old.body).version.number);
  const text = patched[0]!.text;
  expect(text).not.toMatch(/\b(title|authorId|createdAt|minorEdit|message)\s*:/);
  expect(text).not.toContain('/wiki/rest/api/');
});

it('keeps replacement IDs and names in both recordings, including page mentions', () => {
  let accounts = 0, mentions = 0, labels = 0;
  for (const answer of answers) {
    JSON.parse(answer.body, (key, value: unknown) => {
      if (typeof value !== 'string') return value;
      if (['accountId', 'authorId', 'ownerId', 'lastOwnerId', 'spaceOwnerId'].includes(key)) {
        expect(/^account-\d+$/.test(value), key).toBe(true);
        accounts++;
      }
      if (key === 'displayName' || key === 'publicName') expect(/^Person \d+$/.test(value), key).toBe(true);
      if (key === 'email') expect(value.length).toBe(0);
      for (const [, id] of value.matchAll(/(?:ri:|data-)account-id="([^"]+)"/g)) {
        expect(/^account-\d+$/.test(id!)).toBe(true);
        mentions++;
      }
      for (const [, name] of value.matchAll(/<a [^>]*user-mention[^>]*>([^<]+)</g)) {
        expect(/^Person \d+$/.test(name!)).toBe(true);
        labels++;
      }
      return value;
    });
  }
  expect([accounts, mentions, labels]).toEqual([205, 15, 6]);
});

it('checks coverage, including each excluded space expansion and both unfiltered lists', async () => {
  expect([answers.length, answers.filter(r => r.status === 200).length, answers.filter(r => r.status === 404).length]).toEqual([168, 125, 43]);
  expect([supported.length, spaces.length, lists.length, storage.length]).toEqual([51, 4, 6, 9]);
  expect([second.length, extraContent.length, missing.length]).toEqual([43, 12, 8]);
  const v1Rows = second.filter(r => r.path.startsWith(v1));
  const checked = [...supported, ...spaces, ...lists, ...missing];
  const replayed = [...storage, ...spaces, ...lists, ...extraContent, ...missing.filter(r => !extraContent.includes(r))];
  expect([checked.length, replayed.length, v1Rows.length]).toEqual([69, 33, 19]);
  for (const old of v1Rows) {
    expect(checked.includes(old) && replayed.includes(old), old.path).toBe(true);
  }
  // Repeated v2 IDs agree. The extra status-filtered HR query agrees with the default query.
  for (const row of second.filter(r => r.path.startsWith(v2 + 'pages/'))) {
    expect(JSON.parse(row.body)).toEqual(JSON.parse(recorded(row.path).body));
  }
  const filtered = second.find(r => r.path.endsWith('&status=current,archived'))!;
  const normal = recorded(filtered.path.split('&status=')[0]!);
  expect(JSON.parse(filtered.body).results).toEqual(JSON.parse(normal.body).results);
  const expanded = content.filter(r => r.path.endsWith('expand=space'));
  expect(expanded).toHaveLength(9);
  for (const old of expanded) {
    const fields = [...base, 'space.id'];
    const files = maker(old.path.split('?')[0]!, 'const data = await response.json(); return ' + reads(fields, 'data') + ';');
    expect(await play(repaired(files), pair(old).rows, [])).toEqual(select(JSON.parse(old.body), fields));
    const scan = engine.scan(maker(old.path, 'const data = await response.json(); return data.space.key;'));
    expect(scan.reportOnly[0]?.reason?.message).toMatch(/expand/);
  }
  const unfiltered = answers.filter(r => r.path.startsWith(v1 + 'content?') && !r.path.includes('&title='));
  expect(unfiltered).toHaveLength(2);
  for (const old of unfiltered) {
    const report = engine.scan(maker(old.path, 'const data = await response.json(); return data.size;'));
    expect(report.reportOnly[0]?.reason?.message).toMatch(/limit|start/);
  }
});

it('preserves parameter order and evaluates inputs once for a typed title lookup', async () => {
  const old = lists[0]!;
  const { rows, args } = listPair(old);
  const files = maker(v1 + 'content?title=${input.title}&type=page&spaceKey=${input.key}&start=0',
    'const data = await response.json(); return [data.results[0].title, seen];', ", { method: 'GET', headers: input.headers }");
  files[0]!.text = files[0]!.text.replace('const response =', `const seen = [];
  const input = {
    get title() { seen.push('title'); return title; },
    get key() { seen.push('key'); return spaceKey; },
    get headers() { seen.push('headers'); return ${JSON.stringify(headers)}; }
  };
  const response =`);
  const patched = repaired(files);
  expect(await play(patched, rows, args, options)).toEqual([JSON.parse(old.body).results[0].title, ['title', 'key', 'headers']]);
});

it('handles the same name in a different scope and an app request', () => {
  const files = maker(byId, 'const data = await response.json(); return data.title;');
  files[0]!.text = files[0]!.text.replace('asUser()', 'asApp()') + '\nfunction other(data) { return data.history; }';
  const patch = repaired(files);
  expect(patch[0]!.text).toContain('api.asApp()');
});

it('leaves content search out of the retirement report', () => {
  const files = maker(v1 + 'content/search?cql=x', 'const data = await response.json(); return data.title;');
  const report = engine.scan(files);
  expect(report.calls).toEqual([]);
  expect(report.reportOnly).toEqual([]);
  expect(report.unreadable).toEqual([]);
  expect(report.otherAtlassianCalls).toBe(1);
});

const refusals = [
  [byId, 'return response', 'response'],
  [byId, 'return data["version.number"]', 'answer'],
  [byId, 'return eval("data.history")', 'answer'],
  [byId, 'return [data.title, eval("data.history")]', 'answer'],
  [byId, 'return data.body?.view?.value', 'view'],
  [byId + '?expand=version&expand=body.storage', 'return data.title', 'expand'],
  [byId + '?expand=version', 'return data.space.id', 'space'],
  [byId + '?status=draft', 'return data.title', 'status'],
  [byKey + '?expand=description', 'return data.id', 'expand'],
  [byTitle + '&expand=body.storage', 'return data.size', 'expand'],
  [byTitle, 'return data.results.map(x => [x.id, x])', 'results'],
  [byTitle, 'return data.results[id].title', 'results'],
  [byTitle, 'return data.results.map(x => x.title) && data.results', 'results'],
  ...['_links.webui', '_expandable', 'ancestors', 'history', 'space.name', 'children', 'metadata', 'version.by.displayName', 'body.storage.value'].map(k => [byId, 'return data.' + k, k.split('.')[0]!]),
  [byId, 'return data', 'answer'],
  [byId, 'return consume(data)', 'answer'],
  [byId, 'return { ...data }', 'answer'],
  [byId, 'return data[id]', 'answer'],
  [byId, 'return data.version', 'version'],
  [byId, 'return consume(data.version.by)', 'version'],
  [byId, 'return response.text()', 'response'],
  [byId, 'return response.headers', 'response'],
  [byId + '?expand=body.view', 'return data.body.view.value', 'view'],
  [byId + '?expand=body.storage', 'return data.version.number', 'version'],
  [byId + '?expand=ancestors', 'return data.title', 'expand'],
  [byId + '?expand=${title}', 'return data.title', 'expand'],
  [byId + '?expand=space', 'return data.title', 'expand'],
  [byKey, 'return data._links', '_links'],
  [byTitle + '&start=5', 'return data.size', 'start'],
  [byTitle + '&type=blogpost', 'return data.size', 'type'],
  [byTitle, 'return data.results[0]', 'results'],
  [byTitle, 'return data.results.map(x => x)', 'results'],
  [byTitle, 'return data.results.map(x => x._links)', '_links'],
  [byTitle, 'return data.results[0].version.number', 'version'],
  [byTitle, 'return data.results[0].title + data.results[0].history', 'history'],
  [byTitle, 'return data.results.map((x, i, all) => all)', 'results'],
  [v1 + 'content?spaceKey=MC&type=page&limit=5', 'return data.size', 'limit'],
];

it.each(refusals)('keeps the report for %s reading %s', (path, use, why) => {
  const files = maker(path!, 'const data = await response.json(); ' + use + ';');
  const report = engine.scan(files);
  expect(report.calls).toEqual([]);
  expect(report.reportOnly).toHaveLength(1);
  const site = report.reportOnly[0]!;
  expect(site.reason?.message.toLowerCase()).toContain(why!.toLowerCase());
  expect(engine.repair(files, site.id)).toMatchObject({ kind: 'refused', message: site.reason?.message });
  expect(engine.offer(files, site.id)).toEqual([]);
});
