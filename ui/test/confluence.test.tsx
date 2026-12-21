import { renderToStaticMarkup } from 'react-dom/server';
import { expect, it } from 'vitest';
import { View } from '../src/App.tsx';
import { offersCalls } from '../src/flow.ts';
import { listening, reach, type Reached } from './states.ts';

const note = 'NOT PROVEN. Checked on recorded Confluence answers from our test site, not yours. Page and blog post IDs only.';
const draw = ({ flow, site }: Reached) => renderToStaticMarkup(<View state={flow.state} flow={flow} site={site} />);

async function scan(asked: string[]) {
  let id = '';
  const run = await reach('two-calls', 'open', { wrap: (calls) => listening(asked)({
    ...calls,
    startScan: async input => {
      const result = await calls.startScan(input);
      const first = result.report.calls[0]!;
      id = first.id;
      first.caller = 'requestConfluence';
      first.call = { family: 'confluence', which: 'confluence', method: 'GET', path: '/wiki/rest/api/content/123', entryId: 'GET /wiki/rest/api/content/{id}' };
      return result;
    },
    getRepair: async input => {
      if (input.callId !== id) return calls.getRepair(input);
      if (input.level === 'fallback') return { kind: 'refused', code: 'X5', message: 'Use the first repair.' };
      const patch = await calls.getRepair(input);
      if (patch.kind === 'refused') throw Error(patch.message);
      return { ...patch, recipe: 'C1', usesApproximate: false, holdsTotal: false, diff: note + '\n\n--- a/app.js\n+++ b/app.js\n@@ -1 +1 @@\n-/wiki/rest/api/content/123\n+/wiki/api/v2/pages/123\n' };
    },
  }) });
  await run.flow.scan({ kind: 'files', files: [{ path: 'app.js', text: '' }] });
  return run;
}

it('shows the Confluence patch and its limit without asking Jira for a board or proof', async () => {
  const asked: string[] = [];
  const run = await scan(asked);
  const { flow } = run;
  expect(draw(run)).toContain('Atlassian calls');
  await flow.toPick();
  expect(flow.state.stage).toBe('change');
  expect(draw(run)).toContain(note);
  expect(draw(run)).toContain('Get the patch');
  expect(draw(run)).toContain('Hand it over');
  expect(offersCalls(flow.state)).toBe(false);
  await flow.prove();
  await flow.callsOnly();
  await flow.playSwitchOff();
  expect(flow.state.proof).toBeNull();
  expect(asked).not.toContain('bestInput');
  expect(asked).not.toContain('startProof');
  flow.go('hand');
  expect(draw(run)).toContain(note);
  expect(draw(run)).toContain('Make a Jira work item');
  expect(draw(run)).not.toMatch(/Open a pull request|Show the receipt/);
  await flow.nextCall();
  expect(flow.state.stage).toBe('pick');
  expect(asked).toContain('bestInput');
});
