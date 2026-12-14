import { readFileSync } from 'node:fs';
import { expect, it } from 'vitest';
import { makeCalls } from '../src/resolvers/calls.ts';
import { ANNA, bench, rust } from './help/app.ts';

it('checks the moved fixture through the folder reader, repair and proof', async () => {
  const files = ['manifest.yml', 'src/index.js'].map((path) => ({
    path, text: readFileSync(new URL('../../tests/fixtures/moved/' + path, import.meta.url), 'utf8'),
  }));
  const tools = bench(rust, { items: 75 });
  const calls = makeCalls({ tools: () => tools, sample: () => [] });
  const person = () => ANNA;
  const { scanId, report } = await calls.startScan(person, { source: { kind: 'files', files } });
  expect(report.skipped).toEqual([]);
  expect(report.calls).toHaveLength(1);
  expect(report.calls[0]?.alreadyMoved).toBe(true);
  const target = { scanId, callId: report.calls[0]!.id };
  const repair = await calls.getRepair(person, { ...target, level: 'cheap' });
  expect(repair).toMatchObject({ kind: 'patched', mustCatch: ['item', 'count'] });
  const picked = await calls.bestInput(person, target);
  if ('none' in picked) throw new Error(picked.none);
  const start = await calls.startProof(person, { ...target, level: 'cheap', app: 'Queue size', args: picked.args });
  if (!('proofId' in start)) throw new Error(start.refused);
  const { proofId } = start;
  for (const which of ['old', 'new']) await calls.runStep(person, { proofId, which });
  await calls.walkStep(person, { proofId });
  const done = await calls.finishProof(person, { proofId });
  expect(done.moved).toEqual({ result: 'differs', app: 25, repaired: 75, counted: 75 });
  expect(done.receipt).toBeUndefined();
});
