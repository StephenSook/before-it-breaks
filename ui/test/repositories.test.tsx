import { renderToStaticMarkup } from 'react-dom/server';
import { expect, it, vi } from 'vitest';
import { View } from '../src/App.tsx';
import { bridgeCalls } from '../src/calls.ts';
import { reach, type Reached } from './states.ts';

const draw = ({ flow, site }: Reached) => renderToStaticMarkup(<View state={flow.state} flow={flow} site={site} />);
const commit = 'f3c8a201'.repeat(5);
const clean = { commit, count: 0, earliest: null, partial: false };
const found = { ...clean, count: 1, earliest: '2027-01-30' };
const projects = ['Maker/first', 'Maker/report', 'Maker/last'];
const list = { projects, skipped: 2, more: false };

it('keeps a moved paging repair visible and selectable without a retirement date', async () => {
  const run = await reach('offset-search', 'open', { wrap: calls => ({
    ...calls,
    listRepositories: async () => ({ ...list, projects: ['Maker/offset'] }),
    scanRepository: async () => ({ ...clean, moved: 1 }),
  }) });
  run.flow.go('repositories');
  await run.flow.sweep('Maker');
  const page = draw(run);
  expect(page).toContain('Maker/offset');
  expect(page).toContain('1 already moved');
  expect(page).toContain('Check this one');
  expect(page).not.toMatch(/had none|No date yet|1 May 2025/);
  await run.flow.checkRepository('Maker/offset');
  expect(run.flow.state.stage).toBe('find');
});

it('reads one project at a time and starts the ordinary scan with the full commit only on request', async () => {
  const start = vi.fn();
  const asked: string[] = [];
  let release!: () => void;
  let ready!: () => void;
  const waiting = new Promise<void>(done => { release = done; });
  const second = new Promise<void>(done => { ready = done; });
  const run = await reach('film', 'open', { wrap: calls => ({
    ...calls,
    listRepositories: async input => {
      expect(input).toEqual({ owner: 'Maker', page: 1 });
      return list;
    },
    scanRepository: async input => {
      expect(input).toEqual({ project: projects[asked.length] });
      asked.push(input.project);
      if (input.project === 'Maker/report') {
        ready();
        await waiting;
        return found;
      }
      return clean;
    },
    startScan: input => { start(input); return calls.startScan(input); },
  }) });
  expect(draw(run)).toContain('Check all repositories');
  run.flow.go('repositories');
  expect(draw(run)).toContain('Check all my repositories');
  const sweep = run.flow.sweep(' Maker ');
  await second;
  expect(asked).toEqual(projects.slice(0, 2));
  expect(draw(run)).toContain('1 of 3');
  release();
  await sweep;
  const html = draw(run);
  expect(asked).toEqual(projects);
  expect(html).toContain('3 of 3');
  expect(html).toContain('Skipped 2');
  expect(html).toMatch(/<tbody><tr[^>]*>.*?Maker\/report.*?f3c8a201.*?30 January 2027.*?Check this one/);
  expect(html).toContain('2 repositories had none in the JavaScript and TypeScript we read.');
  expect(html).toContain('JavaScript and TypeScript only.');
  expect(html).not.toContain('Maker/first');
  expect(start).not.toHaveBeenCalled();
  await run.flow.checkRepository('Maker/report');
  expect(start).toHaveBeenCalledExactlyOnceWith({ source: { kind: 'repo', url: 'https://github.com/Maker/report', ref: commit } });
  expect(run.flow.state.stage).toBe('find');
  expect(run.flow.state.scan).not.toBeNull();
  expect(run.flow.state.sweep?.results.size).toBe(3);
  expect(draw(run)).toContain('>Back<');
  run.flow.backToRepositories();
  expect(run.flow.state.scan).toBeNull();
  expect(draw(run)).toBe(html);
  expect(asked).toEqual(projects);
  run.flow.startAgain();
  expect(run.flow.state.sweep).toBeNull();
});

it('keeps the table when opening a result needs a retry or fails', async () => {
  const startScan = vi.fn().mockRejectedValueOnce({ code: 'NEEDS_AUTHENTICATION_ERR' }).mockRejectedValueOnce(new Error());
  const run = await reach('film', 'open', { wrap: calls => ({
    ...calls, startScan, listRepositories: async () => list, scanRepository: async () => found,
  }) });
  await run.flow.sweep('Maker');
  const table = draw(run);
  await run.flow.checkRepository('Maker/first');
  expect(draw(run)).toContain('>Back<');
  await run.flow.retry();
  expect(draw(run)).toContain('>Back<');
  run.flow.backToRepositories();
  expect(draw(run)).toBe(table);
});

it('shows the time left on the separate repository allowance', async () => {
  const message = 'You have used your 60 repository reads for this hour, so try again in 5 minutes.';
  const scanRepository = vi.fn().mockRejectedValue(new Error(message));
  const run = await reach('film', 'open', { wrap: calls => ({
    ...calls, scanRepository, listRepositories: async () => list,
  }) });
  await run.flow.sweep('Maker');
  expect(draw(run)).toContain(message);
  expect(scanRepository).toHaveBeenCalledTimes(1);
});

it('orders findings by date, puts unknown dates last and keeps oversized or partial reads out of the clean count', async () => {
  const results = [{ error: 'too-big' } as const, { ...found, earliest: null }, found,
    { ...found, earliest: '2025-05-01' }, { ...clean, partial: true }];
  const run = await reach('film', 'open', { wrap: calls => ({
    ...calls,
    listRepositories: async () => ({ ...list, projects: ['a', 'b', 'c', 'd', 'e'].map(n => 'Maker/' + n) }),
    scanRepository: async () => results.shift()!,
  }) });
  await run.flow.sweep('Maker');
  const html = draw(run);
  expect(html).toMatch(/Maker\/d.*Past its date, 1 May 2025.*Maker\/c.*30 January 2027.*Maker\/b.*No date.*Maker\/a.*Too big\..*Maker\/e/);
  expect(html).not.toContain('Past its date, 30 January 2027');
  expect(html).toContain('Earliest date');
  expect(html).not.toContain('1 repository had none');
  expect(results).toHaveLength(0);
});

it.each([
  ['missing', 'We could not find that GitHub name. Check the spelling.'],
  ['limited', 'GitHub is limiting requests. Try again later.'],
  ['network', 'We could not reach GitHub. Try again.'],
] as const)('stops before the first scan for a %s listing', async (error, sentence) => {
  const scanRepository = vi.fn();
  const run = await reach('film', 'open', { wrap: calls => ({
    ...calls, scanRepository, listRepositories: async () => ({ error }),
  }) });
  await run.flow.sweep('Maker');
  expect(draw(run)).toContain(sentence);
  expect(scanRepository).not.toHaveBeenCalled();
});

it.each(['listing', 'reading'])('shows the access prompt and stops while %s', async stage => {
  const blocked = vi.fn().mockRejectedValue({ code: 'NEEDS_AUTHENTICATION_ERR' });
  const scanRepository = stage === 'listing' ? vi.fn() : blocked;
  const run = await reach('film', 'open', { wrap: calls => ({
    ...calls, scanRepository, listRepositories: stage === 'listing' ? blocked : async () => list,
  }) });
  await run.flow.sweep('Maker');
  expect(draw(run)).toContain('Press Allow access.');
  expect(blocked).toHaveBeenCalledTimes(1);
  expect(scanRepository).toHaveBeenCalledTimes(stage === 'listing' ? 0 : 1);
});

it('shows the retry time from GitHub when listing is limited', async () => {
  const run = await reach('film', 'open', { wrap: calls => ({
    ...calls, listRepositories: async () => ({ error: 'limited', retryAt: '2026-12-14T15:04:00.000Z' }),
  }) });
  await run.flow.sweep('Maker');
  expect(draw(run)).toContain('Try again after 15:04 UTC.');
});

it('stops on a rate limit and preserves completed rows without counting the rest as clean', async () => {
  const scanRepository = vi.fn().mockResolvedValueOnce(found).mockResolvedValueOnce({ error: 'empty-repo' })
    .mockResolvedValue({ error: 'limited', retryAt: '2026-12-14T15:00:15.000Z' });
  const run = await reach('film', 'open', { wrap: calls => ({
    ...calls, scanRepository, listRepositories: async () => list,
  }) });
  await run.flow.sweep('Maker');
  expect(scanRepository).toHaveBeenCalledTimes(3);
  expect(draw(run)).toContain('Empty repository.');
  expect(draw(run)).toContain('GitHub is limiting requests. Try again after 15:00:15 UTC.');
  expect(draw(run)).toContain('30 January 2027');
  expect(draw(run)).not.toContain('had none');
});

it.each([true, false])('lists at most three full pages and reports the limit even with no matches (%s)', async empty => {
  const listRepositories = vi.fn(async ({ page }: { page: number }) => ({
    projects: empty ? [] : ['Maker/' + page], skipped: empty ? 100 : 99, more: page < 4,
  }));
  const scanRepository = vi.fn().mockResolvedValue(found);
  const run = await reach('film', 'open', { wrap: calls => ({ ...calls, scanRepository, listRepositories }) });
  await run.flow.sweep('Maker');
  expect(listRepositories).toHaveBeenCalledTimes(3);
  expect(scanRepository).toHaveBeenCalledTimes(empty ? 0 : 3);
  expect(draw(run)).toContain('Only the first 300 repositories were listed.');
  expect(draw(run)).not.toContain('No public repositories to check.');
});

it('uses the page bridge, fills gaps left by forks and stops at 30 distinct projects', async () => {
  const asked: string[] = [];
  const invoke = vi.fn(async (name: string, input: Record<string, unknown>) => {
    if (name === 'listRepositories') return { ...list, more: true, projects: input.page === 1 ? ['Maker/a'] :
      ['Maker/a', ...Array.from({ length: 40 }, (_, i) => 'Maker/r' + i)] };
    if (name !== 'scanRepository') throw new Error('Unexpected call ' + name);
    asked.push(String(input.project));
    return clean;
  });
  const run = await reach('film', 'open', { wrap: () => bridgeCalls(invoke) });
  await run.flow.sweep('Maker');
  expect(invoke).toHaveBeenNthCalledWith(2, 'listRepositories', { owner: 'Maker', page: 2 });
  expect(invoke).toHaveBeenCalledTimes(32);
  expect(new Set(asked).size).toBe(30);
  expect(draw(run)).toContain('30 of 30');
  expect(draw(run)).toContain('First 30 by latest push.');
});

it.each([false, true])('only flags extra distinct names on a final page (extra name %s)', async extra => {
  const names = Array.from({ length: 30 }, (_, i) => 'Maker/r' + i);
  const run = await reach('film', 'open', { wrap: calls => ({
    ...calls, scanRepository: async () => clean,
    listRepositories: async () => ({ ...list, projects: [...names, extra ? 'Maker/more' : names[0]!] }),
  }) });
  await run.flow.sweep('Maker');
  expect(run.flow.state.sweep?.projects).toEqual(names);
  expect(draw(run).includes('First 30 by latest push.')).toBe(extra);
});

it('drops late replies on Back and never shows the raw bridge error', async () => {
  let release!: () => void;
  const pending = new Promise<void>(done => { release = done; });
  const scanRepository = vi.fn().mockRejectedValueOnce(new Error('Raw 500 gateway error.')).mockResolvedValue(found);
  const run = await reach('film', 'open', { wrap: calls => ({
    ...calls, scanRepository, listRepositories: async () => { await pending; return list; },
  }) });
  const sweep = run.flow.sweep('Maker');
  run.flow.startAgain();
  release();
  await sweep;
  expect(scanRepository).not.toHaveBeenCalled();
  expect(run.flow.state.stage).toBe('open');
  await run.flow.sweep('Maker');
  expect(draw(run)).not.toContain('Raw 500');
  expect(draw(run)).toContain('Could not read this one.');
  expect(scanRepository).toHaveBeenCalledTimes(3);
  expect(draw(run)).toContain('30 January 2027');
});

it('keeps the row message and reads the next repository after two download timeouts', async () => {
  const scanRepository = vi.fn().mockResolvedValueOnce({ error: 'timeout' }).mockResolvedValueOnce({ error: 'timeout' })
    .mockResolvedValueOnce(found);
  const run = await reach('film', 'open', { wrap: calls => ({
    ...calls, scanRepository, listRepositories: async () => list,
  }) });
  await run.flow.sweep('Maker');
  expect(scanRepository).toHaveBeenCalledTimes(3);
  expect(run.flow.state.sweep?.problem).toBeNull();
  expect(run.flow.state.sweep?.results.get('Maker/last')).toEqual(found);
  expect(draw(run).match(/Could not read this one\./g)).toHaveLength(2);
});

it('stops after two consecutive read failures, resetting the count after a good row', async () => {
  const scanRepository = vi.fn().mockResolvedValueOnce({ error: 'network' }).mockResolvedValueOnce(found)
    .mockRejectedValueOnce(new Error('private details')).mockResolvedValue({ error: 'network' });
  const run = await reach('film', 'open', { wrap: calls => ({
    ...calls, scanRepository, listRepositories: async () => ({ ...list, projects: [...projects, 'Maker/bad', 'Maker/wait'] }),
  }) });
  await run.flow.sweep('Maker');
  expect(scanRepository).toHaveBeenCalledTimes(4);
  expect(draw(run).match(/Could not read this one\./g)).toHaveLength(3);
  expect(draw(run)).toContain('Not checked');
  expect(draw(run)).toContain('Try again');
  expect(draw(run)).not.toContain('private details');
});

it('opens a repository with only untraced text from the results table', async () => {
  const run = await reach('nothing-found', 'open', { wrap: calls => ({
    ...calls,
    listRepositories: async () => ({ ...list, projects: ['Maker/only'] }),
    scanRepository: async () => ({ ...clean, untraced: true }),
  }) });
  run.flow.go('repositories');
  await run.flow.sweep('Maker');
  const page = draw(run);
  expect(page).toContain('Maker/only');
  expect(page).toContain('Check this one');
  expect(page).not.toContain('had none');
  await run.flow.checkRepository('Maker/only');
  expect(run.flow.state.stage).toBe('find');
});
