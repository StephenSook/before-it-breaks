import { renderToStaticMarkup } from 'react-dom/server';
import { expect, it, vi } from 'vitest';
import { CHECKER_URL, MAX_RECEIPT_LENGTH } from '@bib/contracts';
import { View } from '../src/App.tsx';
import { offersCalls } from '../src/flow.ts';
import { loadSquare, squareOf } from '../src/square.ts';
import { reach, type Reached } from './states.ts';

const source = { kind: 'pull-request', url: 'https://github.com/example/list/pull/12' } as const;
const draw = ({ flow, site }: Reached) => renderToStaticMarkup(<View state={flow.state} flow={flow} site={site} />).replaceAll('&#x27;', "'");

it("keeps the pull request's version through the reads, hidden test, receipt and work item", async () => {
  const generated = vi.fn();
  const run = await reach('pull', 'open', { wrap: (calls) => ({
    ...calls, getRepair: generated, previewPull: generated, pullState: generated,
  }) });
  const { flow } = run;
  const said: string[] = [];
  flow.subscribe(() => said.push(flow.state.said.text));
  await flow.scan(source);
  expect(draw(run)).toContain('#12');
  expect(draw(run)).toContain('9d2e4f6a');
  await flow.toPick();
  expect(draw(run)).not.toContain('name="level"');
  await flow.prove();
  expect(flow.state.proof).toMatchObject({ counted: 4641, countDone: true, verdict: { result: 'SAME', control: 'caught' } });
  expect(draw(run)).toContain("The pull request's version");
  expect(draw(run)).toContain('Counted one by one');
  expect(said).toContain("The pull request's version: 4,641.");
  await flow.hideOne();
  expect(draw(run)).toContain('Caught.');
  flow.putBack();
  await flow.next('change');
  expect(flow.state.stage).toBe('receipt');
  expect(draw(run)).toContain('9d2e4f6a');
  flow.go('hand');
  expect(draw(run)).toContain('Make a Jira work item');
  expect(draw(run)).not.toMatch(/Repaired|Get the patch|Open a pull request/);
  expect(generated).not.toHaveBeenCalled();
});

it('stops at the exact function refusal and can still check the next call', async () => {
  const refused = 'We could not find this function in the pull request.';
  const run = await reach('two-calls', 'open', { wrap: (calls) => ({
    ...calls, startScan: async input => {
      const scan = await calls.startScan(input);
      scan.pullRequest!.versions[scan.report.calls[0]!.id] = { refused };
      return scan;
    },
  }) });
  const { flow } = run;
  await flow.scan(source);
  await flow.toPick();
  expect(draw(run)).toMatch(/not proven/i);
  expect(draw(run)).toContain(refused);
  expect(draw(run)).not.toMatch(/Compare the calls only|Ask my Jira/);
  expect(offersCalls(flow.state)).toBe(false);
  expect(flow.state.input).toBeNull();
  await flow.nextCall();
  await flow.prove();
  expect(flow.state.proof?.verdict?.result).toBe('SAME');
  expect(draw(run)).not.toContain('Check the next call');
});

it('never offers a generated change on a different answer', async () => {
  const run = await reach('different', 'open');
  await run.flow.scan(source);
  await run.flow.toPick();
  await run.flow.prove();
  expect(draw(run)).toContain('Different answer');
  expect(draw(run)).toContain("The pull request's version");
  expect(draw(run)).not.toMatch(/Repaired|See the change/);
});

it('shows the reason the pull request could not run', async () => {
  const say = 'The pull request uses a helper we cannot run.';
  const run = await reach('read-failed', 'open', { wrap: (calls) => ({
    ...calls, finishProof: async input => {
      const result = await calls.finishProof(input);
      return { ...result, verdict: { ...result.verdict, say } };
    },
  }) });
  await run.flow.scan(source);
  await run.flow.toPick();
  await run.flow.prove();
  expect(draw(run)).toContain('Not proven');
  expect(draw(run)).toContain(say);
});

it('keeps raw failures out of the refusal and never replaces a missing pull request', async () => {
  const run = await reach('pull', 'open', { wrap: (calls) => ({
    ...calls, startScan: async () => { throw new Error('HTTP 404'); },
  }) });
  await run.flow.scan(source);
  expect(draw(run)).toContain('pull request');
  expect(draw(run)).not.toContain('HTTP 404');
  expect(run.flow.state.scan).toBeNull();
});

it('stops when the scan came back without a pull request version', async () => {
  const run = await reach('pull', 'open', { wrap: (calls) => ({
    ...calls, startScan: () => calls.startScan({ source: { kind: 'sample' } }),
  }) });
  await run.flow.scan(source);
  expect(draw(run)).toContain("We could not read the pull request's version.");
  expect(run.flow.state.scan).toBeNull();
});

it('makes a square for the full length of a signed pull request link', async () => {
  await loadSquare();
  expect(squareOf(CHECKER_URL + 'a'.repeat(MAX_RECEIPT_LENGTH))?.path).toContain('M');
});
