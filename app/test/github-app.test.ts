import { afterEach, expect, it, vi } from 'vitest';
import { connect } from '../src/deliver/github-app.ts';
import { demoProject, githubApp, reply } from './help/github.ts';

const fetch = vi.hoisted(() => vi.fn());
vi.mock('@forge/api', () => ({ fetch }));
afterEach(() => {
  vi.unstubAllEnvs();
  vi.useRealTimers();
  fetch.mockReset();
});

it('signs both requests, limits the token to one repository and keeps it inside the client', async () => {
  const app = githubApp();
  fetch.mockImplementation(app.fetch);
  app.respond = () => reply(200, { ok: true });
  const git = await connect(demoProject);
  expect(await git.get('/git/ref/heads/main')).toEqual({ ok: true });
  expect(app).toMatchObject({ checked: 2, bad: 0 });
  expect(JSON.stringify(git)).not.toMatch(/test-installation-only|pem|PRIVATE KEY/);
  await expect(git.get('/../other')).rejects.toThrow();
  expect(app.events).toHaveLength(3);
});

it.each(['wrongToken', 'broad'] as const)('refuses a %s grant without using it', async fault => {
  const app = githubApp();
  app[fault] = true;
  fetch.mockImplementation(app.fetch);
  await expect(connect(demoProject)).rejects.toThrow(/key/i);
  expect(app).toMatchObject({ checked: 2, bad: 0 });
  expect(app.events).toHaveLength(2);
});

it.each([undefined, '', '   '])('says pull requests are not set up when the app has no GitHub key (%j)', async value => {
  vi.stubEnv('GITHUB_APP', value);
  await expect(connect(demoProject)).rejects.toThrow(/^Pull requests are not set up on this copy of the app\.$/);
  expect(fetch).not.toHaveBeenCalled();
});

it('gives a plain reason for a bad key, removal, a missing repo and a timed rate limit', async () => {
  vi.stubEnv('GITHUB_APP', '{"id":73,"pem":"do not show this"}');
  await expect(connect(demoProject)).rejects.toThrow(/^GitHub refused the app key\.$/);
  expect(fetch).not.toHaveBeenCalled();
  const app = githubApp();
  fetch.mockImplementation(app.fetch);
  app.removed = true;
  await expect(connect(demoProject)).rejects.toThrow(/install/i);
  app.removed = false;
  const git = await connect(demoProject);
  await expect(git.get('/git/trees/main')).rejects.toThrow(/repository/i);
  vi.useFakeTimers();
  vi.setSystemTime(new Date('2026-12-14T14:03:00Z'));
  app.respond = () => reply(403, { message: 'do not show this' }, { 'retry-after': '75' });
  await expect(git.get('/pulls')).rejects.toThrow(/slow down.*14:04:15 UTC/i);
  app.respond = () => reply(403, {}, {
    'x-ratelimit-remaining': '0', 'x-ratelimit-reset': String(Date.now() / 1000 + 100),
  });
  await expect(git.get('/pulls')).rejects.toThrow(/slow down.*14:04:40 UTC/i);
});

it('stops on redirects, large streams and a server that never answers', async () => {
  const app = githubApp();
  fetch.mockImplementation(app.fetch);
  const git = await connect(demoProject);
  app.respond = () => reply(302, {}, { location: 'https://elsewhere.invalid/' });
  await expect(git.get('/pulls')).rejects.toThrow();
  expect(app.events).toHaveLength(3);
  app.respond = () => reply(200, 'x'.repeat(2_100_000));
  await expect(git.get('/pulls')).rejects.toThrow();
  vi.useFakeTimers();
  fetch.mockImplementation(() => new Promise(() => {}));
  const done = expect(git.get('/pulls')).rejects.toThrow(/GitHub/);
  await vi.advanceTimersByTimeAsync(21_000);
  await done;
});
