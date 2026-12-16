import { describe, expect, it } from 'vitest';
import type { CallFacts, TapeEntry } from '@bib/contracts';
import { covers } from '../src/proof/covers.ts';
import { madeFrom, shape } from './help/app.ts';

const factsOf = (id: string): CallFacts => madeFrom(shape(id)).facts;

describe('what a read tested', () => {
  const call = (more: Partial<TapeEntry> = {}): TapeEntry => ({
    n: 1, method: 'GET', path: '/x', role: 'old-call', targetSha256: 't', asked: 'user', codeAskedAs: 'user', status: 200, bodyValid: true,
    total: 231, pageSize: 50, items: 50, newItems: 50, fieldsSeen: [], idsSha256: '', ended: false, bytes: 1, sha256: '', ms: 1, ...more,
  });
  const reads = (fieldPaths: string[] = []) => ({ reads: { ...factsOf('S02').reads, fieldPaths } });
  const seen = (tape: TapeEntry[], paths: string[] = [], mustCatch: ('item' | 'count')[] = ['item']) => covers(tape, reads(paths), mustCatch);

  it('a full first page of a longer list', () => {
    expect(seen([call()])).toEqual(['not-empty', 'total-over-one-page']);
    expect(seen([call({ total: 50 })])).toEqual(['not-empty']);
    expect(seen([call({ items: 49 })])).toEqual(['not-empty']);
    expect(seen([call({ pageSize: 0, items: 0 })])).toEqual(['not-empty']);
  });

  it('a second page with new items', () => {
    const twoPages = seen([call(), call({ newItems: 50 })]);
    expect(twoPages).toContain('two-pages');
    expect(twoPages).not.toContain('walk-request-count');
    expect(seen([call(), call({ newItems: 0 })])).not.toContain('two-pages');
    expect(seen([call({ items: 0, newItems: 0 }), call()])).not.toContain('two-pages');
    expect(seen([call(), call({ targetSha256: 'another' })])).not.toContain('two-pages');
    expect(seen([call(), call({ status: 403 })])).not.toContain('two-pages');
  });

  it('nothing at all when every answer was empty, failed or unreadable', () => {
    const nothing = { items: 0, newItems: 0, total: 0 };
    for (const tape of [[], [call(nothing)], [call({ status: 403 })], [call({ bodyValid: false })], [call({ role: 'other' })]]) expect(seen(tape)).toEqual([]);
  });

  it('the new code needs items when it uses the list, and only a number when it asks for one', () => {
    const count = call({ role: 'count-call', items: 0, newItems: 0 });
    expect(seen([count], [], ['item', 'count'])).toEqual([]);
    expect(seen([count], [], ['count'])).toEqual(['not-empty']);
    expect(seen([call({ ...count, total: 0 })], [], ['count'])).toEqual([]);
  });

  it('every field the code reads, over all pages, and never from an empty list of fields', () => {
    const [one, two] = [call({ fieldsSeen: ['key'] }), call({ fieldsSeen: ['fields.a'] })];
    expect(seen([one, two], ['key', 'fields.a'])).toContain('fields-present');
    expect(seen([one], ['key', 'fields.a'])).not.toContain('fields-present');
    expect(seen([one], [])).not.toContain('fields-present');
  });

  it('both kinds of workflow, and never two boards', () => {
    expect(seen([call({ scopesSeen: ['global'] }), call({ scopesSeen: ['project'] })])).toContain('scope-seen');
    expect(seen([call({ scopesSeen: ['global'] })])).not.toContain('scope-seen');
    expect(seen([call(), call()])).not.toContain('zero-and-some');
  });
});
