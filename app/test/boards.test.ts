import { describe, expect, it } from 'vitest';
import type { Patched } from '@bib/contracts';
import { catalogue } from '../../packages/catalogue/src/index.ts';
import { bestInput } from '../src/jira/boards.ts';
import { engineFor, madeFrom, shape } from './help/app.ts';
import { authenticationError, pretendJira, type PretendBoard } from './help/jira.ts';

function pick(id: string, boards: PretendBoard[], more: { before?: ReturnType<typeof pretendJira>['before']; clock?: () => number } = {}) {
  const one = shape(id);
  const made = madeFrom(one);
  const jira = pretendJira({ ...one.mock, boards });
  jira.before = more.before;
  const known = catalogue.entries.find((entry) => entry.id === made.facts.call.entryId)!;
  const repair = engineFor(made).repair(made.files, 'call-1', 'cheap') as Patched;
  return { jira, found: bestInput({ ask: jira.ask, clock: more.clock ?? Date.now, wait: async () => {} }, known, made.facts, made.entry, repair) };
}
const board = (id: number, items: PretendBoard['items']): PretendBoard => ({ id, name: `Board ${id}`, items });

describe('which board to ask about', () => {
  it('the largest backlog, with its cost, and passes over the boards that have none or are closed', async () => {
    const { found, jira } = pick('S02', [board(3, 7), board(1, 4641), board(4, 'none'), board(5, 'closed'), board(6, 0), board(7, 60)]);
    expect(await found).toEqual({ args: ['1'], label: 'Board 1', items: 4641, pointsEstimate: 4950, passedOver: 2, notAsked: 0 });
    expect(jira.log.every(({ method }) => method === 'GET')).toBe(true);
  });

  it('the largest one that a check can still pay for', async () => {
    expect(await pick('S02', [board(1, 30_000), board(2, 9_000), board(3, 500)]).found).toMatchObject({ args: ['2'], items: 9_000 });
  });

  it('for a loop, one that can be read in time', async () => {
    const one = shape('S04');
    const slow = { ...one, entry: { ...one.entry, params: [{ name: 'id', kind: 'board' as const }] }, facts: { ...one.facts, call: { ...shape('S02').facts.call }, loop: { kind: 'while' as const, stops: ['total' as const] } } };
    const made = madeFrom(slow);
    const jira = pretendJira({ boards: [board(1, 4641), board(2, 900)] });
    const known = catalogue.entries.find((entry) => entry.id === made.facts.call.entryId)!;
    const found = await bestInput({ ask: jira.ask, clock: Date.now, wait: async () => {} }, known, made.facts, made.entry, engineFor(made).repair(made.files, 'call-1', 'cheap') as Patched);
    expect(found).toMatchObject({ args: ['2'], items: 900 });
  });

  it.each<[string, PretendBoard[], string]>([
    ['no board', [], 'empty-site'],
    ['only empty boards', [board(1, 0), board(2, 'none')], 'empty-site'],
    ['nothing longer than one page', [board(1, 50), board(2, 7)], 'one-page'],
    ['only lists that cost too much', [board(1, 20_000)], 'too-big'],
  ])('says so when there is %s', async (_name, boards, none) => expect(await pick('S02', boards).found).toMatchObject({ none }));

  it('reports the largest one-page list for practice', async () => {
    expect(await pick('S02', [board(1, 7), board(2, 41), board(3, 12)]).found).toMatchObject({ none: 'one-page', largest: 41 });
    const search = pick('S05', [], { before: () => ({ status: 200, headers: {}, body: '{"count":41}' }) });
    expect(await search.found).toMatchObject({ none: 'one-page', largest: 41 });
  });

  it('reads every page of the list of boards, and the same board wins every time', async () => {
    const many = Array.from({ length: 120 }, (_, n) => board(n + 1, n === 110 || n === 115 ? 900 : 60));
    expect(await pick('S02', many).found).toMatchObject({ args: ['111'], items: 900, notAsked: 0 });
  });

  it('stops in time, and says how many boards it did not ask', async () => {
    let now = 0;
    const many = Array.from({ length: 60 }, (_, n) => board(n + 1, 100 + n));
    const { found } = pick('S02', many, { clock: () => (now += 250) });
    const { notAsked, ...rest } = (await found) as Awaited<typeof found> & { items: number };
    expect(notAsked).toBeGreaterThan(0);
    expect(rest.items).toBeGreaterThan(100);
  });

  it('gives a search that everybody can ask', async () => {
    expect(await pick('S05', []).found).toMatchObject({ args: ['created >= "2000-01-01"'], items: 101 });
  });

  it('does not guess inputs that only the maker knows', async () => {
    const made = madeFrom(shape('S02'));
    const entry = { ...made.entry, params: [...made.entry.params, { name: 'mode', kind: 'unknown' as const }] };
    const known = catalogue.entries.find(({ id }) => id === made.facts.call.entryId)!;
    const jira = pretendJira();
    await expect(bestInput({ ask: jira.ask, clock: Date.now, wait: async () => {} }, known, made.facts, entry, engineFor(made).repair(made.files, '', 'cheap') as Patched)).rejects.toThrow('only you know');
    expect(jira.log).toEqual([]);
  });

  it('lets the request for access through, and says so when there is no list of boards', async () => {
    const error = authenticationError();
    await expect(pick('S02', [], { before: () => { throw error; } }).found).rejects.toBe(error);
    await expect(pick('S02', [], { before: () => ({ status: 500, headers: {}, body: '' }) }).found).rejects.toThrow('did not give us the list of your boards');
  });
});

describe('when no list can be sized', () => {
  it('logs Jira statuses and the start of its error text, never a board name', async () => {
    const one = shape('S02');
    const made = madeFrom(one);
    const jira = pretendJira({ ...one.mock, boards: [board(1, 'closed'), board(2, 'closed')] });
    const known = catalogue.entries.find((entry) => entry.id === made.facts.call.entryId)!;
    const lines: Record<string, unknown>[] = [];
    const tools = { ask: jira.ask, clock: Date.now, wait: async () => {}, log: (line: Record<string, string | number | boolean>) => void lines.push(line) };
    await expect(bestInput(tools, known, made.facts, made.entry, engineFor(made).repair(made.files, 'call-1', 'cheap') as Patched)).rejects.toThrow(/could not get the size/);
    const line = lines.find(({ step }) => step === 'pick-sizes');
    expect(line).toMatchObject({ lists: 2 });
    expect(String(line?.failed)).toMatch(/^\d{3}/);
    expect(JSON.stringify(line)).not.toMatch(/Board 1|Board 2/);
  });
});

describe('a site that Atlassian is migrating', () => {
  const restricted = { status: 403, headers: {}, body: JSON.stringify({ errorMessages: ['Tenant is restricted: migration'] }) };
  it('names the migration when no list can be sized', async () => {
    const { found } = pick('S02', [board(1, 60)], { before: ({ path }) => (path.includes('approximate-count') || path.includes('/backlog') ? restricted : undefined) });
    await expect(found).rejects.toThrow(/migrating this Jira site/);
  });
  it('names the migration when the board list is closed', async () => {
    const { found } = pick('S02', [board(1, 60)], { before: ({ path }) => (path.startsWith('/rest/agile/1.0/board?') ? restricted : undefined) });
    await expect(found).rejects.toThrow(/migrating this Jira site/);
  });
});
