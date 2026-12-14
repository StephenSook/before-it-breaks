import { afterEach, describe, expect, it, vi } from 'vitest';
import { metadata } from '../src/input/http.ts';
import { repository, resolveRevision } from '../src/input/refs.ts';

vi.mock('../src/input/http.ts', () => ({ metadata: vi.fn() }));

const git = 'https://github.com/org/project';
const bit = 'https://bitbucket.org/team/project';
const main = 'a'.repeat(40);
const fix = 'b'.repeat(40);
const tag = 'c'.repeat(40);
const signal = new AbortController().signal;

function offer(...lines: string[]) {
  const packets = lines.map(line => (Buffer.byteLength(line) + 5).toString(16).padStart(4, '0') + line + '\n');
  vi.mocked(metadata).mockResolvedValueOnce(Buffer.from(packets.join('') + '0000'));
}

async function resolve(url: string, ref?: string) {
  return resolveRevision(repository(url, ref), signal);
}

afterEach(() => { vi.mocked(metadata).mockReset(); });

describe('repository folder addresses', () => {
  it.each([
    [git, '/tree/main/sample/', 'main', 'sample/', main],
    [git, '/tree/fix/one/apps/two', 'fix/one', 'apps/two/', fix],
    [git, '/blob/fix/one/src/index.ts', 'fix/one', 'src/', fix],
    [git, '/blob/main/index.ts', 'main', '', main],
    [bit, '/src/fix/one/apps/two/', 'fix/one', 'apps/two/', fix],
    [bit, '/src/release/v1/my%20app', 'release/v1', 'my app/', tag],
  ] as const)('splits %s%s with one list of refs', async (base, path, ref, prefix, commit) => {
    offer(main + ' refs/heads/main', fix + ' refs/heads/fix/one',
      main + ' refs/tags/release/v1', tag + ' refs/tags/release/v1^{}');
    expect(await resolve(base + path)).toEqual({ commit, ref, prefix });
    expect(metadata).toHaveBeenCalledExactlyOnceWith(base + '.git/info/refs?service=git-upload-pack', signal);
  });

  it('distinguishes a folder from a branch when the page sends both as a ref', async () => {
    for (const ref of ['main/sample', 'fix/one', 'fix/one/sample']) {
      offer(main + ' refs/heads/main', fix + ' refs/heads/fix/one');
      expect(await resolve(git, ref)).toEqual({
        commit: ref.startsWith('main') ? main : fix,
        ref: ref.startsWith('main') ? 'main' : 'fix/one',
        prefix: ref.endsWith('sample') ? 'sample/' : '',
      });
    }
    expect(metadata).toHaveBeenCalledTimes(3);
  });

  it('keeps a supplied commit even if the named branch has moved', async () => {
    offer(main + ' refs/heads/main');
    expect(await resolve(git + '/tree/main/sample', fix)).toEqual({ commit: fix, ref: fix, prefix: 'sample/' });
    expect(metadata).toHaveBeenCalledTimes(1);
  });

  it('uses a full commit in the address without reading refs', async () => {
    for (const result of [await resolve(git + '/blob/' + fix + '/src/a.ts'), await resolve(bit, fix + '/src')]) {
      expect(result).toEqual({ commit: fix, ref: fix, prefix: 'src/' });
    }
    await expect(resolve(git + '/tree/' + fix + '/src', main)).rejects.toMatchObject({ code: 'bad-address' });
    expect(metadata).not.toHaveBeenCalled();
  });

  it('refuses two possible splits even at the same commit and respects explicit names', async () => {
    const names = [main + ' refs/heads/fix', fix + ' refs/tags/fix/one', main + ' refs/heads/fix/two'];
    for (const path of ['fix/one', 'fix/one/app', 'fix/two/app']) {
      offer(...names);
      await expect(resolve(git, path)).rejects.toMatchObject({ code: 'ambiguous' });
    }
    offer(...names);
    await expect(resolve(bit + '/src/fix/one/app')).rejects.toMatchObject({ code: 'ambiguous' });
    offer(...names);
    expect(await resolve(git, 'refs/tags/fix/one')).toEqual({ commit: fix, ref: 'refs/tags/fix/one', prefix: '' });
    offer(...names);
    await expect(resolve(git, 'refs/heads/fix/one')).rejects.toMatchObject({ code: 'not-found' });
  });

  it('refuses a branch and tag with the same name in a folder link', async () => {
    offer(main + ' refs/heads/main', fix + ' refs/tags/main');
    await expect(resolve(git + '/tree/main/app')).rejects.toMatchObject({ code: 'ambiguous' });
  });

  it('refuses an exact tag that could also be a branch folder', async () => {
    for (const url of [git + '/tree/main/sample', bit + '/src/main/sample']) {
      offer(main + ' refs/heads/main', fix + ' refs/tags/main/sample');
      await expect(resolve(url)).rejects.toMatchObject({ code: 'ambiguous' });
    }
    // A blob link must name a file, so the exact tag cannot fit.
    offer(main + ' refs/heads/main', fix + ' refs/tags/main/sample');
    expect(await resolve(git + '/blob/main/sample')).toEqual({ commit: main, ref: 'main', prefix: '' });
  });

  it('requires a whole ref and the requested path even when a commit is supplied', async () => {
    offer(main + ' refs/heads/main');
    await expect(resolve(git + '/tree/mainly/app', fix)).rejects.toMatchObject({ code: 'not-found' });
    offer(fix + ' refs/heads/fix/one');
    await expect(resolve(git + '/tree/fix/one')).rejects.toMatchObject({ code: 'bad-address' });
    vi.mocked(metadata).mockResolvedValueOnce(Buffer.from('incomplete'));
    await expect(resolve(git + '/tree/main/app')).rejects.toMatchObject({ code: 'broken' });
    expect(metadata).toHaveBeenCalledTimes(3);
  });

  it('checks the original route and every segment before reading refs', async () => {
    for (const path of ['/tree/main', '/blob/main/', '/src/main/app', '/blob/main/app/a.ts/',
      '/tree/main/a//b', '/tree/main/../b', '/tree/main/%2e%2e/b', '/tree/main/a%2fb',
      '/tree/main/a%5cb', '/tree/main/a%00b', '/tree/main/%zz', '/tree/main/app?x', '/tree/main/app#x']) {
      await expect(resolve(git + path)).rejects.toMatchObject({ code: 'bad-address' });
    }
    await expect(resolve(bit + '/tree/main/app')).rejects.toMatchObject({ code: 'bad-address' });
    expect(metadata).not.toHaveBeenCalled();
  });
});
