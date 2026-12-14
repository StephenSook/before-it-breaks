import { expect, it, vi } from 'vitest';
import { ANNA, bench, prove, rust, sample } from './help/app.ts';
import { runStep } from '../src/proof/check.ts';

vi.setConfig({ testTimeout: 90_000 });

/** The old address with the header that we want. The pretend Jira sends the real one by itself, so a plain case takes it away. */
function saying(sunset: string | undefined) {
  const tools = bench(rust, { items: 101 });
  const ask = tools.ask;
  tools.ask = async (request) => {
    const answer = await ask(request);
    if (!request.path.startsWith('/rest/agile/1.0/board/1/backlog')) return answer;
    const others = Object.fromEntries(Object.entries(answer.headers).filter(([name]) => name.toLowerCase() !== 'sunset')) as Record<string, string>;
    return { ...answer, headers: { ...others, ...(sunset === undefined ? {} : { Sunset: sunset }) } };
  };
  return tools;
}

it("gives the day that this site's own answer says, with the old read only, and keeps it for a reload", async () => {
  const tools = saying('Sat, 30 Jan 2027 00:00:00 GMT');
  const done = await prove(tools, { files: sample, args: ['1'] });
  expect(done.steps.old?.sunset).toBe('2027-01-30');
  expect([done.steps.new?.sunset, done.steps.swap?.sunset]).toEqual([undefined, undefined]);
  expect((await runStep(tools, ANNA, { proofId: done.proofId, which: 'old' })).sunset).toBe('2027-01-30');
  expect(done.verdict.result).toBe('SAME');
});

it.each([['no header', undefined], ['a header that is no date', 'soon']])('says nothing with %s', async (_name, header) => {
  const done = await prove(saying(header), { files: sample, args: ['1'] });
  expect(done.steps.old).not.toHaveProperty('sunset');
  expect(done.verdict.result).toBe('SAME');
});

it('says nothing in a simulated check, because no site said it', async () => {
  const done = await prove(saying('Sat, 30 Jan 2027 00:00:00 GMT'), { files: sample, args: ['1'], play410: true });
  expect(done.steps.old).not.toHaveProperty('sunset');
});
