import { gzipSync } from 'node:zlib';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { loadPullRequest, loadRepo, manifestFolders, selectApp } from '../src/input/index.ts';
import { makeCalls } from '../src/resolvers/calls.ts';
import { ANNA, bench, rust, sample } from './help/app.ts';
import { githubApp } from './help/github.ts';

const read = vi.hoisted(() => vi.fn<typeof fetch>());
vi.mock('@forge/api', () => ({ fetch: read }));

const git = 'https://github.com/org/dist';
const bit = 'https://bitbucket.org/team/project';
const head = 'a'.repeat(40);
const branch = 'b'.repeat(40);
const tag = 'c'.repeat(40);

function packet(text: string) {
  return (Buffer.byteLength(text) + 4).toString(16).padStart(4, '0') + text;
}

function refs(newline = '\n') {
  return new Response(packet('# service=git-upload-pack' + newline) + '0000'
    + packet(head + ' HEAD\0symref=HEAD:refs/heads/main\n')
    + packet(head + ' refs/heads/main\n')
    + packet(branch + ' refs/heads/fix/\u00e9\n')
    + packet(branch + ' refs/heads/fix/one\n')
    + packet(branch + ' refs/tags/v1\n')
    + packet(head + ' refs/tags/v2\n')
    + packet(tag + ' refs/tags/v2^{}\n') + '0000');
}

function archive(files: Record<string, string> = { 'a.js': 'export default 1;' }) {
  const blocks = [];
  for (const [path, text] of Object.entries(files)) {
    const data = Buffer.from(text);
    const h = Buffer.alloc(512);
    h.write('dist/' + path);
    h.write(data.length.toString(8).padStart(11, '0'), 124);
    h.fill(32, 148, 156);
    h.write('0', 156);
    h.write('ustar', 257);
    h.write(h.reduce((sum, n) => sum + n, 0).toString(8).padStart(6, '0') + '\0 ', 148);
    blocks.push(h, data, Buffer.alloc((512 - data.length % 512) % 512));
  }
  return new Response(new Uint8Array(gzipSync(Buffer.concat([...blocks, Buffer.alloc(1024)]))));
}

const addresses = () => read.mock.calls.map(([url]) => String(url));
const download = (commit: string) => 'https://codeload.github.com/org/dist/tar.gz/' + commit;
const answer = (status: number, headers = {}) => new Response('', { status, headers });

afterEach(() => {
  read.mockReset();
  vi.useRealTimers();
  vi.unstubAllEnvs();
});

describe('a public pull request', () => {
  beforeEach(() => { vi.stubEnv('GITHUB_APP', undefined); });
  const url = git + '/pull/23';
  const base = { sha: head, ref: 'main', repo: { full_name: 'org/dist', private: false } };
  const fork = { sha: branch, ref: 'work', repo: { full_name: 'other/fork', private: false } };

  it('uses only the two exact commits, including a fork', async () => {
    read.mockResolvedValueOnce(Response.json({ number: 23, base, head: fork }))
      .mockResolvedValueOnce(archive()).mockResolvedValueOnce(archive({ 'a.js': 'export default 2;' }));
    const loaded = await loadPullRequest(url);
    expect(loaded).toMatchObject({ url, base: { commit: head }, head: { commit: branch, files: [{ text: 'export default 2;' }] } });
    expect(addresses()).toEqual(['https://api.github.com/repos/org/dist/pulls/23', download(head),
      'https://codeload.github.com/other/fork/tar.gz/' + branch]);
    expect(new Headers(read.mock.calls[0]![1]?.headers).get('Accept')).toBe('application/vnd.github+json');
    for (const [, options] of read.mock.calls) expect(new Headers(options?.headers).has('authorization')).toBe(false);
  });

  const refused = {
    code: 'not-found', message: 'We could not read this pull request. Check the link and make sure both repositories are public.',
  };
  const limited = (time: string) => ({
    code: 'github-busy', message: 'GitHub is limiting requests right now. Try again after ' + time + ' UTC.',
  });
  const reset = String(Date.parse('2026-12-17T14:08:00Z') / 1000);

  it.each([{}, { 'x-ratelimit-remaining': '1', 'x-ratelimit-reset': reset }])('refuses a 403 without a rate limit (%j)', async headers => {
    read.mockResolvedValueOnce(answer(403, headers));
    await expect(loadPullRequest(url)).rejects.toMatchObject(refused);
    expect(read).toHaveBeenCalledTimes(1);
  });

  it.each([
    [403, { 'x-ratelimit-remaining': '0', 'x-ratelimit-reset': reset }, '14:08'],
    [403, { 'retry-after': '90' }, '14:04'],
    [429, { 'retry-after': 'Thu, 17 Dec 2026 14:06:00 GMT', 'x-ratelimit-reset': reset }, '14:06'],
    [429, { 'retry-after': 'unknown', 'x-ratelimit-reset': reset }, '14:08'],
    [403, { 'x-ratelimit-remaining': '0', 'x-ratelimit-reset': String(Date.parse('2026-12-17T14:05:59Z') / 1000) }, '14:06'],
  ] as const)('shows the UTC retry time on %i with %j', async (status, headers, time) => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-12-17T14:02:30Z'));
    read.mockResolvedValueOnce(answer(status, headers));
    await expect(loadPullRequest(url)).rejects.toMatchObject(limited(time));
    expect(read).toHaveBeenCalledTimes(1);
  });

  it.each([
    [403, { 'x-ratelimit-remaining': '0' }],
    [429, {}],
    [429, { 'x-ratelimit-reset': 'bad' }],
    [429, { 'retry-after': '-1' }],
  ] as const)('gives a pull request retry message on %i with %j', async (status, headers) => {
    read.mockResolvedValueOnce(answer(status, headers));
    await expect(loadPullRequest(url)).rejects.toMatchObject({
      code: 'github-busy', message: 'GitHub is limiting requests right now. Try this pull request again in a few minutes.',
    });
    expect(read).toHaveBeenCalledTimes(1);
  });

  it('keeps the retry advice specific to a pull request during a server outage', async () => {
    read.mockResolvedValueOnce(answer(503));
    await expect(loadPullRequest(url)).rejects.toThrow(/GitHub is busy.*pull request/);
  });

  it('uses the retry time during an outage without calling it a rate limit', async () => {
    read.mockResolvedValueOnce(answer(503, { 'retry-after': 'Thu, 17 Dec 2026 14:06:00 GMT' }));
    await expect(loadPullRequest(url)).rejects.toMatchObject({
      code: 'github-busy', message: 'GitHub is busy right now. Try again after 14:06 UTC.',
    });
  });

  it('respects a rate limit during installation lookup', async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-12-17T23:59:00Z'));
    githubApp('org/dist');
    read.mockResolvedValueOnce(answer(403, { 'retry-after': '60' }));
    await expect(loadPullRequest(url)).rejects.toMatchObject(limited('00:00'));
    expect(read).toHaveBeenCalledTimes(1);
  });

  it('ends the installation read at the shared deadline', async () => {
    vi.useFakeTimers();
    const app = githubApp('org/dist');
    read.mockImplementationOnce((address, options) => app.fetch(String(address), options!))
      .mockImplementationOnce((address, options) => app.fetch(String(address), options!))
      .mockImplementation(() => new Promise(() => {}));
    const done = expect(loadPullRequest(url)).rejects.toMatchObject({ code: 'timeout' });
    await vi.advanceTimersByTimeAsync(12_000);
    await done;
    expect(read.mock.calls.at(-1)?.[1]?.signal?.aborted).toBe(true);
  });

  it('uses the installation read grant for the pull request and keeps it off both archives', async () => {
    const app = githubApp('org/dist');
    app.respond = () => Response.json({ number: 23, base, head: fork });
    read.mockImplementation(async (address, options) => String(address).startsWith('https://codeload.github.com/')
      ? archive() : app.fetch(String(address), options!));
    const loaded = await loadPullRequest(url);
    expect(app.events).toEqual(['GET /repos/org/dist/installation', 'POST /app/installations/17/access_tokens', 'GET /repos/org/dist/pulls/23']);
    expect(app.bad).toBe(0);
    expect(new Headers(read.mock.calls[2]![1]?.headers).has('authorization')).toBe(true);
    expect(addresses().slice(3)).toEqual([download(head), 'https://codeload.github.com/other/fork/tar.gz/' + branch]);
    for (const [, options] of read.mock.calls.slice(3)) expect(new Headers(options?.headers).has('authorization')).toBe(false);
    expect(JSON.stringify(loaded)).not.toMatch(/test-installation-only|PRIVATE KEY/);
  });

  it('reads public metadata without a token when the app is not installed on that repository', async () => {
    const app = githubApp('org/dist');
    app.removed = true;
    read.mockImplementationOnce((address, options) => app.fetch(String(address), options!))
      .mockResolvedValueOnce(Response.json({ number: 23, base, head: fork }))
      .mockResolvedValueOnce(archive()).mockResolvedValueOnce(archive());
    await expect(loadPullRequest(url)).resolves.toMatchObject({ url });
    expect(addresses()[1]).toBe('https://api.github.com/repos/org/dist/pulls/23');
    expect(new Headers(read.mock.calls[1]![1]?.headers).has('authorization')).toBe(false);
  });

  it.each([
    [403, {}, refused],
    [429, {}, { code: 'github-busy', message: expect.stringMatching(/limiting requests.*pull request/) }],
    [403, { 'x-ratelimit-remaining': '0', 'x-ratelimit-reset': reset }, limited('14:08')],
    [429, { 'retry-after': '120' }, limited('14:05')],
  ] as const)('stops on an authenticated %i with %j without retrying anonymously', async (status, headers, expected) => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-12-17T14:03:00Z'));
    const app = githubApp('org/dist');
    app.respond = () => answer(status, headers);
    read.mockImplementation((address, options) => app.fetch(String(address), options!));
    await expect(loadPullRequest(url)).rejects.toMatchObject(expected);
    expect(app.events).toHaveLength(3);
  });

  it('still refuses a private base when the installation can read it', async () => {
    const app = githubApp('org/dist');
    app.respond = () => Response.json({ number: 23, base: { ...base, repo: { ...base.repo, private: true } }, head: fork });
    read.mockImplementation((address, options) => app.fetch(String(address), options!));
    await expect(loadPullRequest(url)).rejects.toThrow(/both repositories are public/);
    expect(app.events).toHaveLength(3);
  });

  it.each([git, git + '/issues/1', git + '/pull/0', url + '?token=abc', bit + '/pull/1', 'https://github.com/../a/pull/1'])('refuses %s before a download', async bad => {
    await expect(loadPullRequest(bad)).rejects.toThrow(/public GitHub pull request/);
    expect(read).not.toHaveBeenCalled();
  });

  it('refuses missing, private or unpinned copies without reading a branch', async () => {
    for (const response of [answer(404), ...[null, { ...fork.repo, private: true }, { full_name: '../app', private: false }]
      .map(repo => Response.json({ number: 23, base, head: { ...fork, repo } })),
      Response.json({ number: 23, base, head: { ...fork, sha: 'main' } }), new Response('bad json')]) {
      read.mockResolvedValueOnce(response);
      await expect(loadPullRequest(url)).rejects.toThrow(/pull request|private/);
    }
    expect(addresses().every(address => address === 'https://api.github.com/repos/org/dist/pulls/23')).toBe(true);
  });
});

describe('public repository input', () => {
  it.each([
    [undefined, head], ['HEAD', head], ['fix/one', branch], ['fix/\u00e9', branch], ['v1', branch], ['v2', tag],
    ['refs/tags/v2', tag], ['refs/heads/fix/one', branch],
  ])('pins %s from Git without an API request', async (ref, commit) => {
    read.mockResolvedValueOnce(refs()).mockResolvedValueOnce(archive());
    const result = await loadRepo(git + '.git/', ref);
    expect(result).toMatchObject({ commit, found: 1, files: [{ path: 'a.js', text: 'export default 1;' }], skipped: [] });
    expect(result.label).toContain('org/dist');
    expect(result.label).toContain(ref ?? 'HEAD');
    expect(addresses()).toEqual([git + '.git/info/refs?service=git-upload-pack', download(commit!)]);
    for (const [, options] of read.mock.calls) {
      expect(options?.redirect).toBe('manual');
      expect(new Headers(options?.headers).has('authorization')).toBe(false);
    }
  });

  it('reads a Bitbucket tag and downloads only its full commit', async () => {
    read.mockResolvedValueOnce(refs('')).mockResolvedValueOnce(archive());
    expect((await loadRepo(bit, 'v2')).commit).toBe(tag);
    expect(addresses()).toEqual([bit + '.git/info/refs?service=git-upload-pack', bit + '/get/' + tag + '.tar.gz']);
  });

  it.each([
    [git + '/tree/fix/one/apps/build/', undefined],
    [git + '/blob/fix/one/apps/build/a.ts', undefined],
    [git, 'fix/one/apps/build'],
    [bit + '/src/fix/one/apps/build', undefined],
  ])('reads only the requested folder of %s and keeps patch paths', async (url, ref) => {
    read.mockResolvedValueOnce(refs()).mockResolvedValueOnce(archive({
      'apps/build/a.ts': '1', 'apps/build/src/b.js': '2', 'apps/build/dist/out.js': '3',
      'apps/builder/wrong.js': '4', 'other.ts': '5',
    }));
    const repo = await loadRepo(url, ref);
    expect(repo.commit).toBe(branch);
    expect(repo.files.map(file => file.path)).toEqual(['apps/build/a.ts', 'apps/build/src/b.js']);
    expect(repo.skipped).toContainEqual({ path: 'apps/build/dist/out.js', why: 'A tool folder' });
    expect(repo.found).toBe(repo.files.length + repo.skipped.length);
    expect(read).toHaveBeenCalledTimes(2);
  });

  it('does not scan a sibling or the root if the folder is missing', async () => {
    read.mockResolvedValueOnce(archive({ 'ab/a.ts': '1', 'b.js': '2' }));
    await expect(loadRepo(git + '/tree/' + branch + '/a')).rejects.toMatchObject({ code: 'not-found' });
    expect(addresses()).toEqual([download(branch)]);
  });

  it('checks that a blob exists before returning its folder', async () => {
    const files = { 'a.ts': '1', 'src/b.js': '2', 'src/note.md': 'read me' };
    const blob = git + '/blob/' + head + '/';
    for (const path of ['missing.ts', 'src/missing.ts']) {
      read.mockResolvedValueOnce(archive(files));
      await expect(loadRepo(blob + path)).rejects.toMatchObject({ code: 'not-found' });
    }
    read.mockResolvedValueOnce(archive(files));
    expect((await loadRepo(blob + 'src/note.md')).files).toEqual([{ path: 'src/b.js', text: '2' }]);
    expect(read).toHaveBeenCalledTimes(3);
  });

  it('uses one request for a full hash and preserves the version when picking an app', async () => {
    read.mockResolvedValueOnce(archive({
      'manifest.yml': '', 'a.ts': '1', 'nested/manifest.yaml': '', 'nested/b.ts': '2',
      'node_modules/x.ts': '3', 'vendor/y.ts': '4', '.env': '5', 'bundle.min.js': '6',
    }));
    const repo = await loadRepo(git, branch.toUpperCase());
    expect(addresses()).toEqual([download(branch)]);
    expect(repo.files).toHaveLength(4);
    expect(repo.skipped).toHaveLength(4);
    expect(repo.found).toBe(8);
    expect(manifestFolders(repo.files)).toEqual(['.', 'nested']);
    expect(selectApp(repo, 'nested')).toMatchObject({ found: 8, commit: branch, label: repo.label });
  });

  it('falls back to the GitHub API for unavailable refs and checks its answer', async () => {
    read.mockResolvedValueOnce(answer(502)).mockResolvedValueOnce(new Response(branch)).mockResolvedValueOnce(archive());
    expect((await loadRepo(git, 'fix/one')).commit).toBe(branch);
    expect(addresses()).toEqual([git + '.git/info/refs?service=git-upload-pack',
      'https://api.github.com/repos/org/dist/commits/fix%2Fone', download(branch)]);
    read.mockResolvedValueOnce(new Response('incomplete')).mockResolvedValueOnce(new Response('main'));
    await expect(loadRepo(git)).rejects.toMatchObject({ code: 'broken' });
    expect(read).toHaveBeenCalledTimes(5);
  });

  it('keeps versions separate and refuses a missing ref', async () => {
    read.mockResolvedValueOnce(refs()).mockResolvedValueOnce(archive({ 'one.js': '1' }))
      .mockResolvedValueOnce(refs()).mockResolvedValueOnce(archive({ 'two.js': '2' }))
      .mockResolvedValueOnce(refs());
    expect((await loadRepo(git)).files[0]?.text).toBe('1');
    expect((await loadRepo(git, 'v2')).files[0]?.text).toBe('2');
    await expect(loadRepo(git, 'fix')).rejects.toMatchObject({ code: 'not-found' });
    expect(read).toHaveBeenCalledTimes(5);
  });

  it('falls back once when GitHub disconnects after sending the ref headers', async () => {
    const lost = new Response(new ReadableStream({
      pull(controller) { controller.error(new TypeError('Connection closed')); },
    }));
    read.mockResolvedValueOnce(lost).mockResolvedValueOnce(new Response(head)).mockResolvedValueOnce(archive());
    expect((await loadRepo(git)).commit).toBe(head);
    expect(addresses()).toEqual([git + '.git/info/refs?service=git-upload-pack',
      'https://api.github.com/repos/org/dist/commits/HEAD', download(head)]);
  });

  it('validates the original address and ref before any request', async () => {
    for (const url of ['http://github.com/org/app', 'file:///org/app', 'github.com/org/app', 'https://github.com',
      'https://name@github.com/o/a', 'https://@github.com/o/a', 'https://github.com:443/o/a',
      'https://github.com:44/o/a', 'https://github.com/o/..', 'https://github.com/o/%2e%2e',
      'https://github.com/o/.git', git + '/tree/main', git + '?a', git + '#b', git + '\\extra', git + '\n']) {
      await expect(loadRepo(url)).rejects.toMatchObject({ code: 'bad-address' });
    }
    for (const ref of ['../main', '/main', 'fix//one', 'main?x', 'a.lock', 'x%2Fy', 'a\\b', 'a\n', 'refs/pull/1/head']) {
      await expect(loadRepo(bit, ref)).rejects.toMatchObject({ code: 'bad-address' });
    }
    for (const domain of ['github.com.example.org', 'api.github.com', 'example.org']) {
      await expect(loadRepo('https://' + domain + '/o/a')).rejects.toMatchObject({ code: 'blocked' });
    }
    expect(read).not.toHaveBeenCalled();
  });

  it('checks every redirect, including its scheme and raw authority, and bounds the chain', async () => {
    const redirect = (location: string) => answer(302, { location });
    read.mockResolvedValueOnce(redirect('/new/dist/tar.gz/' + head)).mockResolvedValueOnce(archive());
    expect((await loadRepo(git, head)).commit).toBe(head);
    expect(addresses()[1]).toBe('https://codeload.github.com/new/dist/tar.gz/' + head);
    for (const location of ['//example.org/' + head, 'http://github.com/' + head,
      'https://github.com:443/' + head, 'https://any@github.com/' + head, 'https://github.com/other/HEAD',
      'https://codeload.github.com/' + head + '/app/tar.gz/main']) {
      read.mockResolvedValueOnce(redirect(location));
      await expect(loadRepo(git, head)).rejects.toMatchObject({ code: 'blocked' });
    }
    expect(read).toHaveBeenCalledTimes(8);
    read.mockImplementation(async () => redirect(download(head)));
    await expect(loadRepo(git, head)).rejects.toMatchObject({ code: 'broken' });
    expect(read.mock.calls.length).toBeLessThan(15);
  });

  it('requires an explicit branch or tag when the same name points to two commits', async () => {
    const both = () => new Response(packet(head + ' refs/heads/same\n') + packet(tag + ' refs/tags/same\n') + '0000');
    read.mockResolvedValueOnce(both()).mockResolvedValueOnce(both()).mockResolvedValueOnce(archive());
    await expect(loadRepo(git, 'same')).rejects.toMatchObject({ code: 'ambiguous' });
    expect((await loadRepo(git, 'refs/tags/same')).commit).toBe(tag);
    expect(addresses().at(-1)).toBe(download(tag));
  });

  it('recognizes an empty advertisement without mislabelling a missing branch or HEAD', async () => {
    for (const line of ['', packet('0'.repeat(40) + ' capabilities^{}\0multi_ack\n')]) {
      read.mockResolvedValueOnce(new Response(packet('# service=git-upload-pack\n') + '0000' + line + '0000'));
      await expect(loadRepo(git)).rejects.toMatchObject({ code: 'empty-repo', message: 'Empty repository.' });
    }
    read.mockResolvedValueOnce(new Response(packet(head + ' refs/heads/main\n') + '0000'));
    await expect(loadRepo(git)).rejects.toMatchObject({ code: 'not-found' });
    read.mockResolvedValueOnce(refs());
    await expect(loadRepo(git, 'missing')).rejects.toMatchObject({ code: 'not-found' });
    expect(read).toHaveBeenCalledTimes(4);
  });

  it('distinguishes a blocked address, a busy host and a missing or private repo', async () => {
    for (const status of [401, 404]) {
      read.mockResolvedValueOnce(answer(status));
      await expect(loadRepo(git)).rejects.toMatchObject({ code: 'not-found', message: /private/ });
    }
    for (const response of [answer(429), answer(403, { 'x-ratelimit-remaining': '0' }), answer(503)]) {
      read.mockResolvedValueOnce(response);
      await expect(loadRepo(git, head)).rejects.toMatchObject({ code: 'github-busy', message: /GitHub is busy/ });
    }
    read.mockResolvedValueOnce(answer(403)).mockResolvedValueOnce(answer(403));
    await expect(loadRepo(git)).rejects.toMatchObject({ code: 'blocked', message: expect.not.stringMatching(/private|not find/i) });
    await expect(loadRepo(bit, head)).rejects.toMatchObject({ code: 'blocked' });
    expect(read).toHaveBeenCalledTimes(7);
  });

  it('does not turn rate limits or an address refusal into another request', async () => {
    read.mockResolvedValueOnce(answer(429)).mockResolvedValueOnce(answer(403, { 'retry-after': '30' }))
      .mockRejectedValueOnce(new Error('URL not included in the external fetch permissions'));
    for (const code of ['github-busy', 'github-busy', 'blocked']) {
      await expect(loadRepo(git)).rejects.toMatchObject({ code });
    }
    expect(read).toHaveBeenCalledTimes(3);
  });

  it('needs a stream even when the host reports success', async () => {
    read.mockResolvedValueOnce(new Response(null));
    await expect(loadRepo(bit, head)).rejects.toMatchObject({ code: 'broken' });
  });

  it('saves and reopens a discovered repository above the page upload limit', async () => {
    const files = [...sample, ...['a.js', 'b.ts', 'c.ts'].map(path => ({ path, text: '//'.padEnd(180_000, 'x') }))];
    const contents = Object.fromEntries(files.map(({ path, text }) => [path, text]));
    read.mockResolvedValueOnce(refs()).mockResolvedValueOnce(archive(contents)).mockResolvedValueOnce(archive(contents));
    const tools = bench(rust);
    const calls = makeCalls({ tools: () => tools, sample: () => sample });
    const person = () => ANNA;
    expect(await calls.scanRepository(person, { project: 'org/dist' })).toMatchObject({ commit: head, count: 2, partial: false });
    const { scanId, report } = await calls.startScan(person, { source: { kind: 'repo', url: git, ref: head } });
    expect(await calls.getRepair(person, { scanId, callId: report.calls[0]!.id, level: 'cheap' })).toMatchObject({ kind: 'patched' });
    await expect(calls.startScan(person, { source: { kind: 'files', files } })).rejects.toThrow('too much code');
  });

  it('enforces the archive and source budgets and never returns partial results on failure', async () => {
    const files = Object.fromEntries(Array.from({ length: 5 }, (_, i) => [i + '.js', 'x'.repeat(200_000)]));
    read.mockResolvedValueOnce(archive(files))
      .mockResolvedValueOnce(archive({ ...files, 'extra.ts': 'x' }))
      .mockResolvedValueOnce(answer(200, { 'content-length': '10000001' }))
      .mockResolvedValueOnce(archive({ 'manifest.yml': '' }))
      .mockResolvedValueOnce(new Response('not an archive'));
    expect((await loadRepo(git, head)).found).toBe(5);
    for (const code of ['too-big', 'too-big', 'no-code', 'broken']) {
      await expect(loadRepo(git, head)).rejects.toMatchObject({ code });
    }
  });

  it('keeps tests until the last byte, then removes only tests, even without an app', async () => {
    const tests = [
      ...['test', 'tests', '__tests__', '__mocks__', 'e2e', 'cypress', 'fixtures'].map(dir => 'pkg/' + dir + '/a.ts'),
      'a.test.js', 'pkg/b.spec.tsx', 'c.stories.jsx',
    ];
    const sources = Object.fromEntries(Array.from({ length: 5 }, (_, i) => ['src/' + i + '.ts', 'é'.repeat(99_999)]));
    const files = { ...Object.fromEntries(tests.map(path => [path, 'x'])), ...sources };
    read.mockResolvedValueOnce(archive(files)).mockResolvedValueOnce(archive({ ...files, 'src/contest.js': 'y' }));
    expect((await loadRepo(git, head)).files.map(f => f.path)).toEqual(Object.keys(files));
    const result = await loadRepo(git, head);
    expect(result.files.map(f => f.path)).toEqual([...Object.keys(sources), 'src/contest.js']);
    expect(result.skipped).toEqual(tests.map(path => ({ path, why: 'A test, left out because this repository is big' })));
    expect(result.found).toBe(result.files.length + result.skipped.length);
    expect(read).toHaveBeenCalledTimes(2);
  });

  it('keeps every app below a late manifest and accounts for both cuts', async () => {
    const outside = Object.fromEntries(Array.from({ length: 400 }, (_, i) => ['apples/' + i + '.ts', 'a']));
    const files: Record<string, string> = {
      'app/src/main.ts': 'first', ...outside, 'app/manifest.yml': '',
      'app/child/app.js': 'child', 'connect/main.js': 'last', 'connect/atlassian-connect.json': '{}',
      'tests/old.js': 'test', 'tests/manifest.yml': '', 'app/fixtures/data.js': 'skip', 'app/logo.svg': '', 'manifest.yaml': '',
    };
    read.mockResolvedValueOnce(archive(files));
    const repo = await loadRepo(git, branch);
    expect(repo.files).toEqual(['app/src/main.ts', 'app/manifest.yml', 'app/child/app.js', 'connect/main.js']
      .map(path => ({ path, text: files[path] })));
    expect(repo.skipped.filter(item => item.why === "Outside the app's folder").map(item => item.path)).toEqual([...Object.keys(outside), 'manifest.yaml']);
    expect(repo.skipped.filter(item => item.why === 'A test, left out because this repository is big')).toHaveLength(3);
    expect(repo.found).toBe(Object.keys(files).length);
    expect(repo.found).toBe(repo.files.length + repo.skipped.length);
    expect(read).toHaveBeenCalledTimes(1);
  });

  it('checks the app limit in bytes and suggests at most three real folders on the right host', async () => {
    const names = ['one', 'two', 'three', 'four'];
    const apps = Object.fromEntries(names.flatMap(name => [[name + '/manifest.yml', ''], [name + '/a.js', '1']]));
    const big = Object.fromEntries(Array.from({ length: 5 }, (_, i) => [names[i % 4] + '/' + i + '.ts', 'x'.repeat(200_000)]));
    for (const [base, route] of [[git, 'tree'], [bit, 'src']] as const) {
      const files = { 'node_modules/foo/manifest.yml': '', 'empty/manifest.yml': '', ...apps, ...big };
      read.mockResolvedValueOnce(refs()).mockResolvedValueOnce(archive(files));
      const refused = await loadRepo(base, 'main').catch((error: unknown) => error);
      expect(refused).toMatchObject({ code: 'too-big', message: expect.stringMatching(/too big.*paste/i) });
      const message = (refused as Error).message;
      const example = base + '/' + route + '/' + head + '/one';
      expect(message).toContain(example);
      expect(message).not.toMatch(/empty|node_modules/);
      expect(names.filter(name => message.includes('/' + name))).toHaveLength(3);
      read.mockResolvedValueOnce(archive(files));
      expect((await loadRepo(example)).files.map(f => f.path)).toEqual(['one/manifest.yml', 'one/a.js', 'one/0.ts', 'one/4.ts']);
    }
  });

  it('does not lose code under a root manifest or turn an oversized project into an empty scan', async () => {
    const many = Object.fromEntries(Array.from({ length: 401 }, (_, i) => [i + '.ts', 'x']));
    for (const files of [many, { ...many, 'manifest.yml': '', 'small/manifest.yml': '', 'small/a.ts': '1' }]) {
      read.mockResolvedValueOnce(archive(files));
      await expect(loadRepo(git, head)).rejects.toMatchObject({ code: 'too-big', message: expect.stringMatching(/paste.*folder/i) });
    }
  });

  it('uses a single 12 second deadline through the body and cancels the request', async () => {
    vi.useFakeTimers();
    read.mockImplementationOnce(async () => {
      await new Promise(resolve => setTimeout(resolve, 7000));
      return refs();
    }).mockResolvedValueOnce(new Response(new ReadableStream({ start() {} })));
    const result = expect(loadRepo(git)).rejects.toMatchObject({ code: 'timeout' });
    await vi.advanceTimersByTimeAsync(12_000);
    await result;
    expect(read).toHaveBeenCalledTimes(2);
    expect(read.mock.calls[1]?.[1]?.signal?.aborted).toBe(true);
  });
});
