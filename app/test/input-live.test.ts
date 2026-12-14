import { execFileSync } from 'node:child_process';
import { expect, it } from 'vitest';
import { InputError, loadRepo, manifestFolders } from '../src/input/index.ts';
import { isCode } from '../../ui/src/sendable.ts';
import { rust } from './help/app.ts';

it('the real client refuses a non-repository host before downloading', async () => {
  await expect(loadRepo('https://example.invalid/team/repo')).rejects.toMatchObject({ code: 'blocked' });
});

// Set BIB_LIVE=1 and run npm test -- --maxWorkers=2 --reporter=verbose --silent=false app/test/input-live.test.ts
if (process.env.BIB_LIVE === '1' && !process.env.CI) {
  const own = execFileSync('git', ['remote', 'get-url', 'origin'], { encoding: 'utf8' })
    .trim().replace(/^git@github\.com:/, 'https://github.com/').replace(/\.git$/, '');
  const pin = 'fe6c7f084b7e1e5271a645b5c59a8322a634206e';
  for (const [name, url, commit, manifest] of [
    ['root', own, pin, 'sample'],
    ['folder', own + '/tree/main/sample', pin, 'sample'],
    ['remote agent', 'https://github.com/atlassian-labs/explore-forge-remote-agent', '5bddc125bb22d4b8f97e12d78029a0fbcb06ca68', 'apps/forge'],
    ['issue health', 'https://bitbucket.org/atlassian/forge-issue-health', '373527820eda95357437212fb8cb4d83d89169d8', '.'],
  ] as const) {
    it('live reads ' + name, { timeout: 15_000 }, async () => {
      const start = performance.now();
      const repo = await loadRepo(url, commit);
      const elapsed = performance.now() - start;
      const bytes = repo.files.reduce((n, file) => n + Buffer.byteLength(file.text), 0);
      const scan = rust.scan(repo.files);
      const calls = scan.calls.map(({ file, line, call }) => ({ file, line, path: call.path }));
      const unreadable = scan.unreadable.map(({ file, line }) => file + ':' + line);
      console.log(JSON.stringify({ name, ms: Math.round(elapsed), bytes, found: repo.found, kept: repo.files.length, skipped: repo.skipped.length,
        calls, unreadable: commit === pin ? unreadable : unreadable.length, other: scan.otherAtlassianCalls }));
      expect(elapsed).toBeLessThan(12_000);
      expect(repo.commit).toBe(commit);
      expect(bytes).toBeLessThanOrEqual(1_000_000);
      expect(repo.files.length).toBeLessThanOrEqual(400);
      expect(repo.files.some(file => isCode(file.path) && file.text.length > 0)).toBe(true);
      expect(manifestFolders(repo.files)).toContain(manifest);
      expect(repo.found).toBe(repo.files.length + repo.skipped.length);
      expect(repo.found).toBe(scan.filesRead + scan.skipped.length + repo.skipped.length);
      if (name === 'folder') expect(repo.files.every(file => file.path.startsWith('sample/'))).toBe(true);
      if (name === 'root') expect(repo.skipped.some(file => file.why.startsWith('A test,'))).toBe(true);
      if (commit === pin) expect(calls).toContainEqual(expect.objectContaining({
        file: 'sample/src/backlog.js', path: expect.stringMatching(/\/backlog$/),
      }));
    });
  }

  it('gives a folder instruction for a large project without an app before the deadline', { timeout: 15_000 }, async () => {
    const start = performance.now();
    const error = await loadRepo('https://github.com/webpack/webpack', '400a0f94ab45ca20b10f219c8311e87d3d3f108c')
      .catch((reason: unknown) => reason);
    const ms = performance.now() - start;
    if (!(error instanceof InputError) || !error.counts) throw new Error('Expected a refusal with file counts');
    console.log(JSON.stringify({ name: 'webpack', ms: Math.round(ms), ...error.counts, message: error.message }));
    expect(error.code).toBe('too-big');
    expect(error.message).toMatch(/too big.*paste.*folder/i);
    expect(error.counts.found).toBeGreaterThan(5_000);
    expect(error.counts.found).toBe(error.counts.eligible + error.counts.skipped);
    expect(ms).toBeLessThan(12_000);
  });
}
