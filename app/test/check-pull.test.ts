import { generateKeyPairSync } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { Check, SourceFile } from '@bib/contracts';
import { engine as web } from '../../web/tests/samples.ts';
import { getPatch, startScan } from '../src/deliver/page.ts';
import { proposeWork } from '../src/deliver/work-item.ts';
import { runStep, startProof } from '../src/proof/check.ts';
import { filesSha256 } from '../src/proof/hash.ts';
import { matchPull } from '../src/proof/pull-request.ts';
import { applyPatch } from '../src/proof/patch.ts';
import { receiptWriter } from '../src/receipt.ts';
import { makeCalls } from '../src/resolvers/calls.ts';
import { desk, projectId } from './deliver-help.ts';
import { ANNA, bench, carryOn, rust, sample, saveApp, shape } from './help/app.ts';
import { pretendJira } from './help/jira.ts';

vi.setConfig({ testTimeout: 60_000 });
beforeEach(() => { vi.stubEnv('GITHUB_APP', undefined); });
afterEach(() => { vi.unstubAllEnvs(); });

const source = { kind: 'pull-request', url: 'https://github.com/org/project/pull/21' };
const headSha = 'd'.repeat(40);
const baseSha = 'b'.repeat(40);
const pullRequest = { url: source.url, headSha };
const read = vi.hoisted(() => vi.fn<typeof fetch>());
vi.mock('@forge/api', async importOriginal => ({ ...await importOriginal<typeof import('@forge/api')>(), fetch: read }));

const example = (name: string) => applyPatch(sample, readFileSync(new URL('../../docs/examples/pull-requests/' + name + '.diff', import.meta.url), 'utf8'));
const backbone = sample.find(file => file.path === 'src/backlog.js')!;

async function scan(head: SourceFile[], base = sample, path = backbone.path) {
  const { env, tools } = await desk();
  const { privateKey, publicKey } = generateKeyPairSync('ed25519');
  tools.receipt = receiptWriter(rust, JSON.stringify({ name: 'local', pkcs8: privateKey.export({ type: 'pkcs8', format: 'der' }).toString('base64') }))!;
  const keys = { local: publicKey.export({ format: 'jwk' }).x! };
  const repair = vi.fn(() => { throw new Error('Never substitute an automatic repair'); });
  tools.engine = { ...rust, repair };
  const side = (sha: string) => ({ sha, repo: { private: false, full_name: 'org/project' } });
  read.mockResolvedValueOnce(Response.json({ number: 21, base: side(baseSha), head: side(headSha) }));
  const repo = vi.fn(async (_url: string, commit = '') => {
    const files = commit === baseSha ? base : head;
    return { commit, label: commit, found: files.length, files, skipped: [] };
  });
  env.repo = repo;
  const result = await startScan(env, { source });
  const { scanId, report } = result;
  const callId = report.calls.find(call => call.file === path)!.id;
  const input = { scanId, callId, level: 'cheap' as const, args: ['1'], app: 'Brief' };
  expect(result.pullRequest).toMatchObject(pullRequest);
  expect(repo.mock.calls.map(call => call[1])).toEqual([baseSha, headSha]);
  const calls = makeCalls({ tools: () => tools, sample: () => sample });
  const run = async () => {
    const started = await startProof(tools, ANNA, input);
    if ('refused' in started) throw new Error('Check refused');
    const done = await carryOn(tools, started.proofId);
    expect(repair).not.toHaveBeenCalled();
    expect(repo).toHaveBeenCalledTimes(2);
    return done;
  };
  return { env, tools, input, calls, run, keys, repair, version: result.pullRequest!.versions[callId] };
}

const large = { id: 1, name: 'Large', items: 4641 };

function factory(api: string, params: string, suffix = '', condition = '') {
  return [{ path: backbone.path, text: `import api, { route } from '@forge/api';
export const list = (${params}) => async () => {
  ${condition}
  const response = await api.asUser().requestJira(route\`/rest/${api}/1.0/board/\${id}/issue${suffix}\`);
  const page = await response.json();
  return page.issues.map(issue => issue.key);
};` }];
}

it.each([
  ['drops the paging offset', 'id, startAt', '?startAt=${startAt}', ''],
  ['branches on the label', 'kind, id', '', "if (kind !== 'board') return [];"],
])('stops a pull request that %s before a matching first page can earn SAME', async (_, params, query, guard) => {
  const { run, tools, calls, input, version } = await scan(factory('software', params, '', guard), factory('agile', params, query));
  await expect(run().then(done => done.verdict.result)).rejects.toThrow(/which function the app runs|NOT PROVEN/);
  expect(version).toHaveProperty('refused');
  await expect(calls.bestInput(() => ANNA, input)).rejects.toThrow(/NOT PROVEN/);
  expect(tools.jira.log).toHaveLength(0);
});

const directList = (api: string, guard = '') => factory(api, 'id', '', guard).map(file => ({
  ...file, text: file.text.replace('(id) => async () =>', 'async (id) =>'),
}));

it.each([
  ['just the picked id', factory('software', 'id')],
  ['a new label branch', factory('software', "id, kind = 'board'", '', "if (kind === 'archive') return api.asUser().requestJira(route`/rest/agile/1.0/board/${id}/issue`);")],
  ['a new paging argument', factory('software', 'id, startAt = 0', '?startAt=${startAt}')],
  ['a redeclaration', factory('software', 'id').map(file => ({
    ...file, text: file.text.replace('(id) => async', '(id) => { var id = 1; return async') + ' };',
  }))],
] as const)('refuses a pull request for a factory with %s before Jira', async (_, head) => {
  const { run, calls, input, tools, version } = await scan(head, factory('agile', 'id'));
  await expect(run().then(done => done.verdict.result)).rejects.toThrow(/NOT PROVEN.*factory/i);
  expect(version).toMatchObject({ refused: expect.stringMatching(/factory/i) });
  await expect(calls.bestInput(() => ANNA, input)).rejects.toThrow(/NOT PROVEN.*factory/i);
  expect(tools.jira.log).toEqual([]);
});

it('refuses a direct function changed to a factory in the head', async () => {
  const { version } = await scan(factory('software', 'id'), directList('agile'));
  expect(version).toMatchObject({ refused: expect.stringMatching(/factory/i) });
});

it('keeps a retiring call inside an unrecognized closure in the same head function', async () => {
  const guarded = directList('software', `const legacy = () => api.asUser().requestJira(route\`/rest/agile/1.0/board/\${id}/issue\`);
  if (id === '9') return legacy();`);
  const { version, tools, run } = await scan(guarded, directList('agile'));
  await expect(run().then(done => done.verdict.result)).rejects.toThrow(/NOT PROVEN.*retiring call/);
  expect(version).toHaveProperty('refused');
  expect(tools.jira.log).toEqual([]);
});

it('calls the unnamed default export on both sides of a pull request', async () => {
  const unnamed = (files: SourceFile[]) => files.map(({ path, text }) => ({
    path, text: text.replace('export async function backlogBrief', 'export default async function '),
  }));
  const { run } = await scan(unnamed(example('correct')), unnamed(sample));
  expect((await run()).verdict).toMatchObject({ result: 'SAME', control: 'caught' });
});

function defaultExpression(files: SourceFile[], sibling = '') {
  return files.map(file => file.path !== backbone.path ? file : {
    ...file,
    text: file.text.trimEnd().replace('export async function backlogBrief', 'export default (async function backlogBrief') + ');\n' + sibling,
  });
}

const sameName = "async function backlogBrief() { throw new Error('Wrong binding'); }";

it.each([
  ['alone', ''],
  ['beside a same-name module function', sameName],
])('calls a named default expression by its export %s', async (_, sibling) => {
  const { run } = await scan(defaultExpression(example('correct'), sibling), defaultExpression(sample, sibling));
  expect((await run()).verdict).toMatchObject({ result: 'SAME', control: 'caught' });
});

it('does not pair a named default expression with a same-name module function', async () => {
  const { version } = await scan(example('correct'), defaultExpression(sample, sameName));
  expect(version).toMatchObject({ refused: expect.stringMatching(/same function/) });
});

it('picks a smaller board when the pull request needs too many pages', async () => {
  const { tools, calls, input } = await scan(example('correct'));
  tools.ask = pretendJira({ boards: [large, { id: 2, name: 'Small', items: 900 }] }).ask;
  expect(await calls.bestInput(() => ANNA, input)).toMatchObject({ args: ['2'], items: 900 });
});

it('explains the time limit before starting a pull request check even if the picker was bypassed', async () => {
  const { tools, calls, input } = await scan(example('correct'));
  tools.ask = pretendJira({ boards: [large] }).ask;
  expect(await calls.bestInput(() => ANNA, input)).toMatchObject({ none: 'too-slow' });
  expect(await startProof(tools, ANNA, input)).toMatchObject({ refused: 'too-slow' });
});

it('checks the cursor loop, catches a hidden item, signs the source and names it on the work item', async () => {
  const head = example('correct');
  const { env, tools, input, calls, keys, run, repair } = await scan(head);
  expect(await calls.bestInput(() => ANNA, input)).toMatchObject({ items: 101 });
  const { verdict, steps, proofId, counted, ended } = await run();
  expect(verdict).toMatchObject({ result: 'SAME', control: 'caught' });
  expect(counted).toBe(101);
  expect(steps.new?.run.executedSha256).toBe(filesSha256(rust.toJs(head)));
  expect(steps.new?.controls?.[0]?.run.hid?.what).toBe('item');
  const hidden = await runStep(tools, ANNA, { proofId, which: 'control', position: 1 });
  expect(hidden.controls?.[0]?.run.answerSha256).not.toBe(steps.new?.run.answerSha256);
  expect(web()<Check>('check', { receipt: ended.receipt, keys, now: Date.now() })).toMatchObject({ word: 'SAME ANSWER', pullRequest });
  const { preview } = await proposeWork(env, { projectId, proofId, scanId: input.scanId, callId: input.callId });
  expect(preview).toContain(source.url);
  expect(preview).toContain(headSha);
  expect(preview).toMatch(/SAME ANSWER on .+ UTC for pull request #21 at dddddddd, against base bbbbbbbb\./);
  expect(preview).not.toContain('UTC for commit ' + baseSha);
  expect(preview).toContain("The pull request's version");
  expect(preview).not.toMatch(/Download the patch|Repaired/);
  expect(repair).not.toHaveBeenCalled();
});

it('requires a hidden item when a typed return passes the whole page through', async () => {
  const path = 'src/backlog.ts';
  const text = `import api, { route } from '@forge/api';
interface Count { total: number }
export async function brief(boardId): Promise<Count> {
  const response = await api.asUser().requestJira(route\`/rest/agile/1.0/board/\${boardId}/backlog\`);
  const body = await response.json();
  return body;
}`;
  const head = text.replace('/agile/', '/software/').replace('return body;', `
  const size = await api.asUser().requestJira(route\`/rest/software/1.0/board/\${boardId}/backlog/approximate-count\`);
  return { expand: body.expand, startAt: 0, maxResults: 50, total: (await size.json()).count, issues: body.issues };`);
  const base = [{ path, text }];
  expect(rust.scan(base).calls[0]?.reads).toMatchObject({ issues: 'no', bodyEscapes: 'returned' });
  const { run } = await scan([{ path, text: head }], base, path);
  const { verdict, steps } = await run();
  expect(verdict).toMatchObject({ result: 'SAME', control: 'caught' });
  expect(steps.new?.controls?.map(test => test.run.hid?.what)).toEqual(['item', 'count']);
  expect(steps.new?.controls?.[0]?.run.answerSha256).not.toBe(steps.new?.run.answerSha256);
});

it.each([101, 1150])('checks a count-only pull request on %i items by lowering the count alone', async items => {
  const text = `import api, { route } from '@forge/api';
export async function total(boardId) {
  const response = await api.asUser().requestJira(route\`/rest/agile/1.0/board/\${boardId}/backlog?maxResults=0\`);
  const page = await response.json();
  return page.total;
}`;
  const head = text.replace('/agile/', '/software/').replace('?maxResults=0', '/approximate-count').replace('page.total', 'page.count');
  const { run, keys, calls, input, tools } = await scan([{ ...backbone, text: head }], [{ ...backbone, text }]);
  tools.ask = pretendJira({ items }).ask;
  expect(await calls.bestInput(() => ANNA, input)).toMatchObject({ items });
  const { verdict, steps, ended, counted } = await run();
  expect(counted).toBe(items);
  expect(steps.new?.run).toMatchObject({ items: 0, usedCount: true });
  expect(verdict).toMatchObject({ result: 'SAME', control: 'caught', cautions: ['count-is-approximate'] });
  expect(steps.new?.controls).toMatchObject([{ shown: items - 1, run: { hid: { what: 'count' } } }]);
  expect(web()<Check>('check', { receipt: ended.receipt, keys, now: Date.now() })).toMatchObject({
    word: 'SAME ANSWER', cautions: ['count-is-approximate'],
  });
});

it('checks the address-only version twice against the original and the independent count', async () => {
  const { run } = await scan(example('address-only'));
  const { verdict, steps, counted, swap } = await run();
  expect([verdict.result, swap.result, counted]).toEqual(['DIFFERENT', 'DIFFERENT', 101]);
  expect(steps.new2?.run.answerSha256).toBe(steps.new?.run.answerSha256);
  expect(steps.new?.run.answerSha256).toBe(steps.swap?.run.answerSha256);
});

it.each([
  ['renamed function', [{ ...backbone, text: backbone.text.replace('backlogBrief', 'otherName') + '\n// function backlogBrief() {}' }], /function/],
  ['deleted file', sample.filter(file => file.path !== backbone.path), /file/],
  ['deleted last source file', [], /file/],
] as const)('returns NOT PROVEN for a %s without substituting a repair', async (_case, files, why) => {
  const { tools, input, version, calls, env, repair } = await scan([...files]);
  expect(version).toMatchObject({ refused: expect.stringMatching(why) });
  await expect(startProof(tools, ANNA, input)).rejects.toThrow(/NOT PROVEN/);
  await expect(startProof(tools, ANNA, { ...input, scope: 'call' })).rejects.toThrow();
  await expect(calls.getRepair(() => ANNA, input)).rejects.toThrow(/pull request/);
  await expect(getPatch(env, { scanId: input.scanId, callId: input.callId, level: 'cheap' })).rejects.toThrow(/pull request/);
  expect(repair).not.toHaveBeenCalled();
  expect(tools.jira.log).toHaveLength(0);
});

it.each([
  ['unchanged', sample],
  ['shifted', [{ ...backbone, text: '\n' + backbone.text }]],
  ['default export', [{ ...backbone, text: backbone.text.replace('export async', 'export default async') }]],
] as const)('refuses the retiring call in the same function (%s) before asking Jira', async (_kind, head) => {
  const { tools, input, version } = await scan([...head]);
  const refused = 'The pull request still uses the retiring call in this function.';
  expect(version).toEqual({ refused });
  await expect(startProof(tools, ANNA, input)).rejects.toThrow(refused);
  expect(tools.jira.log).toHaveLength(0);
});

it.each([
  ['object key', 'const other = { backlogBrief: async (boardId) => BODY };'],
  ['class method', 'class Other { async backlogBrief(boardId) BODY }'],
  ['nested const', 'function other() { const backlogBrief = async (boardId) => BODY; }'],
])('ignores a retiring call in a same-name %s', async (_kind, declaration) => {
  const body = backbone.text.slice(backbone.text.indexOf('{', backbone.text.indexOf('function backlogBrief')));
  const text = example('correct').find(file => file.path === backbone.path)!.text + '\n' + declaration.replace('BODY', body);
  const head = [{ ...backbone, text }];
  const report = rust.scan(head);
  const retiring = report.calls.find(call => !call.alreadyMoved)!;
  expect(report.entries[retiring.id]).toMatchObject({ fn: 'backlogBrief', nonModule: true });
  const { version } = await scan(head);
  expect(version).toMatchObject({ holdsTotal: true });
});

it('refuses a retiring call inside a method even when the same-name module function is fixed', () => {
  const body = backbone.text.slice(backbone.text.indexOf('{', backbone.text.indexOf('function backlogBrief')));
  const method = '\nclass Other { async backlogBrief(boardId) ' + body + ' }';
  const baseFiles = [{ ...backbone, text: backbone.text + method }];
  const headFiles = [{ ...backbone, text: example('correct').find(file => file.path === backbone.path)!.text + method }];
  const report = rust.scan(baseFiles);
  const retiring = report.calls.filter(call => !call.alreadyMoved);
  const inMethod = retiring.find(call => report.entries[call.id]?.nonModule);
  const inModule = retiring.find(call => !report.entries[call.id]?.nonModule);
  expect(inMethod && inModule).toBeTruthy();
  const side = (commit: string, files: SourceFile[]) => ({ commit, label: commit, found: files.length, files, skipped: [] });
  const pull = matchPull(rust, report, { url: source.url, base: side(baseSha, baseFiles), head: side(headSha, headFiles) } as Parameters<typeof matchPull>[2]);
  expect(pull.versions[inMethod!.id]).toEqual({ refused: expect.stringMatching(/method or a nested function/) });
  expect(pull.versions[inModule!.id]).toMatchObject({ holdsTotal: true });
});

it('ignores the retiring call in a different file or function', async () => {
  const other = backbone.text.slice(backbone.text.indexOf('export async')).replace('backlogBrief', 'other');
  const text = backbone.text.replace('/agile/', '/software/') + '\n' + other;
  const { version } = await scan([{ ...backbone, text }, { ...backbone, path: 'src/other.js' }]);
  expect(version).toMatchObject({ holdsTotal: true });
});

it.each(['outside-package', './gone.js'])('gives a plain reason when helper %s cannot run in the box', async helper => {
  const text = `import read from '${helper}';\n` + backbone.text.replace('/agile/', '/software/').replace('page.total', 'read(page)');
  const { run } = await scan([{ ...backbone, text }]);
  expect((await run()).verdict).toMatchObject({ result: 'NOT PROVEN', say: expect.stringMatching(/helper/) });
});

const old = `import api, { route } from '@forge/api';
export async function count(boardId) {
  let n = 0, total;
  do {
    const response = await api.asUser().requestJira(route\`/rest/agile/1.0/board/\${boardId}/backlog?startAt=\${n}\`);
    const page = await response.json();
    n += page.issues.length;
    total = page.total;
  } while (n < total);
  return n;
}`;
it('offers practice for a slow original loop and still accepts a list that fits', async () => {
  const tools = bench(rust, { items: 1150 });
  const calls = makeCalls({ tools: () => tools, sample: () => sample });
  const loop = shape('S04').files[0]!;
  const text = loop.text.replaceAll('sprintId', 'boardId').replace('/sprint/${boardId}/issue', '/board/${boardId}/backlog');
  const saved = await saveApp(tools, ANNA, [{ ...loop, text }]);
  const input = { ...saved, level: 'cheap' as const, args: ['1'], app: 'Brief' };
  expect(await calls.bestInput(() => ANNA, input)).toMatchObject({ none: 'too-slow' });
  expect(await startProof(tools, ANNA, input)).toMatchObject({ refused: 'too-slow' });
  tools.ask = pretendJira({ items: 1149 }).ask;
  expect(await calls.bestInput(() => ANNA, input)).toMatchObject({ items: 1149 });
  expect(await startProof(tools, ANNA, input)).toHaveProperty('proofId');
});

it('catches a loop that stops on the missing total after page one', async () => {
  const base = [{ ...backbone, text: old }];
  const { run } = await scan([{ ...backbone, text: old.replace('/agile/', '/software/') }], base);
  const { verdict, steps } = await run();
  expect([steps.old?.run.items, steps.new?.run.items, verdict.result]).toEqual([101, 50, 'DIFFERENT']);
});

it.each(['export', 'export default'])('follows each cursor when the base uses %s and the fix uses a local arrow', async exported => {
  const text = `import api, { route } from '@forge/api';
const count = async (boardId) => {
  let n = 0, cursor;
  do {
    const path = cursor
      ? route\`/rest/software/1.0/board/\${boardId}/backlog?nextPageToken=\${cursor}\`
      : route\`/rest/software/1.0/board/\${boardId}/backlog\`;
    const page = await (await api.asUser().requestJira(path)).json();
    n += page.issues.length;
    cursor = page.nextPageToken;
  } while (cursor);
  return n;
};`;
  const { run } = await scan([{ ...backbone, text }], [{ ...backbone, text: old.replace('export', exported) }]);
  const { verdict, steps } = await run();
  expect([steps.new?.run.items, verdict.result, verdict.control]).toEqual([101, 'SAME', 'caught']);
});

it('refuses a renamed function even when both versions use the default export', async () => {
  const text = old.replace('export', 'export default');
  const { version } = await scan([{ ...backbone, text: text.replace('count', 'renamed') }], [{ ...backbone, text }]);
  expect(version).toMatchObject({ refused: expect.stringMatching(/function/) });
});

it('keeps untraced text in a pull request base without offering a proof', () => {
  const files = [{ path: 'only.ts', text: "mystery('/rest/api/3/search');" }];
  const side = (commit: string) => ({ commit, label: commit, found: files.length, files, skipped: [] });
  const report = rust.scan(files);
  const pull = matchPull(rust, report, { url: source.url, base: side(baseSha), head: side(headSha) } as Parameters<typeof matchPull>[2]);
  expect(pull.versions).toEqual({});
  expect(report.untraced).toMatchObject([{ file: 'only.ts', line: 1 }]);
});

it('keeps the empty pull request message for plain identifiers', () => {
  const files = [{ path: 'only.ts', text: "const { repositories, workspaces } = props; requestJira('/rest/api/3/myself');" }];
  const side = (commit: string) => ({ commit, label: commit, found: files.length, files, skipped: [] });
  expect(() => matchPull(rust, rust.scan(files), { url: source.url, base: side(baseSha), head: side(headSha) } as Parameters<typeof matchPull>[2]))
    .toThrow(/no retiring Jira call/);
});
