import { readFileSync } from 'node:fs';
import { beforeAll, expect, it, vi } from 'vitest';
import type { Level, Pins, RunRecord, SourceFile, Walk } from '@bib/contracts';
import { catalogue } from '@bib/catalogue';
import { recordingDoor, runInBox, type Door } from '@bib/sandbox';
import * as door from '../../sandbox/src/door.ts';
import { type AskJira } from '../../../app/src/jira/ask.ts';
import { makeDescriber } from '../../../app/src/proof/describe.ts';
import { argsSha256, filesSha256, hashParts, sha256 } from '../../../app/src/proof/hash.ts';
import { applyPatch } from '../../../app/src/proof/patch.ts';
import { hideAndRead, readOnce, recordOf, type Read, type ReadInput } from '../../../app/src/proof/run.ts';
import { unreadFor } from '../../../app/src/proof/unread.ts';
import { countOn, startCounting, walkOf } from '../../../app/src/proof/walk.ts';
import { mockDoor } from '../../../tests/mock-jira/index.ts';
import { shapes } from '../../../tests/reference/golden-files.ts';
import { loadEngine, type Engine } from '../src/index.ts';

interface Example {
  id: string;
  files: SourceFile[];
  args: unknown[];
  recipe: string;
  level?: Level;
  items?: number;
}

const added: Example[] = JSON.parse(readFileSync(new URL('../../../tests/golden/breadth.json', import.meta.url), 'utf8'));
const examples: Example[] = shapes
  .filter(({ id }) => ['S08', 'S10', 'S12', 'S14'].includes(id))
  .flatMap((row) => row.offer.map((level) => ({ ...row, level, items: 231 })));
examples.push({
  id: 'offset-loop', recipe: 'A11', level: 'fallback', args: [],
  files: [{ path: 'read.js', text: readFileSync(new URL('../../../tests/fixtures/offset-loop.js', import.meta.url), 'utf8') }],
});
// Run both count strategies where available, plus an existence check on each endpoint.
for (const row of added.filter(({ id }) => /^count-[1-8]$/.test(id) || id === 'post-count-cheap')) {
  if (row.level === 'cheap' && row.id.startsWith('count-')) {
    examples.push({ ...row, id: row.id + '-exact', level: 'fallback' });
  }
  const files = row.files.map(({ path, text }) => ({
    path, text: text.replace('.total;', '.total > 0;'),
  }));
  examples.push({ ...row, files, id: row.id + '-exists', recipe: 'A6', level: 'cheap' });
}
let engine: Engine;
beforeAll(async () => {
  engine = await loadEngine();
  expect(added.length).toBeGreaterThan(0);
});

// The retired POST is never allowed on the live door. Only this in-memory fixture can answer it.
async function oldSearch(input: ReadInput): Promise<Read> {
  const check = door.checkRequest;
  const onlyHere = vi.spyOn(door, 'checkRequest').mockImplementation((request) => {
    if (request.method !== 'POST' || request.path !== '/rest/api/3/search') return check(request);
    const checked = check({ ...request, path: '/rest/api/3/search/jql' });
    return checked.ok ? { ok: true, request } : checked;
  });
  try {
    const recorded = recordingDoor(input.ask as Door);
    const startedAt = Date.now();
    const box = await runInBox({ ...input, ...input.pins, describe: input.describer.describe(), door: recorded });
    const run = recordOf(box, input, { startedAt, ms: Date.now() - startedAt, points: 0 });
    return { run, tape: box.tape, recorded: recorded.recorded };
  } finally {
    onlyHere.mockRestore();
    expect(door.checkRequest({ as: 'user', method: 'POST', path: '/rest/api/3/search', body: '{}' })).toMatchObject({ ok: false });
  }
}

// Answer the same question twice with the same fault. Keep the independent count untouched.
function broken(ask: AskJira, read: Read, length: number): AskJira {
  const last = read.tape.findLast((page) => page.role === 'new-call' && page.items > 0);
  let call = 0;
  return async (request) => {
    const answer = await ask(request);
    const page = JSON.parse(answer.body);
    call++;
    if (read.run.usedCount && page.count !== undefined) page.count = length;
    else if (!read.run.usedCount && call === last?.n) {
      if (page.values) {
        page.total = page.values.length;
        page.values = [];
      } else {
        page.issues = [];
        page.isLast = true;
        delete page.nextPageToken;
      }
    }
    return { ...answer, body: JSON.stringify(page) };
  };
}

// The app's countOn reads issue tokens. Independently walk workflow offsets on the fixture only.
async function workflowCount(pins: Pins, input: ReadInput, original: string): Promise<Walk> {
  const url = new URL(original, 'https://jira.invalid');
  url.pathname = '/rest/api/3/workflows/search';
  url.searchParams.set('scope', 'GLOBAL');
  url.searchParams.set('maxResults', '50');
  const count = startCounting({ ...pins, path: url.pathname + url.search });
  for (let page = 0; page < 10; page++) {
    url.searchParams.set('startAt', String(count.ids.length));
    const request = { method: 'GET', path: url.pathname + url.search, as: 'user' as const };
    expect(input.describer.about(request).targetSha256).toBe(pins.targetSha256);
    const response = await input.ask(request);
    expect(response.status).toBe(200);
    const { values, isLast } = JSON.parse(response.body);
    for (const row of values) {
      expect(row.scope.type).toBe('GLOBAL');
      expect(row.id).toBeTypeOf('string');
      count.ids.push(row.id);
    }
    count.pages++;
    if (isLast === true) return walkOf({ ...count, ended: 'isLast' });
  }
  throw new Error('Workflow search did not end');
}

it.each([...examples, ...added])('$id $level in the box', async ({ id, recipe, files, args, items = 123, level = 'cheap' }) => {
  const report = engine.scan(files);
  const facts = report.calls[0]!;
  const entry = report.entries[facts.id]!;
  const known = catalogue.entries.find(({ id }) => id === facts.call.entryId)!;
  const describer = makeDescriber(known, facts.reads.fieldPaths);
  const patch = engine.repair(files, facts.id, level);
  if (patch.kind !== 'patched') throw new Error(id + ': ' + patch.message);
  expect(patch.recipe).toEqual(recipe);
  const repeatedWalk = recipe === 'A11' && facts.loop.kind !== 'none';
  expect(patch.diff.startsWith('NOT PROVEN.')).toBe(recipe === 'A6' || recipe === 'W1' || repeatedWalk);
  expect(sha256(patch.diff)).toBe(patch.patchSha256);
  const after = applyPatch(files, patch.diff);
  expect(after).toEqual(patch.files);
  expect(engine.scan(after).calls).toHaveLength(report.calls.length - 1);
  // S14 has no working answer. Also run a separate offset reader, pinned to its own source, as a reference.
  const reference = id === 'S14' ? files.map(({ path, text }) => ({
    path, text: text.replace('/search/jql?', '/search?').replace('answer.isLast !== false || answer.issues.length === 0', 'answer.issues.length < 50'),
  })) : files;
  const old = engine.toJs(reference);
  const swapped = engine.toJs(engine.swapOnly(files, facts.id));
  const repaired = engine.toJs(after);
  const swapHash = hashParts(['address only', filesSha256(swapped)]);
  const pins = {
    attemptId: id, who: sha256('user'), seed: 3, now: 1_700_000_000_000, argsSha256: argsSha256(args),
    scope: 'code' as const, unread: unreadFor(entry, facts, report, files, patch.recipe).always,
    sourceSha256: filesSha256(reference), oldExecutedSha256: filesSha256(old),
    swapExecutedSha256: filesSha256(swapped), newExecutedSha256: filesSha256(repaired),
    patchSha256: patch.patchSha256, holdsTotal: patch.holdsTotal || patch.usesApproximate, mustCatch: patch.mustCatch,
  };
  const jira = mockDoor({ items, dataset: facts.call.family === 'workflow-search' ? 'workflows' : facts.call.family === 'search' ? 'search-mixed' : 'sprint-231' });
  const ask: AskJira = async (request) => {
    const url = new URL(request.path, 'https://jira.invalid');
    const body = request.body ? JSON.parse(request.body) : null;
    const limit = body ? body.maxResults : Number(url.searchParams.get('maxResults') ?? -1);
    // Model the two zero limits from docs/live-facts.md. Exercise token paging even for the 5,000-id request.
    if (limit === 0 && url.pathname === '/rest/api/3/search/jql') {
      return { status: 400, headers: {}, body: JSON.stringify({ errorMessages: ['Invalid page size'] }) };
    }
    const zeroBoard = limit === 0 && url.pathname.startsWith('/rest/software/');
    if (limit === 5000 || zeroBoard) {
      if (body) body.maxResults = 50;
      else url.searchParams.set('maxResults', '50');
    }
    return jira({ ...request, as: 'user', path: url.pathname + url.search, ...(body && { body: JSON.stringify(body) }) });
  };
  const input = (which: RunRecord['which'], source: SourceFile[], hash?: string): ReadInput => ({
    files: source, entry, args, facts, pins, which, engine, describer, ask, ...(hash ? { patchSha256: hash } : {}),
    points: 20_000, endsAt: Date.now() + 22_000, clock: Date.now, wait: async () => {},
  });
  const original = (which: 'old' | 'old2' | 'old3') => {
    const options = input(which, old);
    return facts.call.method === 'POST' ? oldSearch(options) : readOnce(options);
  };
  const first = await original('old');
  const swap = await readOnce(input('new', swapped, swapHash));
  const options = input('new', repaired, patch.patchSha256);
  const fresh = await readOnce(options);
  expect(fresh.run).toMatchObject({ state: 'ok', failures: [], refusals: [], wantedWrites: [], usedNew: true, usedOld: false });
  for (const { request } of fresh.recorded) {
    expect(new URL(request.path, 'https://jira.invalid').searchParams.get('maxResults')).not.toBe('0');
    if (request.body) expect(JSON.parse(request.body).maxResults).not.toBe(0);
  }
  const countOnly = recipe === 'A5' || (recipe === 'A11' && facts.params.maxResults.value === 0);
  if (countOnly) {
    expect(fresh.run.usedCount).toBe(level === 'cheap');
    expect(patch.usesApproximate).toBe(level === 'cheap');
    if (level === 'fallback') expect(fresh.tape.length).toBeGreaterThanOrEqual(3);
  }
  const controls = await hideAndRead(options, fresh);
  const second = await original('old2');
  const request = first.recorded[0]!.request;
  const asking = describer.about(request);
  const pinned: Pins = { ...pins, targetSha256: asking.targetSha256 };
  let walk: Walk | null = null;
  const workflow = known.family === 'workflow-search';
  if (workflow) {
    expect(swap.run.covers).toContain('scope-seen');
    expect(fresh.tape.flatMap(({ scopesSeen }) => scopesSeen)).not.toContain('project');
    expect(first.run.jiraTotal).toBe(103);
    expect(swap.tape[0]?.total).toBe(items);
    walk = await workflowCount(pinned, options, request.path);
    expect(walk).toMatchObject({ uniqueIds: 103, items: 103, pages: 3 });
  } else if (pinned.holdsTotal) {
    const path = describer.walkPath(asking)!;
    // Nobody counts the points of an hour here.
    const { booked, ...free } = options;
    expect(booked).toBeUndefined();
    walk = walkOf(await countOn(startCounting({ ...pinned, path }), { ...free, endsAt: Date.now() + 22_000 }));
    expect(walk).toMatchObject({ uniqueIds: items, items, failures: 0 });
    expect(walk.pages).toBeGreaterThanOrEqual(3);
  }
  const third = await original('old3');
  const swap2 = await readOnce(input('new2', swapped, swapHash));
  const originals = [first.run, second.run, third.run];
  const decide = (runs: RunRecord[], base = originals) => engine.verdict(pinned, patch.needs, [...base, ...runs], walk);
  const swapPins = { ...pinned, newExecutedSha256: pinned.swapExecutedSha256, patchSha256: swapHash };
  const swappedVerdict = engine.verdict(swapPins, patch.needs, [...originals, swap.run, swap2.run], walk);
  const result = decide([fresh.run, ...controls]);
  expect(swappedVerdict.result).not.toBe('SAME');
  if (id === 'offset-loop') {
    // The URL is in a variable, so the address-only swap leaves this call alone.
    expect(swap.run).toMatchObject({ usedOld: true, answerSha256: first.run.answerSha256 });
  } else {
    expect(swap.run.answerSha256).not.toBe(first.run.answerSha256);
  }
  if (id === 'S14') {
    const halfMoved = engine.toJs(files);
    const actualPins = { ...pinned, sourceSha256: filesSha256(files), oldExecutedSha256: filesSha256(halfMoved) };
    const actual = [];
    for (const which of ['old', 'old2', 'old3'] as const) {
      const { run } = await readOnce(input(which, halfMoved));
      expect(run).toMatchObject({ state: 'cut', cutWhy: 'calls' });
      actual.push(run);
    }
    expect(swap.run.state).toBe('cut');
    expect(engine.verdict(actualPins, patch.needs, [...actual, fresh.run, ...controls], null).result).toBe('NOT PROVEN');
    expect(fresh.run.items).toBe(items);
    expect(fresh.tape.at(-1)?.ended).toBe(true);
  }

  expect(first.run.state).toBe('ok');
  expect(fresh.run.answerSha256).toBe(first.run.answerSha256);
  if (recipe === 'A6') {
    // The verdict deliberately refuses to infer two inputs from a single pinned input.
    expect(result).toMatchObject({ result: 'NOT PROVEN', reason: 'need-not-tested' });
    jira.set({ items: 0 });
    const empty = await original('old');
    expect(empty.run.state).toBe('ok');
    expect((await readOnce(input('new', repaired, patch.patchSha256))).run).toMatchObject({ state: 'ok', answerSha256: empty.run.answerSha256 });
    expect(empty.run.answerSha256).not.toBe(first.run.answerSha256);
    jira.set({ items });
  } else if (repeatedWalk) {
    for (const run of originals) expect(run.covers).toContain('two-pages');
    expect(result).toMatchObject({ result: 'NOT PROVEN', reason: 'need-not-tested', control: 'caught' });
    expect(result.say).toContain('requests');
  } else if (workflow && patch.needs.includes('scope-seen')) {
    // Only the unfiltered swap sees both scopes. The old call can never return a project workflow.
    expect(result).toMatchObject({ result: 'NOT PROVEN', reason: 'need-not-tested', control: 'caught' });
  } else {
    expect(result).toMatchObject({ result: 'SAME', control: 'caught' });
  }
  const fault = (which: 'new' | 'new2') => readOnce({
    ...input(which, repaired, patch.patchSha256), ask: broken(ask, fresh, first.tape[0]!.items),
  });
  const lost = await fault('new');
  const again = await fault('new2');
  expect(decide([lost.run, again.run])).toMatchObject({ result: 'DIFFERENT', reason: 'different-twice' });

  const fullPage = recipe === 'A10' || (recipe === 'A11' && !countOnly);
  if (fullPage || recipe === 'A4' || recipe === 'A9' || (recipe === 'A8' && level === 'fallback')) {
    // A short page with a token is still partway through the same list.
    jira.set('short-page');
    const short = await readOnce(input('new', repaired, patch.patchSha256));
    expect(short.run).toMatchObject({ state: 'ok', failures: [], answerSha256: first.run.answerSha256 });
    expect(short.tape.length).toBeGreaterThan(1);
  }
  if (fullPage) {
    jira.set('forbidden');
    const before = await original('old');
    const denied = await readOnce(input('new', repaired, patch.patchSha256));
    expect(before.tape[0]?.status).toBe(403);
    expect(denied.tape[0]?.status).toBe(403);
    expect(denied.run.state).toBe(before.run.state);
    expect(denied.run.error ?? denied.run.answerSha256).toBe(before.run.error ?? before.run.answerSha256);
  }

  // The workflow fixture inserts a project row before the globals when its size grows.
  jira.set(workflow ? { items: items + 1 } : { mode: 'moving', afterCalls: first.tape.length > 1 ? 1 : 0 });
  const moved = await original('old3');
  const changed = decide([fresh.run, ...controls], [first.run, second.run, moved.run]);
  expect(changed.result).toBe('NOT PROVEN');
  if (recipe !== 'A6') expect(changed.reason).toBe('data-moved');
}, 120_000);
