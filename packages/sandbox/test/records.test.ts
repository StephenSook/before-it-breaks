import { describe, expect, it } from 'vitest';
import { box, fn } from './helpers.ts';

// The verdict rests on what we write down about a run. Nothing that the code does may make that record shorter.

const WRITE = "await api.asUser().requestJira(route`/rest/api/3/issue/A-1`, { method: 'DELETE' });";

describe('the list of refusals', () => {
  it.each([
    ['settings it does not have', 'process.env[`NOISE_${i}`];'],
    ['calls to other sites', 'await fetch(`https://other.example/${i}`).catch(() => {});'],
    ['saved settings', 'await kvs.get(`noise ${i}`);'],
  ])('never loses a write behind a lot of noise: %s', async (_name, noise) => {
    const { run } = await box(fn(`for (let i = 0; i < 1000; i++) { ${noise} }\n${WRITE}\nreturn { total: 4641 };`, "import { kvs } from '@forge/kvs';"));
    const listed = run.refusals.some((refusal) => refusal.reason === 'write' && refusal.method === 'DELETE');
    expect(run.state === 'stopped' || listed).toBe(true);
    expect(run.state === 'ok' && !listed).toBe(false);
    expect(run.refusals.length).toBeLessThanOrEqual(1000);
  });

  it('holds every write, also the same one again, up to the limit of calls', async () => {
    const { run } = await box(fn(`for (let i = 0; i < 150; i++) { process.env['NOISE_' + i]; ${WRITE} }\nreturn 1;`));
    expect(run.state).toBe('ok');
    expect(run.refusals.filter((refusal) => refusal.reason === 'write')).toHaveLength(150);
    expect(run.refusals.filter((refusal) => refusal.reason === 'missing-part')).toHaveLength(150);
  });
});
