import { generateKeyPairSync } from 'node:crypto';
import { expect, it } from 'vitest';
import { checkShipped, closeWork, openWork } from '../src/deliver/close.ts';
import { approveWork, PREVIEW_MS, proposeWork, saveRevision, type Saved, type Source } from '../src/deliver/work-item.ts';
import { receiptWriter } from '../src/receipt.ts';
import { put, take } from '../src/store/pack.ts';
import { BEN, prove, rust, sample } from './help/app.ts';
import { authenticationError } from './help/jira.ts';
import { desk, key } from './deliver-help.ts';

const commit = 'a'.repeat(40);
const url = 'https://github.com/example/sample';
const press = { key };

it('requires an open item, a fresh proof of the same change, shipped bytes and a separate Close press', { timeout: 90_000 }, async () => {
  const { env, tools, input, as, mode, posts, owner } = await desk();
  const old = await prove(tools, { files: sample, args: ['1'] });
  const proof = await tools.store.openProof(owner, old.proofId);
  const scanId = proof!.scanId;
  await saveRevision(env, scanId, { kind: 'commit', name: 'b'.repeat(40), url });
  const draft = await proposeWork(env, { ...input, scanId, proofId: old.proofId });
  expect(await approveWork(env, { proposalId: draft.proposalId })).toMatchObject({ key });
  const repair = rust.repair(sample, input.callId, 'cheap');
  if (repair.kind !== 'patched') throw new Error('No repair');
  let shipped = repair.files;
  const skipped: { path: string; why: string }[] = [];
  env.repo = async (address, ref) => {
    expect([address, ref]).toEqual([url, commit]);
    return { commit, label: 'test', files: shipped, skipped, found: shipped.length + skipped.length };
  };
  await expect(openWork(as(BEN), press)).rejects.toThrow();
  await expect(openWork(env, { key: 'OTHER-2' })).rejects.toThrow();
  mode.done = true;
  expect(await openWork(env, press)).toMatchObject({ checked: false, say: 'Not checked since it was closed.' });
  mode.done = false;
  const { openId } = await openWork(env, press);
  const check = { openId, commit, proofId: old.proofId };
  await expect(checkShipped(env, check)).rejects.toThrow();
  const other = await prove(tools, { files: sample, args: ['2'] });
  await expect(checkShipped(env, { ...check, proofId: other.proofId })).rejects.toThrow();
  const fresh = await prove(tools, { files: sample, args: ['1'] });
  const request = { ...check, proofId: fresh.proofId };
  expect(other.verdict.result).toBe('SAME');
  expect(fresh.verdict.result).toBe('SAME');
  await expect(checkShipped(as(BEN), request)).rejects.toThrow();
  mode.done = true;
  await expect(checkShipped(env, request)).rejects.toThrow();
  mode.done = false;
  await expect(checkShipped(env, { ...request, commit: 'draft' })).rejects.toThrow();
  shipped = sample;
  await expect(checkShipped(env, request)).rejects.toThrow();
  shipped = [...repair.files, { path: 'new.ts', text: 'export const n = 1;' }];
  await expect(checkShipped(env, request)).rejects.toThrow();
  shipped = repair.files;
  // An unrelated merge can also add source that the loader had to skip.
  skipped.push({ path: 'src/new.ts', why: 'Over 200 KB' });
  await expect(checkShipped(env, request)).rejects.toThrow();
  skipped[0] = { path: 'README.md', why: 'Not code we read' };
  const { closeId } = await checkShipped(env, request);
  expect(posts).toHaveLength(1);
  await expect(closeWork(as(BEN), { closeId })).rejects.toThrow();
  await expect(closeWork(env, { closeId, key: 'OTHER-2' })).rejects.toThrow();
  mode.done = true;
  await expect(closeWork(env, { closeId })).rejects.toThrow();
  mode.done = false;
  const two = await Promise.allSettled([closeWork(env, { closeId }), closeWork(env, { closeId })]);
  expect(two.filter(one => one.status === 'fulfilled')).toEqual([{ status: 'fulfilled', value: { key, say: 'Saved as approved.' } }]);
  expect(posts).toHaveLength(2);
  expect(await openWork(env, press)).toMatchObject({ checked: true, proofId: fresh.proofId, commit });
  expect(fresh.ended.receipt).toBeUndefined();
  expect(tools.jira.log.filter(r => r.method === 'PUT')).toHaveLength(0);
  mode.updated = '2026-12-14T12:01:00Z';
  expect(await openWork(env, press)).toMatchObject({ checked: false });
});

async function closable(revision: Source = { kind: 'commit', name: 'b'.repeat(40), url }, sign?: ReturnType<typeof receiptWriter>) {
  const d = await desk();
  const { tools, env, input, owner } = d;
  if (sign) tools.receipt = sign;
  const proveAgain = async () => (await prove(tools, { files: sample, args: ['1'] })).proofId;
  const proofId = await proveAgain();
  const scanId = (await tools.store.openProof(owner, proofId))!.scanId;
  await saveRevision(env, scanId, revision);
  const { proposalId } = await proposeWork(env, { ...input, scanId, proofId });
  expect(await approveWork(env, { proposalId })).toMatchObject({ key });
  const repair = rust.repair(sample, input.callId, 'cheap');
  if (repair.kind !== 'patched') throw new Error('No repair');
  env.repo = async () => ({ commit, label: 'test', files: repair.files, skipped: [], found: repair.files.length });
  const { openId } = await openWork(env, press);
  const request = async () => ({ openId, commit, proofId: await proveAgain() });
  return { ...d, request, originalProofId: proofId };
}

it('skips an unsigned check and writes the fresh signed result only on Close', { timeout: 90_000 }, async () => {
  const { env, tools, request, originalProofId } = await closable();
  expect((await tools.store.openEnd(originalProofId))!.receipt).toBeUndefined();
  const pkcs8 = generateKeyPairSync('ed25519').privateKey.export({ type: 'pkcs8', format: 'der' }).toString('base64');
  tools.receipt = receiptWriter(rust, JSON.stringify({ name: 'test-1', pkcs8 }))!;
  const fresh = await request();
  const end = await tools.store.openEnd(fresh.proofId);
  expect(end?.receipt).toBeTruthy();
  tools.later(1000);
  const { closeId } = await checkShipped(env, fresh);
  const writes = () => tools.jira.log.filter(r => r.method !== 'GET');
  expect(writes().map(r => r.path)).toEqual(['/rest/api/3/issue']);
  expect(await closeWork(env, { closeId })).toEqual({ key, say: 'Saved as approved.' });
  await closeWork(env, { closeId });
  expect(writes().map(r => [r.method, r.path])).toEqual([
    ['POST', '/rest/api/3/issue'],
    ['PUT', '/rest/api/3/issue/' + key + '/properties/before-it-breaks-receipt'],
    ['POST', '/rest/api/3/issue/' + key + '/transitions'],
  ]);
  expect(JSON.parse(writes()[1]!.body!)).toEqual({ result: 'SAME', proofId: fresh.proofId, checkedAt: end!.at });
});

it('treats each changed binding as historical and keeps both receipts after a fresh check', { timeout: 90_000 }, async () => {
  const pkcs8 = generateKeyPairSync('ed25519').privateKey.export({ type: 'pkcs8', format: 'der' }).toString('base64');
  const sign = receiptWriter(rust, JSON.stringify({ name: 'test-1', pkcs8 }));
  const { env, tools, request, posts, mode, as, originalProofId } = await closable({ kind: 'branch', name: 'main', url }, sign);
  const original = (await tools.store.openEnd(originalProofId))!.receipt;
  expect(original).toBeTruthy();
  const fresh = await request();
  const receipt = (await tools.store.openEnd(fresh.proofId))!.receipt;
  expect(receipt).toBeTruthy();
  expect(receipt).not.toBe(original);
  expect(fresh.proofId).not.toBe(originalProofId);
  const walk = await tools.store.openWalk(fresh.proofId);
  if (!walk) throw new Error('Expected a one-by-one count');
  const changedCount = { ...tools.store, openWalk: async (id: string) =>
    id === fresh.proofId ? { ...walk, uniqueIds: walk.uniqueIds - 1 } : tools.store.openWalk(id) };
  const now = tools.clock();
  const name = 'work:done:' + await take(env.kv, 'work:item:' + key, now);
  const saved = await take(env.kv, name, now) as Saved;
  const { binding } = saved;
  if ('agent' in binding) throw new Error('Expected a checked repair');
  const write = (change: Partial<typeof binding>) =>
    put(env.kv, name, { ...saved, binding: { ...binding, ...change } }, { now, ttlMs: 2 * PREVIEW_MS });
  const updated = mode.updated;
  const other = 'f'.repeat(64);
  // Each row starts from the same approved item. Only the last one advances the clock.
  const cases = [
    ['code', () => write({ source: other })],
    ['patch', () => write({ patch: other })],
    ['branch', () => write({ revision: { ...binding.revision, name: 'next' } })],
    ['query', () => write({ target: other })],
    ['arguments', () => write({ args: other })],
    ['counted data', undefined, { ...env, tools: { ...tools, store: changedCount } }],
    ['Jira item', () => { mode.updated = '2026-12-14T12:01:00Z'; }],
    ['rule', () => write({ recipe: binding.recipe === 'A1' ? 'A2' : 'A1' })],
    ['version', undefined, { ...env, version: 'next' }],
    ['site', undefined, as({ ...env.person, site: 'other' })],
    ['person', undefined, as(BEN)],
    ['permissions', undefined, as({ ...env.person, scopes: [] })],
    ['time window', () => tools.later(PREVIEW_MS)],
  ] as const;
  for (const [label, change, context = env] of cases) {
    const { closeId } = await checkShipped(env, fresh);
    await change?.();
    await expect(closeWork(context, { closeId }), label).rejects.toThrow('Open the work item and check the shipped commit again.');
    expect(posts, label).toHaveLength(1);
    mode.updated = updated;
    await write({});
  }
  expect(await openWork(env, press)).toMatchObject({ checked: false, originalProofId });
  const renewed = await checkShipped(env, fresh);
  expect(await closeWork(env, { closeId: renewed.closeId })).toMatchObject({ say: 'Saved as approved.' });
  expect(await openWork(env, press)).toMatchObject({ checked: true, originalProofId, proofId: fresh.proofId });
  const writes = tools.jira.log.filter(r => r.method === 'PUT');
  expect(writes.map(r => [r.status, JSON.parse(r.body!).proofId])).toEqual([[201, originalProofId], [200, fresh.proofId]]);
  expect((await tools.store.openEnd(originalProofId))!.receipt).toBe(original);
  expect((await tools.store.openEnd(fresh.proofId))!.receipt).toBe(receipt);
});

it('serializes close presses for one item even with different proofs', { timeout: 90_000 }, async () => {
  const { env, request, posts } = await closable();
  const first = await checkShipped(env, await request());
  const second = await checkShipped(env, await request());
  const replies = await Promise.allSettled([first, second].map(({ closeId }) => closeWork(env, { closeId })));
  expect(posts).toHaveLength(2);
  expect(replies.filter(r => r.status === 'fulfilled')).toHaveLength(1);
});

it('gives back a close press when Forge asks for access before sending', { timeout: 90_000 }, async () => {
  const { env, tools, request, posts } = await closable();
  const { closeId } = await checkShipped(env, await request());
  const before = tools.jira.before;
  const error = authenticationError();
  tools.jira.before = (req, n) => {
    if (req.method === 'POST') throw error;
    return before?.(req, n);
  };
  await expect(closeWork(env, { closeId })).rejects.toBe(error);
  expect(posts).toHaveLength(1);
  tools.jira.before = before;
  expect(await closeWork(env, { closeId })).toEqual({ key, say: 'Saved as approved.' });
  expect(posts).toHaveLength(2);
});

it('reads Jira after a lost close reply without attributing the change or sending again', { timeout: 90_000 }, async () => {
  const { env, tools, request, posts, mode, as } = await closable();
  const { closeId } = await checkShipped(env, await request());
  const before = tools.jira.before;
  tools.jira.before = (req, n) => {
    const answer = before?.(req, n);
    if (req.method === 'POST') throw new Error('lost reply');
    return answer;
  };
  expect(await closeWork(env, { closeId })).toMatchObject({ key, say: expect.stringContaining('Could not check') });
  await expect(closeWork(as(BEN), { closeId })).rejects.toThrow();
  expect(await closeWork(env, { closeId })).toMatchObject({ key, say: expect.stringContaining('Done') });
  expect(await openWork(env, press)).toMatchObject({ checked: false });
  mode.done = false;
  expect(await closeWork(env, { closeId })).toMatchObject({ key, say: expect.stringContaining('open') });
  expect(posts).toHaveLength(2);
});

it.each(['folder', 'refused', 'no proof'])('skips unusable close controls for %s', async kind => {
  const { env, tools, input, posts } = await desk();
  if (kind !== 'folder') await saveRevision(env, input.scanId, { kind: 'commit', name: commit, url });
  if (kind === 'refused') tools.engine = { ...rust, repair: () => ({ kind: 'refused', code: 'X5', message: 'No repair.' }) };
  const { proposalId } = await proposeWork(env, input);
  expect(await approveWork(env, { proposalId })).toMatchObject({ key });
  const opened = await openWork(env, press);
  expect(opened.say).toBe(kind === 'no proof' ? 'Run a check of this call on the page first' :
    "Close it in Jira yourself. We can't check this one.");
  expect(opened).not.toHaveProperty('openId');
  expect(posts).toHaveLength(1);
});

it('requires both the original target and arguments even after the item was opened', { timeout: 90_000 }, async () => {
  const { env, tools, request, posts } = await closable();
  const input = await request();
  const now = tools.clock();
  const op = await take(env.kv, 'work:item:' + key, now);
  const name = 'work:done:' + op;
  const saved = await take(env.kv, name, now) as { binding: Record<string, string> };
  for (const missing of ['target', 'args']) {
    expect(saved.binding[missing]).toBeTruthy();
    await put(env.kv, name, { ...saved, binding: { ...saved.binding, [missing]: undefined } }, { now, ttlMs: 60_000 });
    await expect(checkShipped(env, input)).rejects.toThrow(/again/);
  }
  await put(env.kv, name, saved, { now, ttlMs: 60_000 });
  expect(await checkShipped(env, input)).toHaveProperty('closeId');
  expect(posts).toHaveLength(1);
});

it('finds the newest check by itself, and only a live one of mine for this exact repair', { timeout: 90_000 }, async () => {
  const { env, tools, input, as, owner } = await desk();
  const first = await prove(tools, { files: sample, args: ['1'] });
  const scanId = (await tools.store.openProof(owner, first.proofId))!.scanId;
  await saveRevision(env, scanId, { kind: 'commit', name: 'b'.repeat(40), url });
  const { proposalId } = await proposeWork(env, { ...input, scanId, proofId: first.proofId });
  await approveWork(env, { proposalId });
  const repair = rust.repair(sample, input.callId, 'cheap');
  if (repair.kind !== 'patched') throw new Error('No repair');
  env.repo = async () => ({ commit, label: 'test', files: repair.files, skipped: [], found: repair.files.length });
  const { openId } = await openWork(env, press);
  const none = 'Run a new check on the page first.';
  // The check that the item was made with does not count.
  await expect(checkShipped(env, { openId, commit })).rejects.toThrow(none);
  // Another input, another person, a played answer and a repair broken on purpose: none of them is the one.
  expect((await prove(tools, { files: sample, args: ['2'] })).verdict.result).toBe('SAME');
  expect((await prove(tools, { files: sample, args: ['1'], person: BEN })).verdict.result).toBe('SAME');
  await prove(tools, { files: sample, args: ['1'], play410: true });
  expect((await prove(tools, { files: sample, args: ['1'], planted: 'lost-row' })).verdict.result).not.toBe('SAME');
  await expect(checkShipped(env, { openId, commit })).rejects.toThrow(none);
  expect((await prove(tools, { files: sample, args: ['1'] })).verdict.result).toBe('SAME');
  await expect(checkShipped(as(BEN), { openId, commit })).rejects.toThrow();
  const { closeId, preview } = await checkShipped(env, { openId, commit });
  expect(preview).toBe('Close ' + key + ' for commit ' + commit + '?');
  expect(await closeWork(env, { closeId })).toEqual({ key, say: 'Saved as approved.' });
});
