import { describe, expect, it } from 'vitest';
import { catalogue } from '../../packages/catalogue/src/index.ts';
import type { MockOptions } from '../../tests/mock-jira/index.ts';
import { makeDescriber } from '../src/proof/describe.ts';
import { countOn, finishedCount, startCounting, walkOf, type CountInput } from '../src/proof/walk.ts';
import { authenticationError, pretendJira } from './help/jira.ts';

const describer = makeDescriber(catalogue.entries.find(({ id }) => id === 'GET /rest/agile/1.0/board/{boardId}/backlog')!, []);
const asking = describer.about({ method: 'GET', path: '/rest/agile/1.0/board/1/backlog?jql=a', as: 'user' });

/** Our own count over a pretend board, with small pages so that there are many of them. */
async function count(options: MockOptions, { size = 50, ...more }: { size?: number; before?: ReturnType<typeof pretendJira>['before'] } & Partial<CountInput> = {}) {
  const jira = pretendJira(options);
  jira.before = more.before;
  const path = (describer.walkPath(asking) as string).replace('maxResults=5000', `maxResults=${size}`);
  const input: CountInput = { ask: jira.ask, clock: () => 0, wait: async () => {}, endsAt: 20_000, points: 10_000, describer, ...more };
  const state = await countOn(startCounting({ attemptId: 'try-1', who: 'anna', path, targetSha256: asking.targetSha256, now: 0 }), input);
  return { state, walk: walkOf(state), jira, input };
}
const good = (walk: ReturnType<typeof walkOf>) => finishedCount(walk) !== null;

describe('our own count, one by one', () => {
  it('distinguishes an empty list from a count with no pages', async () => {
    const { walk } = await count({ items: 0 });
    expect(finishedCount(walk)).toBe(0);
    expect(finishedCount({ ...walk, pages: 0 })).toBeNull();
  });

  it.each([
    [0, 1],
    [49, 1],
    [50, 2],
    [51, 2],
    [100, 3],
    [101, 3],
    [250, 6],
  ])('%i items, read to the last page', async (items, pages) => {
    const { walk } = await count({ items });
    expect(walk).toMatchObject({ attemptId: 'try-1', who: 'anna', targetSha256: asking.targetSha256, items, uniqueIds: items, pages, ended: 'isLast', failures: 0 });
    expect(good(walk)).toBe(true);
  });

  it('asks for ids only, in the largest page, with the same filter and the same person', async () => {
    const jira = pretendJira({ items: 4641 });
    const path = describer.walkPath(asking) as string;
    const state = await countOn(startCounting({ attemptId: 'a', who: 'b', path, targetSha256: asking.targetSha256, now: 0 }), { ask: jira.ask, clock: () => 0, wait: async () => {}, endsAt: 9e9, points: 9e9, describer });
    expect(walkOf(state)).toMatchObject({ items: 4641, uniqueIds: 4641, pages: 1, ended: 'isLast' });
    expect(jira.log.map(({ path, query }) => `${path}?${query}`)).toEqual(['/rest/software/1.0/board/1/backlog?jql=a&fields=id&maxResults=5000']);
    expect(state.points).toBe(4642);
  });

  it.each<[string, MockOptions, object]>([
    ['one id twice', { items: 101, mode: 'repeated-id' }, { items: 101, uniqueIds: 100 }],
    ['a token that never moves', { items: 250, mode: 'stuck-token' }, { ended: 'cut' }],
    ['a page without a token and without an end', { items: 101, mode: 'lost-token' }, { ended: 'no-token', items: 25 }],
    ['a page that is no JSON', { items: 101, mode: 'broken-json' }, { ended: 'cut', failures: 1 }],
    ['a page that says no', { items: 101, mode: 'forbidden' }, { ended: 'cut', failures: 1 }],
    ['a page that says slow down, twice', { items: 101, mode: 'rate-limited' }, { ended: 'cut', failures: 1 }],
  ])('is worth nothing with %s', async (_name, options, wanted) => {
    const { walk } = await count(options);
    expect(walk).toMatchObject(wanted);
    expect(good(walk)).toBe(false);
  });

  it('is one short when Jira loses an item, so it can not agree with the old total', async () => {
    expect((await count({ items: 101, mode: 'lost-item' })).walk).toMatchObject({ uniqueIds: 100, ended: 'isLast' });
  });

  it('is worth nothing when one page in the middle fails', async () => {
    const before: ReturnType<typeof pretendJira>['before'] = (_, n) => (n === 2 ? { status: 503, headers: {}, body: '' } : undefined);
    const { walk } = await count({ items: 250 }, { before });
    expect(walk).toMatchObject({ failures: 1, ended: 'cut', items: 100 });
    expect(good(walk)).toBe(false);
  });

  it('takes an empty page without any mark as an end, and a row without an id as a failure', async () => {
    const page = (body: object) => () => ({ status: 200, headers: {}, body: JSON.stringify(body) });
    expect((await count({}, { before: page({ issues: [] }) })).walk).toMatchObject({ ended: 'empty-page', items: 0 });
    expect((await count({}, { before: page({ issues: [], isLast: false }) })).walk).toMatchObject({ ended: 'no-token' });
    for (const issues of [[{ id: '1' }, {}], [{ id: '' }], [null], 'all', undefined]) expect((await count({}, { before: page({ issues, isLast: true }) })).walk).toMatchObject({ failures: 1, ended: 'cut' });
  });

  it('stops when the points are used up', async () => {
    expect((await count({ items: 4641 }, { points: 200 })).walk).toMatchObject({ ended: 'cut', items: 200 });
  });

  it('goes on in the next step where it stopped, and counts the same', async () => {
    let now = 0;
    const clock = () => (now += 4_000);
    const { state, jira, input } = await count({ items: 250 }, { clock });
    expect([state.ended, state.pages]).toEqual([null, 4]);
    expect(walkOf(state).ended).toBe('cut');
    const copy = JSON.parse(JSON.stringify(state)) as typeof state;
    const end = await countOn(copy, input);
    expect(walkOf(end)).toEqual({ ...(await count({ items: 250 })).walk });
    expect([copy.pages, jira.log.length]).toEqual([4, 6]);
  });

  it('stops after one page when a step may read only one, and goes on with the next page in the next step', async () => {
    const { state, jira, input } = await count({ items: 250 }, { mostPages: 1 });
    expect([state.ended, state.pages, state.ids.length]).toEqual([null, 1, 50]);
    const next = await countOn(state, input);
    expect([next.ended, next.pages, next.ids.length, jira.log.length]).toEqual([null, 2, 100, 2]);
    // Without that limit the same count reads on to the end, so the limit above did stop it.
    const { state: whole } = await count({ items: 250 });
    expect([whole.ended, whole.pages]).toEqual(['isLast', 6]);
  });

  it('gives the request for access back as it came', async () => {
    const error = authenticationError();
    await expect(count({}, { before: () => { throw error; } })).rejects.toBe(error);
  });

  it('never counts another question', async () => {
    const jira = pretendJira();
    const other = startCounting({ attemptId: 'a', who: 'b', path: '/rest/software/1.0/board/2/backlog?fields=id', targetSha256: asking.targetSha256, now: 0 });
    await expect(countOn(other, { ask: jira.ask, clock: () => 0, wait: async () => {}, endsAt: 1, points: 10, describer })).rejects.toThrow('asks about something else');
    expect(jira.log).toEqual([]);
  });
});
