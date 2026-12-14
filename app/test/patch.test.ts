import { describe, expect, it } from 'vitest';
import { shapes } from '../../tests/reference/golden-files.ts';
import { applyPatch } from '../src/proof/patch.ts';
import { diffOf, rust, sample } from './help/app.ts';

describe('the patch', () => {
  const files = [{ path: 'a.js', text: 'one\ntwo\nthree\nfour\n' }, { path: 'b.js', text: 'x\r\ny' }];
  it('gives every repaired golden file, byte for byte, from a clean copy', () => {
    let patches = 0;
    for (const { files, cheap, fallback } of shapes) {
      for (const after of [cheap, ...(fallback ? [fallback] : [])]) {
        if (diffOf(files, after) === '') continue;
        expect(applyPatch(files, diffOf(files, after))).toEqual(after);
        patches++;
      }
    }
    expect(patches).toBeGreaterThan(20);
  });

  it('takes the patch that our own engine wrote', () => {
    const repair = rust.repair(sample, rust.scan(sample).calls[0]!.id, 'cheap');
    if (repair.kind !== 'patched') throw new Error(repair.message);
    const after = applyPatch(sample, repair.diff);
    expect(after).toEqual(repair.files);
    expect(after).not.toEqual(sample);
    expect(after.filter(({ path }) => path !== 'src/backlog.js')).toEqual(sample.filter(({ path }) => path !== 'src/backlog.js'));
  });

  const patch = '--- a/a.js\n+++ b/a.js\n@@ -2,2 +2,2 @@\n two\n-three\n+3\n';
  it('keeps every other byte, with Windows line endings and no last line ending', () => {
    expect(applyPatch(files, patch)[0]?.text).toBe('one\ntwo\n3\nfour\n');
    expect(applyPatch(files, '--- a/b.js\n+++ b/b.js\n@@ -1,2 +1,2 @@\n x\r\n-y\n\\ No newline at end of file\n+z\n\\ No newline at end of file\n')[1]?.text).toBe('x\r\nz');
  });

  it.each([
    ['another line than the file has', patch.replace('-three', '-THREE')],
    ['a file that is not there', patch.replaceAll('a.js', 'c.js')],
    ['a new file', patch.replace('a/a.js', '/dev/null')],
    ['the wrong place', patch.replace('-2,2', '-9,2')],
    ['an end in the middle', patch.replace('-2,2 +2,2', '-2,3 +2,3')],
    ['nothing to change', ''],
    ['a change without a file', '@@ -1 +1 @@\n-one\n+1\n'],
  ])('refuses %s', (_name, bad) => {
    expect(() => applyPatch(files, bad)).toThrow(/does not fit/);
  });
});
