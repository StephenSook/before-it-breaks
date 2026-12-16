import { generateKeyPairSync } from 'node:crypto';
import { afterEach, beforeAll, expect, it, vi } from 'vitest';
import { CHECKER_URL } from '@bib/contracts';
import { kvs } from '@forge/kvs';
import { page, startScan } from '../src/deliver/page.ts';
import { getProof, proposeWork as agent } from '../src/mcp/index.ts';
import * as live from '../src/resolvers/live.ts';
import { forgeKv } from '../src/store/forge.ts';
import { remember, type Attempt } from '../src/deliver/pull-record.ts';
import { openPull, previewPull, pullState } from '../src/deliver/pull.ts';
import { approveWork, proposeWork } from '../src/deliver/work-item.ts';
import { checkShipped, closeWork, openWork } from '../src/deliver/close.ts';
import { panelOf } from '../src/deliver/panel.ts';
import { count, readable, when } from '../src/deliver/pull-check.ts';
import { sha256 } from '../src/proof/hash.ts';
import { startProof } from '../src/proof/check.ts';
import { receiptWriter } from '../src/receipt.ts';
import { makeStore } from '../src/store/index.ts';
import { put, take } from '../src/store/pack.ts';
import { ANNA, BEN, carryOn, prove, rust, sample } from './help/app.ts';
import { desk, key, projectId, reply } from './deliver-help.ts';
import { base, gitData, moved, samplePackage, site } from './help/git-data.ts';
import { demoProject, reply as gitReply, sampleProject } from './help/github.ts';

const fetch = vi.hoisted(() => vi.fn());
vi.mock('@forge/api', () => ({ fetch }));
vi.setConfig({ testTimeout: 90_000 });
afterEach(() => { fetch.mockReset(); vi.restoreAllMocks(); vi.unstubAllEnvs(); });

async function checked(project: string, fromUrl = false) {
  const { env, tools, owner } = await desk();
  const files = fromUrl ? [...sample, samplePackage] : sample;
  env.repo = async () => ({ files, found: files.length, skipped: [], label: 'github.com/' + project + '@main', commit: base });
  const source = project === sampleProject && !fromUrl ? { kind: 'sample' } : { kind: 'repo', url: 'https://github.com/' + project, ref: 'main' };
  const scan = await startScan(env, { source });
  const { privateKey } = generateKeyPairSync('ed25519');
  tools.receipt = receiptWriter(rust, JSON.stringify({ name: 'local', pkcs8: privateKey.export({ type: 'pkcs8', format: 'der' }).toString('base64') }))!;
  const selected = { scanId: scan.scanId, callId: scan.report.calls[0]!.id, level: 'cheap' as const };
  const result = await startProof(tools, ANNA, { ...selected, app: 'Private name', args: ['1'] });
  if (!('proofId' in result)) throw new Error('No proof');
  const { proofId } = result;
  expect((await carryOn(tools, proofId)).verdict.result).toBe('SAME');
  const saved = await Promise.all(tools.kv.keys().map(async k => [k, await tools.kv.get(k)] as const));
  return { owner, project, saved, receipt: tools.receipt, input: { ...selected, proofId } };
}

type Check = Awaited<ReturnType<typeof checked>>;
let demo: Check;
let own: Check;
beforeAll(async () => {
  demo = await checked(sampleProject);
  own = await checked(demoProject);
}, 90_000);

async function setup(which = demo, marker?: string) {
  const { env, tools } = await desk();
  const { saved, input, receipt, owner } = which;
  for (const [key, data] of saved) await env.kv.set(key, data, { ttlMs: 60_000 });
  tools.receipt = receipt;
  const before = tools.jira.before;
  tools.jira.before = (req, n) => req.path === '/rest/api/3/serverInfo' ? reply(200, { baseUrl: site }) : before?.(req, n);
  const git = gitData(sample, which.project, marker);
  fetch.mockImplementation(git.app.fetch);
  const proof = (await tools.store.openProof(owner, input.proofId))!;
  const restart = () => ({ ...env, tools: { ...tools, store: makeStore(env.kv, tools.clock) } });
  return { ...git, env, tools, proof, input, restart };
}

type Preview = Awaited<ReturnType<typeof previewPull>>;

it.each([true, false])('shows a number in public only when our own count was held against it: %s', async (held) => {
  const { env, tools, input } = await setup();
  const write = tools.receipt!;
  let signed: unknown;
  tools.receipt = (facts) => ((signed = facts.shown), write(facts));
  // Without our own count the number on screen is only what the maker's code gave back.
  const key = 'proof:' + input.proofId + ':end';
  const now = tools.clock();
  const end = (await take(env.kv, key, now)) as object;
  expect(end).toMatchObject({ held: true });
  await put(env.kv, key, { ...end, held }, { now, ttlMs: 60_000 });
  const { preview } = await previewPull(env, input);
  const numbers = held ? { old: expect.any(Number), new: expect.any(Number), counted: expect.any(Number) } : { old: null, new: null, counted: null };
  expect(signed).toEqual(numbers);
  const count = held ? ' on 101 items' : '';
  expect(preview).toContain('Jira repair checked' + count + ': SAME ANSWER\n');
  expect(preview).toContain('The original and repaired code gave the same answer' + count + ' on live Jira');
  expect([/Before: \d/.test(preview!), /Counted one by one: \d/.test(preview!)]).toEqual([held, held]);
});

it('lets the words and settings of the public sample differ, and no source file', async () => {
  const { env, input, add, writes } = await setup();
  for (const path of ['README.md', 'LICENSE', '.gitignore', 'package.json', 'docs/notes.md']) add(path, 'other');
  press(await previewPull(env, input));
  add('src/extra.js', 'export const one = 1;');
  expect((await previewPull(env, input)).say).toMatch(/moved/i);
  expect(writes).toEqual([]);
});

it('stops when a source file of the public sample changed', async () => {
  const { env, input, add, writes } = await setup();
  add('src/backlog.js', 'export const one = 1;');
  expect((await previewPull(env, input)).say).toMatch(/moved/i);
  expect(writes).toEqual([]);
});

it('accepts the same public sample via a URL scan which includes package.json', async () => {
  const { env, input } = await setup(await checked(sampleProject, true));
  press(await previewPull(env, input));
});
function press(preview: Preview) {
  if (!preview.proposalId || !preview.patch) throw new Error(preview.say);
  return { proposalId: preview.proposalId, patchSha256: preview.patch.patchSha256 };
}

it('asks for write access only after approval and a fresh repository check', async () => {
  const { env, input, writes, branches } = await setup(own, site);
  function grants() {
    return fetch.mock.calls.flatMap(([url, init]) =>
      url.endsWith('/access_tokens') ? [JSON.parse(init.body).permissions] : []);
  }
  const read = { contents: 'read', pull_requests: 'read' };
  const write = { contents: 'write', pull_requests: 'write' };
  const approval = press(await previewPull(env, input));
  expect(grants()).toEqual([read]);
  branches.set('main', moved);
  expect(await openPull(env, approval)).toMatchObject({ refused: expect.stringMatching(/moved/) });
  expect(grants()).toEqual([read, read]);
  expect(writes).toHaveLength(0);
  branches.set('main', base);
  expect(await openPull(env, approval)).toMatchObject({ number: 1 });
  expect(grants()).toEqual([read, read, read, write]);
  expect(await pullState(env, { proofId: input.proofId })).toMatchObject({ number: 1 });
  expect(grants()).toEqual([read, read, read, write, read]);
});

it('publishes only the checked bytes with their old modes and a receipt without the maker label', async () => {
  const { env, tools, input, writes, pulls, branches, blobs, original, commits, trees, restart } = await setup();
  const p = await previewPull(env, input);
  expect(writes).toEqual([]);
  const approval = press(p);
  expect(p.branch).toMatch(new RegExp('^bib/' + approval.patchSha256.slice(0, 12) + '-[a-f0-9]{4}$'));
  expect(p.preview).toContain(p.patch!.diff);
  const result = await openPull(restart(), approval);
  expect(result).toMatchObject({ number: 1, url: 'https://github.com/' + sampleProject + '/pull/1', branch: p.branch });
  expect(pulls).toHaveLength(1);
  expect(branches.size).toBe(2);
  const row = pulls[0]!;
  const sent = row.title + '\n' + row.body;
  for (const bit of ['101', 'SAME ANSWER', 'approximate', CHECKER_URL, 'review']) expect(sent).toContain(bit);
  // The time is written the way a person reads it, in UTC, and not as a machine stamp.
  expect(sent).toMatch(/ at \d{1,2} [A-Z][a-z]{2} \d{4}, \d\d:\d\d UTC\./);
  expect(sent).not.toMatch(/\d{4}-\d\d-\d\dT/);
  expect(sent).not.toContain(ANNA.site);
  expect(sent).not.toContain(site);
  const receipt = row.body.split(CHECKER_URL)[1]!.match(/^[\w-]+/)![0];
  expect(Buffer.from(receipt, 'base64url').toString()).not.toContain('Private name');
  const created = commits.get(row.head.sha)!;
  expect(created.parents).toEqual([{ sha: base }]);
  const tree = trees.get(created.tree.sha)!;
  expect(tree.size).toBe(original.size);
  for (const [path, entry] of original) {
    const after = tree.get(path)!;
    const change = p.patch!.changed.find(f => f.path === path);
    if (!change) expect(after).toEqual(entry);
    else {
      expect(after.mode).toBe(entry.mode);
      expect(blobs.get(after.sha)).toBe(change.text);
    }
  }
  expect(writes.at(-1)).toBe('POST /pulls');
  expect(writes.filter(w => w.endsWith('/refs'))).toEqual(['POST /git/refs']);
  expect(writes.some(w => !w.startsWith('POST '))).toBe(false);
  expect(JSON.stringify([tools.lines, result, tools.kv.dump()])).not.toContain('test-installation-only');
});

it.each(['move', 'edit', 'remove'] as const)('stops after the commit on a mid-flight %s', async fault => {
  const { env, input, writes, pulls, mode, branches } = await setup();
  const p = await previewPull(env, input);
  mode[fault] = true;
  expect(await openPull(env, press(p))).toMatchObject({ refused: expect.stringMatching(fault === 'remove' ? /install/i : /moved|changed/i) });
  expect(writes).toContain('POST /git/commits');
  expect(pulls).toHaveLength(0);
  if (fault !== 'edit') expect(writes).not.toContain('POST /git/refs');
  if (fault === 'edit') expect(branches.get(p.branch!)).toBe(moved);
});

it.each(['ref', 'pull', 'offline', 'ref-offline'])('reconciles a lost %s response by branch even across function calls', async lose => {
  const { env, input, mode, pulls, writes, restart } = await setup();
  const approval = press(await previewPull(env, input));
  mode.lose = lose;
  const result = await openPull(env, approval);
  if (lose.endsWith('offline')) {
    expect(result).toHaveProperty('refused');
    mode.offline = false;
  } else expect(result).toHaveProperty('number', 1);
  expect(await openPull(restart(), approval)).toHaveProperty('number', 1);
  expect(pulls).toHaveLength(1);
  expect(writes.filter(w => w.endsWith('/refs'))).toHaveLength(1);
  expect(writes.filter(w => w.endsWith('/pulls'))).toHaveLength(1);
});

it('finds a lost pull after the base moves and the approval expires', async () => {
  const { env, input, mode, tools, branches, writes, restart } = await setup();
  const approval = press(await previewPull(env, input));
  mode.lose = 'offline';
  expect(await openPull(env, approval)).toHaveProperty('refused');
  mode.offline = false;
  branches.set('main', moved);
  tools.later(900_001);
  expect(await pullState(restart(), { proofId: input.proofId })).toMatchObject({ number: 1, state: 'open' });
  expect(writes.filter(w => w.endsWith('/pulls'))).toHaveLength(1);
});

it('keeps attempts for the same patch separate by person and repository, ignoring case', async () => {
  const { env, input, tools } = await setup();
  expect(await openPull(env, press(await previewPull(env, input)))).toHaveProperty('number', 1);
  const keys = () => tools.kv.keys().filter(key => key.startsWith('pull:attempt:'));
  expect(keys()).toHaveLength(1);
  const attempt = await take(env.kv, keys()[0]!, tools.clock()) as Attempt;
  const copy = (project: string, owner = attempt.owner) =>
    remember(env, { ...attempt, owner, target: { ...attempt.target, project } });
  await copy(sampleProject.toUpperCase());
  expect(keys()).toHaveLength(1);
  await copy(demoProject);
  await copy(sampleProject, sha256('another account'));
  expect(keys()).toHaveLength(3);
});

it('checks the open patch at GitHub even without the local attempt index', async () => {
  const { env, input, tools, writes, restart } = await setup(own, site);
  const approval = press(await previewPull(env, input));
  expect(await openPull(env, approval)).toHaveProperty('number', 1);
  const keys = tools.kv.keys().filter(key => key.startsWith('pull:attempt:'));
  expect(keys).toHaveLength(1);
  await env.kv.delete(keys[0]!);
  expect((await previewPull(restart(), input)).say).toMatch(/already.*open/i);
  expect(writes.filter(w => w.endsWith('/pulls'))).toHaveLength(1);
});

it('refuses a new sample revision with unchanged bytes and any extra code', async () => {
  const { env, input, writes, branches, commits, add } = await setup();
  const approved = press(await previewPull(env, input));
  commits.set(moved, { ...commits.get(base)!, sha: moved });
  branches.set('main', moved);
  expect(await openPull(env, approved)).toMatchObject({ refused: expect.stringMatching(/moved/) });
  add('src/other.js', 'extra');
  expect((await previewPull(env, input)).proposalId).toBeUndefined();
  expect(writes).toEqual([]);
});

it('does not return a fork with the same branch and commit after a lost answer', async () => {
  const { env, input, pulls, mode } = await setup();
  mode.lose = 'pull';
  mode.fork = true;
  expect(await openPull(env, press(await previewPull(env, input)))).toHaveProperty('number', 2);
  expect(pulls.map(p => p.number)).toEqual([999, 2]);
});

it('requires an exact site line in a regular blob outside the sample', async () => {
  const { env, input, add, original, writes } = await setup(own);
  for (const marker of [undefined, site + '\nother', site + '.other', ANNA.site]) {
    if (marker) add('.before-it-breaks', marker);
    const p = await previewPull(env, input);
    expect(p.say).toMatch(/\.before-it-breaks.*site/i);
    expect(p.proposalId).toBeUndefined();
  }
  add('.before-it-breaks', site + '\r\n');
  original.get('.before-it-breaks')!.mode = '120000';
  expect((await previewPull(env, input)).proposalId).toBeUndefined();
  add('.before-it-breaks', site + '\n');
  const p = await previewPull(env, input);
  add('.before-it-breaks', 'other');
  expect(await openPull(env, press(p))).toHaveProperty('refused');
  expect(writes).toEqual([]);
  add('.before-it-breaks', site);
  expect(await openPull(env, press(await previewPull(env, input)))).toHaveProperty('number', 1);
});

it('refuses a changed sample file even outside the patch and a pre-existing branch', async () => {
  const { env, input, add, writes, branches } = await setup();
  add('src/lookups.js', 'other');
  expect((await previewPull(env, input)).say).toMatch(/changed|moved/i);
  add('src/lookups.js', sample.find(f => f.path === 'src/lookups.js')!.text);
  const p = await previewPull(env, input);
  branches.set(p.branch!, moved);
  expect(await openPull(env, press(p))).toHaveProperty('refused');
  expect(branches.get(p.branch!)).toBe(moved);
  expect(writes).toEqual([]);
});

it('binds owner, proof, version, expiry and hash, and lets one click win', async () => {
  const { env, input, tools, writes, pulls } = await setup();
  const old = press(await previewPull(env, input));
  tools.later(900_001);
  expect(await openPull(env, old)).toHaveProperty('refused');
  const approval = press(await previewPull(env, input));
  expect(await openPull({ ...env, person: BEN }, approval)).toHaveProperty('refused');
  expect(await openPull({ ...env, version: 'changed' }, approval)).toHaveProperty('refused');
  expect(await openPull(env, { ...approval, patchSha256: 'a'.repeat(64) })).toHaveProperty('refused');
  expect(await openPull(env, { ...approval, branch: 'other' })).toHaveProperty('refused');
  expect(writes).toEqual([]);
  await Promise.all([openPull(env, approval), openPull(env, approval)]);
  expect(pulls).toHaveLength(1);
  expect(writes.filter(w => w.endsWith('/refs'))).toHaveLength(1);
});

it('requires code checked live with no planted fault on these exact inputs', async () => {
  const { env, input, tools, proof, writes } = await setup();
  const open = vi.spyOn(tools.store, 'openProof');
  for (const edit of [
    { origin: 'simulated' }, { planted: 'lost-row' }, { callId: 'other' }, { scanId: 'other' },
    { pins: { ...proof.pins, scope: 'call' } }, { pins: { ...proof.pins, newExecutedSha256: 'b'.repeat(64) } },
  ]) {
    open.mockResolvedValueOnce({ ...proof, ...edit } as typeof proof);
    expect((await previewPull(env, input)).proposalId).toBeUndefined();
  }
  const ended = (await tools.store.openEnd(input.proofId))!;
  vi.spyOn(tools.store, 'openEnd').mockResolvedValueOnce({ ...ended, verdict: { ...ended.verdict, result: 'NOT PROVEN', reason: 'read-missing' } });
  expect((await previewPull(env, input)).proposalId).toBeUndefined();
  expect(fetch).not.toHaveBeenCalled();
  expect(writes).toEqual([]);
  press(await previewPull(env, input));
});

it.each(['path', 'diff'])('stops before GitHub for an unsafe %s', async fault => {
  const { env, input, tools } = await setup();
  const repair = tools.engine.repair(sample, input.callId, input.level);
  if (repair.kind !== 'patched') throw new Error();
  if (fault === 'path') repair.files[0]!.path = '../main.js';
  else repair.diff = '--- a/src/backlog.js\n+++ b/src/backlog.js\n@@ -1 +1 @@\n-not there\n+after\n';
  repair.patchSha256 = sha256(repair.diff);
  vi.spyOn(tools.engine, 'repair').mockReturnValueOnce(repair);
  const p = await previewPull(env, input);
  expect(p.say).toMatch(fault === 'path' ? /path/i : /patch/i);
  expect(p.proposalId).toBeUndefined();
  expect(fetch).not.toHaveBeenCalled();
  press(await previewPull(env, input));
});

it('reads current state by number for the owner and links the checked work item', async () => {
  const { env, input, pulls, restart } = await setup();
  const result = await openPull(env, press(await previewPull(env, input)));
  if (!('url' in result)) throw new Error(result.refused);
  expect((await proposeWork(env, { ...input, projectId })).preview).toContain(result.url);
  const key = { proofId: input.proofId };
  expect(await pullState({ ...env, person: BEN }, key)).toHaveProperty('refused');
  for (const state of ['open', 'closed', 'merged']) {
    Object.assign(pulls[0]!, { state: state === 'open' ? 'open' : 'closed', merged: state === 'merged' });
    expect(await pullState(restart(), key)).toMatchObject({ number: 1, state, url: result.url, commit: result.commit, patchSha256: result.patchSha256 });
  }
});

it('closes a sample item after a new check against the merged files in its public repository', async () => {
  const { env, input, tools, pulls, blobs, trees, commits, branches } = await setup();
  const pull = await openPull(env, press(await previewPull(env, input)));
  if (!('url' in pull)) throw new Error(pull.refused);
  const work = await proposeWork(env, { ...input, projectId });
  expect(work.preview).toContain(pull.url);
  const actions = work.form.description.content.find(block => block.type === 'orderedList');
  expect(actions?.content[0]?.content[0]?.content).toMatchObject([
    { text: 'Review the pull request ' }, { type: 'inlineCard', attrs: { url: pull.url } }, { text: expect.stringContaining('or apply') },
  ]);
  expect(work.preview).toContain('3. Run a new check, then close this item from the panel.');
  expect(await approveWork(env, { proposalId: work.proposalId })).toMatchObject({ key, say: 'Saved as approved.' });
  const here = { key, page: null };
  expect(await openWork(env, { key })).toHaveProperty('openId');
  const panel = await panelOf(env, {}, here);
  if (panel.is !== 'ours' || panel.next.step !== 'check') throw new Error('Cannot start a new check');
  const commit = moved;
  const row = pulls[0]!;
  Object.assign(row, { merge_commit_sha: commit });
  const suggestion = async () => {
    const item = await panelOf(env, {}, here);
    if (item.is !== 'ours' || item.next.step !== 'check') throw new Error('No manual check');
    return item.next.mergeCommit;
  };
  // GitHub returns a test merge for open pull requests.
  expect(await suggestion()).toBeUndefined();
  Object.assign(row, { state: 'closed', merged: true, merge_commit_sha: commit });
  expect(await suggestion()).toBe(commit);
  Object.assign(row, { merge_commit_sha: 'short' });
  expect(await suggestion()).toBeUndefined();
  Object.assign(row, { merge_commit_sha: commit });
  row.head.sha = base;
  expect(await suggestion()).toBeUndefined();
  row.head.sha = pull.commit;
  expect(await suggestion()).toBe(commit);
  branches.set('main', commit);
  const head = commits.get(row.head.sha)!;
  commits.set(commit, { ...head, sha: commit, parents: [{ sha: base }, { sha: row.head.sha }] });
  const files = [...trees.get(commits.get(commit)!.tree.sha)!.values()]
    .filter(f => f.path !== 'README.md').map(f => ({ path: f.path, text: blobs.get(f.sha)! }));
  expect(files).toContainEqual(samplePackage);
  env.repo = async (url, ref) => {
    expect([url, ref]).toEqual(['https://github.com/' + sampleProject, branches.get('main')]);
    return { commit, label: 'sample', files, skipped: [], found: files.length };
  };
  const request = { openId: panel.next.openId, commit };
  await expect(checkShipped(env, request)).rejects.toThrow(/new check/);
  expect((await prove(tools, { files: sample, args: ['1'] })).verdict.result).toBe('SAME');
  files.push({ path: 'src/unseen.js', text: 'export const n = 1;' });
  await expect(checkShipped(env, request)).rejects.toThrow(/again/);
  files.pop();
  const settings = files.find(f => f.path === samplePackage.path)!;
  settings.text = '{}';
  await expect(checkShipped(env, request)).rejects.toThrow(/again/);
  settings.text = samplePackage.text;
  const { closeId } = await checkShipped(env, request);
  expect(await closeWork(env, { closeId })).toEqual({ key, say: 'Saved as approved.' });
  expect(await panelOf(env, {}, here)).toMatchObject({ next: { step: 'checked', commit } });
});

it('tells the person who opened the pull request its number and address, and anybody else only that one is open', async () => {
  const { env, input, tools, restart } = await setup(own, site);
  const opened = await openPull(env, press(await previewPull(env, input)));
  expect(opened).toMatchObject({ number: 1, url: 'https://github.com/' + demoProject + '/pull/1' });
  // The same person asks again: no second one is offered, and the one that is open comes with its number.
  const again = await previewPull(restart(), input);
  expect(again.proposalId).toBeUndefined();
  expect(again.say).toMatch(/already.*open/i);
  expect(again.mine).toEqual({ number: 1, url: 'https://github.com/' + demoProject + '/pull/1', branch: (opened as { branch: string }).branch });
  // Without this person's own record of it, the same open request is somebody else's: the sentence and nothing more.
  for (const key of tools.kv.keys().filter(key => key.startsWith('pull:attempt:'))) await env.kv.delete(key);
  const other = await previewPull(restart(), input);
  expect(other.say).toMatch(/already.*open/i);
  expect(other).not.toHaveProperty('mine');
  expect(JSON.stringify(other)).not.toContain('/pull/1');
});

it('reserves one open request per install and patch across independent previews', async () => {
  const { env, input, restart, pulls, writes } = await setup();
  const a = press(await previewPull(env, input));
  const b = press(await previewPull(restart(), input));
  await Promise.all([openPull(env, a), openPull(restart(), b)]);
  expect(pulls).toHaveLength(1);
  expect(writes.filter(w => w.endsWith('/refs'))).toHaveLength(1);
  const next = await previewPull(restart(), input);
  expect(next.proposalId).toBeUndefined();
  expect(next.patch?.diff).toBeTruthy();
  expect(next.say).toMatch(/open/i);
  pulls[0]!.state = 'closed';
  press(await previewPull(restart(), input));
});

const fullMessage = 'The sample has 20 requests open or in progress. Your patch file is ready.';
const lastDay = Date.parse('2027-02-15T23:59:50Z');
let datedSample: Check;
async function examples(hours: number[], total = 20, project = sampleProject) {
  vi.spyOn(Date, 'now').mockReturnValue(lastDay);
  const git = project === sampleProject
    ? await setup(datedSample ??= await checked(project))
    : await setup(await checked(project), site);
  for (let i = 0; i < total; i++) {
    const ref = 'bib/abcabcabcabc-' + String(i).padStart(4, '0');
    git.branches.set(ref, moved);
    const row = git.pull(i + 1, ref, moved);
    row.created_at = new Date(lastDay - (hours[i] ?? 1) * 3_600_000).toISOString();
    git.pulls.push(row);
  }
  return git;
}

it('skips a sample request closed between the list and the individual read', async () => {
  const { env, input, app, pulls, writes } = await examples([48, 36]);
  const respond = app.respond;
  app.respond = (method, path, data) => {
    if (method === 'GET' && path === '/pulls/1') pulls[0]!.state = 'closed';
    return respond(method, path, data);
  };
  expect(await openPull(env, press(await previewPull(env, input)))).toHaveProperty('number', 21);
  expect(writes.filter(w => /issues|pulls/.test(w))).toEqual(['POST /pulls']);
  expect(pulls[1]!.state).toBe('open');
});

it('does not comment when GitHub rejects a close and confirms the request is already closed', async () => {
  const { env, input, app, pulls, comments } = await examples([48]);
  const respond = app.respond;
  app.respond = (method, path, data) => {
    if (method === 'PATCH' && path === '/pulls/1') {
      pulls[0]!.state = 'closed';
      return gitReply(422, {});
    }
    return respond(method, path, data);
  };
  expect(await openPull(env, press(await previewPull(env, input)))).toHaveProperty('number', 21);
  expect(comments).toEqual([]);
});

it.each([1, 120, 121])('allows two minutes of clock skew for the closing note (%i s)', async seconds => {
  const { env, input, app, pulls, comments } = await examples([48]);
  const respond = app.respond;
  app.respond = (method, path, data) => {
    if (method === 'PATCH') {
      pulls[0]!.state = 'closed';
      pulls[0]!.closed_at = new Date(lastDay - seconds * 1_000).toISOString();
    }
    return respond(method, path, data);
  };
  expect(await openPull(env, press(await previewPull(env, input)))).toHaveProperty('number', 21);
  expect(comments.map(c => c.number)).toEqual(seconds <= 120 ? [1] : []);
});

it('rechecks both repositories before closing a sample request', async () => {
  const { env, input, app, pulls, writes } = await examples([48]);
  const respond = app.respond;
  app.respond = (method, path, data) => {
    if (method === 'GET' && path === '/pulls/1') {
      const row = pulls[0]!;
      row.base.repo = { ...row.base.repo, id: 1000 };
    }
    return respond(method, path, data);
  };
  expect(await openPull(env, press(await previewPull(env, input)))).toHaveProperty('refused');
  expect(writes.filter(w => /issues|pulls/.test(w))).toEqual([]);
});

it.each(['network', '503', 'already noted'])('confirms a lost close reply and leaves one note (%s)', async fault => {
  const { env, input, app, pulls, comments, writes } = await examples([48]);
  const respond = app.respond;
  app.respond = (method, path, data) => {
    const response = respond(method, path, data);
    if (method !== 'PATCH') return response;
    if (fault === 'network') throw new Error('Lost reply');
    if (fault === 'already noted') comments.push({ number: 1, body: closingNote });
    return gitReply(503, {});
  };
  const result = await openPull(env, press(await previewPull(env, input)));
  expect(pulls[0]!.state).toBe('closed');
  expect(comments).toEqual([{ number: 1, body: closingNote }]);
  expect(app.events.filter(e => e.startsWith('GET ') && e.endsWith('/pulls/1'))).toHaveLength(2);
  expect(writes.filter(w => w.startsWith('PATCH'))).toEqual(['PATCH /pulls/1']);
  expect(result).toHaveProperty('number', 21);
});

it.each(['open', 'merged'])('leaves no note when the request is %s after a lost close reply', async state => {
  const { env, input, app, pulls, comments } = await examples([48]);
  const respond = app.respond;
  app.respond = (method, path, data) => {
    if (method !== 'PATCH') return respond(method, path, data);
    if (state === 'merged') Object.assign(pulls[0]!, { state: 'closed', merged: true, closed_at: new Date(lastDay).toISOString() });
    return gitReply(502, {});
  };
  const result = await openPull(env, press(await previewPull(env, input)));
  expect(app.events.filter(e => e.startsWith('GET ') && e.endsWith('/pulls/1'))).toHaveLength(2);
  expect(comments).toEqual([]);
  if (state === 'open') expect(result).toHaveProperty('refused', githubUnavailable);
  else expect(result).toHaveProperty('number', 21);
});

it.each(['network', '503'])('checks for the note before retrying a failed comment (%s)', async fault => {
  const { env, input, app, comments } = await examples([48]);
  const respond = app.respond;
  let posts = 0;
  app.respond = (method, path, data) => {
    if (method === 'POST' && path === '/issues/1/comments' && ++posts === 1) {
      if (fault === '503') return gitReply(503, {});
      respond(method, path, data);
      throw new Error('Lost reply');
    }
    return respond(method, path, data);
  };
  const result = await openPull(env, press(await previewPull(env, input)));
  expect(comments).toEqual([{ number: 1, body: closingNote }]);
  expect(posts).toBe(fault === '503' ? 2 : 1);
  expect(app.events.filter(e => e.startsWith('GET ') && e.includes('/issues/1/comments'))).toHaveLength(2);
  expect(result).toHaveProperty('number', 21);
});

it.each(['bib/000000000000-0000', 'bib/000-other'])('checks a branch that arrived during the close (%s)', async branch => {
  const { env, input, app, branches, comments } = await examples([48]);
  const respond = app.respond;
  app.respond = (method, path, data) => {
    if (method === 'PATCH') branches.set(branch, base);
    return respond(method, path, data);
  };
  const result = await openPull(env, press(await previewPull(env, input)));
  if (branch === 'bib/000-other') expect(result).toHaveProperty('number', 21);
  else expect(result).toHaveProperty('refused', fullMessage);
  expect(comments.map(c => c.number)).toEqual([1]);
});

it('posts the note before a failed branch recheck can stop publication', async () => {
  const { env, input, app, pulls, comments } = await examples([48]);
  const respond = app.respond;
  app.respond = (method, path, data) => {
    if (path.startsWith('/git/matching-refs/') && pulls[0]!.state === 'closed') return gitReply(503, {});
    return respond(method, path, data);
  };
  expect(await openPull(env, press(await previewPull(env, input)))).toHaveProperty('refused', githubUnavailable);
  expect(comments.map(c => c.number)).toEqual([1]);
});

const closingNote = 'Closed after one day, so the example has room for the next person. The repair and the receipt above still check.';

it('skips the note if the bot already posted it on a later page', async () => {
  const { env, input, comments, writes } = await examples([48]);
  for (let i = 0; i < 50; i++) comments.push({ number: 1, body: 'Another comment' });
  comments.push({ number: 1, body: closingNote });
  expect(await openPull(env, press(await previewPull(env, input)))).toHaveProperty('number', 21);
  expect(writes).not.toContain('POST /issues/1/comments');
});

it('checks the issue, author and text before skipping the note', async () => {
  const { env, input, comments } = await examples([48]);
  comments.push({ number: 2, body: closingNote }, { number: 1, login: 'reader', body: closingNote },
    { number: 1, body: 'Another comment' });
  expect(await openPull(env, press(await previewPull(env, input)))).toHaveProperty('number', 21);
  expect(comments.slice(3)).toEqual([{ number: 1, body: closingNote }]);
});

it('lets only one of two independent stores close and comment on each old example', async () => {
  const first = await examples([48, 36]);
  const other = await setup(datedSample);
  fetch.mockImplementation(first.app.fetch);
  const a = press(await previewPull(first.env, first.input));
  const b = press(await previewPull(other.env, other.input));
  const results = await Promise.all([openPull(first.env, a), openPull(other.env, b)]);
  expect(first.comments.map(c => c.number)).toEqual([1, 2]);
  expect(first.writes.filter(w => w.startsWith('PATCH'))).toEqual(['PATCH /pulls/1', 'PATCH /pulls/2']);
  expect(results.some(r => 'number' in r)).toBe(true);
});

it('closes the oldest sample request before commenting and only after approval', async () => {
  const { env, input, writes, comments, pulls, app } = await examples([25, 48, 36]);
  const approval = press(await previewPull(env, input));
  expect(writes).toEqual([]);
  expect(await openPull(env, approval)).toHaveProperty('number', 21);
  expect(comments).toEqual([{ number: 2, body: closingNote }]);
  expect(writes.filter(w => /issues|pulls/.test(w))).toEqual(['PATCH /pulls/2', 'POST /issues/2/comments', 'POST /pulls']);
  const read = app.events.findIndex(e => e.startsWith('GET ') && e.endsWith('/pulls/2'));
  expect(read).toBeGreaterThan(0);
  expect(app.events[read + 1]).toContain('PATCH ');
  expect(pulls.filter(p => p.state === 'open')).toHaveLength(20);
  expect(pulls[1]!.state).toBe('closed');
  expect(app.bad).toBe(0);
});

it.each([undefined, '1', '2027-02-01T12:00:00', '2026-02-30T12:00:00Z', '2027-02-01T12:00:00+00:00'])(
  'keeps a sample request without a valid UTC creation time (%s)', async created => {
    const { env, input, pulls, writes } = await examples([48]);
    if (created === undefined) Reflect.deleteProperty(pulls[0]!, 'created_at');
    else pulls[0]!.created_at = created;
    const preview = await previewPull(env, input);
    expect(preview.say).toBe(fullMessage);
    expect(preview.proposalId).toBeUndefined();
    expect(writes).toEqual([]);
  },
);

it('counts open sample requests at GitHub, including a race for the last place', async () => {
  const { env, input, pulls, writes } = await examples([24]);
  const full = await previewPull(env, input);
  expect(full.proposalId).toBeUndefined();
  expect(full.say).toBe(fullMessage);
  expect(full.patch?.diff).toBeTruthy();
  pulls[0]!.state = 'closed';
  const approval = press(await previewPull(env, input));
  pulls[0]!.state = 'open';
  expect(await openPull(env, approval)).toMatchObject({ refused: fullMessage, patch: full.patch });
  expect(writes).toEqual([]);
});

it('ignores other authors and either side from a different repository, even if older', async () => {
  const { env, input, pulls, pull, comments } = await examples([25]);
  const author = pull(21, 'human', moved);
  author.user.login = 'someone-else';
  const fork = pull(22, 'fork', moved);
  fork.head.repo = { ...fork.head.repo, id: 1000 };
  const other = pull(23, 'other', moved);
  other.base.repo = { ...other.base.repo, full_name: 'other/tools' };
  for (const row of [author, fork, other]) {
    row.created_at = '2027-02-01T00:00:00Z';
    pulls.push(row);
  }
  expect(await openPull(env, press(await previewPull(env, input)))).toHaveProperty('number', 24);
  expect(comments.map(c => c.number)).toEqual([1]);
  expect(pulls.filter(p => p.state === 'closed').map(p => p.number)).toEqual([1]);
});

const githubUnavailable = 'Could not confirm the change with GitHub. Check the branch before trying again.';

it.each([502, 429])('reports GitHub %i with only three open sample requests', async status => {
  const { env, input, app, writes } = await examples([], 3);
  const respond = app.respond;
  let reads = 0;
  app.respond = (method, path, data) => {
    if (path.startsWith('/pulls?state=open')) {
      reads++;
      return gitReply(status, {});
    }
    return respond(method, path, data);
  };
  const preview = await previewPull(env, input);
  expect(preview.say).toBe(status === 502 ? githubUnavailable : 'GitHub says to slow down.');
  expect(preview.patch?.diff).toBeTruthy();
  expect(reads).toBe(status === 502 ? 2 : 1);
  expect(writes).toEqual([]);
});

it('retries a temporary sample branch read failure before opening', async () => {
  const { env, input, app } = await examples([], 3);
  const respond = app.respond;
  let reads = 0;
  app.respond = (method, path, data) => {
    if (path.startsWith('/git/matching-refs/') && ++reads === 1) return gitReply(502, {});
    return respond(method, path, data);
  };
  expect(await openPull(env, press(await previewPull(env, input)))).toHaveProperty('number', 4);
  expect(reads).toBe(2);
});

it.each(['comment', 'close', 'recount', 'reservations'])('stops at a failed sample %s and offers the patch', async fault => {
  const { env, input, mode, writes, pulls, branches } = await examples([48, 36], 21);
  if (fault === 'reservations') branches.set('bib/abcabcabcabc-9999', base);
  const preview = await previewPull(env, input);
  mode.lose = fault;
  const refused = fault === 'recount' ? githubUnavailable : 'GitHub refused the app key.';
  expect(await openPull(env, press(preview))).toMatchObject({ refused, patch: preview.patch });
  const attempted = ['PATCH /pulls/1', 'POST /issues/1/comments'];
  const attempts = fault === 'reservations' ? 0 : fault === 'close' ? 1 : 2;
  expect(writes.filter(w => /issues|pulls/.test(w))).toEqual(attempted.slice(0, attempts));
  const closed = attempts === 2 ? [1] : [];
  expect(pulls.filter(p => p.state === 'closed').map(p => p.number)).toEqual(closed);
});

it.each([[19, sampleProject], [20, demoProject]] as const)('leaves old requests alone at %i on %s', async (total, project) => {
  const { env, input, writes } = await examples([48], total, project);
  expect(await openPull(env, press(await previewPull(env, input)))).toHaveProperty('number', total + 1);
  expect(writes.filter(w => /issues|pulls/.test(w))).toEqual(['POST /pulls']);
});

it('stops closing sample requests after 15 February UTC', async () => {
  const { env, input, writes } = await examples([48]);
  vi.mocked(Date.now).mockReturnValue(lastDay + 10_000);
  expect((await previewPull(env, input)).say).toBe(fullMessage);
  expect(writes).toEqual([]);
});

it.each(['/git/refs', '/pulls/1', '/issues/1/comments'])('stops closing when %s leaves less than eight seconds', async slow => {
  const { env, input, app, writes, pulls } = await examples([48, 36], 21);
  const start = lastDay - 60_000;
  vi.mocked(Date.now).mockReturnValue(start);
  const approval = press(await previewPull(env, input));
  const respond = app.respond;
  app.respond = (method, path, data) => {
    const response = respond(method, path, data);
    if (path === slow) vi.mocked(Date.now).mockReturnValue(start + 17_001);
    return response;
  };
  expect(await openPull(env, approval)).toHaveProperty('refused', fullMessage);
  const firstClosed = slow === '/issues/1/comments';
  expect(writes.filter(w => /issues|pulls/.test(w))).toEqual(firstClosed ? ['PATCH /pulls/1', 'POST /issues/1/comments'] : []);
  expect(pulls.filter(p => p.state === 'closed')).toHaveLength(firstClosed ? 1 : 0);
});

it('can start the close with exactly eight seconds left', async () => {
  const { env, input, app, comments } = await examples([48]);
  const start = lastDay - 60_000;
  vi.mocked(Date.now).mockReturnValue(start);
  const respond = app.respond;
  app.respond = (method, path, data) => {
    if (path === '/pulls/1' && method === 'GET') vi.mocked(Date.now).mockReturnValue(start + 17_000);
    return respond(method, path, data);
  };
  expect(await openPull(env, press(await previewPull(env, input)))).toHaveProperty('number', 21);
  expect(comments.map(c => c.number)).toEqual([1]);
});

it('leaves all examples open when even five closes cannot make room', async () => {
  const { env, input, writes, pulls } = await examples([25, 26, 27, 28, 29, 30], 25);
  expect(await openPull(env, press(await previewPull(env, input)))).toHaveProperty('refused', fullMessage);
  expect(writes.filter(w => /issues|pulls/.test(w))).toEqual([]);
  expect(pulls.filter(p => p.state === 'open')).toHaveLength(25);
});

it('frees exactly five places when that is enough, oldest first', async () => {
  const { env, input, comments, pulls } = await examples([25, 26, 27, 28, 29, 30], 24);
  expect(await openPull(env, press(await previewPull(env, input)))).toHaveProperty('number', 25);
  expect(comments.map(c => c.number)).toEqual([6, 5, 4, 3, 2]);
  expect(pulls.filter(p => p.state === 'open')).toHaveLength(20);
});

it('keeps the only old example when a fresh reservation requires two places', async () => {
  const { env, input, branches, commits, writes, pulls } = await examples([48]);
  branches.set('bib/abcabcabcabc-9999', base);
  Object.assign(commits.get(base)!, { committer: { date: new Date(lastDay - 59_000).toISOString() } });
  expect(await openPull(env, press(await previewPull(env, input)))).toHaveProperty('refused', fullMessage);
  expect(writes.filter(w => /issues|pulls/.test(w))).toEqual([]);
  expect(pulls.filter(p => p.state === 'open')).toHaveLength(20);
});

it.each([0, 61_000])('counts the other branch before closing when it is %i ms old', async age => {
  const { env, input, app, branches, commits, comments } = await examples([48, 36]);
  branches.set('bib/ffffffffffff-ffff', base);
  Object.assign(commits.get(base)!, { committer: { date: new Date(lastDay - age).toISOString() } });
  expect(await openPull(env, press(await previewPull(env, input)))).toHaveProperty('number', 21);
  expect(comments.map(c => c.number)).toEqual(age === 0 ? [1, 2] : [1]);
  const closed = app.events.findIndex(e => e.endsWith('/pulls/1') && e.startsWith('PATCH '));
  expect(closed).toBeGreaterThan(0);
  expect(app.events.slice(0, closed).some(e => e.includes('/pulls?state=closed'))).toBe(true);
  expect(app.events.slice(closed + 1).some(e => e.includes('/pulls?state=open'))).toBe(true);
});

it.each([500, 600])('checks %i retained sample branches by page instead of one commit at a time', async count => {
  const { env, input, app, branches, commits, pull, pulls, comments } = await examples([48]);
  const oldCommit = { ...commits.get(base)!, sha: moved, committer: { date: '2027-02-01T00:00:00Z' } };
  commits.set(moved, oldCommit);
  // Closing the oldest of the 20 open requests adds the last branch to this count.
  for (let i = 21; i < count + 20; i++) {
    const ref = 'bib/abcabcabcabc-' + String(i).padStart(4, '0');
    branches.set(ref, moved);
    pulls.push({ ...pull(i, ref, moved), state: 'closed' });
  }
  expect(await openPull(env, press(await previewPull(env, input)))).toHaveProperty('number', count + 20);
  expect(comments.map(c => c.number)).toEqual([1]);
  expect(pulls.filter(p => p.state === 'open')).toHaveLength(20);
  expect(app.events.some(e => e.includes('/pulls?state=closed'))).toBe(true);
  expect(app.events.filter(e => e.endsWith('/git/commits/' + moved))).toHaveLength(0);
});

it('shares the final sample place across two independent Forge stores', async () => {
  const first = await setup();
  const other = await setup();
  fetch.mockImplementation(first.app.fetch);
  for (let i = 0; i < 19; i++) {
    const ref = 'bib/abcabcabcabc-' + String(i).padStart(4, '0');
    first.branches.set(ref, moved);
    first.pulls.push(first.pull(i + 1, ref, moved));
  }
  const a = press(await previewPull(first.env, first.input));
  const b = press(await previewPull(other.env, other.input));
  const results = await Promise.all([openPull(first.env, a), openPull(other.env, b)]);
  expect(first.pulls.length).toBeLessThanOrEqual(20);
  expect(results.some(r => 'refused' in r && r.patch?.diff)).toBe(true);
  // An interrupted writer's unpaired branch must not block the last place forever.
  if (first.pulls.length < 20) {
    vi.spyOn(Date, 'now').mockReturnValue(Date.now() + 120_000);
    expect(await openPull(first.env, press(await previewPull(first.env, first.input)))).toHaveProperty('number', 20);
  }
  expect(first.pulls).toHaveLength(20);
});

it('takes only a proof id from the agent and leaves approval to the owner on the page', async () => {
  const { tools, input, writes, pulls } = await setup();
  const context = { accountId: ANNA.account, installContext: ANNA.site };
  vi.spyOn(live, 'personOf').mockImplementation(({ accountId }) => accountId === ANNA.account ? ANNA : BEN);
  vi.spyOn(live, 'liveTools').mockReturnValue(tools);
  vi.spyOn(forgeKv, 'get').mockImplementation(tools.kv.get);
  vi.spyOn(forgeKv, 'set').mockImplementation(tools.kv.set);
  vi.spyOn(forgeKv, 'delete').mockImplementation(tools.kv.delete);
  vi.spyOn(kvs, 'query').mockImplementation(() => ({
    where: vi.fn().mockReturnThis(), limit: vi.fn().mockReturnThis(),
    async getMany() { return { results: tools.kv.keys().filter(k => k.startsWith('work:pending:')).map(key => ({ key })) }; },
  }) as unknown as ReturnType<typeof kvs.query>);
  const invoke = (functionKey: string, payload: object, accountId = ANNA.account) =>
    page({ call: { functionKey, payload }, context: {} } as Parameters<typeof page>[0],
      { principal: { accountId }, installContext: ANNA.site } as Parameters<typeof page>[1]);
  const ask = (extra = {}) => ({ items_json: JSON.stringify({ pull: input.proofId, ...extra }) });
  for (const extra of [{ approved: true }, { head: 'main' }, { patch: 'code' }]) {
    expect(await agent(ask(extra), context)).toHaveProperty('known', false);
  }
  expect(await agent(ask(), { ...context, accountId: BEN.account })).toHaveProperty('known', false);
  expect(await invoke('pendingWork', {})).toEqual([]);
  expect(await getProof({ proof_id: input.proofId }, context)).toMatchObject({ proposePull: { tool: 'propose-work', ...ask() } });
  const proposal = await agent(ask(), context);
  expect(proposal).toMatchObject({ known: true, requestId: expect.any(String), say: expect.stringMatching(/pull request/i) });
  expect(proposal).not.toHaveProperty('proposalId');
  const requestId = proposal.requestId;
  expect(await invoke('pendingWork', {}, BEN.account)).toEqual([]);
  expect(await invoke('pendingWork', {})).toMatchObject([{ requestId, pull: input }]);
  await expect(invoke('reviewWork', { requestId, index: 0, projectId })).rejects.toThrow();
  expect(await invoke('previewPull', { ...input, requestId, callId: 'other' })).toHaveProperty('refused');
  expect(fetch).not.toHaveBeenCalled();
  const approval = press(await invoke('previewPull', { ...input, requestId }) as Preview);
  expect(await invoke('openPull', { ...approval, proposalId: requestId })).toHaveProperty('refused');
  expect(writes).toEqual([]);
  expect(await invoke('openPull', approval)).toHaveProperty('number', 1);
  expect(await invoke('pullState', { proofId: input.proofId })).toHaveProperty('state', 'open');
  expect(await invoke('pendingWork', {})).toEqual([]);
  pulls[0]!.state = 'closed';
  expect(await invoke('previewPull', { ...input, requestId })).toHaveProperty('refused');
  expect(pulls).toHaveLength(1);
});

it('writes a count with its separator and a time as a day and a clock in UTC', () => {
  expect([count(101), count(4641), count(1234567)]).toEqual(['101', '4,641', '1,234,567']);
  expect(when(Date.parse('2026-12-14T18:43:09Z'))).toBe('14 Dec 2026, 18:43 UTC');
  expect(when(Date.parse('2027-01-05T00:07:00+02:00'))).toBe('4 Jan 2027, 22:07 UTC');
  // The notes of a check: the counts get their separators, and no other line or number is touched.
  expect(readable('The Jira count is approximate.\nBefore: 4641. After: 4641.\nCounted one by one: 12004641.')).toBe('The Jira count is approximate.\nBefore: 4,641. After: 4,641.\nCounted one by one: 12,004,641.');
  expect(readable('Before: 7. After: missing.')).toBe('Before: 7. After: missing.');
  expect(readable('Only 4641 of the call was checked.')).toBe('Only 4641 of the call was checked.');
  expect(readable('')).toBe('');
});
