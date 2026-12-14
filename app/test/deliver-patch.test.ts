import { execFileSync, spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { expect, it } from 'vitest';
import { shapes } from '../../tests/reference/golden-files.ts';
import { patchFile } from '../src/deliver/patch.ts';
import { sha256 } from '../src/proof/hash.ts';
import { diffOf, engineFor, madeFrom, rust, shape } from './help/app.ts';

const tag = { kind: 'tag', name: 'v2.1' } as const;
const git = (cwd: string, ...args: string[]) =>
  execFileSync('git', ['-c', 'core.autocrlf=false', ...args], { cwd, encoding: 'utf8', stdio: 'pipe' });

it('applies every offered patch to a clean local clone, byte for byte', { timeout: 60_000 }, () => {
  const root = mkdtempSync(join(tmpdir(), 'bib-patch-'));
  const clone = join(root, 'clone');
  try {
    git(root, 'init', '-q');
    const cases = shapes.flatMap(row => row.offer.map(level => {
      const dir = row.id + '-' + level;
      for (const file of row.files) {
        const path = join(root, dir, file.path);
        mkdirSync(dirname(path), { recursive: true });
        writeFileSync(path, file.text);
        git(root, 'add', '--', dir + '/' + file.path);
      }
      return { dir, row, level };
    }));
    git(root, '-c', 'user.name=fixture', '-c', 'user.email=test@example.invalid', 'commit', '-qm', 'Clean files', '--no-gpg-sign');
    git(root, 'clone', '-q', '--local', '.', clone);
    expect(git(clone, 'status', '--porcelain')).toBe('');
    const seen = new Set<string>();
    for (const { dir, row, level } of cases) {
      const id = rust.scan(row.files).calls[0]!.id;
      // The four pending recipes have golden files but no engine patch yet.
      const actual = rust.repair(row.files, id, level);
      const repair = actual.kind === 'patched' ? actual : engineFor(madeFrom(row)).repair(row.files, id, level);
      if (actual.kind !== 'patched') expect(['S08', 'S10', 'S12', 'S14']).toContain(row.id);
      if (repair.kind !== 'patched') throw new Error(dir);
      const patch = patchFile(row.files, repair, tag);
      expect(patch).toEqual(patchFile(row.files, repair, tag));
      expect(patch.name).toMatch(/\.patch$/);
      expect(sha256(patch.diff)).toBe(repair.patchSha256);
      expect(patch.note).toContain('This fixes tag v2.1 only.');
      expect(patch.note).toContain('Type check: not run by us. Your CI will run it.');
      const applied = spawnSync('git', ['-c', 'core.autocrlf=false', 'apply', '--directory=' + dir, '-'], { cwd: clone, input: patch.diff });
      expect(applied.status, dir + ': ' + applied.stderr.toString()).toBe(0);
      for (const file of row[level]!) expect(readFileSync(join(clone, dir, file.path), 'utf8'), dir).toBe(file.text);
      seen.add(row.id);
    }
    expect(seen.size).toBe(shapes.length);
    expect(seen.has('S17')).toBe(true);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

it('names the one revision, flags added permissions and refuses a partial patch', () => {
  const { files } = shape('S17');
  const id = rust.scan(files).calls[0]!.id;
  const repair = rust.repair(files, id, 'cheap');
  const exact = rust.repair(files, id, 'fallback');
  if (repair.kind !== 'patched' || exact.kind !== 'patched') throw new Error('No repair');
  const patch = patchFile(files, repair, { kind: 'branch', name: 'release/1' });
  expect(patch.note).toMatch(/each site.*admin.*approve/i);
  expect(patch.note).toContain('Sites keep the old code');
  expect(patch.note).toContain('This fixes branch release/1 only.');
  expect(patch.note).toContain('approximate');
  const other = patchFile(files, exact, { kind: 'commit', name: 'abc1234' });
  expect(other.note).toContain('This fixes commit abc1234 only.');
  expect(other.addsPermission).toBe(false);
  expect(() => patchFile(files, { ...repair, diff: repair.diff.slice(1) }, tag)).toThrow();
  expect(() => patchFile(files, { ...repair, files }, tag)).toThrow();
});

it('keeps long patches intact and offers changed files when the clone uses different endings', () => {
  const root = mkdtempSync(join(tmpdir(), 'bib-lines-'));
  try {
    git(root, 'init', '-q');
    const example = shape('S02');
    const base = engineFor(madeFrom(example)).repair(example.files, '', 'cheap');
    if (base.kind !== 'patched') throw new Error('No repair');
    const file = (ending: string, value: string) => ({ path: 'code.ts', text: (value.repeat(90) + ending).repeat(80) });
    for (const ending of ['\n', '\r\n']) {
      const before = [file(ending, 'a')];
      const files = [file(ending, 'b')];
      const diff = diffOf(before, files);
      const patch = patchFile(before, { ...base, files, diff, patchSha256: sha256(diff) }, tag);
      expect(patch.diff.length).toBeGreaterThan(12_000);
      expect(patch.note).toContain(ending === '\n' ? 'LF' : 'CRLF');
      expect(patch.changed).toEqual(files);
      for (const other of ['\n', '\r\n']) {
        writeFileSync(join(root, 'code.ts'), file(other, 'a').text);
        const run = spawnSync('git', ['-c', 'core.autocrlf=false', 'apply', '-'], { cwd: root, input: patch.diff });
        expect(run.status).toBe(ending === other ? 0 : 1);
      }
    }
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});
