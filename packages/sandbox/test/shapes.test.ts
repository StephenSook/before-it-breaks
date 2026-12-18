import { describe, expect, it } from 'vitest';
import type { SourceFile } from '@bib/contracts';
import { type LogEntry, type MockOptions, mockDoor } from '../../../tests/mock-jira/index.ts';
import { canonical, runFiles } from '../../../tests/reference/index.mjs';
import { shapes } from '../../../tests/reference/golden-files.ts';
import { recordingDoor, runControls, runInBox, type Door } from '../src/index.ts';
import { NOW, plain } from './helpers.ts';
import { describeRoles, withoutTypes } from './jira.ts';

type Shape = (typeof shapes)[number];
const exact = (tagged: string): string => {
  const found = canonical(tagged);
  if (!found.ok) throw new Error(found.why);
  return found.text;
};
const inputOf = (one: Shape, files: SourceFile[]) => ({ files: withoutTypes(files), entry: one.entry, args: one.args, now: NOW, seed: 1 });

async function run(one: Shape, files: SourceFile[], options: MockOptions = one.mock) {
  const jira = mockDoor(options);
  const door = recordingDoor(jira as Door);
  const boxed = await runInBox({ ...inputOf(one, files), door, describe: describeRoles() });
  return { boxed, door, log: (jira as unknown as { log: LogEntry[] }).log };
}

describe('the 14 shapes run in the box as they do in plain Node', () => {
  const versions = shapes.flatMap((one) =>
    (['files', 'swap', 'cheap', 'fallback'] as const).flatMap((version) => (one[version] ? [{ id: one.id, version, one, files: one[version] }] : [])));

  it.each(versions)('$id $version', async ({ id, version, one, files }) => {
    const { boxed, log } = await run(one, files);
    if (id === 'S12' && version === 'files') {
      // The old search asked by POST. That address is not one of the two that only read, so it never leaves the box.
      expect(boxed.refusals).toMatchObject([{ method: 'POST', path: '/rest/api/3/search', reason: 'write' }]);
      expect(log).toEqual([]);
      return;
    }
    const reference = await runFiles({ files, entry: one.entry, args: one.args, door: mockDoor(one.mock), maxCalls: 200 });
    if (reference.state !== 'ok' && /stopped after/.test(reference.error)) {
      // With only the address changed, these three read the first page for ever.
      expect(boxed).toMatchObject({ state: 'stopped', stoppedBy: 'maxCalls' });
      expect(boxed.tape).toHaveLength(200);
      return;
    }
    expect(boxed.refusals).toEqual([]);
    expect(boxed.state === 'ok' ? exact(boxed.tagged!) : `${boxed.errorName}: ${boxed.errorMessage}`).toBe(reference.state === 'ok' ? exact(reference.tagged) : reference.error);
    expect(boxed.tape).toHaveLength(reference.calls);
  });

  it('gives the numbers of the film: 4641, the total missing, 4641', async () => {
    const one = shapes.find(({ id }) => id === 'S02') as Shape;
    const total = async (files: SourceFile[]) => (plain(JSON.parse((await run(one, files)).boxed.tagged!)) as { total?: number }).total;
    expect([await total(one.files), await total(one.swap), await total(one.cheap)]).toEqual([4641, undefined, 4641]);
  });
});

describe('the hidden item', () => {
  const control = async (one: Shape, files: SourceFile[], kinds: ('item' | 'count')[], more = {}) => {
    const { boxed, door, log } = await run(one, files);
    expect(boxed.state).toBe('ok');
    const asked = log.length;
    // A live door goes in too. It must stay shut.
    const live = { door: () => Promise.reject(new Error('a live call')) };
    const found = await runControls({ ...live, ...inputOf(one, files), recorded: door.recorded, tagged: boxed.tagged!, kinds, describe: describeRoles, ...more });
    expect(log).toHaveLength(asked);
    return found;
  };
  const repairs = shapes.flatMap((one) =>
    (['cheap', 'fallback'] as const).flatMap((version) => {
      const files = one[version];
      if (!files) return [];
      const counts = files.some(({ text }) => text.includes('/approximate-count`'));
      const kinds: ('item' | 'count')[] = [...(one.id === 'S08' && counts ? [] : ['item' as const]), ...(counts ? ['count' as const] : [])];
      return [{ id: one.id, version, one, files, kinds }];
    }));

  it.each(repairs)('is noticed by $id $version: $kinds', async ({ one, files, kinds }) => {
    const controls = await control(one, files, kinds);
    expect(controls.map(({ what }) => what)).toEqual(kinds);
    for (const { what, noticed, hid, run } of controls) {
      expect({ what, noticed, state: run?.state, refusals: run?.refusals }).toEqual({ what, noticed: true, state: 'ok', refusals: [] });
      expect(hid).toMatchObject({ what, role: what === 'item' ? 'new-call' : 'count-call', tried: 1 });
      expect(hid?.inCall).not.toBe('');
    }
  });

  it('reads 4640 when one of 4641 is hidden, with the quick repair and with the exact one', async () => {
    const totals = async (id: string, version: 'cheap' | 'fallback', kind: 'item' | 'count') => {
      const one = shapes.find((shape) => shape.id === id) as Shape;
      const [found] = await control(one, one[version] as SourceFile[], [kind]);
      return (plain(JSON.parse(found?.run?.tagged ?? 'null')) as { total: number }).total;
    };
    expect(await totals('S02', 'cheap', 'count')).toBe(4640);
    // The quick repair takes its total from the count call, so a lost item shows in the list and not in the total.
    expect(await totals('S02', 'cheap', 'item')).toBe(4641);
    expect(await totals('S02', 'fallback', 'item')).toBe(4640);
  });

  const S01 = shapes.find(({ id }) => id === 'S01') as Shape;
  const code = (body: string, before = ''): SourceFile[] => [
    { path: S01.entry.file, text: `import api, { route } from '@forge/api';\n${before}\nexport async function ${S01.entry.fn}(id) {\nconst ask = async (path) => (await api.asUser().requestJira(path)).json();\n${body}\n}` },
  ];
  const LIST = 'route`/rest/software/1.0/sprint/${id}/issue`';

  it('tries the first, then the last, then the others, and tells which one was noticed', async () => {
    const tried = async (body: string) => {
      const [found] = await control(S01, code(body), ['item']);
      return [found?.noticed, found?.hid?.position, found?.hid?.tried, found?.key];
    };
    expect(await tried(`const { issues } = await ask(${LIST}); return issues[0].key;`)).toEqual([true, 1, 1, 'DEMO-1']);
    expect(await tried(`const { issues } = await ask(${LIST}); return issues.filter((i) => i.key === 'DEMO-50').map((i) => i.key);`)).toEqual([true, 50, 2, 'DEMO-50']);
    expect(await tried(`const { issues } = await ask(${LIST}); return issues.filter((i) => i.key === 'DEMO-3').map((i) => i.key);`)).toEqual([true, 3, 4, 'DEMO-3']);
  });

  it('is not noticed by code that can not see a loss, and then names the first item', async () => {
    const blind = code(`await ask(${LIST}); return { total: 231 };`);
    const [found] = await control(S01, blind, ['item'], { maxTries: 4 });
    expect(found).toMatchObject({ what: 'item', noticed: false, hid: { what: 'item', role: 'new-call', position: 1, tried: 4 }, run: { state: 'ok' } });
    const started = performance.now();
    const [timed] = await control(S01, blind, ['item'], { maxMs: 300 });
    expect(timed?.hid?.tried).toBeLessThan(50);
    expect(performance.now() - started).toBeLessThan(5_000);
  });

  it('never gets more time than its own limit, whatever the caller says', async () => {
    const { boxed, door } = await run(S01, S01.cheap);
    const slow = code(`const { issues } = await ask(${LIST}); if (issues.length < 50) for (;;); return issues.length;`);
    const answer = { recorded: door.recorded, tagged: '["n","50"]', kinds: ['item'] as const, describe: describeRoles };
    expect(boxed.state).toBe('ok');
    const started = performance.now();
    const [found] = await runControls({ ...inputOf(S01, slow), ...answer, limits: { wallMs: 15_000, cpuMs: 8_000 }, maxTries: 1 });
    expect(found).toMatchObject({ noticed: false, run: { state: 'stopped', stoppedBy: 'wallMs' } });
    expect(performance.now() - started).toBeLessThan(8_000);
    // It can still be made shorter.
    const [short] = await runControls({ ...inputOf(S01, slow), ...answer, limits: { wallMs: 900 }, maxTries: 1 });
    expect(short?.run).toMatchObject({ state: 'stopped', stoppedBy: 'wallMs' });
  });

  it('is not called noticed when it was a project that was hidden, or when there was nothing to hide', async () => {
    const projects = code("const { values } = await ask(route`/rest/api/3/workflows/search`); const list = await ask(route`/rest/agile/1.0/sprint/${id}/issue`); return [values.length, list.total];");
    const one = { ...S01, mock: { dataset: 'workflows' as const, pageSize: 50 } };
    const [found] = await control(one, projects, ['item']);
    expect(found?.hid?.role).toBe('new-call');
    const old = code('const list = await ask(route`/rest/agile/1.0/sprint/${id}/issue`); return list.issues.length;');
    expect(await control(S01, old, ['item', 'count'])).toEqual([{ what: 'item', noticed: false }, { what: 'count', noticed: false }]);
  });

  it.each([
    ['before and after', 'return issues.length === 50 ? new Map() : new Set();'],
    ['only before', 'return issues.length === 50 ? new Map() : issues.length;'],
    ['only after', 'return issues.length === 50 ? issues.length : [new Set()];'],
  ])('is not called noticed when an answer can not be compared, %s', async (_name, body) => {
    const [found] = await control(S01, code(`const { issues } = await ask(${LIST}); ${body}`), ['item'], { maxTries: 2 });
    expect(found).toMatchObject({ noticed: false });
    // The control: the same code with answers that can be compared.
    const [plainly] = await control(S01, code(`const { issues } = await ask(${LIST}); return issues.length;`), ['item'], { maxTries: 2 });
    expect(plainly).toMatchObject({ noticed: true });
  });

  it('is not called noticed when the answer changes by itself', async () => {
    // The file counts its own runs through something the box gives out, so the second run could differ. It can't: each
    // run starts clean. So we hand in another answer than the code gave.
    const { boxed, door } = await run(S01, S01.cheap);
    const found = await runControls({ ...inputOf(S01, S01.cheap), recorded: door.recorded, tagged: '["n","5"]', kinds: ['item'], describe: describeRoles });
    expect(boxed.tagged).not.toBe('["n","5"]');
    expect(found).toMatchObject([{ what: 'item', noticed: false, run: { state: 'ok' } }]);
    expect(found[0]?.hid).toBeUndefined();
  });

  it('finds each answer by its question when the code asks for many at once', async () => {
    const many = code("const pages = await Promise.all([3, 1, 2].map((n) => ask(route`/rest/software/1.0/board/${n}/backlog?maxResults=${n}`))); return pages.map((p) => p.issues.map((i) => i.key));");
    const [found] = await control({ ...S01, mock: { dataset: 'backlog-4641', pageSize: 50 } }, many, ['item']);
    expect(plain(JSON.parse(found?.run?.tagged ?? 'null'))).toEqual([['DEMO-2', 'DEMO-3'], [], ['DEMO-2']]);
  });

  describe('when a person picks the item', () => {
    const S02 = shapes.find(({ id }) => id === 'S02') as Shape;
    const total = (tagged: string | undefined): number => (plain(JSON.parse(tagged ?? 'null')) as { total: number }).total;

    it('uses the rows on the tape for a pick even when the automatic check asks only for a count', async () => {
      for (const pick of [1, 50]) {
        const found = await control(S02, S02.cheap, ['count'], { pick });
        expect(found).toMatchObject([{ what: 'item', noticed: true, key: `DEMO-${pick}`, hid: { role: 'new-call', position: pick } }]);
        expect(total(found[0]?.run?.tagged)).toBe(4641);
      }
    });

    it('hides that one item and no other, and names it by its key', async () => {
      const found = await control(S02, S02.cheap, ['item', 'count'], { pick: 7 });
      expect(found).toHaveLength(1);
      expect(found[0]).toMatchObject({ what: 'item', noticed: true, key: 'DEMO-7', hid: { what: 'item', role: 'new-call', position: 7, tried: 1 } });
      // The quick repair takes its total from the count call, so the total stays and the list is one shorter.
      expect(total(found[0]?.run?.tagged)).toBe(4641);
    });

    it('plays the count one lower for an item that the code never read, and gives no key for it', async () => {
      const found = await control(S02, S02.cheap, ['item', 'count'], { pick: 2317 });
      expect(found).toHaveLength(1);
      expect(found[0]).toMatchObject({ what: 'count', noticed: true, hid: { what: 'count', role: 'count-call', position: 4641 } });
      expect(found[0]?.key).toBeUndefined();
      expect(total(found[0]?.run?.tagged)).toBe(4640);
    });

    it('hides an item far down the list from code that reads every page', async () => {
      const found = await control(S02, S02.fallback as SourceFile[], ['item'], { pick: 2317 });
      expect(found).toMatchObject([{ what: 'item', noticed: true, key: 'DEMO-2317', hid: { position: 2317, tried: 1 } }]);
      expect(total(found[0]?.run?.tagged)).toBe(4640);
    });

    it('shows nothing for a place that holds no item, and never another item in its stead', async () => {
      for (const pick of [0, -3, 1.5, 4642, 99_999, Number.NaN]) {
        expect(await control(S02, S02.fallback as SourceFile[], ['item'], { pick }), String(pick)).toEqual([{ what: 'item', noticed: false }]);
      }
    });
  });
});
