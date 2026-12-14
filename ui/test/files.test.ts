import { describe, expect, it, vi } from 'vitest';
import { readFolder, repoOf, sift, whyLeft } from '../src/files.ts';

const file = (path: string, size = 100) => ({ path, size, text: vi.fn(async () => `// ${path}`) });

describe('picking a folder', () => {
  it('keeps keys, env files and tool folders on the computer', () => {
    const left = ['app/.env', 'app/.env.production', 'app/keys/deploy.pem', 'app/id_rsa', 'app/service-account-prod.json', 'app/.npmrc', 'app/node_modules/x/index.js', 'app/dist/index.js', 'app/src/app.min.js', 'app/package-lock.json', 'app/README.md'];
    for (const path of left) expect(whyLeft({ path, size: 10 }), path).toBeTruthy();
    // Code and the app's own manifest do go, so the check above is not blind.
    for (const path of ['app/src/index.ts', 'app/src/view.tsx', 'app/src/tool.mjs', 'app/manifest.yml', 'app/package.json']) expect(whyLeft({ path, size: 10 }), path).toBeUndefined();
  });

  it('never opens a file it leaves behind', async () => {
    const secret = file('app/.env');
    const vendor = file('app/node_modules/x/index.js');
    const code = file('app/src/index.ts');
    const read = await readFolder([secret, vendor, code]);
    expect(read).toEqual({ ok: true, files: [{ path: 'app/src/index.ts', text: '// app/src/index.ts' }], left: [{ path: 'app/.env', why: 'may hold a key' }, { path: 'app/node_modules/x/index.js', why: 'a tool folder' }] });
    expect(secret.text).not.toHaveBeenCalled();
    expect(vendor.text).not.toHaveBeenCalled();
    expect(code.text).toHaveBeenCalledOnce();
  });

  it('leaves a single file over 200 KB behind and says why', () => {
    expect(sift([{ path: 'app/src/big.js', size: 200_001 }]).left).toEqual([{ path: 'app/src/big.js', why: 'over 200 KB' }]);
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
