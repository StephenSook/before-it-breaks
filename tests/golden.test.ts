// The golden files are the answer key for the finder, the repairs, the box and the verdict.
//
// How to read them, where the types leave room:
// - `facts` matches value by value: every value listed must be the same, a value left out does not matter, and a list
//   must match as a whole. `fieldPaths` is sorted and starts at one item (`key`, `fields.status.name`). `stops` keeps
//   the order of its type. `call.path` is the address with names in curly brackets, as in Atlassian's own description.
// - When the function returns the whole answer, every name the old answer had counts as read.
// - `swap` changes the address of the call and nothing else, not even a comment that names the old address.
//   `cheap` and `fallback` correct that comment too.
// - The needs follow from the facts by the rule in `needsFrom` below.
// - `mustCatch` and `holdsTotal` follow from the code by the two rules in `hiddenTests` and `holdsTotal` below.
// - S15 and S16 ask the new call first and keep the old one for when it fails. The repair takes the old call out, and
//   the first failure goes where the old call's own failure went: S15 throws it, S16 gives its empty list. From the day
//   Atlassian switches the old call off, the maker's code does exactly the same, so nobody has to choose anything. Before
//   that day the old call can still help out, so the change is never called proven: while the new call works, the old
//   code never asks the old call, and the verdict is `wrong-question`. When a call fails, it is `read-failed`. This repair
//   is only right when both calls ask the same question. If they do not, do not repair.
// - `offer` is the order in which we offer the repairs. A repair that needs no new permission comes first, because a new
//   permission makes every customer approve the app again. After that, `cheap` comes before `fallback`. S17 is S03 in an
//   app without `read:jira-work`: its count call needs that permission, so there the fallback comes first.
// - Inserted text copies the file: quotes, semicolons, indent, line endings and the maker's own way to ask Jira.
import { createHash } from 'node:crypto';
import ts from 'typescript';
import { describe, expect, test } from 'vitest';
import type { CallRole, Hid, Level, Need, RunRecord, SourceFile, Tagged, Walk } from '@bib/contracts';
import { lookup } from '../packages/catalogue/src/index.ts';
import { type MockOptions, mockDoor } from './mock-jira/index.ts';
import { canonical, type Door, firstDifference, propertiesOf, RULES, runFiles, tag, untag, verdict } from './reference/index.mjs';
import { type GoldenShape, REASONS, refusal, refusalFiles, refusals, shape, shapeFiles, shapes, verdictRow, verdicts } from './reference/golden-files.ts';

const inOrder = (letter: string, count: number, width: number) => Array.from({ length: count }, (_, i) => `${letter}${String(i + 1).padStart(width, '0')}`);
const exact = (tagged: string | undefined) => {
  const found = canonical(tagged ?? '');
  if (!found.ok) throw new Error(`no exact text: ${found.why}`);
  return found.text;
};
const versions = (one: GoldenShape) => [one.files, one.swap, one.cheap, ...(one.fallback ? [one.fallback] : [])];
const syntaxErrors = (file: SourceFile) =>
  /\.(ts|js)$/.test(file.path) ? (ts.transpileModule(file.text, { fileName: file.path, reportDiagnostics: true, compilerOptions: { allowJs: true, target: ts.ScriptTarget.ES2023 } }).diagnostics ?? []) : [];

describe('the golden files', () => {
  test('there are 17 shapes, 12 refusals and 121 verdict rows, in order', () => {
    expect(shapes.map((one) => one.id)).toEqual(inOrder('S', 17, 2));
    expect(shapeFiles).toEqual(shapes.map((one) => `${one.id}.json`));
    expect(refusals.map((one) => one.id)).toEqual(inOrder('X', 12, 1));
    expect(refusalFiles).toEqual(refusals.map((one) => `${one.id}.json`));
    expect(verdicts.map((one) => one.id)).toEqual(inOrder('V', 121, 3));
    expect(new Set(verdicts.map((one) => one.name)).size).toBe(verdicts.length);
  });

  test('every file has exactly the fields of its type', () => {
    expect(shapes.flatMap((one) => shape(one, one.id))).toEqual([]);
    expect(refusals.flatMap((one) => refusal(one, one.id))).toEqual([]);
    expect(verdicts.flatMap((one) => verdictRow(one, one.id))).toEqual([]);
  });

  test('that check sees a missing field, an extra field, a wrong word and a bad hash', () => {
    const [row] = structuredClone(verdicts);
    const [first] = structuredClone(shapes);
    if (!row?.runs[0] || !first) throw new Error('the golden files are empty');
    expect(verdictRow({ ...row, walk: undefined, extra: 1 }, 'row')).toEqual(['row.extra is not in the type', 'row.walk must be an object']);
    const { who, ...noWho } = row.runs[0];
    expect(verdictRow({ ...row, runs: [noWho] }, 'row')).toEqual(['row.runs[0].who is missing']);
    expect(verdictRow({ ...row, runs: [{ ...row.runs[0], who: who.slice(1), which: 'third' }] }, 'row')).toEqual(['row.runs[0].which has an unknown word: third', 'row.runs[0].who must be a SHA-256']);
    expect(shape({ ...first, facts: { loop: { kind: 'until' } } }, 'S')).toEqual(['S.facts.loop.kind has an unknown word: until']);
  });
});

describe('shapes', () => {
  test.each(shapes)('$id $name: every version has the same files and no syntax error', (one) => {
    for (const files of versions(one)) {
      expect(files.map((file) => file.path)).toEqual(one.files.map((file) => file.path));
      expect(files.flatMap(syntaxErrors)).toEqual([]);
    }
    expect(syntaxErrors({ path: 'broken.ts', text: 'const a = (;' })).not.toEqual([]);
  });

  test.each(shapes)('$id: the address is the only change in `swap`', (one) => {
    const back = (text: string) => text.replaceAll('/rest/software/1.0/', '/rest/agile/1.0/').replaceAll('/rest/api/3/search/jql', '/rest/api/3/search');
    if (one.id === 'S14') return expect(one.swap).toEqual(one.files); // it has no old address left
    const old = one.files.map((file) => ({ ...file, text: back(file.text) })); // S15 and S16 already have the new address too
    expect(one.swap.map((file) => ({ ...file, text: back(file.text) }))).toEqual(old);
    expect(one.swap).not.toEqual(one.files);
  });

  test.each(shapes)('$id: the facts point at the real call', (one) => {
    const file = one.files.find(({ path }) => path === one.facts.file);
    const [line, next] = file?.text.split('\n').slice(Number(one.facts.line) - 1) ?? [];
    expect(line).toContain('requestJira(');
    expect(one.family).toBe(one.facts.call?.family);
    expect(file?.text).toContain(one.facts.call?.path?.replace(/\{\w+\}.*/, '') ?? 'no path');
    expect(one.files.find(({ path }) => path === one.entry.file)?.text).toMatch(new RegExp(`export (async function|const) ${one.entry.fn}\\b`));
    expect(one.facts.unread).toEqual([]);
    const { method = '', path = '', entryId } = one.facts.call ?? {};
    expect(entryId).toBe(one.id === 'S14' ? undefined : lookup(method, path)?.id);
    if (entryId) expect(`${line}\n${next}`).toContain(path.replace(/\{\w+\}.*/, ''));
  });

  test.each(shapes)('$id: the needs follow from the facts', (one) => {
    expect(one.needs).toEqual(needsFrom(one));
  });

  test.each(shapes)('$id: what the hidden-item test must catch follows from the repaired code', (one) => {
    expect(one.mustCatch).toEqual({ cheap: hiddenTests(one.cheap), fallback: one.fallback && hiddenTests(one.fallback) });
    expect(one.holdsTotal).toBe(holdsTotal(one));
  });

  test.each(shapes)('$id: a repair that needs no new permission is offered first', (one) => {
    const levels = (['cheap', 'fallback'] as const).filter((level) => one[level]);
    const asksMore = (level: Level) => scopesIn(one[level] ?? []).length > scopesIn(one.files).length;
    expect(one.offer).toEqual([...levels.filter((level) => !asksMore(level)), ...levels.filter(asksMore)]);
    for (const files of versions(one)) {
      const code = files.map((file) => file.text).join('\n');
      if (manifestOf(files) && code.includes('/rest/api/3/search/approximate-count`')) expect(scopesIn(files)).toContain('read:jira-work');
    }
    if (one.facts.scopes) expect(one.facts.scopes).toEqual(scopesIn(one.files));
  });

  test('no repair counts the items without an epic with `parent = null`, because live Jira gives another number', () => {
    for (const one of shapes) for (const files of versions(one)) expect(files.map((file) => file.text).join('\n')).not.toMatch(/parent\s*(=|is)\s*(null|empty)/i);
  });

  test('S17: the patch adds one permission at the end of the list and changes no other line of the manifest', () => {
    const one = shapes.find(({ id }) => id === 'S17') as GoldenShape;
    const [before, after] = [manifestOf(one.files), manifestOf(one.cheap)];
    const last = '    - read:jql:jira # the sprint call needs it too\n';
    expect(after).toBe(before.replace(last, `${last}    - read:jira-work\n`));
    expect(after).not.toBe(before);
    expect(manifestOf(one.fallback ?? [])).toBe(before);
    expect(one.offer).toEqual(['fallback', 'cheap']);
    // It is S03 in every other way.
    const other = shapes.find(({ id }) => id === 'S03') as GoldenShape;
    const code = (files: SourceFile[] | null) => files?.filter((file) => !file.path.endsWith('.yml'));
    for (const part of ['files', 'swap', 'cheap', 'fallback'] as const) expect(code(one[part])).toEqual(code(other[part]));
    expect(other.offer).toEqual(['cheap', 'fallback']);
  });

  test.each(shapes)('$id: no reason to refuse it', (one) => {
    expect(propertiesOf(one.files)).toEqual([]);
  });

  test.each(shapes)('$id: a repair leaves no old address and changes at most 40 lines', (one) => {
    for (const files of [one.cheap, ...(one.fallback ? [one.fallback] : [])]) {
      expect(files.map((file) => file.text).join('\n')).not.toMatch(/\/rest\/agile\/1\.0\/|\/rest\/api\/3\/search[?`]/);
      expect(files.reduce((sum, file, i) => sum + changedLines(one.files[i]?.text ?? '', file.text), 0)).toBeLessThanOrEqual(40);
    }
  });

  test('the maker keeps their line endings, byte-order mark and emoji', () => {
    const texts = (id: string) => versions(shapes.find((one) => one.id === id) as GoldenShape).map((files) => files[0]?.text ?? '');
    for (const text of texts('S07')) expect(text.replaceAll('\r\n', '')).not.toMatch(/[\r\n]/);
    for (const text of texts('S11')) expect(text.startsWith('\ufeff')).toBe(true);
    for (const text of texts('S05')) expect(text).toContain('\u{1F4CB}');
  });

  test('a count call always has its own address, and a failed one is an error unless the maker hides it', () => {
    const counting = shapes.filter((one) => one.cheap.some((file) => file.text.includes('/approximate-count`')));
    expect(counting.map((one) => [one.id, one.recipe])).toEqual([['S02', 'A2'], ['S03', 'A2'], ['S08', 'A5'], ['S09', 'A2'], ['S17', 'A2']]);
    for (const one of counting.filter(({ recipe }) => recipe === 'A2')) {
      const text = one.cheap.map((file) => file.text).join('\n');
      expect(text.match(/route`/g)).toHaveLength(2);
      expect(text).toMatch(/if \(!count\.ok\) throw new Error\(`(Backlog|Issue) count failed: \$\{count\.status\}`\)/);
    }
  });
});

// The whole returned value is compared, always. S14 has no old call left, so it is compared with the true list of keys.
describe('shapes on the mock Jira', () => {
  const SIZES = [0, 1, 19, 20, 21, 49, 50, 51, 99, 100, 101, 231, 300, 301, 1234];
  const run = (one: GoldenShape, files: SourceFile[], jira: MockOptions) => runFiles({ files, entry: one.entry, args: one.args, door: mockDoor({ ...one.mock, ...jira }) });
  const oldAnswer = async (one: GoldenShape, items: number) => {
    if (one.id === 'S14') return exact(JSON.stringify(tag(Array.from({ length: items }, (_, i) => `DEMO-${i + 1}`))));
    const ran = await run(one, one.files, { items });
    if (ran.state !== 'ok') throw new Error(`${one.id} does not run: ${ran.error}`);
    return exact(ran.tagged);
  };
  const right = async (one: GoldenShape, files: SourceFile[], world: MockOptions) => {
    const sizes = [];
    for (const items of SIZES) {
      const ran = await run(one, files, { items, ...world });
      if (ran.state === 'ok' && exact(ran.tagged) === (await oldAnswer(one, items))) sizes.push(items);
    }
    return sizes;
  };

  test.each(shapes)('$id: the cheap repair gives the old answer at every size', async (one) => {
    expect(await right(one, one.cheap, {})).toEqual(SIZES);
  });

  test.each(shapes.filter((one) => one.fallback))('$id: the fallback also holds with short pages and a late count', async (one) => {
    const files = one.fallback ?? [];
    for (const mode of ['normal', 'short-page', 'late-count'] as const) expect([mode, await right(one, files, { mode })]).toEqual([mode, SIZES]);
  });

  test('a full last page still says there is more, and the empty page after it is the end', async () => {
    const one = shapes.find(({ id }) => id === 'S04') as GoldenShape;
    const pages: [number, boolean][] = [];
    const jira = mockDoor({ ...one.mock, items: 100 });
    const door: Door = async (request) => {
      const answer = await jira(request);
      const { issues, isLast } = JSON.parse(answer.body);
      pages.push([issues.length, isLast]);
      return answer;
    };
    const ran = await runFiles({ files: one.cheap, entry: one.entry, args: one.args, door });
    expect(pages).toEqual([[50, false], [50, false], [0, true]]);
    expect(ran.state === 'ok' && exact(ran.tagged)).toBe(await oldAnswer(one, 100));
  });

  // Jira can say that there is more and give no token for it. Each loop of ours has one line that throws then. Without
  // that line it would stop with part of the items, the status 200 and no error.
  const LOOPS = {
    S01: { fallback: 1 },
    S02: { fallback: 2 },
    S03: { fallback: 2 },
    S04: { cheap: 1 },
    S05: { cheap: 1 },
    S06: { cheap: 1 },
    S07: { cheap: 1 },
    S08: { fallback: 1 },
    S09: { fallback: 2 },
    S12: { fallback: 1 },
    S13: { cheap: 1 },
    S14: { cheap: 1 },
    S17: { fallback: 2 },
  };

  test('every repair that follows tokens has that line once for each loop', () => {
    const textOf = (files: SourceFile[] | null) => (files ?? []).map((file) => file.text).join('\n');
    const found = shapes.map((one) => {
      const levels = (['cheap', 'fallback'] as const).filter((level) => textOf(one[level]).includes('nextPageToken'));
      return [one.id, Object.fromEntries(levels.map((level) => [level, textOf(one[level]).split(LOST).length - 1]))] as const;
    });
    expect(Object.fromEntries(found.filter(([, levels]) => Object.keys(levels).length > 0))).toEqual(LOOPS);
  });

  test.each(Object.entries(LOOPS))('%s: a lost token is an error, not a shorter answer', async (id, levels) => {
    const one = shapes.find((other) => other.id === id) as GoldenShape;
    const truth = await oldAnswer(one, 400);
    for (const [level, lines] of Object.entries(levels) as ['cheap' | 'fallback', number][]) {
      const files = one[level] ?? [];
      for (let n = 0; n < lines; n++) {
        const weaker = files.map((file) => ({ ...file, text: dropLine(file.text, n) }));
        const silent = [];
        for (const afterCalls of [0, 1]) {
          const jira = { items: 400, mode: 'lost-token', afterCalls } as const;
          const [ours, theirs] = [await run(one, files, jira), await run(one, weaker, jira)];
          if (theirs.state !== 'ok' || exact(theirs.tagged) === truth) continue;
          expect(ours).toMatchObject({ state: 'threw', error: `Error: ${LOST}` });
          silent.push(afterCalls);
        }
        expect([level, n, silent.length > 0]).toEqual([level, n, true]);
      }
    }
  });

  // Hide one item, then lower the count, in what the new calls answer. The answer must change for what `mustCatch` names
  // and stay the same for what it leaves out.
  test.each(shapes)('$id: the answer notices what `mustCatch` names, and only that', async (one) => {
    for (const level of ['cheap', 'fallback'] as const) {
      const files = one[level];
      if (!files) continue;
      const jira = () => mockDoor(one.mock);
      const answer = async (door: Door) => {
        const ran = await runFiles({ files, entry: one.entry, args: one.args, door });
        return ran.state === 'ok' ? exact(ran.tagged) : ran.error;
      };
      const plain = await answer(jira());
      const noticed = [];
      for (const what of ['item', 'count'] as const) if ((await answer(hiding(what, jira()))) !== plain) noticed.push(what);
      expect([level, noticed]).toEqual([level, one.mustCatch[level]]);
    }
  });

  test.each(shapes)('$id: changing only the address is wrong once there is more than one page, except where one page is all they read', async (one) => {
    const sizes = await right(one, one.swap, {});
    if (['S01', 'S15', 'S16'].includes(one.id)) expect(sizes).toEqual(SIZES);
    else expect(sizes.filter((items) => items > 100)).toEqual([]);
  });

  test('the film case: 4,641, then 50 rows and no total, then 4,641', async () => {
    const one = shapes.find(({ id }) => id === 'S02') as GoldenShape;
    const answers = [];
    for (const files of [one.files, one.swap, one.cheap, one.fallback ?? []]) {
      const ran = await runFiles({ files, entry: one.entry, args: one.args, door: mockDoor(one.mock) });
      const value = ran.state === 'ok' ? (untag(JSON.parse(ran.tagged) as Tagged) as { total?: number; issues: unknown[] }) : undefined;
      answers.push([value?.total, value?.issues.length]);
    }
    expect(answers).toEqual([[4641, 50], [undefined, 50], [4641, 50], [4641, 50]]);
  });

  test('S02 keeps every name of the old answer, `expand` too, and adds none', async () => {
    const one = shapes.find(({ id }) => id === 'S02') as GoldenShape;
    const names = async (files: SourceFile[], items: number) => {
      const ran = await run(one, files, { items });
      return ran.state === 'ok' ? Object.keys(untag(JSON.parse(ran.tagged) as Tagged) as object).sort() : ran.error;
    };
    for (const files of [one.files, one.cheap, one.fallback ?? []]) {
      expect(await names(files, 60)).toEqual(['expand', 'issues', 'maxResults', 'startAt', 'total']);
      expect(await names(files, 0)).toEqual(['issues', 'maxResults', 'startAt', 'total']);
    }
    const noExpand = one.cheap.map((file) => ({ ...file, text: file.text.replace('...(body.expand && { expand: body.expand }), ', '') }));
    expect(noExpand).not.toEqual(one.cheap);
    expect(await right(one, noExpand, {})).toEqual([0]);
  });

  test('a repair asks as the same person as the maker did', async () => {
    for (const one of shapes) {
      for (const files of [one.files, one.cheap, ...(one.fallback ? [one.fallback] : [])]) {
        const door = mockDoor({ ...one.mock, items: 120 });
        await runFiles({ files, entry: one.entry, args: one.args, door });
        expect(new Set(door.log.map(({ as }) => as))).toEqual(new Set([one.facts.as]));
      }
    }
  });
});

// One whole proof on the mock Jira: run the code, write down each read as our backend does, and ask for the verdict.
// `covers` always holds every need, so only the rules above it can stop a SAME.
// The hidden-item reads get the answers of the new read again, not new ones. With one item gone, a repair that fills its
// page asks for one page that was never recorded. That page is an empty last page. Anything else is an error.
describe('a whole proof of a shape', () => {
  const prove = async (one: GoldenShape, broken: (path: string) => boolean = () => false, level: Level = 'cheap') => {
    const [repaired, mustCatch] = [one[level], one.mustCatch[level]];
    if (!repaired || !mustCatch) throw new Error(`${one.id} has no ${level} repair`);
    const [pins] = verdicts.map((row) => ({ ...row.pins, holdsTotal: one.holdsTotal, mustCatch, scope: 'code' as const }));
    if (!pins) throw new Error('the verdict table is empty');
    const runs: RunRecord[] = [];
    const recorded = new Map<string, Awaited<ReturnType<Door>>>();
    const playBack: Door = async ({ method, path, body }) => {
      const known = recorded.get(`${method} ${path} ${body}`);
      if (known) return known;
      if (!/nextPageToken/.test(`${path} ${body}`)) throw new Error('This call was not recorded.');
      return { status: 200, headers: {}, body: JSON.stringify({ issues: [], isLast: true }) };
    };
    const read = async (which: RunRecord['which'], files: SourceFile[], what?: Hid['what']) => {
      const jira = mockDoor(one.mock);
      const failures: RunRecord['failures'] = [];
      const roles = new Set<CallRole>();
      let items = 0;
      let jiraTotal: number | undefined;
      const watched: Door = async (request) => {
        const answer = broken(request.path) ? { status: 403, headers: {}, body: '{}' } : await (what ? hiding(what, playBack) : jira)(request);
        if (which === 'new') recorded.set(`${request.method} ${request.path} ${request.body}`, answer);
        const role = /count/.test(request.path) ? 'count-call' : /\/agile\/|\/search\?/.test(request.path) ? 'old-call' : 'new-call';
        roles.add(role);
        const body = JSON.parse(answer.body);
        if (answer.status !== 200) failures.push({ role, path: request.path, status: answer.status, kind: 'status' });
        else if (role !== 'new-call') jiraTotal = body.total ?? body.count;
        items += body.issues?.length ?? 0;
        return answer;
      };
      const ran = await runFiles({ files, entry: one.entry, args: one.args, door: watched });
      const old = which.startsWith('old');
      runs.push({
        which,
        attemptId: pins.attemptId,
        executedSha256: old ? pins.oldExecutedSha256 : pins.newExecutedSha256,
        ...(old ? {} : { patchSha256: pins.patchSha256 }),
        argsSha256: pins.argsSha256,
        now: pins.now,
        seed: pins.seed,
        ...(ran.state === 'ok' ? { state: 'ok', answerText: ran.tagged, answerSha256: createHash('sha256').update(exact(ran.tagged)).digest('hex') } : { state: 'error', error: ran.error }),
        who: pins.who,
        usedOld: roles.has('old-call'),
        usedNew: roles.has('new-call') || roles.has('count-call'),
        usedCount: roles.has('count-call'),
        failures,
        wantedWrites: [],
        refusals: [],
        targetsSha256: [pins.targetSha256],
        ...(jiraTotal === undefined ? {} : { jiraTotal }),
        ...(what ? { hid: { what, inCall: 'played back', role: what === 'item' ? 'new-call' : 'count-call', position: 1, tried: 1, itemSha256: pins.who } } : {}),
        readStorage: false,
        codeAskedAs: 'user',
        covers: one.needs,
        requests: jira.log.length,
        items,
        pointsEstimate: 0,
        ms: 0,
        startedAt: '2026-12-14T15:00:00.000Z',
      });
    };
    await read('old', one.files);
    await read('new', repaired);
    for (const what of mustCatch) await read('control', repaired, what);
    await read('old2', one.files);
    await read('old3', one.files);
    const counted = runs[0]?.jiraTotal ?? 0;
    const walk: Walk = { attemptId: pins.attemptId, who: pins.who, targetSha256: pins.targetSha256, failures: 0, items: counted, uniqueIds: counted, idsSha256: pins.who, pages: 1, ended: 'isLast', startedAt: '2026-12-14T15:00:09.000Z' };
    const { result, reason } = verdict(pins, one.needs, runs, walk);
    return [result, reason, runs[0]?.answerText, runs[1]?.answerText];
  };
  const named = (id: string) => shapes.find((one) => one.id === id) as GoldenShape;

  test.each(['S01', 'S02', 'S03', 'S08', 'S09', 'S17'])('%s: both repairs are SAME, so this proof can say it', async (id) => {
    for (const level of ['cheap', 'fallback'] as const) expect([level, ...(await prove(named(id), undefined, level)).slice(0, 2)]).toEqual([level, 'SAME', 'same']);
  });

  test('S15 and S16: while the new call works, the old code never asks the old one', async () => {
    for (const id of ['S15', 'S16']) {
      const [result, reason, before, after] = await prove(named(id));
      expect([id, result, reason, before === after]).toEqual([id, 'NOT PROVEN', 'wrong-question', true]);
    }
  });

  test('S16: both calls fail, both versions give the same empty list, and that proves nothing', async () => {
    expect(await prove(named('S16'), () => true)).toEqual(['NOT PROVEN', 'read-failed', '["a",[]]', '["a",[]]']);
  });

  test('S15: both calls fail, and both versions throw the same error', async () => {
    expect(await prove(named('S15'), () => true)).toEqual(['NOT PROVEN', 'read-failed', undefined, undefined]);
  });

  test('S15 and S16: when only the new call fails, the old call still helps out today, so the repair is not proven', async () => {
    for (const id of ['S15', 'S16']) expect((await prove(named(id), (path) => path.includes('/software/'))).slice(0, 2)).toEqual(['NOT PROVEN', 'read-failed']);
  });

  test('S15 and S16: once the old call answers 410, both versions do the same when the new call fails', async () => {
    for (const id of ['S15', 'S16']) {
      const one = named(id);
      const door: Door = async ({ path }) => ({ status: path.includes('/agile/') ? 410 : 403, headers: {}, body: '{}' });
      const [old, repaired] = [await runFiles({ files: one.files, entry: one.entry, args: one.args, door }), await runFiles({ files: one.cheap, entry: one.entry, args: one.args, door })];
      expect([id, repaired.state]).toEqual([id, old.state]);
      if (old.state === 'ok') expect(repaired).toMatchObject({ tagged: old.tagged });
      else expect([old, repaired]).toMatchObject([{ error: 'Error: Jira answered 410' }, { error: 'Error: Jira answered 403' }]);
    }
  });
});

describe('refusals', () => {
  test.each(refusals)('$id $name: the code has this reason and no other', (one) => {
    expect(propertiesOf(one.files)).toEqual([one.id]);
    expect(one.want.code).toBe(one.id);
  });

  test.each(refusals)('$id: the message is filled in and every place it names is real', (one) => {
    expect(one.want.message).not.toMatch(/[{}]/);
    for (const [, path, line] of one.want.message.matchAll(/(src\/[\w-]+\.js):(\d+)/g)) {
      const text = one.files.find((file) => file.path === path)?.text.split('\n')[Number(line) - 1];
      expect(text).toMatch(/requestJira\(|backlogPage\(|flatten\(body\)/);
    }
  });

  test('five messages carry a place, a number or a name, the other seven are fixed words', () => {
    const filled = refusals.filter((one) => /src\/|item 200|\(transitions\)/.test(one.want.message)).map(({ id }) => id);
    expect(filled).toEqual(['X1', 'X2', 'X4', 'X5', 'X8']);
  });
});

describe('exact text', () => {
  const values = [undefined, null, '', 'text', '\u{1F4CB} \u00e9', 0, -0, NaN, 4641, 1.5, 1e-7, true, false, [], {}, [undefined, null, [1]], new Date('2026-12-13T00:00:00.000Z'), { b: 1, a: { $: 'missing' }, '': [''] }];

  test('a value survives the trip to tagged text and back', () => {
    for (const value of values) {
      const text = JSON.stringify(tag(value));
      expect(untag(JSON.parse(text) as Tagged)).toEqual(value);
      expect(Object.is(untag(JSON.parse(text) as Tagged), -0)).toBe(Object.is(value, -0));
      expect(exact(exact(text))).toBe(exact(text));
    }
  });

  test('every golden answer survives the same trip', () => {
    const answers = verdicts.flatMap((row) => row.runs.flatMap((one) => (one.answerText === undefined || one.notComparable ? [] : [one.answerText])));
    expect(answers.length).toBeGreaterThan(500);
    for (const text of answers) expect(JSON.stringify(tag(untag(JSON.parse(text) as Tagged)))).toBe(text);
  });

  test('values that only look alike have different texts', () => {
    const alike = [...values, ['u'], ['z'], ['n', '0'], 'u', '0', { $: 'missing' }, { a: undefined }, { a: null }, 'NaN'];
    expect(new Set(alike.map((value) => exact(JSON.stringify(tag(value))))).size).toBe(alike.length);
  });

  test('the order of names does not matter, the order of a list does', () => {
    expect(exact(JSON.stringify(tag({ b: 1, a: 2 })))).toBe(exact(JSON.stringify(tag({ a: 2, b: 1 }))));
    expect(exact(JSON.stringify(tag([1, 2])))).not.toBe(exact(JSON.stringify(tag([2, 1]))));
    // By UTF-8 bytes U+FF61 comes before U+1F600. By JavaScript's own order it would come after.
    expect(exact('["o",[["\u{1F600}",["z"]],["\uff61",["z"]]]]')).toBe('["o",[["\uff61",["z"]],["\u{1F600}",["z"]]]]');
  });

  test.each([
    ['["n","9007199254740992"]', 'too big'],
    ['["n","9007199254740993"]', 'too big'],
    ['["x","a function"]', 'a function'],
    ['["n","Infinity"]', 'not valid'],
    ['["q","?"]', 'do not know'],
    ['["o",[["a",["z"]],["a",["z"]]]]', 'one name twice'],
    ['["s","\\ud800"]', 'broken text'],
    ['["n","1.0"]', 'not valid'],
    ['["u","extra"]', 'not valid'],
    ['4641', 'not valid'],
    ['not json', 'not valid'],
    [`${'["a",['.repeat(5000)}["z"]${']]'.repeat(5000)}`, 'too deep'],
  ])('broken or unknown text %# has no exact text, and says why', (text, why) => {
    const found = canonical(text);
    expect(found.ok ? found.text : found.why).toContain(why);
  });

  test('the first difference has a path a person can follow', () => {
    const at = (a: unknown, b: unknown) => firstDifference(JSON.stringify(tag(a)), JSON.stringify(tag(b)));
    expect(at({ issues: [{ key: 'A' }, { key: 'B' }] }, { issues: [{ key: 'A' }, { key: 'C' }] })).toEqual({ path: 'issues[1].key', old: '"B"', new: '"C"' });
    expect(at({ total: 4641 }, {})).toEqual({ path: 'total', old: '4641', new: 'not there' });
    expect(at({ a: 1 }, { a: 1 })).toBeNull();
  });
});

describe('verdicts', () => {
  const ask = (row: Row, rules?: typeof RULES) => {
    const { result, reason, control, cautions } = verdict(row.pins, row.needs, row.runs, row.walk, rules);
    return { result, reason, control, cautions };
  };

  test.each(verdicts)('$id $name', (row) => {
    expect(ask(row)).toEqual(row.want);
  });

  test('a page loop that restarts cannot prove its request count in one run', () => {
    const row = structuredClone(verdicts[0]!);
    row.needs = needsFrom({ recipe: 'A11', facts: { loop: { kind: 'while' } } });
    expect(row.needs).toEqual(['not-empty', 'total-over-one-page', 'walk-request-count', 'two-pages']);
    for (const run of row.runs) run.covers = [...row.needs];
    expect(ask(row)).toMatchObject({ result: 'NOT PROVEN', reason: 'need-not-tested' });
  });

  test('every reason is in the table, and every SAME caught the hidden item', () => {
    expect(new Set(verdicts.map((row) => row.want.reason))).toEqual(new Set(Object.keys(REASONS)));
    const same = verdicts.filter((row) => row.want.result === 'SAME');
    expect(same.map((row) => row.id)).toEqual(inOrder('V', 14, 3));
    expect(same.every((row) => row.want.control === 'caught')).toBe(true);
  });

  // This is the proof that the table can fail: an engine that forgets one rule gets at least one row wrong.
  test.each(RULES.map((rule) => [rule.name, rule] as const))('without the rule %s the table notices', (_, rule) => {
    const rest = RULES.filter((other) => other !== rule);
    const wrong = verdicts.filter((row) => {
      try {
        return JSON.stringify(ask(row, rest)) !== JSON.stringify(row.want);
      } catch {
        return true; // a later rule could not work without this one
      }
    });
    expect(wrong.length).toBeGreaterThan(0);
  });

  test('every hash in the table is the hash of the exact text, except in the two rows about a wrong one', () => {
    const hashOf = (text: string) => createHash('sha256').update(exact(text)).digest('hex');
    const wrong = verdicts.filter((row) => row.runs.some((one) => one.answerText && one.answerSha256 && hashOf(one.answerText) !== one.answerSha256));
    expect(wrong.map((row) => row.name)).toEqual(['The text of one answer does not give its hash', 'One hash was made before the names were sorted']);
    const broken = verdicts.filter((row) => row.runs.some((one) => one.answerSha256 && !/^[0-9a-f]{64}$/.test(one.answerSha256)));
    expect(broken.map((row) => row.name)).toEqual(['Every read has only the start of a hash', 'The hidden-item read has text that is no hash']);
  });

  // Change one thing in a proof that is SAME. Whatever it is, the word may not stay SAME.
  test('the hidden item is only caught when the new read itself is sound', () => {
    const controls = (name: string) => breakEach(verdicts[0] as Row).filter(([broken]) => broken === `new: ${name}`).map(([, row]) => ask(row).control);
    for (const name of ['error', 'cut', 'wanted a change', 'read settings', 'usedOld', 'usedNew', 'another board', 'a call failed', 'cannot be compared']) {
      expect([name, controls(name)]).toEqual([name, ['not-caught']]);
    }
    expect(controls('covers nothing')).toEqual(['caught']);
  });

  test('a good proof with any one part broken is NOT PROVEN', () => {
    const good = verdicts[0] as Row;
    const broken = breakEach(good);
    const still = broken.filter(([, row]) => ask(row).result !== 'NOT PROVEN').map(([name]) => name);
    expect(ask(good).result).toBe('SAME');
    expect(broken.length).toBeGreaterThan(120);
    expect(still).toEqual([]);
  });

  test('every sentence is short, plain and has no banned character', () => {
    for (const row of verdicts) {
      const { say } = verdict(row.pins, row.needs, row.runs, row.walk);
      expect(say.length).toBeGreaterThan(20);
      expect(say).not.toMatch(/[\u2013\u2014\u2018\u2019\u201c\u201d]/);
      expect(say).toMatch(/\.$/);
    }
  });
});

const LOST = 'Jira stopped before the last page';

/** The text without its line number `n` that throws when a token is lost. */
function dropLine(text: string, n: number): string {
  let seen = -1;
  return text.split('\n').filter((line) => !line.includes(LOST) || ++seen !== n).join('\n');
}

type Row = (typeof verdicts)[number];

/** Copies of one proof, each with one thing wrong, and the name of that thing. */
function breakEach(good: Row): [string, Row][] {
  const out: [string, Row][] = [];
  const add = (name: string, change: (row: Row) => void) => {
    const row = structuredClone(good);
    change(row);
    out.push([name, row]);
  };
  const other = 'f'.repeat(64);
  for (const name of ['attemptId', 'who', 'argsSha256', 'oldExecutedSha256', 'swapExecutedSha256', 'newExecutedSha256', 'sourceSha256', 'patchSha256', 'targetSha256'] as const) {
    add(`pin ${name} is empty`, ({ pins }) => void (pins[name] = ''));
  }
  for (const name of ['now', 'seed', 'unread'] as const) add(`pin ${name}`, ({ pins }) => void (pins[name] += 1));
  add('nothing to hide', ({ pins }) => void (pins.mustCatch = []));
  good.runs.forEach((run, i) => {
    const change = (name: string, how: (one: typeof run) => void) => add(`${run.which}: ${name}`, ({ runs }) => how(runs[i] as typeof run));
    add(`${run.which} is gone`, ({ runs }) => void runs.splice(i, 1));
    add(`${run.which} is there twice`, ({ runs }) => void runs.push(structuredClone(run)));
    for (const name of ['attemptId', 'who', 'argsSha256', 'executedSha256', 'answerSha256'] as const) change(name, (one) => void (one[name] = other));
    for (const name of ['now', 'seed'] as const) change(name, (one) => void (one[name] += 1));
    for (const state of ['error', 'cut'] as const) change(state, (one) => void (one.state = state));
    change('cannot be compared', (one) => void (one.notComparable = 'a Map'));
    change('a call failed', (one) => void one.failures.push({ role: 'other', path: '/rest/api/3/myself', status: 200, kind: 'bad-body' }));
    change('a call was refused', (one) => void one.refusals.push({ method: 'GET', path: '//x', reason: 'bad-path', detail: 'Not a path in Jira.' }));
    if (run.patchSha256) change('patchSha256', (one) => void (one.patchSha256 = other));
    if (run.which === 'control') {
      change('inCall', (one) => void (one.hid && (one.hid.inCall = '')));
      change('tried', (one) => void (one.hid && (one.hid.tried = 0)));
      change('role', (one) => void (one.hid && (one.hid.role = 'old-call')));
      change('nothing hidden', (one) => void delete one.hid);
      if (run.hid?.what === 'item') change('nothing taken away', (one) => void (one.items += 1));
      else change('nothing taken away', (one) => void ((one.jiraTotal ?? 0) && (one.jiraTotal = Number(one.jiraTotal) + 1)));
      change('same answer as new', (one) => void Object.assign(one, { answerText: good.runs[1]?.answerText, answerSha256: good.runs[1]?.answerSha256 }));
      return;
    }
    change('wanted a change', (one) => void one.wantedWrites.push({ method: 'PUT', path: '/rest/api/3/issue/A-1', bodySha256: other }));
    change('read settings', (one) => void (one.readStorage = true));
    change('usedOld', (one) => void (one.usedOld = !one.usedOld));
    change('usedNew', (one) => void (one.usedNew = !one.usedNew));
    change('another board', (one) => void (one.targetsSha256 = [other]));
    change('covers nothing', (one) => void (one.covers = []));
    if (run.which.startsWith('old')) change('no total from Jira', (one) => void delete one.jiraTotal);
  });
  for (const name of ['attemptId', 'who', 'targetSha256'] as const) add(`walk ${name}`, ({ walk }) => void (walk && (walk[name] = other)));
  for (const name of ['failures', 'items', 'uniqueIds'] as const) add(`walk ${name}`, ({ walk }) => void (walk && (walk[name] += 1)));
  add('walk is gone', (row) => void (row.walk = null));
  return out;
}

/** Each need comes from one thing the code does. `not-empty` is always there. */
type RepairFacts = Pick<GoldenShape, 'facts' | 'recipe'>;
function needsFrom(one: RepairFacts): Need[] {
  const { reads, loop, call } = one.facts;
  const needs: Need[] = ['not-empty'];
  // A call that asks for no items has no page, so its total cannot be mixed up with the length of one.
  const hasPage = one.facts.params?.maxResults?.value !== 0;
  if (hasPage && holdsTotal(one)) needs.push('total-over-one-page');
  if (loop?.kind && loop.kind !== 'none') {
    if (one.recipe === 'A11') needs.push('walk-request-count');
    needs.push('two-pages');
  }
  if (reads?.total === 'zero-check-only') needs.push('zero-and-some');
  if (reads?.fieldPaths?.length) needs.push('fields-present');
  if (call?.family === 'workflow-search') needs.push('scope-seen');
  return needs;
}

/** `item` when the repaired code uses the list or counts pages, `count` when it asks a count call. */
function hiddenTests(files: SourceFile[]): Hid['what'][] {
  const text = files.map((file) => file.text).join('\n');
  return [...(/\bissues\b/.test(text) ? (['item'] as const) : []), ...(text.includes('/approximate-count`') ? (['count'] as const) : [])];
}

/** A rebuilt page includes the total even if the loop only uses it to stop. */
const holdsTotal = ({ facts: { reads }, recipe }: RepairFacts) => recipe === 'A11' || reads?.total === 'number' || reads?.total === 'guarded-fallback';

/** A door that takes the first item out of every list that holds it, or one off every count. */
function hiding(what: Hid['what'], door: Door): Door {
  let first: string | undefined;
  return async (request) => {
    const answer = await door(request);
    const body = JSON.parse(answer.body);
    if (what === 'count' && typeof body.count === 'number') body.count -= 1;
    if (what === 'item' && Array.isArray(body.issues)) {
      first ??= body.issues[0]?.id;
      body.issues = body.issues.filter((issue: { id: string }) => issue.id !== first);
    }
    return { ...answer, body: JSON.stringify(body) };
  };
}

const manifestOf = (files: SourceFile[]) => files.find((file) => file.path === 'manifest.yml')?.text ?? '';
const scopesIn = (files: SourceFile[]) => [...manifestOf(files).matchAll(/^ +- ((?:read|write|manage):\S+)/gm)].map((found) => found[1]);

/** Lines taken out plus lines put in, as a patch would show them. */
function changedLines(before: string, after: string): number {
  const [a, b] = [before.split('\n'), after.split('\n')];
  let row = new Array<number>(b.length + 1).fill(0);
  for (const line of a) {
    const next = [0];
    b.forEach((other, j) => next.push(line === other ? (row[j] ?? 0) + 1 : Math.max(row[j + 1] ?? 0, next[j] ?? 0)));
    row = next;
  }
  return a.length + b.length - 2 * (row[b.length] ?? 0);
}
