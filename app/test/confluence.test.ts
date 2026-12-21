import { expect, it } from 'vitest';
import { parse } from 'yaml';
import { patchFile } from '../src/deliver/patch.ts';
import { proposeWork } from '../src/deliver/work-item.ts';
import { runSample } from '../src/mcp/run-check.ts';
import { applyPatch } from '../src/proof/patch.ts';
import { matchPull } from '../src/proof/pull-request.ts';
import { makeCalls } from '../src/resolvers/calls.ts';
import { desk } from './deliver-help.ts';
import { ANNA, bench, rust } from './help/app.ts';

const files = [{ path: 'src/page.js', text: `import api, { route } from '@forge/api';
export async function readTitle() {
  const r = await api.asUser().requestConfluence(route\`/wiki/rest/api/content/2097160\`);
  const data = await r.json();
  return data.title;
}
` }];
const why = /NOT PROVEN.*Jira only.*Confluence/;
const person = () => ANNA;

it('offers the Confluence repair and its exact patch without running the code', async () => {
  const { env, tools, input } = await desk(files);
  const calls = makeCalls({ tools: () => tools, sample: () => files });
  const pick = { scanId: input.scanId, callId: input.callId, level: 'cheap' as const };
  const repair = await calls.getRepair(person, pick);
  if (repair.kind !== 'patched') throw new Error(repair.message);
  const patch = patchFile(files, repair, { kind: 'snapshot', name: 'page' });
  expect(patch.diff).toMatch(/^NOT PROVEN.*recorded.*Confluence/i);
  expect(patch.diff).toBe(repair.diff);
  expect(patch.diff.split('\n')[0]).toMatch(/Add read:page:confluence.*manifest.*admins must approve the upgrade/i);
  expect(patch.addsPermission).toBe(false);
  expect(applyPatch(files, patch.diff)).toEqual(repair.files);
  expect(tools.jira.log).toEqual([]);
  const { preview } = await proposeWork(env, input);
  expect(preview).toContain('Replace a Confluence call');
  expect(preview).toContain('NOT PROVEN');
  expect(preview).toContain('recorded Confluence answers');
  expect(preview).not.toMatch(/Run a check on this Jira|Jira response header/);
});

const page = 'read:page:confluence';
const space = 'read:space:confluence';
const byTitle = 'content?spaceKey=TK&title=Example';
function project(path: string, manifest: string) {
  const field = path === byTitle ? 'size' : 'id';
  return [
    { ...files[0]!, text: files[0]!.text.replace('content/2097160', path).replace('data.title', 'data.' + field) },
    { path: 'manifest.yml', text: manifest },
  ];
}

it.each([
  { path: 'content/2097160', manifest: 'permissions:\n  scopes: [storage:app]\n', added: [page] },
  { path: 'space/TK', manifest: 'permissions:\n  scopes:\n    - storage:app\n', added: [space] },
  { path: byTitle, manifest: 'permissions:\n  scopes: [storage:app]\n', added: [space, page] },
  { path: byTitle, manifest: 'permissions:\n  scopes:\n    - storage:app\n', added: [space, page] },
  { path: byTitle, manifest: 'app:\r\n  id: example\r\n', added: [space, page] },
  { path: byTitle, manifest: 'permissions:\n  scopes:\n  - storage:app\n  - "read:space:confluence"\n  external: {}\n', added: [page] },
  { path: byTitle, manifest: 'permissions:\n  scopes: [read:page:confluence]\n', added: [space] },
  { path: byTitle, manifest: "permissions:\n  scopes:\n    - 'read:space:confluence'\n", added: [page] },
])('adds only missing scopes for $path to $manifest', async ({ path, manifest, added }) => {
  const source = project(path, manifest);
  const { env, input } = await desk(source);
  const patch = repairPatch(source);
  expect(patch.addsPermission).toBe(true);
  const changed = applyPatch(source, patch.diff)[1]!.text;
  const expected = [...(parse(manifest).permissions?.scopes ?? []), ...added];
  expect(parse(changed).permissions.scopes.sort()).toEqual(expected.sort());
  if (manifest.includes('\r')) expect(changed).not.toMatch(/(?<!\r)\n/);
  const notice = patch.diff.split('\n')[0]!;
  for (const scope of added) expect(notice).toContain(scope);
  expect(notice).toMatch(/app asks for new permissions.*admins must approve the upgrade/i);
  expect(patch.note).toMatch(/admins must approve the upgrade/i);
  expect(patch.diff).not.toContain('count call');
  expect((await proposeWork(env, input)).preview).toContain(notice);
});

it.each([
  'permissions:\n  "scopes": [storage:app]\n',
  "'permissions':\n  scopes: [storage:app]\n",
  '{permissions: {scopes: [storage:app]}}\n',
  'permissions: {scopes: [storage:app]}\n',
  'permissions:\n  {scopes: [storage:app]}\n',
  'permissions:\n  scopes : [storage:app]\n',
  'permissions:\n  scopes: &saved [storage:app]\n',
  'defaults: &defaults\n  scopes: [storage:app]\npermissions:\n  <<: *defaults\n',
  'permissions:\n  scopes: [storage:app]\n  scopes: []\n',
  'permissions:\n  scopes: [storage:app]\n    - read:space:confluence\n',
  'permissions:\n  scopes: [storage:app,\u00a0read:space:confluence]\n',
  'permissions:\n  scopes: []\npermissions:\n  scopes: []\n',
  'permissions:\n  scopes: [storage:app]\n---\napp: {}\n',
])('refuses an ambiguous manifest %s', manifest => {
  const source = project(byTitle, manifest);
  const callId = rust.scan(source).calls[0]!.id;
  expect(rust.repair(source, callId, 'cheap').kind).toBe('refused');
  expect(rust.offer(source, callId)).toEqual([]);
});

it('does not guess which of two manifests to change', () => {
  const source = [...project(byTitle, 'permissions:\n  scopes: []\n'), { path: 'other/manifest.yaml', text: 'app: {}\n' }];
  const callId = rust.scan(source).calls[0]!.id;
  expect(rust.repair(source, callId, 'cheap').kind).toBe('refused');
});

function repairPatch(source: typeof files) {
  const repair = rust.repair(source, rust.scan(source).calls[0]!.id, 'cheap');
  if (repair.kind !== 'patched') throw new Error(repair.message);
  return patchFile(source, repair, { kind: 'snapshot', name: 'page' });
}

it('leaves granted Confluence scopes alone', () => {
  const source = project(byTitle, 'permissions:\n  scopes: [read:page:confluence, read:space:confluence]\n');
  const patch = repairPatch(source);
  expect(patch.addsPermission).toBe(false);
  expect(patch.diff).not.toMatch(/approve|manifest.yml/);
  expect(applyPatch(source, patch.diff)[1]).toEqual(source[1]);
});

it('blocks every Confluence proof before asking for input, making calls or saving a check', async () => {
  const tools = bench(rust);
  const calls = makeCalls({ tools: () => tools, sample: () => files });
  const { scanId, report } = await calls.startScan(person, { source: { kind: 'files', files } });
  const callId = (report.calls[0] ?? report.reportOnly[0])!.id;
  for (const extra of [{}, { scope: 'call' }, { play410: true }]) {
    const input = { scanId, callId, args: [], level: 'cheap', app: 'Page', ...extra };
    await expect(calls.bestInput(person, input)).rejects.toThrow(why);
    await expect(calls.startProof(person, input)).rejects.toThrow(why);
  }
  expect(tools.jira.log).toEqual([]);
  expect(tools.lines.map(line => line.step)).toEqual(['scan']);
});

it('marks a Confluence pull request as uncheckable before the input picker', () => {
  const report = rust.scan(files);
  const callId = (report.calls[0] ?? report.reportOnly[0])!.id;
  const base = { commit: 'b'.repeat(40), label: 'base', found: 1, files, skipped: [] };
  const head = { ...base, commit: 'a'.repeat(40), files: [{ ...files[0]!, text: files[0]!.text.replace('/rest/api/content/', '/api/v2/pages/') }] };
  const pull = matchPull(rust, report, { url: 'https://github.com/org/project/pull/1', base, head });
  expect(pull.versions[callId]).toMatchObject({ refused: expect.stringMatching(/Jira only.*Confluence/) });
});

it('refuses a Confluence sample from the agent before choosing a board', async () => {
  const { tools, env } = await desk(files);
  tools.sample = () => files;
  expect(await runSample(env, '1')).toMatchObject({ result: 'NOT PROVEN', say: expect.stringMatching(/Jira only.*Confluence/) });
  expect(tools.jira.log).toEqual([]);
});
