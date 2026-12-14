import { describe, expect, it } from 'vitest';
import { changedLines, sidesOf, type Part } from '../src/diff.ts';

describe('reading a patch', () => {
  const diff = ['--- a/src/backlog.ts', '+++ b/src/backlog.ts', '@@ -20,7 +20,9 @@', ' export async function read() {', '-  const res = await old();', '+  const res = await fresh();', '   const body = await res.json();', '-  return body;', '+  const total = 1;', '+  return { ...body, total };', ' }', ''].join('\n');

  it('shows only the lines that changed, old beside new, with the line they start on', () => {
    expect(changedLines(diff)).toEqual([
      { path: 'src/backlog.ts', line: 21, gone: ['  const res = await old();'], came: ['  const res = await fresh();'] },
      { path: 'src/backlog.ts', line: 23, gone: ['  return body;'], came: ['  const total = 1;', '  return { ...body, total };'] },
    ]);
  });

  it('gives nothing for an empty patch', () => {
    expect(changedLines('')).toEqual([]);
  });
});

describe('one change, as a person reads it', () => {
  const lit = (parts: Part[][]): string[] => parts.map((line) => line.filter((part) => part.lit).map((part) => part.text).join('|'));
  const text = (parts: Part[][]): string[] => parts.map((line) => line.map((part) => part.text).join(''));

  it('lights only the part of a line that changed, and never cuts inside a word', () => {
    const sides = sidesOf({ gone: ['  const res = await api.requestJira(route`/rest/agile/1.0/board/${id}/backlog`);'], came: ['  const res = await api.requestJira(route`/rest/software/1.0/board/${id}/backlog`);'] });
    expect(sides.shape).toBe('pair');
    expect(lit(sides.gone)).toEqual(['agile']);
    expect(lit(sides.came)).toEqual(['software']);
    // Words that share letters at an end are lit whole: `total` and `totals`, `board` and `boards`.
    const words = sidesOf({ gone: ['return total;'], came: ['return totals;'] });
    expect([lit(words.gone), lit(words.came)]).toEqual([['total'], ['totals']]);
    const inside = sidesOf({ gone: ['read(boardId, start);'], came: ['read(boardKey, start);'] });
    expect([lit(inside.gone), lit(inside.came)]).toEqual([['boardId'], ['boardKey']]);
  });

  it('keeps every letter of every line, and takes off only the space that all lines start with', () => {
    const sides = sidesOf({ gone: ['    if (a) {', '      b();'], came: ['    if (a && c) {', '      b(c);'] });
    expect(text(sides.gone)).toEqual(['if (a) {', '  b();']);
    expect(text(sides.came)).toEqual(['if (a && c) {', '  b(c);']);
  });

  it('lights a whole line when two lines have little in common', () => {
    const sides = sidesOf({ gone: ['  return body;'], came: ['  throw new Error(`Backlog count failed: ${count.status}`);'] });
    expect(lit(sides.gone)).toEqual(['return body;']);
    expect(lit(sides.came)).toEqual(['throw new Error(`Backlog count failed: ${count.status}`);']);
  });

  it('gives added lines no twin, and removed lines none either', () => {
    expect(sidesOf({ gone: [], came: ['  const total = 1;'] })).toEqual({ shape: 'added', gone: [], came: [[{ text: 'const total = 1;', lit: true }]] });
    expect(sidesOf({ gone: ['  old();', ''], came: [] })).toMatchObject({ shape: 'removed', came: [] });
  });

  it('shows one line that became many as old beside new, whole lines', () => {
    const sides = sidesOf({ gone: ['  return body;'], came: ['  const total = 1;', '  return { ...body, total };'] });
    expect(sides.shape).toBe('uneven');
    expect(lit(sides.came)).toEqual(['const total = 1;', 'return { ...body, total };']);
  });
});
