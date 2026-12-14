import { describe, expect, it } from 'vitest';
import { filesBehind, unreadFor } from '../src/proof/unread.ts';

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
    expect([count('src/alone.ts', 'README.md'), count('src/d.js', 'README.md'), count('src/alone.ts', 'src/lib/e.ts'), count('src/alone.ts', 'README.md', ['x'])]).toEqual([0, 1, 1, 1]);
  });
});
