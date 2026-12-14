import { describe, expect, it } from 'vitest';
import type { Tagged } from '@bib/contracts';
import { tag } from '../../tests/reference/index.mjs';
import { shownOf, totalAt } from '../src/proof/shown.ts';

describe('the number on the screen', () => {
  const answer = (value: unknown): Tagged => tag(value);
  it('is found by the total that Jira reported, whatever the maker calls it', () => {
    const at = totalAt(answer({ first: 'A-1', page: { waiting: 4641 }, other: 50 }), 4641);
    expect(at).toEqual(['page', 'waiting']);
    const shown = (value: unknown) => shownOf(JSON.stringify(answer(value)), at);
    expect([shown({ page: { waiting: 4640 } }), shown({ page: {} }), shown({ page: { waiting: '4641' } }), shown({ page: { waiting: NaN } }), shown(5)]).toEqual([4640, null, null, null, null]);
    expect(totalAt(answer({ total: 50 }), 4641)).toBeNull();
    expect(totalAt(answer(4641), 4641)).toEqual([]);
  });
  it('is the length of a list, or the number itself, when the answer holds no total', () => {
    const shown = (value: unknown) => shownOf(JSON.stringify(answer(value)), null);
    expect([shown(['a', 'b']), shown(7), shown({ total: 7 }), shown('7'), shownOf(undefined, null)]).toEqual([2, 7, null, null, null]);
  });
});
