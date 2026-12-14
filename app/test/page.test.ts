import { expect, it, vi } from 'vitest';
import { catalogue } from '../../packages/catalogue/src/index.ts';
import { bridgeCalls } from '../../ui/src/calls.ts';
import { Flow, readsOf } from '../../ui/src/flow.ts';
import { why } from '../../ui/src/words.ts';
import { makeCalls, type Calls } from '../src/resolvers/calls.ts';
import { ANNA, bench, rust, sample } from './help/app.ts';
import { authenticationError } from './help/jira.ts';

// The real page's own journey, without a browser, on our real page calls. Only Jira and storage are pretend.

vi.setConfig({ testTimeout: 60_000 });

function open() {
  const tools = bench(rust, { boards: [{ id: 1, name: 'Board one', items: 4641 }, { id: 2, name: 'Board two', items: 7 }, { id: 3, name: 'Board three', items: 'none' }] });
  const calls = makeCalls({ tools: () => tools, sample: () => structuredClone(sample) });
  // What the bridge does: JSON goes over, JSON comes back.
  const invoke = async (name: string, input: unknown) => JSON.parse(JSON.stringify(await (calls[name as keyof Calls] as (person: () => typeof ANNA, input: unknown) => Promise<unknown>)(() => ANNA, JSON.parse(JSON.stringify(input)))));
  return { tools, flow: new Flow(bridgeCalls(invoke), { project: null, entries: catalogue.entries }) };
}

it('finds, picks the board, proves, and hides one item again', async () => {
  const { tools, flow } = open();
  await flow.scan({ kind: 'sample' });
  expect(flow.state.said.text).toBe('1 of 3 Jira calls stops working on 30 January 2027. 5 files read.');
  await flow.toPick();
  expect(flow.state.input).toMatchObject({ items: 4641, label: 'Board one' });
  await flow.prove();
  const proof = flow.state.proof!;
  expect([proof.reads.old?.shown, proof.reads.swap?.shown, proof.reads.new?.shown, proof.counted]).toEqual([4641, null, 4641, 4641]);
  expect([proof.verdict?.result, proof.swap?.result, proof.missing, proof.notFinished]).toEqual(['SAME', 'DIFFERENT', [], false]);
  expect(Object.keys(proof.reads)).toEqual(['old', 'swap', 'new', 'old2', 'old3', 'swap2']);
  await flow.hideOne();
  expect(flow.state.proof?.hidden).toEqual({ short: 4640, caught: true });
  expect(tools.jira.log.every(({ method }) => method === 'GET')).toBe(true);
});

it('shows "Allow access" to a person who has never allowed the app, and goes on after the yes', async () => {
  const { tools, flow } = open();
  await flow.scan({ kind: 'sample' });
  tools.jira.before = () => {
    throw authenticationError();
  };
  await flow.toPick();
  expect(flow.state.stop).toEqual({ kind: 'allow' });
  tools.jira.before = undefined;
  await flow.retry();
  expect(flow.state.stop).toBeNull();
  await flow.prove();
  expect(flow.state.proof?.verdict?.result).toBe('SAME');
});

it.each([
  [403, '/rest/agile/1.0/board/1/', /^You can't open this board\.$/],
  [429, '/rest/agile/1.0/board/1/', /^Jira asked us to slow down\. Wait a minute\.$/],
  [410, '/rest/agile/1.0/board/1/', /^This site answered 410 at \d\d:\d\d UTC\. Atlassian has switched this call off here\.$/],
  [404, '/rest/agile/1.0/board/1/', /^This old call no longer answers\.$/],
  [401, '/rest/agile/1.0/board/1/', /^This old call no longer answers\.$/],
  // The new call says the same, so it is the board and not the call.
  [404, '/1.0/board/1/', /^You can't open this board\.$/],
  [500, '/rest/agile/1.0/board/1/', /^A read failed, so there is nothing to compare\.$/],
] as const)('%i from %s has its own line on the page, and the backend says no more than that', async (status, place, line) => {
  const { tools, flow } = open();
  await flow.scan({ kind: 'sample' });
  await flow.toPick();
  tools.jira.before = ({ path }) => (path.includes(place) ? { status, headers: {}, body: '{}' } : undefined);
  await flow.prove();
  const proof = flow.state.proof!;
  expect(proof.verdict?.result).toBe('NOT PROVEN');
  const { say } = why(proof.verdict!.reason as Parameters<typeof why>[0], readsOf(proof));
  expect(say).toMatch(line);
  // Both sides work it out by themselves, and they must never say different things about the call.
  const claim = /switched this call off here|no longer answers/;
  expect(claim.exec(proof.verdict!.say)?.[0]).toBe(claim.exec(say)?.[0]);
  expect(flow.state.gone).toBe(status === 410);
});
