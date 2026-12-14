import { describe, expect, it } from 'vitest';
import { changedLines } from '../src/diff.ts';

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
