import { describe, expect, it } from 'vitest';
import type { CallFacts } from '@bib/contracts';
import { catalogue } from '../../packages/catalogue/src/index.ts';
import { costOf, readCost, START_LIMIT } from '../src/proof/budget.ts';
import { countRequest } from '../src/proof/size.ts';
import { madeFrom, shape } from './help/app.ts';

const factsOf = (id: string): CallFacts => madeFrom(shape(id)).facts;

describe('what a check costs', () => {
  const quick = { usesApproximate: true, holdsTotal: true };
  const exact = { usesApproximate: false, holdsTotal: true };
  it('on the board of the film', () => {
    const facts = factsOf('S02');
    expect(costOf(facts, quick, 4641)).toMatchObject({ points: 5 * 51 + 53 + 4642, newRead: 53, walk: 4642, tooSlow: false });
    expect(costOf(facts, exact, 4641).points).toBe(5 * 51 + 51 + 4642 + 4642);
    expect(costOf(facts, exact, 4641).points).toBeLessThanOrEqual(START_LIMIT);
    expect(costOf(facts, exact, 5200).points).toBeGreaterThan(START_LIMIT);
    expect(costOf(facts, quick, 9600).points).toBeLessThanOrEqual(START_LIMIT);
    expect(costOf(facts, quick, 9700).points).toBeGreaterThan(START_LIMIT);
  });
  it('for a loop: every page, unless the maker put an end to it, and the time it takes', () => {
    const loop = factsOf('S04');
    expect(readCost(loop, 231)).toEqual({ points: 5 + 231, pages: 5 });
    expect(readCost(factsOf('S07'), 4641)).toEqual({ points: 4 + 300, pages: 4 });
    expect([costOf(loop, { usesApproximate: false, holdsTotal: false }, 1100).tooSlow, costOf(loop, { usesApproximate: false, holdsTotal: false }, 1300).tooSlow]).toEqual([false, true]);
  });
});

describe('how many items a question holds', () => {
  const ask = (id: string, args = shape(id).args) => {
    const { facts, entry } = madeFrom(shape(id));
    const known = catalogue.entries.find((one) => one.id === facts.call.entryId);
    return known ? countRequest(known, facts, entry, args) : 'no entry';
  };
  it('is asked from the inputs, with the count call of the catalogue', () => {
    expect(ask('S02')).toEqual({ method: 'GET', path: '/rest/software/1.0/board/1/backlog/approximate-count' });
    expect(ask('S03')).toEqual({ method: 'POST', path: '/rest/api/3/search/approximate-count', body: '{"jql":"sprint = 1"}' });
    expect(ask('S05')).toEqual({ method: 'POST', path: '/rest/api/3/search/approximate-count', body: '{"jql":"project = DEMO"}' });
    expect(ask('S02', ['a/b'])).toEqual({ method: 'GET', path: '/rest/software/1.0/board/a%2Fb/backlog/approximate-count' });
  });
  it('is not guessed', () => {
    expect([ask('S02', []), ask('S02', [{ id: 1 }]), ask('S05', [''])]).toEqual([null, null, null]);
    const { facts, entry } = madeFrom(shape('S02'));
    const known = catalogue.entries.find((one) => one.id === facts.call.entryId)!;
    expect(countRequest(known, { ...facts, params: { ...facts.params, jql: { kind: 'built', bounded: 'unknown' } } }, entry, ['1'])).toBeNull();
    expect(countRequest(known, facts, { ...entry, params: [...entry.params, ...entry.params] }, ['1', '2'])).toBeNull();
  });
});
