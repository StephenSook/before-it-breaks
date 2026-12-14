import { expect, it, vi } from 'vitest';
import { historyOf } from '../../app/src/deliver/history.ts';
import { PREVIEW_MS, approveWork, proposeWork } from '../../app/src/deliver/work-item.ts';
import { desk } from '../../app/test/deliver-help.ts';
import { ANNA, bench, prove, sample } from '../../app/test/help/app.ts';
import { check, engine, sprintKeys } from './run.ts';

vi.setConfig({ testTimeout: 90_000 });

it('catches a loop that drops the last page', async () => {
  const { steps, verdict } = await check('S04', ['while (nextPageToken)', 'while (nextPageToken && keys.length < 100)']);
  expect(steps.old?.run.covers).toContain('two-pages');
  expect(steps.new?.run).toMatchObject({ items: 100, requests: 2 });
  expect(steps.new2?.run.answerSha256).toEqual(steps.new?.run.answerSha256);
  expect(verdict.result).toBe('DIFFERENT');
});

it('catches one changed id even when both totals and our own count agree', async () => {
  const { steps, counted, verdict } = await check('S02', [
    'issues: body.issues',
    'issues: body.issues.map((row, i) => i ? row : { ...row, id: "99999" })',
  ]);
  expect([steps.old?.shown, steps.new?.shown, counted]).toEqual([101, 101, 101]);
  expect(steps.new?.run.items).toBe(50);
  expect(verdict).toMatchObject({ result: 'DIFFERENT', firstDifference: { path: 'issues[0].id' } });
});

it('catches the length of one page in place of the total', async () => {
  const { steps, verdict } = await prove(bench(engine, { items: 101 }), { files: sample, args: ['1'], planted: 'page-length' });
  expect([steps.old?.shown, steps.new?.shown]).toEqual([101, 50]);
  expect(verdict.result).toBe('DIFFERENT');
});

it('keeps list order', async () => {
  const { verdict } = await check('S01', ['body.issues.map', 'body.issues.reverse().map']);
  expect(verdict).toMatchObject({ result: 'DIFFERENT', reason: 'different-twice' });
});

it('compares the entire page when a repair drops a field', async () => {
  const { verdict } = await check('S02', ['...(body.expand && { expand: body.expand }),', '']);
  expect(verdict).toMatchObject({ result: 'DIFFERENT', firstDifference: { path: 'expand', new: 'not there' } });
});

it('cuts off a loop that keeps the first token', async () => {
  const { steps, verdict } = await check('S04', ['nextPageToken = page.isLast', 'nextPageToken ||= page.isLast'], 201);
  expect(steps.new?.run).toMatchObject({ state: 'cut', cutWhy: 'calls' });
  expect(verdict).toMatchObject({ result: 'NOT PROVEN', reason: 'read-missing' });
});

it('catches the other board even when its answer is identical', async () => {
  const tools = bench(engine, { boards: [{ id: 1, name: 'One', items: 101 }, { id: 2, name: 'Two', items: 101 }] });
  const { steps, verdict } = await prove(tools, { files: sample, args: ['1'], planted: 'other-board' });
  expect(steps.old?.run.answerSha256).toBe(steps.new?.run.answerSha256);
  expect(steps.new?.run.targetsSha256).toHaveLength(2);
  expect(verdict).toMatchObject({ result: 'NOT PROVEN', reason: 'wrong-question' });
});

it('never proves the app answer from a matching user answer', async () => {
  const { tools, proofId, steps, verdict } = await check('S01', ['api.asUser()', 'api.asApp()']);
  expect(steps.old?.run.codeAskedAs).toBe('user');
  expect(steps.new?.run.codeAskedAs).toBe('app');
  expect(steps.new?.run.answerSha256).toBe(steps.old?.run.answerSha256);
  expect(verdict.cautions).toContain('asked-as-you-not-as-the-app');
  const history = await historyOf({ tools, kv: tools.kv, person: ANNA }, proofId);
  expect(history && !history.running && history.summary.notes).toContain('Asked as the app: NOT PROVEN');
});

it('cannot use the app to keep reading when the user loses access', async () => {
  const { steps, verdict } = await check('S01', ['api.asUser()', 'api.asApp()'], 101, 'forbidden');
  expect(steps.new?.run).toMatchObject({ codeAskedAs: 'app', failures: [{ status: 403 }] });
  expect(verdict).toMatchObject({ result: 'NOT PROVEN', reason: 'read-failed' });
});

it('sees a 403 swallowed by the repair even when the code returns normally', async () => {
  const { steps, verdict } = await check('S01', ['const body =', 'if (!response.ok) return []; const body ='], 101, 'forbidden');
  expect(steps.new?.run).toMatchObject({ state: 'ok', failures: [{ role: 'new-call', status: 403 }], covers: [] });
  expect(verdict).toMatchObject({ result: 'NOT PROVEN', reason: 'read-failed' });
});

it('hides an item to expose a fixed answer that matches the real one', async () => {
  const { steps, verdict } = await check('S01', ['body.issues.map((issue) => issue.key)', '["DEMO-1"]'], 1);
  expect(steps.new?.run).toMatchObject({ items: 1, answerSha256: steps.old?.run.answerSha256 });
  expect(steps.new?.controls?.[0]?.run).toMatchObject({ items: 0, answerSha256: steps.new?.run.answerSha256 });
  expect(verdict).toMatchObject({ result: 'NOT PROVEN', reason: 'control-not-caught' });
});

it('finds extra items when the loop counts the last page twice', async () => {
  const { before, after, verdict } = await check('S04', [
    'nextPageToken = page.isLast', 'if (page.isLast) keys.push(...page.issues.map(issue => issue.key)); nextPageToken = page.isLast',
  ], 120);
  const keys = sprintKeys(before);
  expect(keys).toHaveLength(120);
  expect(sprintKeys(after)).toEqual([...keys, ...keys.slice(100)]);
  expect(verdict.result).toBe('DIFFERENT');
});

it.each(['project = OTHER', 'project = DEMO AND status = Done'])('rejects an equal total for %s', async query => {
  const { steps, counted, verdict } = await check('S09', ['const jira =', `jql = "${query}"; const jira =`]);
  expect([steps.old?.shown, steps.new?.shown, counted]).toEqual([101, 101, 101]);
  expect(steps.new?.run.targetsSha256).not.toEqual(steps.old?.run.targetsSha256);
  expect(verdict).toMatchObject({ result: 'NOT PROVEN', reason: 'wrong-question' });
});

it('stops the repeated first page when a repair sends an offset instead of the token', async () => {
  const { steps, verdict } = await check('S04', ['&nextPageToken=${nextPageToken}', '&startAt=${keys.length}']);
  expect(steps.new?.run).toMatchObject({ items: 50, state: 'cut', cutWhy: 'calls' });
  expect(verdict).toMatchObject({ result: 'NOT PROVEN', reason: 'read-missing' });
});

it('rejects a guessed token even if it names the right offset', async () => {
  const { steps, verdict } = await check('S04', ['&nextPageToken=${nextPageToken}', '&nextPageToken=t50']);
  expect(steps.new?.run.failures).toMatchObject([{ status: 400 }]);
  expect(verdict).toMatchObject({ result: 'NOT PROVEN', reason: 'read-failed' });
});

it('records an unreadable 200 even if the repair catches the error', async () => {
  const { steps, verdict } = await check('S01', ['await response.json()', 'await response.json().catch(() => ({ issues: [] }))'], 101, 'broken-json');
  expect(steps.new?.run).toMatchObject({ state: 'ok', failures: [{ status: 200, kind: 'bad-body' }] });
  expect(verdict.reason).toBe('read-failed');
});

it('follows the token after a short page', async () => {
  const { before, after, steps, verdict } = await check('S04', undefined, 101, 'short-page');
  expect(steps.new?.run.requests).toBeGreaterThan(3);
  expect(sprintKeys(after)).toEqual(sprintKeys(before));
  expect(verdict.result).toBe('SAME');
});

it.each([0, 49, 50, 51, 100, 231])('checks all %i keys in order, including the final empty page after a full one', async items => {
  const { before, after, steps, verdict } = await check('S04', undefined, items);
  const expected = Array.from({ length: items }, (_, i) => 'DEMO-' + (i + 1));
  expect(sprintKeys(before)).toEqual(expected);
  expect(sprintKeys(after)).toEqual(expected);
  expect(steps.new?.run.requests).toBe(Math.floor(items / 50) + 1);
  expect(steps.old?.run.covers.includes('two-pages')).toBe(items > 50);
  expect(verdict.reason).toBe(items > 50 ? 'same' : 'need-not-tested');
});

it('accepts the whole repair with both losses caught', async () => {
  const { verdict } = await check('S02');
  expect(verdict).toMatchObject({ result: 'SAME', control: 'caught', reason: 'same' });
});

it('writes nothing for two attempts with an expired approval, then writes once with a fresh one', async () => {
  const { env, tools, input, posts } = await desk();
  const { proposalId } = await proposeWork(env, input);
  tools.later(PREVIEW_MS + 1);
  for (let i = 0; i < 2; i++) expect(await approveWork(env, { proposalId })).toHaveProperty('refused');
  expect(posts).toHaveLength(0);
  const fresh = await proposeWork(env, input);
  expect(await approveWork(env, { proposalId: fresh.proposalId })).toHaveProperty('key');
  expect(posts).toHaveLength(1);
});
