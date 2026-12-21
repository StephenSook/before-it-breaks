import { expect, it } from 'vitest';
import { getPatch } from '../src/deliver/page.ts';
import { proposeWork } from '../src/deliver/work-item.ts';
import { runSample } from '../src/mcp/run-check.ts';
import { applyPatch } from '../src/proof/patch.ts';
import { matchPull } from '../src/proof/pull-request.ts';
import { makeCalls } from '../src/resolvers/calls.ts';
import { desk } from './deliver-help.ts';
import { ANNA, bench, rust } from './help/app.ts';

const files = [{ path: 'src/page.js', text: `import api, { route } from '@forge/api';
export async function readTitle() {
  const r = await api.asUser().requestConfluence(route\`/wiki/rest/api/content/2097160\`);
  const data = await r.json();
  return data.title;
}
` }];
const why = /NOT PROVEN.*Jira only.*Confluence/;
const person = () => ANNA;

it('offers the Confluence repair and its exact patch without running the code', async () => {
  const { env, tools, input } = await desk(files);
  const calls = makeCalls({ tools: () => tools, sample: () => files });
  const pick = { scanId: input.scanId, callId: input.callId, level: 'cheap' as const };
  const repair = await calls.getRepair(person, pick);
  if (repair.kind !== 'patched') throw new Error(repair.message);
  const patch = await getPatch(env, pick);
  expect(patch.diff).toMatch(/^NOT PROVEN.*recorded.*Confluence/i);
  expect(patch.diff).toBe(repair.diff);
  expect(applyPatch(files, patch.diff)).toEqual(repair.files);
  expect(tools.jira.log).toEqual([]);
  const { preview } = await proposeWork(env, input);
  expect(preview).toContain('Replace a Confluence call');
  expect(preview).toContain('NOT PROVEN');
  expect(preview).toContain('recorded Confluence answers');
  expect(preview).not.toMatch(/Run a check on this Jira|Jira response header/);
});

it('blocks every Confluence proof before asking for input, making calls or saving a check', async () => {
  const tools = bench(rust);
  const calls = makeCalls({ tools: () => tools, sample: () => files });
  const { scanId, report } = await calls.startScan(person, { source: { kind: 'files', files } });
  const callId = (report.calls[0] ?? report.reportOnly[0])!.id;
  for (const extra of [{}, { scope: 'call' }, { play410: true }]) {
    const input = { scanId, callId, args: [], level: 'cheap', app: 'Page', ...extra };
    await expect(calls.bestInput(person, input)).rejects.toThrow(why);
    await expect(calls.startProof(person, input)).rejects.toThrow(why);
  }
  expect(tools.jira.log).toEqual([]);
  expect(tools.lines.map(line => line.step)).toEqual(['scan']);
});

it('marks a Confluence pull request as uncheckable before the input picker', () => {
  const report = rust.scan(files);
  const callId = (report.calls[0] ?? report.reportOnly[0])!.id;
  const base = { commit: 'b'.repeat(40), label: 'base', found: 1, files, skipped: [] };
  const head = { ...base, commit: 'a'.repeat(40), files: [{ ...files[0]!, text: files[0]!.text.replace('/rest/api/content/', '/api/v2/pages/') }] };
  const pull = matchPull(rust, report, { url: 'https://github.com/org/project/pull/1', base, head });
  expect(pull.versions[callId]).toMatchObject({ refused: expect.stringMatching(/Jira only.*Confluence/) });
});

it('refuses a Confluence sample from the agent before choosing a board', async () => {
  const { tools, env } = await desk(files);
  tools.sample = () => files;
  expect(await runSample(env, '1')).toMatchObject({ result: 'NOT PROVEN', say: expect.stringMatching(/Jira only.*Confluence/) });
  expect(tools.jira.log).toEqual([]);
});
