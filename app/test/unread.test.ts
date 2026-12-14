import { describe, expect, it } from 'vitest';
import { filesBehind, showedAll, unreadFor } from '../src/proof/unread.ts';

describe('code that nobody could read', () => {
  const files = [
    { path: 'src/a.ts', text: "import { b } from './lib/b.js';\nexport { c } from \"./c\";" },
    { path: 'src/lib/b.ts', text: "const d = require('../d'); import('./e');" },
    { path: 'src/c/index.ts', text: "import x from 'react';" },
    { path: 'src/d.js', text: '' },
    { path: 'src/alone.ts', text: "import './a';" },
  ];
  const entry = { file: 'src/a.ts', fn: 'f', exported: true, params: [] };
  it('counts only when the function needs it', () => {
    expect([...filesBehind(entry, files, ['src/lib/e.ts'])].sort()).toEqual(['src/a.ts', 'src/c/index.ts', 'src/d.js', 'src/lib/b.ts', 'src/lib/e.ts']);
    const count = (file: string, skipped: string, unread: string[] = []) =>
      unreadFor(entry, { unread }, { unreadable: [{ file, line: 1, why: '' }], skipped: [{ path: skipped, why: '' }] }, files);
    expect([count('src/alone.ts', 'README.md'), count('src/d.js', 'README.md'), count('src/alone.ts', 'src/lib/e.ts'), count('src/alone.ts', 'README.md', ['x'])])
      .toEqual([{ always: 0, untilRun: 0 }, { always: 0, untilRun: 1 }, { always: 1, untilRun: 0 }, { always: 1, untilRun: 0 }]);
  });

  it('a repair that keeps the old shape does not need to know what the code reads, and a skipped file still counts', () => {
    const left = (recipe: 'A1' | 'A11', skipped: string) =>
      unreadFor(entry, { unread: ['src/a.ts:3'] }, { unreadable: [], skipped: [{ path: skipped, why: '' }] }, files, recipe).always;
    expect([left('A1', 'README.md'), left('A11', 'README.md'), left('A11', 'src/lib/e.ts')]).toEqual([1, 0, 1]);
  });

  it('a run clears up only what it showed, and never another call that stops', () => {
    const went = (path: string, role: 'other' | 'old-call' = 'other', method: 'GET' | 'POST' = 'GET') => ({ role, method, path });
    const old = went('/rest/agile/1.0/board/1/backlog?startAt=0', 'old-call');
    expect(showedAll('ok', [old])).toBe(true);
    expect(showedAll('ok', [old, went('/rest/api/3/myself'), went('/rest/api/3/issue/DEMO-1?fields=summary')])).toBe(true);
    for (const path of ['/rest/agile/1.0/sprint/7/issue', '/rest/api/3/search?jql=x', '/rest/agile/1.0/epic/none/issue?maxResults=1']) {
      expect([path, showedAll('ok', [old, went(path)])]).toEqual([path, false]);
    }
    expect([showedAll('cut', [old]), showedAll('error', [old]), showedAll('ok', [])]).toEqual([false, false, false]);
  });
});
