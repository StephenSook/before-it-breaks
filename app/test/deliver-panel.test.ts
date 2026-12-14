import { generateKeyPairSync } from 'node:crypto';
import { expect, it, vi } from 'vitest';
import { CHECKER_URL } from '@bib/contracts';
import { checkShipped, closeWork, openWork } from '../src/deliver/close.ts';
import { panelOf, placeOf, type PanelView } from '../src/deliver/panel.ts';
import { approveWork, proposeWork, reviewWork, saveRevision, type Delivery } from '../src/deliver/work-item.ts';
import { requestReview } from '../src/mcp/pending.ts';
import { receiptWriter } from '../src/receipt.ts';
import { PROOF_MS } from '../src/store/index.ts';
import { put, take } from '../src/store/pack.ts';
import { BEN, bench, prove, rust, sample, start } from './help/app.ts';
import { authenticationError } from './help/jira.ts';
import { desk, key, mail, projectId, reply, token } from './deliver-help.ts';

vi.setConfig({ testTimeout: 90_000 });

const commit = 'a'.repeat(40);
const url = 'https://github.com/example/sample';
const page = '/jira/apps/app-1/env-1';
const here = { key, page };
const notOurs: PanelView = { is: 'not-ours', say: 'Before It Breaks has not checked this item.', page };
type Ours = Extract<PanelView, { is: 'ours' }>;
const ours = (view: PanelView): Ours => {
  if (view.is !== 'ours') throw new Error('Expected our item, got ' + JSON.stringify(view));
  return view;
};
const asked = (tools: { jira: { log: unknown[] } }) => tools.jira.log.length;

/** A work item made from a scan of a repo with a finished live check, as the page makes it. */
async function made() {
  const d = await desk();
  const { tools, env, input, owner } = d;
  const { privateKey } = generateKeyPairSync('ed25519');
  tools.receipt = receiptWriter(rust, JSON.stringify({ name: 'local', pkcs8: privateKey.export({ type: 'pkcs8', format: 'der' }).toString('base64') }))!;
  const proveAgain = () => prove(tools, { files: sample, args: ['1'] });
  const first = await proveAgain();
  const scanId = (await tools.store.openProof(owner, first.proofId))!.scanId;
  await saveRevision(env, scanId, { kind: 'commit', name: 'b'.repeat(40), url });
  const { proposalId } = await proposeWork(env, { ...input, scanId, proofId: first.proofId });
  expect(await approveWork(env, { proposalId })).toMatchObject({ key });
  const repair = rust.repair(sample, input.callId, 'cheap');
  if (repair.kind !== 'patched') throw new Error('No repair');
  env.repo = async () => ({ commit, label: 'test', files: repair.files, skipped: [], found: repair.files.length });
  return { ...d, first, proveAgain };
}

async function record(env: Delivery) {
  const now = env.tools.clock();
  const name = 'work:done:' + await take(env.kv, 'work:item:' + key, now);
  const saved = await take(env.kv, name, now) as { binding: Record<string, unknown> };
  return { saved, save: (binding: Record<string, unknown>) => put(env.kv, name, { ...saved, binding }, { now, ttlMs: 60_000 }) };
}

it('says one line for an item that we did not make, asks Jira nothing and makes no salt', async () => {
  const tools = bench(rust);
  const env: Delivery = { tools, person: BEN, kv: tools.kv, version: 'test' };
  expect(await panelOf(env, {}, here)).toEqual(notOurs);
  expect(tools.kv.keys()).toEqual([]);
  const { env: anna, tools: used } = await made();
  const before = asked(used);
  expect(await panelOf(anna, {}, { key: 'OTHER-2', page })).toEqual(notOurs);
  for (const bad of [undefined, 7, '', 'work-41', key + '/../x', key + '?expand=names']) {
    expect(await panelOf(anna, {}, { key: bad, page })).toEqual(notOurs);
  }
  expect(asked(used)).toBe(before);
  // The same desk does answer for the item we made, so the lines above did not pass by doing nothing.
  expect((await panelOf(anna, {}, here)).is).toBe('ours');
});

it('shows the result, its day, the three numbers, the place, the end day, the receipt and the approver', async () => {
  const { env, tools, first } = await made();
  const before = asked(tools);
  const view = ours(await panelOf(env, {}, here));
  expect(asked(tools) - before).toBe(1);
  expect(tools.jira.log.at(-1)).toMatchObject({ method: 'GET', path: '/rest/api/3/issue/' + key, query: 'fields=project,status,updated' });
  expect(first.verdict.result).toBe('SAME');
  expect(view).toMatchObject({
    key, gone: false, file: 'src/backlog.js', line: 5, ends: '2027-01-30', approvedBy: 'anna', page,
    result: { result: 'SAME', shown: { old: 101, new: 101, counted: 101 } },
    next: { step: 'check', say: 'Run a new check. Enter the commit you shipped.' },
  });
  expect(view.result!.receipt).toMatch(new RegExp('^' + CHECKER_URL.replace(/[.#/]/g, '\\$&') + '[A-Za-z0-9_-]{390,540}$'));
  expect(Math.abs(view.result!.at - tools.clock())).toBeLessThan(60_000);
  expect(Math.abs(view.approvedAt - tools.clock())).toBeLessThan(60_000);
  expect(view).not.toHaveProperty('agent');
});

it('never repeats text or a property of the work item', async () => {
  const { env, mode } = await made();
  mode.changed = true;
  const view = await panelOf(env, {}, here);
  // The pretend Jira sends `properties: { checked: true }` with every item. Anybody who may edit an item can write one.
  expect(ours(view).next.step).toBe('check');
  for (const word of [mail, token]) expect(JSON.stringify(view)).not.toContain(word);
});

it('gives another person one line with no number and no name', async () => {
  const { env, as } = await made();
  const view = await panelOf(as(BEN), {}, here);
  expect(view).toEqual({ is: 'line', say: 'Only the person who approved this item can see its check here. Ask them for the receipt.' });
  expect(JSON.stringify(view)).not.toMatch(/\d|anna|ben/);
  expect((await panelOf(env, {}, here)).is).toBe('ours');
});

it.each([404, 403])('reads an item that Jira answers %i for like one that we never made', async status => {
  const { env, tools, as } = await made();
  expect((await panelOf(env, {}, here)).is).toBe('ours');
  tools.jira.before = () => reply(status, { errorMessages: [mail + token] });
  expect(await panelOf(env, {}, here)).toEqual(notOurs);
  expect(await panelOf(as(BEN), {}, here)).toEqual(notOurs);
});

it('says that an item moved, when Jira gives another key or another space for it', async () => {
  const { env, tools, as } = await made();
  const fields = { project: { id: projectId }, status: { id: '1', statusCategory: { key: 'new' } }, updated: 'now' };
  const moved = { is: 'line', say: "This item moved to another space. We can't show its check here." };
  tools.jira.before = () => reply(200, { key: 'OTHER-7', fields });
  expect(await panelOf(env, {}, here)).toEqual(moved);
  tools.jira.before = () => reply(200, { key, fields: { ...fields, project: { id: '10999' } } });
  expect(await panelOf(env, {}, here)).toEqual(moved);
  expect(await panelOf(as(BEN), {}, here)).toEqual(moved);
  tools.jira.before = () => reply(200, { key, fields });
  expect((await panelOf(env, {}, here)).is).toBe('ours');
});

it('keeps the place and the approval when the check is gone after its time', async () => {
  const { env, tools, first, owner } = await made();
  const proof = (await tools.store.openProof(owner, first.proofId))!;
  const { approvedAt } = ours(await panelOf(env, {}, here));
  expect(approvedAt).toBeGreaterThan(proof.madeAt);
  // Later than the check's 90 days, earlier than the 90 days of our note of the work item.
  tools.later(proof.madeAt + PROOF_MS + (approvedAt - proof.madeAt) / 2 - tools.clock());
  expect(await tools.store.openProof(owner, first.proofId)).toBeUndefined();
  const view = ours(await panelOf(env, {}, here));
  expect(view).toMatchObject({ result: null, gone: true, line: null, file: 'src/backlog.js', ends: '2027-01-30', approvedAt, approvedBy: 'anna' });
  expect(view.next).toMatchObject({ step: 'check' });
});

it('says that Jira is busy and shows nothing else', async () => {
  const { env, tools } = await made();
  const busy = { is: 'no-answer', say: 'Jira is busy. Try again in a minute.' };
  for (const status of [429, 500, 503, 302]) {
    tools.jira.before = () => reply(status, { message: mail });
    expect(await panelOf(env, {}, here)).toEqual(busy);
  }
  tools.jira.before = () => {
    throw new Error(mail + token);
  };
  expect(await panelOf(env, {}, here)).toEqual(busy);
  tools.jira.before = () => ({ status: 200, headers: {}, body: '<html>' });
  expect(await panelOf(env, {}, here)).toEqual(busy);
  tools.jira.before = () => reply(200, { key });
  expect(await panelOf(env, {}, here)).toEqual(busy);
});

it('hands on the request for access, so that Jira can show its own button', async () => {
  const { env, tools } = await made();
  const before = tools.jira.before;
  tools.jira.before = () => {
    throw authenticationError();
  };
  await expect(panelOf(env, {}, here)).rejects.toMatchObject({ name: 'NEEDS_AUTHENTICATION_ERR' });
  // An item that we did not make needs no question to Jira, so nobody is asked to allow anything for it.
  expect(await panelOf(env, {}, { key: 'OTHER-2', page })).toEqual(notOurs);
  tools.jira.before = before;
  expect((await panelOf(env, {}, here)).is).toBe('ours');
});

it('never shows a simulated check, a repair that we broke on purpose, another repair or another input', async () => {
  const { env, tools, first, owner } = await made();
  const { saved, save } = await record(env);
  expect(saved.binding.proofId).toBe(first.proofId);
  expect(ours(await panelOf(env, {}, here)).result).toMatchObject({ result: 'SAME' });
  const hidden = { result: null, gone: true, line: null };
  const played = await prove(tools, { files: sample, args: ['1'], play410: true });
  await save({ ...saved.binding, proofId: played.proofId });
  expect(ours(await panelOf(env, {}, here))).toMatchObject(hidden);
  // A check of a repair that we broke on purpose is live and finished. Even a note that names its own patch hides it.
  const broken = await prove(tools, { files: sample, args: ['1'], planted: 'lost-row' });
  const { planted, pins } = (await tools.store.openProof(owner, broken.proofId))!;
  expect([planted, broken.ended.origin, broken.verdict.result]).toEqual(['lost-row', 'live', 'DIFFERENT']);
  await save({ ...saved.binding, proofId: broken.proofId, patch: pins.patchSha256 });
  expect(ours(await panelOf(env, {}, here))).toMatchObject(hidden);
  // A check of any other repair, code, input or call is pinned to other bytes.
  for (const pin of ['patch', 'source', 'args', 'callId']) {
    await save({ ...saved.binding, [pin]: 'f'.repeat(64) });
    expect(ours(await panelOf(env, {}, here))).toMatchObject(hidden);
  }
  // A check that never finished has no result to show.
  await save({ ...saved.binding, proofId: await start(tools, { files: sample, args: ['1'] }) });
  expect(ours(await panelOf(env, {}, here))).toMatchObject(hidden);
  await save(saved.binding);
  expect(ours(await panelOf(env, {}, here)).result).toMatchObject({ result: 'SAME' });
});

it('gives the same next step as openWork in every state, and keeps one open check across reloads', async () => {
  const { env, tools, mode, proveAgain } = await made();
  const press = { key };
  const same = async () => {
    const view = ours(await panelOf(env, {}, here));
    const opened = await openWork(env, press);
    expect(view.next.say).toBe(opened.say);
    expect(view.next.step === 'checked').toBe(opened.checked);
    expect(view.next.step === 'check').toBe('openId' in opened);
    return view.next;
  };
  const open = await same();
  if (open.step !== 'check') throw new Error('Expected a check');
  // A reload of the work item must not make the check that the person is running too old.
  const again = ours(await panelOf(env, {}, here)).next;
  expect(again).toEqual(open);
  mode.done = true;
  expect(await same()).toEqual({ step: 'none', say: 'Not checked since it was closed.' });
  mode.done = false;
  const fresh = await proveAgain();
  const posts = tools.jira.log.filter(r => r.method === 'POST').length;
  const { closeId, preview } = await checkShipped(env, { openId: open.openId, proofId: fresh.proofId, commit });
  expect(preview).toBe('Close ' + key + ' for commit ' + commit + '?');
  expect(await closeWork(env, { closeId })).toEqual({ key, say: 'Saved as approved.' });
  expect(tools.jira.log.filter(r => r.method === 'POST').length).toBe(posts + 1);
  expect(await same()).toEqual({ step: 'checked', say: 'Checked before closing.', commit });
  // Anything that changes the item after the close ends that: only a new check says "checked" again.
  mode.updated = '2026-12-14T12:01:00Z';
  expect(await same()).toEqual({ step: 'none', say: 'Not checked since it was closed.' });
  mode.done = false;
  const later = await same();
  expect(later.step).toBe('check');
  tools.later(31 * 60_000);
  const expired = ours(await panelOf(env, {}, here)).next;
  expect(expired.step === 'check' && later.step === 'check' && expired.openId !== later.openId).toBe(true);
});

it.each(['folder', 'refused', 'no proof'])('gives the line of openWork and no check for an item from: %s', async kind => {
  const { env, tools, input } = await desk();
  if (kind !== 'folder') await saveRevision(env, input.scanId, { kind: 'commit', name: commit, url });
  if (kind === 'refused') tools.engine = { ...rust, repair: () => ({ kind: 'refused', code: 'X5', message: 'No repair.' }) };
  const { proposalId } = await proposeWork(env, input);
  expect(await approveWork(env, { proposalId })).toMatchObject({ key });
  const view = ours(await panelOf(env, {}, here));
  expect(view.next).toEqual({ step: 'none', say: (await openWork(env, { key })).say });
  expect(view.next.say).toBe(kind === 'no proof' ? 'Run a check of this call on the page first' : "Close it in Jira yourself. We can't check this one.");
  expect(view).toMatchObject({ result: null, gone: false, line: null, file: 'src/backlog.js' });
});

it('says who proposed an item from an agent and what the agent read, and never calls it proven', async () => {
  const { env, as } = await desk();
  const facts = { file: 'main.js', line: 4, method: 'GET' as const, path: '/rest/agile/1.0/board/{boardId}/backlog', reads: ['issues', 'total'] };
  const { requestId } = await requestReview(env, [facts]);
  const { proposalId, preview, form } = await reviewWork(env, { requestId, index: 0, projectId });
  expect(preview).toContain('Nothing was checked.');
  expect(preview).not.toMatch(/Ship it|apply the patch/);
  expect(form.description.content.map(b => b.type)).toEqual(['paragraph', 'heading', 'orderedList', 'expand', 'expand']);
  expect(await approveWork(env, { proposalId })).toMatchObject({ key });
  const view = ours(await panelOf(env, {}, here));
  const opened = await openWork(env, { key });
  expect(view).toMatchObject({
    result: null, gone: false, file: 'main.js', line: null, approvedBy: 'anna',
    agent: { proposedBy: (opened as { proposedBy?: string }).proposedBy, read: 'issues, total' },
    next: { step: 'none', say: "Close it in Jira yourself. We can't check this one." },
  });
  expect(view.next.say).toBe(opened.say);
  expect(await panelOf(as(BEN), {}, here)).toMatchObject({ is: 'line' });
});

it('takes the item from Forge and never from the caller', async () => {
  const { env } = await made();
  await expect(panelOf(env, { key }, { key: 'OTHER-2', page })).rejects.toThrow(/extra field/);
  await expect(panelOf(env, [], here)).rejects.toThrow();
  const app = () => ({ appAri: { appId: '19d68ee0-6bcf-4267-b66d-f8e806285716' }, environmentAri: { environmentId: '0a1b2c3d-0000-4000-8000-00000000000e' } });
  expect(placeOf({ extension: { issue: { key } } }, app)).toEqual({
    key, page: '/jira/apps/19d68ee0-6bcf-4267-b66d-f8e806285716/0a1b2c3d-0000-4000-8000-00000000000e',
  });
  expect(placeOf({ extension: { issue: { key } } }, () => ({ appAri: { appId: '../x' }, environmentAri: { environmentId: 'y' } }))).toEqual({ key, page: null });
  expect(placeOf({ extension: { issue: { key } } }, () => {
    throw new Error('not in Forge');
  })).toEqual({ key, page: null });
  expect(placeOf({}, app).key).toBeUndefined();
  expect(placeOf({ extension: 'x' }, app).key).toBeUndefined();
});
