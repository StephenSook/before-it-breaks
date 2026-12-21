import { describe, expect, it } from 'vitest';
import type { PageCalls } from '@bib/contracts';
import { InputError } from '../src/input/index.ts';
import { ownerOf } from '../src/proof/check.ts';
import { argsSha256 } from '../src/proof/hash.ts';
import { makeCalls } from '../src/resolvers/calls.ts';
import { ANNA, bench, BEN, carryOn, rust, sample, start } from './help/app.ts';
import { authenticationError } from './help/jira.ts';
import { pretendSpaces } from './help/spaces.ts';

// The calls of the page: what comes in is checked, and what goes out is a result or one plain sentence.

function page(tools = bench(rust, { boards: [{ id: 1, name: 'Board one', items: 4641 }] })) {
  return { tools, calls: makeCalls({ tools: () => tools, sample: () => structuredClone(sample) }) };
}
const anna = () => ANNA;
const ID = '00000000-0000-4000-8000-000000000000';
const WRONG = 'The page sent something that we do not understand. Reload the page and try again.';
const OURS = 'Something went wrong on our side. Nothing in Jira was changed. Try again.';
const UNKNOWN_FUNCTION = 'We could not tell which function the app runs.';

async function said(run: () => Promise<unknown>): Promise<string> {
  const error = await run().then(() => new Error('it answered'), (found: Error) => found);
  // The page shows the message. The stack would show our code.
  expect(error.stack).toBe(error.message === 'it answered' ? error.stack : error.message);
  return error.message;
}

describe('what the page sends', () => {
  const file = { path: 'a.js', text: '' };
  const rows: [keyof ReturnType<typeof makeCalls>, unknown[]][] = [
    ['startScan', [undefined, null, 5, 'x', [], {}, { source: null }, { source: { kind: 'other' } }, { source: { kind: 'files' } }, { source: { kind: 'files', files: [5] } },
      { source: { kind: 'files', files: [{ path: 5, text: '' }] } }, { source: { kind: 'files', files: [{ path: 'a.js' }] } }, { source: { kind: 'files', files: [{ path: '../a.js', text: '' }] } },
      { source: { kind: 'files', files: [{ path: '/etc/a.js', text: '' }] } }, { source: { kind: 'files', files: [{ path: 'a\0.js', text: '' }] } }, { source: { kind: 'files', files: [{ path: 'a'.repeat(301), text: '' }] } },
      { source: { kind: 'repo', url: 5, ref: 'main' } }]],
    ['getRepair', [{}, { scanId: 'scan:1', callId: 'x', level: 'cheap' }, { scanId: ID, callId: 5, level: 'cheap' }, { scanId: [ID], callId: 'x', level: 'cheap' }]],
    ['bestInput', [{}, { scanId: `${ID}:part:1`, callId: 'x' }, { scanId: ID }]],
    ['startProof', [{}, { scanId: ID, callId: 'x', args: 'no list', level: 'cheap', app: '' }, { scanId: ID, callId: 'x', args: Array.from({ length: 21 }), level: 'cheap', app: '' },
      { scanId: ID, callId: 'x', args: [], level: 'best', app: '' }, { scanId: ID, callId: 'x', args: [], level: 'cheap', app: 'a'.repeat(25) }, { scanId: ID, callId: 'x', args: [], level: 'cheap', app: {} },
      { scanId: ID, callId: 'x', args: [], level: 'cheap', app: '', play410: 'yes' }, { scanId: ID, callId: 'x', args: [], level: 'cheap', app: '', play410: null }]],
    ['runStep', [{}, { proofId: ID }, { proofId: ID, which: 'OLD' }, { proofId: ID, which: ['old'] }, { proofId: ID.toUpperCase() + 'A', which: 'old' }, { proofId: { toString: () => ID }, which: 'old' },
      // The place of an item that a person picked: a whole number from 1, and only for the test that is shown.
      { proofId: ID, which: 'control', position: '7' }, { proofId: ID, which: 'control', position: 0 }, { proofId: ID, which: 'control', position: 1.5 }, { proofId: ID, which: 'control', position: 10_000_001 },
      { proofId: ID, which: 'control', position: null }, { proofId: ID, which: 'new', position: 7 }]],
    ['walkStep', [{}, { proofId: 5 }, { proofId: 'answer:x' }]],
    ['finishProof', [{}, { proofId: null }, { proofId: '' }]],
    ['practiceSpaces', [null, 5, { projectId: 10001 }, { projectId: '1/../myself' }, { projectId: '' }, { mineOnly: 'yes' }]],
    ['makePractice', [{}, { projectId: 10001 }, { projectId: '10001?x=1' }, { projectId: '1'.repeat(20) }, { projectId: '10001', batchId: 'batch' }, { projectId: '10001', batchId: null }]],
    ['removePractice', [{}, { batchId: 5 }, { batchId: 'practice' }, { batchId: [ID] }]],
  ];

  it.each(rows)('%s refuses what it does not understand, before it touches storage or Jira', async (name, inputs) => {
    const { tools, calls } = page();
    for (const input of inputs) expect([JSON.stringify(input), await said(() => calls[name](anna, input) as Promise<unknown>)]).toEqual([JSON.stringify(input), WRONG]);
    expect([tools.jira.log, tools.kv.keys().filter((key) => key !== 'salt')]).toEqual([[], []]);
    expect(file.path).toBe('a.js');
  });

  it('two files with one name and long inputs get their own sentence', async () => {
    const { calls } = page();
    expect(await said(() => calls.startScan(anna, { source: { kind: 'files', files: [file, file] } }))).toBe('Two files have the same name. Pick the folder again.');
    expect(await said(() => calls.startProof(anna, { scanId: ID, callId: 'x', args: ['a'.repeat(10_001)], level: 'cheap', app: '' }))).toBe('These inputs are too long.');
  });
});

describe('where the code comes from', () => {
  const source = { kind: 'repo', url: 'https://github.com/a/b', ref: '' };

  it('reads a public repository, finds the call in it and repairs it', async () => {
    const asked: unknown[] = [];
    const tools = bench(rust);
    const calls = makeCalls({
      tools: () => tools,
      sample: () => [],
      repo: async (...given) => {
        asked.push(given);
        return { files: structuredClone(sample), found: sample.length + 1, skipped: [{ path: 'logo.svg', why: 'Not code we read' }], commit: 'c'.repeat(40), label: 'github.com/a/b@HEAD' };
      },
    });
    const { scanId, report } = await calls.startScan(anna, { source });
    expect(asked).toEqual([['https://github.com/a/b', undefined]]);
    expect(report.calls).toHaveLength(2);
    expect(report.skipped).toContainEqual({ path: 'logo.svg', why: 'Not code we read' });
    expect(report.filesFound).toBe(report.filesRead + report.skipped.length);
    expect(await calls.getRepair(anna, { scanId, callId: report.calls[0]!.id, level: 'cheap' })).toMatchObject({ kind: 'patched' });
  });

  it('says in a plain sentence why a repository or a folder could not be read', async () => {
    const tools = bench(rust);
    const calls = makeCalls({ tools: () => tools, sample: () => [], repo: async () => { throw new InputError('not-found'); } });
    expect(await said(() => calls.startScan(anna, { source }))).toBe('We could not find that repository or version, or it is private.');
    const files = (path: string, text: string) => ({ source: { kind: 'files', files: [{ path, text }] } });
    expect(await said(() => calls.startScan(anna, files('a.css', 'a {}')))).toBe('We found no JavaScript or TypeScript we could read.');
    expect(await said(() => calls.startScan(anna, files('a.js', 'export default 1;')))).toBe('We found no Jira calls in the code we read.');
    expect(tools.kv.keys().filter((key) => key !== 'salt')).toEqual([]);
  });
});

describe('what the page gets', () => {
  it.each([
    ['export default async function (boardId) {', ''],
    ['export default async (boardId) => {', ''],
    ['export const backlogBrief = (async function backlogBrief(boardId) {', ');'],
    ['export const backlogBrief = (async function inner(boardId) {', ');'],
    ['export const backlogBrief = ((async (boardId) => {', '));'],
    ['export default (async (boardId) => {', ');'],
  ])('checks the module binding through the board picker in %s', async (declaration, suffix) => {
    const { tools, calls } = page(bench(rust, { boards: [{ id: 7, name: 'Pine', items: 101 }] }));
    const files = sample.map(file => file.path !== 'src/backlog.js' ? file : {
      ...file, text: file.text.trimEnd().replace('export async function backlogBrief(boardId) {', declaration) + suffix,
    });
    const { scanId, report } = await calls.startScan(anna, { source: { kind: 'files', files } });
    const callId = report.calls[0]!.id;
    const picked = await calls.bestInput(anna, { scanId, callId });
    if ('none' in picked) throw new Error(picked.none);
    expect(picked.args).toEqual(['7']);
    const started = await calls.startProof(anna, { scanId, callId, args: picked.args, level: 'cheap', app: 'Pine' });
    if ('refused' in started) throw new Error(started.refused);
    const { verdict, swap } = await carryOn(tools, started.proofId);
    expect(verdict).toMatchObject({ result: 'SAME', scope: 'code', control: 'caught' });
    expect(swap.result).toBe('DIFFERENT');
  }, 30_000);

  const pagedFactory = (param: string) => [{ path: 'issues.js', text: `import api, { route } from '@forge/api';
export const list = (id, ${param}) => async () => api.asUser().requestJira(route\`/rest/agile/1.0/board/\${id}/issue?startAt=\${startAt}\`);` }];

  it.each(['startAt', 'startAt = 0'])('refuses a factory with caller paging (%s) even if the picker is bypassed', async param => {
    const { tools, calls } = page();
    const files = pagedFactory(param);
    const { scanId, report } = await calls.startScan(anna, { source: { kind: 'files', files } });
    const input = { scanId, callId: report.calls[0]!.id };
    await expect(calls.bestInput(anna, input)).rejects.toThrow(UNKNOWN_FUNCTION);
    await expect(calls.startProof(anna, { ...input, args: ['7'], level: 'cheap', app: 'Pine' })).rejects.toThrow(UNKNOWN_FUNCTION);
    expect(tools.jira.log).toEqual([]);
  });

  it.each(['startAt', 'startAt = 0'])('does not supply zero for caller paging in a saved factory scan (%s)', async param => {
    const { tools, calls } = page();
    const files = pagedFactory(param);
    const report = rust.scan(files);
    const callId = report.calls[0]!.id;
    // A scan saved by the previous finder can still be opened for 24 hours.
    report.entries[callId] = { file: 'issues.js', fn: 'list', exported: true, params: [{ name: 'id', kind: 'board' }], factory: ['input', 'startAt'] };
    const owner = ownerOf(await tools.store.salt(), ANNA);
    const scanId = await tools.store.saveScan({ owner, files, report }, 'page');
    await expect(calls.startProof(anna, { scanId, callId, args: ['7'], level: 'cheap', app: 'Pine' })).rejects.toThrow('inputs that only you know');
    await expect(calls.bestInput(anna, { scanId, callId })).rejects.toThrow('inputs that only you know');
    expect(tools.jira.log).toEqual([]);
  });

  const factoryFiles = [{ path: 'issues.js', text: "import api, { route } from '@forge/api';\nexport const list = id => async () => api.asUser().requestJira(route`/rest/agile/1.0/board/${id}/issue`);" }];

  it('runs a returned closure with a Jira error check and a console statement', async () => {
    const tools = bench(rust, { items: 101 });
    const files = sample.map(file => ({
      ...file,
      text: file.text.replace('export async function backlogBrief(boardId) {', 'export const backlogBrief = boardId => async () => {')
        .replace('if (!answer.ok)', "console.log('Jira', answer.status);\n  if (!answer.ok)"),
    }));
    const proofId = await start(tools, { files, args: ['1'] });
    expect((await carryOn(tools, proofId)).verdict).toMatchObject({ result: 'SAME', control: 'caught' });
  }, 30_000);

  it.each([
    ['alone', ''],
    ['beside a same-name module function', 'function list() { return []; }'],
  ])('explains why a nested function cannot be picked or run %s', async (_, sibling) => {
    const { tools, calls } = page();
    const files = [{ path: 'issues.js', text: `import api, { route } from '@forge/api';
${sibling}
class Other {
  async list(boardId) {
    return api.asUser().requestJira(route\`/rest/agile/1.0/board/\${boardId}/issue\`);
  }
}` }];
    const { scanId, report } = await calls.startScan(anna, { source: { kind: 'files', files } });
    const input = { scanId, callId: report.calls[0]!.id };
    expect(await said(() => calls.bestInput(anna, input))).toBe(UNKNOWN_FUNCTION);
    expect(await said(() => calls.startProof(anna, { ...input, args: ['1'], level: 'cheap', app: 'Pine' }))).toBe(UNKNOWN_FUNCTION);
    expect(tools.jira.log).toEqual([]);
  });

  it.each([undefined, 0])('refuses a saved factory scan with version %s before Jira', async version => {
    const { tools, calls } = page();
    const report = rust.scan(factoryFiles);
    const callId = report.calls[0]!.id;
    Object.assign(report.entries[callId]!, { factoryVersion: version });
    const owner = ownerOf(await tools.store.salt(), ANNA);
    const scanId = await tools.store.saveScan({ owner, files: factoryFiles, report }, 'page');
    await expect(calls.bestInput(anna, { scanId, callId })).rejects.toThrow(/scan the app again/i);
    await expect(calls.startProof(anna, { scanId, callId, args: ['1'], level: 'cheap', app: 'Pine' })).rejects.toThrow(/scan the app again/i);
    expect(tools.jira.log).toEqual([]);
  });

  it.each([undefined, 0])('cannot resume or finish a saved factory proof with version %s', async version => {
    const { tools, calls } = page(bench(rust, { items: 101 }));
    const proofId = await start(tools, { files: factoryFiles, args: ['1'] });
    const owner = ownerOf(await tools.store.salt(), ANNA);
    const proof = (await tools.store.openProof(owner, proofId))!;
    Object.assign(proof.entry, { factoryVersion: version });
    await tools.store.saveProof(proof);
    const before = tools.jira.log.length;
    await expect(calls.runStep(anna, { proofId, which: 'old' })).rejects.toThrow(/scan the app again/i);
    await expect(calls.finishProof(anna, { proofId })).rejects.toThrow(/scan the app again/i);
    expect(tools.jira.log).toHaveLength(before);
  });

  it.each([
    ['an imported route alias', factoryFiles[0]!.text.replace('{ route }', '{ route as forgeRoute }').replace('route`', 'forgeRoute`')],
    ['an unnamed default', factoryFiles[0]!.text.replace('export const list =', 'export default')],
  ])('runs a direct factory scan with %s', async (_, text) => {
    const tools = bench(rust, { items: 101 });
    const proofId = await start(tools, { files: [{ path: 'issues.js', text }], args: ['1'] });
    const { verdict, swap } = await carryOn(tools, proofId);
    expect(verdict).toMatchObject({ result: 'SAME', control: 'caught' });
    expect(swap.result).toBe('DIFFERENT');
  }, 30_000);

  it.each([
    ['sprint', '42', ['sprint', '42', 0]],
    ['board', '27', ['27']],
  ] as const)('runs the returned closure for the picked %s in all three versions', async (kind, id, args) => {
    const { tools, calls } = page(bench(rust, { boards: [{ id: 27, name: 'Pine', items: 101 }], items: 101 }));
    tools.jira.before = ({ path }) => {
      if (path.startsWith('/rest/agile/1.0/board/27/sprint?')) {
        return { status: 200, headers: {}, body: JSON.stringify({ values: [{ id: 42, name: 'June' }], isLast: true }) };
      }
    };
    const read = `async () => api.asUser().requestJira(route\`/rest/agile/1.0/${kind}/\${id}/issue\`)`;
    const factory = kind === 'sprint'
      ? `export const issues = (kind, id, startAt) => ${read};`
      : `export function issues(id) { const load = ${read}; return load; }`;
    const files = [{ path: 'issues.js', text: `import api, { route } from '@forge/api';\n${factory}` }];
    const { scanId, report } = await calls.startScan(anna, { source: { kind: 'files', files } });
    const callId = report.calls[0]!.id;
    const picked = await calls.bestInput(anna, { scanId, callId });
    if ('none' in picked) throw new Error(picked.none);
    expect(picked).toMatchObject({ args: [id], label: kind === 'board' ? 'Pine' : 'June', items: 101 });
    const started = await calls.startProof(anna, { scanId, callId, args: picked.args, level: 'cheap', app: 'Pine' });
    if ('refused' in started) throw new Error(started.refused);
    const proof = await tools.store.openProof(ownerOf(await tools.store.salt(), ANNA), started.proofId);
    expect(proof?.args).toEqual(args);
    expect(proof?.list?.items).toBe(101);
    const { steps, verdict, swap } = await carryOn(tools, started.proofId);
    for (const which of ['old', 'swap', 'new'] as const) {
      expect(steps[which]?.run).toMatchObject({ state: 'ok', argsSha256: argsSha256(args), usedOld: which === 'old', usedNew: which !== 'old' });
    }
    expect(tools.jira.log).toContainEqual(expect.objectContaining({ path: `/rest/agile/1.0/${kind}/${id}/issue`, query: '' }));
    expect(swap.result).toBe('DIFFERENT');
    expect(verdict).toMatchObject({ result: 'SAME', scope: 'code', control: 'caught' });
  }, 30_000);

  it('requires one picked id before starting the returned closure', async () => {
    const { tools, calls } = page();
    const files = [{ path: 'issues.js', text: "import api, { route } from '@forge/api';\nexport const list = board => () => api.asUser().requestJira(route`/rest/agile/1.0/board/${board}/issue`);" }];
    const { scanId, report } = await calls.startScan(anna, { source: { kind: 'files', files } });
    for (const args of [[], ['7', '8'], ['undefined'], [{ board: '7' }]]) {
      await expect(calls.startProof(anna, { scanId, callId: report.calls[0]!.id, args, level: 'cheap', app: 'Pine' })).rejects.toThrow(/pick/i);
    }
    expect(tools.jira.log).toEqual([]);
  });

  it('stops before Jira for a returned closure that depends on module state, even if the picker is bypassed', async () => {
    const { tools, calls } = page();
    const files = [{ path: 'issues.js', text: `import api, { route } from '@forge/api';
let enabled = true;
export const list = board => async () => {
  if (!enabled) return [];
  return api.asUser().requestJira(route\`/rest/agile/1.0/board/\${board}/issue\`);
};` }];
    const { scanId, report } = await calls.startScan(anna, { source: { kind: 'files', files } });
    expect(report.calls[0]?.params.startAt.kind).toBe('none');
    const input = { scanId, callId: report.calls[0]!.id };
    await expect(calls.bestInput(anna, input)).rejects.toThrow(UNKNOWN_FUNCTION);
    await expect(calls.startProof(anna, { ...input, args: ['7'], level: 'cheap', app: 'Pine' })).rejects.toThrow(UNKNOWN_FUNCTION);
    expect(tools.jira.log).toEqual([]);
  });

  const withBoard = (param: string, setup = '') => sample.map(({ path, text }) => ({
    path,
    text: text.replace('backlogBrief(boardId) {', `backlogBrief(${param}) {${setup}`),
  }));
  const firstPage = withBoard('payload').map(({ path, text }) => ({
    path,
    text: text.replace('${boardId}', '${payload.boardId}').replace('waiting: page.total,', ''),
  }));

  it.each([
    ['a field in the parameter', withBoard('{ boardId }')],
    ['a local id', withBoard('payload', '\n  const boardId = payload.boardId;')],
    ['a field in the address', firstPage],
  ] as const)('checks the picked board with %s and hashes the object', async (_, files) => {
    const { tools, calls } = page(bench(rust, { boards: [{ id: 7, name: 'Pine', items: 101 }] }));
    tools.receipt = async ({ pins }) => pins.argsSha256;
    const { scanId, report } = await calls.startScan(anna, { source: { kind: 'files', files } });
    const callId = report.calls[0]!.id;
    const picked = await calls.bestInput(anna, { scanId, callId });
    if ('none' in picked) throw new Error(picked.none);
    expect(picked).toMatchObject({ args: ['7'], items: 101 });
    const started = await calls.startProof(anna, { scanId, callId, args: picked.args, level: 'cheap', app: 'Pine' });
    if ('refused' in started) throw new Error(started.refused);
    const proof = await tools.store.openProof(ownerOf(await tools.store.salt(), ANNA), started.proofId);
    const args = [{ boardId: '7' }];
    expect(proof?.args).toEqual(args);
    expect(proof?.list?.items).toBe(101);
    const done = await carryOn(tools, started.proofId);
    expect(done.verdict.result).toBe('SAME');
    expect(done.ended.receipt).toBe(argsSha256(args));
  });

  it('asks for a board only when the object has one field', async () => {
    const { calls } = page();
    const pick = async (param: string) => {
      const { scanId, report } = await calls.startScan(anna, { source: { kind: 'files', files: withBoard(param) } });
      return calls.bestInput(anna, { scanId, callId: report.calls[0]!.id });
    };
    expect(await said(() => pick('{ boardId, sprintId }'))).toBe('We can not choose what to ask for this function. It needs inputs that only you know.');
    expect(await pick('{ boardId }')).toMatchObject({ args: ['1'] });
  });

  it('the same sentence for something that is not there and for something of another person', async () => {
    const { calls } = page();
    const { scanId, report } = await calls.startScan(anna, { source: { kind: 'sample' } });
    const callId = report.calls[0]!.id;
    const ask = (person: typeof anna, id: string) => said(() => calls.getRepair(person, { scanId: id, callId, level: 'cheap' }));
    expect(await ask(anna, scanId)).toBe('it answered');
    expect(await ask(() => BEN, scanId)).toBe(await ask(() => BEN, ID));
    expect(await ask(() => BEN, ID)).toBe('We could not find these files. A scan can be used for 24 hours. Scan the app again.');
  });

  it('the files and the patches of our sample, and "2 of 4 calls"', async () => {
    const { calls } = page();
    const { scanId, report } = await calls.startScan(anna, { source: { kind: 'sample' } });
    expect([report.filesFound, report.filesRead, report.calls.length, report.otherAtlassianCalls]).toEqual([6, 6, 2, 2]);
    const second = report.calls[1]!;
    expect(second).toMatchObject({ file: 'src/no-epic.js', call: { which: '4', method: 'GET' }, reads: { total: 'number' }, unread: [] });
    expect(report.entries[second.id]).toMatchObject({ fn: 'noEpic', params: [{ kind: 'board' }] });
    expect(rust.offer(sample, second.id)).toEqual(['fallback']);
    expect(await calls.getRepair(anna, { scanId, callId: second.id, level: 'fallback' })).toMatchObject({
      kind: 'patched', recipe: 'A3', usesApproximate: false, mustCatch: ['item'], holdsTotal: true,
    });
    const repair = await calls.getRepair(anna, { scanId, callId: report.calls[0]!.id, level: 'cheap' });
    expect(repair).toMatchObject({ kind: 'patched', recipe: 'A2', usesApproximate: true, mustCatch: ['item', 'count'], holdsTotal: true });
    expect(await calls.getRepair(anna, { scanId, callId: report.calls[0]!.id, level: 'fallback' })).toMatchObject({ kind: 'refused', code: 'X5' });
    expect(await calls.bestInput(anna, { scanId, callId: report.calls[0]!.id })).toMatchObject({ args: ['1'], items: 4641, label: 'Board one' });
  });

  it('no answer text and no page token in any read', async () => {
    const { calls } = page();
    const { scanId, report } = await calls.startScan(anna, { source: { kind: 'sample' } });
    const started = (await calls.startProof(anna, { scanId, callId: report.calls[0]!.id, args: ['1'], level: 'cheap', app: 'Mine' })) as Extract<Awaited<ReturnType<PageCalls['startProof']>>, { proofId: string }>;
    for (const which of ['old', 'swap', 'new'] as const) {
      const step = await calls.runStep(anna, { proofId: started.proofId, which });
      expect(JSON.stringify(step)).not.toMatch(/answerText|DEMO-|Item \d/);
    }
  });

  it("a sentence that is ours when something breaks, and the log gets the kind of error and no word of it", async () => {
    const { tools, calls } = page();
    const broken = { ...tools, engine: { ...tools.engine, scan: () => { throw new TypeError('person@example.invalid is not a function'); } } };
    const message = await said(() => makeCalls({ tools: () => broken, sample: () => sample }).startScan(anna, { source: { kind: 'sample' } }));
    expect(message).toBe(OURS);
    expect(tools.lines.at(-1)).toEqual({ step: 'failed', kind: 'TypeError', at: expect.stringMatching(/^calls\.test\.ts:\d+:\d+$/) });
    expect(calls).toBeDefined();
  });

  it('the request for access exactly as Forge threw it, from every call that asks Jira', async () => {
    const { tools, calls } = page();
    const { scanId, report } = await calls.startScan(anna, { source: { kind: 'sample' } });
    const callId = report.calls[0]!.id;
    const started = (await calls.startProof(anna, { scanId, callId, args: ['1'], level: 'cheap', app: '' })) as { proofId: string };
    const error = authenticationError();
    const once = { deny: () => { throw error; } };
    tools.jira.before = once.deny;
    await expect(calls.bestInput(anna, { scanId, callId })).rejects.toBe(error);
    await expect(calls.startProof(anna, { scanId, callId, args: ['1'], level: 'cheap', app: '' })).rejects.toBe(error);
    await expect(calls.runStep(anna, { proofId: started.proofId, which: 'old' })).rejects.toBe(error);
    tools.jira.before = undefined;
    await calls.runStep(anna, { proofId: started.proofId, which: 'old' });
    tools.jira.before = once.deny;
    await expect(calls.walkStep(anna, { proofId: started.proofId })).rejects.toBe(error);
    expect(error.stack).toContain('authenticationError');
  });

  it('nobody is signed in: one sentence, and nothing happens', async () => {
    const { tools, calls } = page();
    const nobody = () => {
      throw Object.assign(new Error('Sign in first.'), { name: 'Plain' });
    };
    expect(await said(() => calls.startScan(nobody, { source: { kind: 'sample' } }))).toBe(OURS);
    expect(tools.kv.keys()).toEqual([]);
  });
});

describe('practice items through the page calls', () => {
  function open() {
    const tools = bench(rust);
    const spaces = pretendSpaces([{ id: '10001', name: 'Shop', boards: [{ id: 1, name: 'Shop board', items: 0 }] }], tools.clock);
    const ready = { ...tools, ask: spaces.ask };
    return { tools: ready, spaces, calls: makeCalls({ tools: () => ready, sample: () => structuredClone(sample) }) };
  }

  it('finds the space, adds, waits, checks the board with them, and removes', async () => {
    const { calls, spaces } = open();
    const { spaces: found } = await calls.practiceSpaces(anna, {});
    expect(found).toEqual([{ projectId: '10001', name: 'Shop', board: 'Shop board', items: 0 }]);
    const { scanId, report } = await calls.startScan(anna, { source: { kind: 'sample' } });
    const input = { scanId, callId: report.calls[0]!.id };
    expect(await calls.bestInput(anna, input)).toMatchObject({ none: 'empty-site' });
    let step = await calls.makePractice(anna, { projectId: '10001' });
    while (!step.ready && step.made < 61) step = await calls.makePractice(anna, { projectId: '10001', batchId: step.batchId });
    expect(step).toMatchObject({ made: 60, ready: true });
    expect(await calls.bestInput(anna, input)).toMatchObject({ args: ['1'], items: 60 });
    expect(await calls.removePractice(anna, { batchId: step.batchId })).toMatchObject({ removed: 60, left: [] });
    expect(spaces.made.size).toBe(0);
  });

  it('never says that nothing was changed when something may have been', async () => {
    const { calls, spaces, tools } = open();
    const broken = { ...tools, ask: async (request: Parameters<typeof spaces.ask>[0]) => {
      const answer = await spaces.ask(request);
      if (request.method === 'POST') throw new TypeError('gone');
      return answer;
    } };
    const bad = makeCalls({ tools: () => broken, sample: () => [] });
    expect(await said(() => bad.makePractice(anna, { projectId: '10001' }))).toMatch(/Some practice items may be there already/);
    expect(spaces.made.size).toBe(30);
    const { mine } = await calls.practiceSpaces(anna, {});
    const failing = makeCalls({ tools: () => ({ ...tools, store: { ...tools.store, dropOwn: async () => { throw new TypeError('gone'); } } }), sample: () => [] });
    tools.later(60_000);
    expect(await said(() => failing.removePractice(anna, { batchId: mine?.batchId }))).toMatch(/Some practice items may still be there/);
    // A call that only reads may say it.
    expect(await said(() => failing.startProof(anna, { scanId: ID, callId: 'x', args: ['a'], level: 'cheap', app: '' }))).not.toMatch(/practice/);
  });
});
