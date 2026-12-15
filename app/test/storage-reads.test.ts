import { expect, it, vi } from 'vitest';
import type { RunRecord } from '@bib/contracts';
import { runStep, walkStep } from '../src/proof/check.ts';
import { makeStore } from '../src/store/index.ts';
import { ANNA, bench, prove, rust, sample, start, type Bench } from './help/app.ts';
import { readBy } from './help/reads.ts';

// Forge gives every app 0.1 GB of storage reads in a month, and a read that finds nothing counts as 1 KB. So nothing is
// read that the step has no use for. Each test also shows that the value is still there for the step that needs it.

vi.setConfig({ testTimeout: 60_000 });

const answers = (names: string[]): string[] => names.filter((name) => /^answer:[^:]+:(?:old|swap|new)\d?$/.test(name));

async function half(): Promise<{ tools: Bench; proofId: string }> {
  const tools = bench(rust);
  const proofId = await start(tools, { files: sample, args: ['1'] });
  for (const which of ['old', 'swap', 'new'] as const) await runStep(tools, ANNA, { proofId, which });
  return { tools, proofId };
}

it('a new read does not open the answers of the reads before it, and the verdict still gets them', async () => {
  const { tools, proofId } = await half();
  const { names, value } = await readBy(tools.kv, () => runStep(tools, ANNA, { proofId, which: 'old2' }));
  expect(value.run.state).toBe('ok');
  expect(names).toContain(`proof:${proofId}:read:old`);
  // The only one is its own: somebody else may have made this read a moment ago.
  expect(answers(names).filter((name) => !name.endsWith(':old2'))).toEqual([]);
  const count = await readBy(tools.kv, () => walkStep(tools, ANNA, { proofId }));
  expect([count.value.items, answers(count.names)]).toEqual([4641, []]);

  const whole = bench(rust);
  expect((await prove(whole, { files: sample, args: ['1'] })).verdict).toMatchObject({ result: 'SAME', control: 'caught' });
});

it('a read that is made already comes back with what only its own answer holds', async () => {
  const tools = bench(rust, { items: 4641 });
  tools.jira.before = ({ path }) => (path.includes('/backlog') ? { status: 500, headers: {}, body: '{}' } : undefined);
  const proofId = await start(tools, { files: sample, args: ['1'] });
  const first = await runStep(tools, ANNA, { proofId, which: 'old' });
  expect(first.run.failures[0]?.path).toContain('/board/1/backlog');
  const again = await readBy(tools.kv, () => runStep(tools, ANNA, { proofId, which: 'old' }));
  expect(again.value.run.failures).toEqual(first.run.failures);
  expect(answers(again.names)).toEqual([`answer:${proofId}:old`]);
});

it('asks for the live demonstrations only when there can be one', async () => {
  const { tools, proofId } = await half();
  const shows = (names: string[]) => names.filter((name) => name.includes(':show:')).length;
  const early = bench(rust);
  const id = await start(early, { files: sample, args: ['1'] });
  expect(shows((await readBy(early.kv, () => runStep(early, ANNA, { proofId: id, which: 'old' }))).names)).toBe(0);
  expect(shows((await readBy(tools.kv, () => runStep(tools, ANNA, { proofId, which: 'old2' }))).names)).toBe(3);
});

it('the end of a check deletes the answers without reading them first', async () => {
  const { kv } = bench(rust);
  const store = makeStore(kv, () => 1);
  const run = { which: 'old', answerText: '["n","4641"]', state: 'ok', failures: [], wantedWrites: [], refusals: [] } as unknown as RunRecord;
  await store.saveRead('p', 'old', { run, shown: 4641 });
  const verdict = { result: 'SAME', reason: 'same', say: 'x', cautions: [], scope: 'code', control: 'caught' } as const;
  const { names } = await readBy(kv, () => store.saveEnd('p', { verdict: { ...verdict, cautions: [] }, swap: { ...verdict, cautions: [] }, held: true }));
  expect(answers(names)).toEqual([]);
  expect(kv.keys().filter((key) => key.startsWith('answer:'))).toEqual([]);
});
