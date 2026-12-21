import { expect, it, vi } from 'vitest';
import type { SourceFile } from '@bib/contracts';
import { finishProof, ownerOf, runStep, startProof } from '../src/proof/check.ts';
import { matchPull } from '../src/proof/pull-request.ts';
import type { ReadName } from '../src/store/index.ts';
import { ANNA, bench, carryOn, rust, start } from './help/app.ts';
import { COUNT, OLD } from './help/small.ts';

vi.setConfig({ testTimeout: 60_000 });

const backlog = (extra = '') => [{ path: 'src/a.js', text: `import api, { route } from '@forge/api';
export async function backlog(boardId) {
  ${extra}
  const response = await api.asUser().requestJira(${OLD});
  const page = await response.json();
  return page.issues.map(issue => issue.key);
}` }];

const same = { result: 'SAME', reason: 'same', control: 'caught' };
const json = (value: unknown) => ({ status: 200, headers: {}, body: JSON.stringify(value) });

// The pull request and the address-only copy run identical code. Only one read takes the extra branch.
async function withExtraCall(extra: string, when: ReadName) {
  const tools = bench(rust, { items: 110 });
  const files = backlog(`const flag = await (await api.asUser().requestJira(route\`/rest/api/3/myself\`)).json();
  ${extra}`);
  const report = rust.scan(files);
  const callId = report.calls[0]!.id;
  const side = (files: SourceFile[], commit: string) => ({ files, commit, label: commit, found: files.length, skipped: [] });
  const pull = matchPull(rust, report, {
    url: 'https://github.com/org/app/pull/1',
    base: side(files, 'a'.repeat(40)),
    head: side(rust.swapOnly(files, callId), 'b'.repeat(40)),
  });
  const owner = ownerOf(await tools.store.salt(), ANNA);
  const scanId = await tools.store.saveScan({ owner, files, report, pull }, 'page');
  const started = await startProof(tools, ANNA, { scanId, callId, args: ['1'], level: 'cheap', app: 'Brief' });
  if ('refused' in started) throw new Error(started.refused);
  const { proofId } = started;
  const done = await carryOn(tools, proofId, {
    async before(step) {
      // A second repair read is optional when the answers match. Ask for it directly in that case.
      const repeat = step === 'finish' && when === 'new2';
      tools.jira.before = ({ path }) => {
        if (path === '/rest/api/3/myself') return json(step === when || repeat ? { path: 'search' } : {});
        if (path.includes('/approximate-count')) return json({ count: 0 });
        if (path.startsWith('/rest/api/3/search')) return json({ issues: [], total: 0 });
      };
      if (repeat) await runStep(tools, ANNA, { proofId, which: 'new2' });
    },
  });
  const kept = await tools.store.openReads(proofId);
  expect(kept.swap!.run.executedSha256).toBe(kept.new!.run.executedSha256);
  expect(kept.swap!.controls?.map(c => c.run.hid?.what)).toEqual(['item']);
  expect(await finishProof(tools, ANNA, { proofId })).toMatchObject({ verdict: done.verdict, swap: done.swap });
  return { kept, done };
}

it.each(['swap', 'swap2', 'new', 'new2'] as const)('requires a lower count only in the column where %s asked for one', async when => {
  const { kept, done } = await withExtraCall(`if (flag.path) await api.asUser().requestJira(${COUNT});`, when);
  for (const name of ['swap', 'swap2', 'new'] as const) expect(kept[name]!.run.usedCount).toBe(name === when);
  // A count of zero cannot be lowered. The item replay alone cannot prove this column.
  expect(kept[when]!.run.jiraTotal).toBe(0);
  const missed = { result: 'NOT PROVEN', reason: 'control-not-caught' };
  // A count call in the second repair read binds the repair as much as one in the first.
  const repair = when === 'new' || when === 'new2';
  expect(done.verdict).toMatchObject(repair ? missed : same);
  expect(done.swap).toMatchObject(repair ? same : missed);
});

it.each(['swap', 'swap2', 'new', 'new2', 'old2'] as const)('keeps another retiring address in %s unread in each column that used it', async when => {
  const { kept, done } = await withExtraCall(`const path = flag.path;
  if (path) await api.asUser().requestJira(route\`/rest/api/3/\${path}?jql=project%20%3D%20DEMO&maxResults=1\`);`, when);
  expect(kept[when]?.clear).toBe(false);
  for (const [name, read] of Object.entries(kept)) expect(read.clear).toBe(name !== when);
  const unread = { result: 'NOT PROVEN', reason: 'not-pinned' };
  const repairOnly = when === 'new' || when === 'new2';
  expect(done.verdict).toMatchObject(repairOnly || when === 'old2' ? unread : same);
  expect(done.swap).toMatchObject(repairOnly ? same : unread);
});

it.each(['swap', 'swap2'] as const)('requires a count control when only %s asks for a count outside a pull request', async when => {
  const tools = bench(rust, { items: 110 });
  const files = backlog(`const flag = await (await api.asUser().requestJira(route\`/rest/api/3/myself\`)).json();
  if (flag.count) await api.asUser().requestJira(${COUNT});`);
  const proofId = await start(tools, { files, args: ['1'] });
  const done = await carryOn(tools, proofId, {
    before(step) {
      tools.jira.before = ({ path }) => path === '/rest/api/3/myself' ? json({ count: step === when }) : undefined;
    },
  });
  expect(done.steps.swap?.run.usedCount).toBe(when === 'swap');
  expect(done.steps.swap2?.run.usedCount).toBe(when === 'swap2');
  // A positive count can be lowered on the first read, but the code ignores it.
  const { swap } = await tools.store.openReads(proofId);
  expect(swap!.controls?.map(c => c.run.hid?.what)).toEqual(when === 'swap' ? ['item', 'count'] : ['item']);
  expect(done.verdict).toMatchObject(same);
  expect(done.swap).toMatchObject({ result: 'NOT PROVEN', reason: 'control-not-caught' });
});

it.each([false, true])('needs both address-only reads at finish and on reload (ran swap2: %s)', async complete => {
  const tools = bench(rust, { items: 110 });
  const hour = 3_600_000;
  tools.later(hour - (tools.clock() % hour) + 60_000);
  const book = vi.spyOn(tools.store, 'book');
  const settle = vi.spyOn(tools.store, 'settle');
  const proofId = await start(tools, { files: backlog(), args: ['1'] });
  const before = tools.jira.log.length;
  const steps = ['old', 'swap', 'new', 'old2', 'old3', 'swap2'] as const;
  let points = 0;
  for (const which of steps) {
    if (which === 'swap2' && !complete) break;
    const read = await runStep(tools, ANNA, { proofId, which });
    points += read.run.pointsEstimate;
  }
  const kept = await tools.store.openReads(proofId);
  expect(Boolean(kept.swap2)).toBe(complete);
  expect(kept.swap!.controls).toMatchObject([{ run: { requests: 0, pointsEstimate: 0 } }]);
  const finished = await finishProof(tools, ANNA, { proofId });
  expect(await finishProof(tools, ANNA, { proofId })).toEqual(finished);
  // One request and 50 issues per read. The whole check is booked even if it finishes early.
  expect(book.mock.calls.map(([booking]) => booking.points)).toEqual([6 * 51]);
  expect(points).toBe((complete ? 6 : 5) * 51);
  expect(settle.mock.calls).toEqual([[proofId, points]]);
  expect(tools.jira.log.length - before).toBe(complete ? 6 : 5);
  expect(finished.verdict).toMatchObject(same);
  expect(finished.swap).toMatchObject(complete ? same : { result: 'NOT PROVEN', reason: 'read-missing' });
});
