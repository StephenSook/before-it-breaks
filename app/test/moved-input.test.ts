import { expect, it } from 'vitest';
import { makeCalls } from '../src/resolvers/calls.ts';
import { ANNA, bench, rust } from './help/app.ts';

const asUser = () => ANNA;

async function pick(input: string, request: string, items: number) {
  const tools = bench(rust, { items });
  const calls = makeCalls({ tools: () => tools, sample: () => [] });
  const text = `import api, { route } from '@forge/api';
export async function list(${input}) {
  const reply = await api.asUser().requestJira(${request});
  const page = await reply.json();
  return { found: page.issues.length };
}`;
  const { scanId, report } = await calls.startScan(asUser, { source: { kind: 'files', files: [{ path: 'src/list.js', text }] } });
  expect(report.calls[0]?.alreadyMoved).toBe(true);
  const target = { scanId, callId: report.calls[0]!.id };
  await expect(calls.bestInput(asUser, { ...target, scope: 'call' })).rejects.toThrow('Run the app code');
  const choice = await calls.bestInput(asUser, target);
  if ('none' in choice) throw new Error(choice.none);
  const started = await calls.startProof(asUser, { ...target, args: choice.args, level: 'cheap', app: 'list' });
  if (!('proofId' in started)) throw new Error(started.refused);
  const { proofId } = started;
  for (const which of ['old', 'new']) await calls.runStep(asUser, { proofId, which });
  expect((await calls.walkStep(asUser, { proofId })).done).toBe(true);
  return { args: choice.args, end: await calls.finishProof(asUser, { proofId }) };
}

it('runs a fixed search with no argument through the page calls', async () => {
  const { args, end } = await pick('', 'route`/rest/api/3/search/jql?jql=project%3DTEST&maxResults=20`', 80);
  expect(args).toEqual([]);
  expect(end.moved).toEqual({ result: 'differs', app: 20, counted: 80, repaired: 80 });
});
it('lets a small board reach the one-page result', async () => {
  const { end } = await pick('boardId', 'route`/rest/software/1.0/board/${boardId}/backlog?maxResults=50`', 5);
  expect(end.moved).toEqual({ result: 'NOT PROVEN', why: 'Try a list with more than one page.' });
});
