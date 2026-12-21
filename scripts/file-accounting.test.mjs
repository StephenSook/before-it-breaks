import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { expect, it } from 'vitest';
import { account } from './file-accounting.mjs';

it('counts all four outcomes on the mixed folder with the built scanner', () => {
  const root = mkdtempSync(join(tmpdir(), 'bib-accounting-'));
  const { files, large, link } = JSON.parse(readFileSync(new URL('../tests/fixtures/file-accounting.json', import.meta.url)));
  try {
    for (const { path, text } of files) {
      mkdirSync(dirname(join(root, path)), { recursive: true });
      writeFileSync(join(root, path), text);
    }
    writeFileSync(join(root, large.path), ' '.repeat(large.bytes));
    writeFileSync(join(root, 'invalid.ts'), Buffer.from([0xff, 0xfe]));
    const links = process.platform !== 'win32';
    if (links) {
      symlinkSync(link.target, join(root, link.path));
      symlinkSync('src', join(root, 'alias'), 'dir');
    }
    const run = spawnSync(process.execPath, ['scripts/file-accounting.mjs', root], { encoding: 'utf8' });
    expect(run.status, run.stderr).toBe(0);
    expect(run.stdout.trim().split(/\s+/)).toEqual([
      'parsed', '3', 'skipped', links ? '4' : '2', 'failed', '2', 'cut-short', '1',
      'Unaccounted', 'files:', '[]',
    ]);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

it('rejects missing, duplicate, unexpected and unexplained paths even when totals agree', () => {
  const report = {
    filesFound: 4, filesRead: 2, readPaths: ['a.js', 'extra.js'],
    skipped: [{ path: 'a.js', kind: 'failed', why: 'broken' }, { path: 'b.js', kind: 'cut-short', why: '' }],
  };
  const result = account(['a.js', 'b.js', 'c.js', 'd.js'], report);
  expect(result.ok).toBe(false);
  expect(result.unaccounted).toEqual(['a.js', 'b.js', 'c.js', 'd.js', 'extra.js']);
});
