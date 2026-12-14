import { expect, it } from 'vitest';
import { getPatch, startScan } from '../src/deliver/page.ts';
import { proposeWork } from '../src/deliver/work-item.ts';
import { BEN, sample } from './help/app.ts';
import { desk } from './deliver-help.ts';

it('carries the resolved commit from the real scan call to the patch and item', async () => {
  const { env, as, input } = await desk();
  const commit = '1234567' + 'a'.repeat(33);
  env.repo = async () => ({ commit, files: sample, skipped: [], found: sample.length, label: 'local' });
  const { scanId } = await startScan(env, { source: { kind: 'repo', ref: 'refs/tags/v2', url: 'https://github.com/example/sample' } });
  const patch = await getPatch(env, { scanId, callId: input.callId, level: 'cheap' });
  expect(patch.note).toContain('commit ' + commit);
  expect(patch.note).toContain('refs/tags/v2');
  expect((await proposeWork(env, { ...input, scanId })).preview).toContain(patch.note);
  await expect(getPatch(as(BEN), { scanId, callId: input.callId, level: 'cheap' })).rejects.toThrow();
});
