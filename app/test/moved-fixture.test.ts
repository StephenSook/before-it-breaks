import { readFileSync } from 'node:fs';
import { expect, it } from 'vitest';
import { reach } from '../../ui/test/states.ts';
import { approveWork, proposeWork } from '../src/deliver/work-item.ts';
import { makeCalls } from '../src/resolvers/calls.ts';
import { desk, key, projectId } from './deliver-help.ts';
import { ANNA } from './help/app.ts';

it('hands a moved check from the page to the approved work item', async () => {
  const files = ['manifest.yml', 'src/index.js'].map(path => ({
    path, text: readFileSync(new URL('../../tests/fixtures/moved/' + path, import.meta.url), 'utf8'),
  }));
  const { env, tools, fields } = await desk(files);
  tools.jira.set({ items: 75 });
  const calls = makeCalls({ tools: () => tools, sample: () => [] });
  const person = () => env.person;
  const { flow } = await reach('film', 'open', { wrap: inner => ({
    ...inner,
    startScan: input => calls.startScan(person, input),
    getRepair: input => calls.getRepair(person, input),
    bestInput: input => calls.bestInput(person, input),
    startProof: input => calls.startProof(person, input),
    runStep: input => calls.runStep(person, input),
    walkStep: input => calls.walkStep(person, input),
    finishProof: input => calls.finishProof(person, input),
    proposeWork: input => proposeWork(env, input),
    approveWork: input => approveWork(env, input),
  }) });
  await flow.scan({ kind: 'files', files });
  await flow.toPick();
  await flow.prove();
  expect(flow.state.proof?.moved).toMatchObject({ app: 25, repaired: 75, counted: 75 });
  flow.go('change');
  flow.go('hand');
  await flow.proposeWork();
  expect(flow.state.work).toMatchObject({ at: 'proposed', preview: expect.stringContaining('25 | not checked | 75 | 75') });
  await flow.approveWork();
  expect(flow.state.work).toMatchObject({ at: 'made', key });
  expect(JSON.stringify(fields.description)).toContain('"table"');
});

it.each([true, false])('checks the moved fixture and makes a work item (include proof id %s)', async withProof => {
  const files = ['manifest.yml', 'src/index.js'].map((path) => ({
    path, text: readFileSync(new URL('../../tests/fixtures/moved/' + path, import.meta.url), 'utf8'),
  }));
  const { env, tools, fields } = await desk(files);
  tools.jira.set({ items: 75 });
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

  const { preview, proposalId } = await proposeWork(env, { ...target, projectId, ...(withProof ? { proofId } : {}) });
  expect(preview).toContain('This call already moved to GET /rest/software/1.0/board/{boardId}/backlog.');
  expect(preview).toContain(withProof ? '25 | not checked | 75 | 75' : 'Nothing was checked.');
  expect(preview).not.toMatch(/retiring|Atlassian stops|Where the date comes from/);
  expect(await approveWork(env, { proposalId })).toMatchObject({ key });
  expect(fields).not.toHaveProperty('duedate');
});
