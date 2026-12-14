import { describe, expect, it, vi } from 'vitest';
import { readFolder, repoOf, sift } from '../src/files.ts';
import { KEY_REASON } from '../src/sendable.ts';

const file = (path: string, size = 100) => ({ path, size, text: vi.fn(async () => `// ${path}`) });

describe('picking a folder', () => {
  it('never opens a file that stays behind by its name', async () => {
    const env = file('app/.env');
    const vendor = file('app/node_modules/x/index.js');
    const named = file('app/src/credentials.ts');
    const code = file('app/src/index.ts');
    const read = await readFolder([env, vendor, named, code]);
    expect(read).toEqual({
      ok: true,
      files: [{ path: 'app/src/index.ts', text: '// app/src/index.ts' }],
      left: [
        { path: 'app/.env', why: 'Not code we read' },
        { path: 'app/node_modules/x/index.js', why: 'A tool folder' },
        { path: 'app/src/credentials.ts', why: KEY_REASON },
      ],
      held: [{ path: 'app/src/credentials.ts', read: expect.any(Function) }],
    });
    for (const closed of [env, vendor, named]) expect(closed.text).not.toHaveBeenCalled();
    expect(code.text).toHaveBeenCalledOnce();
  });

  it('keeps back a file with a key in it, and lists it without its text', async () => {
    const block = `${'-'.repeat(5)}BEGIN PRIVATE ${'KEY'}${'-'.repeat(5)}`;
    const leaky = { path: 'app/src/config.ts', size: 100, text: vi.fn(async () => `export const key = \`${block}\`;`) };
    const read = await readFolder([leaky, file('app/src/index.ts')]);
    expect(read).toEqual({
      ok: true,
      files: [{ path: 'app/src/index.ts', text: '// app/src/index.ts' }],
      left: [{ path: 'app/src/config.ts', why: KEY_REASON }],
      held: [{ path: 'app/src/config.ts', read: expect.any(Function) }],
    });
    expect(JSON.stringify(read)).not.toContain('BEGIN');
  });

  it('lets the person send a held file after all, and only a file held for a key', async () => {
    const named = file('app/src/credentials.ts');
    const read = await readFolder([named, file('app/.env'), file('app/node_modules/x/index.js'), file('app/src/index.ts')]);
    if (!read.ok) throw new Error('the folder was not read');
    expect(read.held.map(({ path }) => path)).toEqual(['app/src/credentials.ts']);
    expect(named.text).not.toHaveBeenCalled();
    expect(await read.held[0]?.read()).toBe('// app/src/credentials.ts');
  });

  it('says there is no code when the only code file holds a key', async () => {
    const block = `${'-'.repeat(5)}BEGIN PRIVATE ${'KEY'}${'-'.repeat(5)}`;
    expect(await readFolder([{ path: 'app/index.ts', size: 100, text: async () => block }, file('app/manifest.yml')])).toEqual({ ok: false, problem: 'no-code' });
  });

  it('leaves a single file over 200 KB behind and says why', () => {
    expect(sift([{ path: 'app/src/big.js', size: 200_001 }]).left).toEqual([{ path: 'app/src/big.js', why: 'Over 200 KB' }]);
  });

  it('sends back a folder with too much code, and opens nothing', async () => {
    const files = [file('app/a.ts', 200_000), file('app/b.ts', 200_000), file('app/c.ts', 100_001)];
    expect(await readFolder(files)).toEqual({ ok: false, problem: 'too-big' });
    for (const one of files) expect(one.text).not.toHaveBeenCalled();
    expect((await readFolder([file('app/a.ts', 200_000), file('app/b.ts', 200_000), file('app/c.ts', 100_000)])).ok).toBe(true);
  });

  it('says so when a folder holds no code we read', async () => {
    expect(await readFolder([file('app/main.py'), file('app/manifest.yml')])).toEqual({ ok: false, problem: 'no-code' });
  });
});

describe('the address of a repository', () => {
  it.each([
    ['github.com/you/your-app', 'https://github.com/you/your-app', 'HEAD'],
    ['https://github.com/you/your-app.git', 'https://github.com/you/your-app', 'HEAD'],
    ['https://github.com/you/your-app/tree/main', 'https://github.com/you/your-app', 'main'],
    ['https://github.com/you/your-app/commit/0a1b2c3', 'https://github.com/you/your-app', '0a1b2c3'],
    ['https://bitbucket.org/you/your-app/src/main/', 'https://bitbucket.org/you/your-app', 'main'],
  ])('%s is read', (typed, url, ref) => {
    expect(repoOf(typed)).toEqual({ url, ref });
  });

  it.each(['', 'hello', 'https://example.com/you/your-app', 'github.com/you', 'javascript:alert(1)'])('"%s" is refused', (typed) => {
    expect(repoOf(typed)).toBeNull();
  });
});
