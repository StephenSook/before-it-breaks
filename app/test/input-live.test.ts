import { expect, it } from 'vitest';
import { loadRepo, manifestFolders } from '../src/input/index.ts';
import { isCode } from '../../ui/src/sendable.ts';

it('the real client refuses a non-repository host before downloading', async () => {
  await expect(loadRepo('https://example.invalid/team/repo')).rejects.toMatchObject({ code: 'blocked' });
});

// By hand only: set BIB_LIVE=1 and run npm test -- app/test/input-live.test.ts
if (process.env.BIB_LIVE === '1' && !process.env.CI) {
  for (const [url, manifest] of [
    ['https://github.com/atlassian-labs/explore-forge-remote-agent', 'apps/forge'],
    ['https://bitbucket.org/atlassian/forge-issue-health', '.'],
  ] as const) {
    it('live reads ' + url, { timeout: 15_000 }, async () => {
      const repo = await loadRepo(url);
      expect(repo.commit).toMatch(/^[a-f0-9]{40}$/);
      expect(repo.files.some(file => isCode(file.path) && file.text.length > 0)).toBe(true);
      expect(manifestFolders(repo.files)).toContain(manifest);
      expect(repo.found).toBe(repo.files.length + repo.skipped.length);
    });
  }
}
