import { describe, expect, it } from 'vitest';
import { isCode } from '../../ui/src/sendable.ts';
import { InputError, requireJiraCalls } from '../src/input/errors.ts';
import { loadFolder, manifestFolders, selectApp } from '../src/input/folder.ts';
import { validPath } from '../src/input/paths.ts';

const file = (path: string, text = 'export default 1;') => ({ path, text });
const source = file('src/index.ts', '\uFEFF// \u2600\r\nexport default 1;\r\n');

describe('page input', () => {
  it('uses the picker rules and accounts for everything left behind', () => {
    const keep = ['js', 'jsx', 'mjs', 'cjs', 'ts', 'tsx', 'mts', 'cts'].map(ext => file('a.' + ext));
    keep.push(source, file('manifest.yml'), file('package.json'));
    const left = [
      file('node_modules/a.ts'), file('build/out.ts'), file('dist/x.ts'), file('vendor/a.ts'),
      file('lib/vendored/b.ts'), file('x.min.js'), file('a.bundle.js'), file('a.chunk.js'),
      file('.env'), file('a.key'), file('a.pem'), file('README.md'),
      file('big.ts', '\u00e9'.repeat(100_001)),
    ];
    const result = loadFolder([...keep, ...left]);
    expect(result.files).toEqual(keep);
    expect(result.skipped.map(s => s.path)).toEqual(left.map(s => s.path));
    expect(result.skipped.every(s => s.why.length > 0)).toBe(true);
    expect(result.found).toBe(keep.length + left.length);
    expect(result.found).toBe(result.files.length + result.skipped.length);
  });

  it('takes a file that the person ticked on the page after reading that it may hold a key', () => {
    const ticked = [file('src/api-token.ts'), file('src/other.js', '-----BEGIN ' + 'PRIVATE' + ' KEY-----')];
    expect(loadFolder([source, ...ticked]).files).toEqual([source, ...ticked]);
    // A key file that is no code was never offered, and it still stays out.
    expect(loadFolder([source, file('.env'), file('id_rsa')]).skipped.map(({ path }) => path)).toEqual(['.env', 'id_rsa']);
    expect(() => loadFolder([file('src/api-token.ts', 'x'.repeat(200_001))])).toThrowError(new InputError('too-big'));
  });

  it('measures the whole request as UTF-8 JSON, including escaped text', () => {
    const files = [file('a.ts', '"\n'.repeat(90_000)), file('b.ts', '')];
    const filled = Buffer.byteLength(JSON.stringify({ source: { kind: 'files', files } }));
    const last = 'x'.repeat(500_000 - filled);
    expect(loadFolder([files[0]!, file('b.ts', last)]).found).toBe(2);
    expect(() => loadFolder([files[0]!, file('b.ts', last + 'x')])).toThrowError(new InputError('too-big'));
    expect(() => loadFolder([file('a.js', '\n'.repeat(190_000)), file('b.js', '"'.repeat(190_000)), file('c.js', 'x'.repeat(110_000))])).toThrowError(new InputError('too-big'));
  });

  it('refuses malformed files and unsafe or repeated paths', () => {
    expect(validPath('app/src/my file.js')).toBe(true);
    for (const path of ['', '../a.js', 'a/../b.ts', '/app.js', 'C:/x.js', 'a\\b.ts', 'a//b.ts', './app.ts', 'a\0b.ts']) {
      expect(validPath(path)).toBe(false);
      expect(() => loadFolder([source, file(path)])).toThrowError(new InputError('bad-folder'));
    }
    for (const files of [null, {}, [null], [source, source], [{ path: 1 }], [{ path: 'a.ts', text: false }]]) {
      expect(() => loadFolder(files)).toThrowError(new InputError('bad-folder'));
    }
  });

  it('enforces the count and individual byte limits', () => {
    const files = Array.from({ length: 400 }, (_, i) => file(i + '.ts'));
    expect(loadFolder(files).files).toHaveLength(400);
    expect(() => loadFolder([...files, source])).toThrowError(new InputError('too-big'));
    expect(loadFolder([file('a.js', 'x'.repeat(200_000))]).files).toHaveLength(1);
    expect(() => loadFolder([file('a.js', 'x'.repeat(200_001))])).toThrowError(new InputError('too-big'));
  });

  it('applies exclusions below the picked root and keeps paths for patches', () => {
    const files = [file('build/manifest.yml'), file('build/src/a.ts'), file('build/dist/b.js')];
    expect(loadFolder(files, 'build').files).toEqual(files.slice(0, 2));
    expect(() => loadFolder(files, 'other')).toThrowError(new InputError('bad-folder'));
    expect(() => loadFolder([file('node_modules/a.js')])).toThrowError(new InputError('no-code'));
  });

  it('picks one manifest folder, including the root, without taking another app', () => {
    const files = [file('manifest.yml'), source, file('sub/manifest.yaml'), file('sub/a.ts'),
      file('sub/deep/manifest.yml'), file('sub/deep/b.ts'), file('sub2/file.ts'), file('readme.txt')];
    const result = loadFolder(files);
    expect(manifestFolders(result.files)).toEqual(['.', 'sub', 'sub/deep']);
    const picked = selectApp(result, 'sub');
    expect(picked.files).toEqual(files.slice(2, 4));
    expect(selectApp(result, '.').files).toEqual([files[0], source, files[6]]);
    expect(picked.found).toBe(files.length);
    expect(picked.found).toBe(picked.files.length + picked.skipped.length);
    expect(() => selectApp(result, 'sub2')).toThrowError(new InputError('bad-folder'));
  });

  it('distinguishes no code from a scan that read code and found no calls', () => {
    expect(() => loadFolder([file('manifest.yml'), file('package.json')])).toThrowError(new InputError('no-code'));
    expect(isCode(loadFolder([source]).files[0]!.path)).toBe(true);
    const report = { calls: [], reportOnly: [], unreadable: [], otherAtlassianCalls: 0 };
    expect(() => requireJiraCalls(report)).toThrowError(new InputError('no-jira'));
    const path = '/rest/api/3/workflow';
    const call = { id: 'id', file: 'a.ts', line: 1, method: 'GET', path, entryId: 'GET ' + path };
    expect(() => requireJiraCalls({ ...report, reportOnly: [call] })).not.toThrow();
    expect(() => requireJiraCalls({ ...report, otherAtlassianCalls: 1 })).not.toThrow();
    expect(() => requireJiraCalls({ ...report, unreadable: [{ file: 'a.ts', line: 1, why: 'Unknown' }] })).not.toThrow();
  });
});
