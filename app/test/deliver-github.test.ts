import { expect, it, vi } from 'vitest';
import { PullRequests, type GitHub, type Pull, type Target } from '../src/deliver/github.ts';
import { saveRevision } from '../src/deliver/work-item.ts';
import { filesSha256, sha256 } from '../src/proof/hash.ts';
import { BEN, sample } from './help/app.ts';
import { desk, mail, token } from './deliver-help.ts';

vi.setConfig({ testTimeout: 90_000 });
const base = 'a'.repeat(40);
const fresh = 'b'.repeat(40);
const human = 'c'.repeat(40);
const day = 86_400_000;
const repo = 'example/sample';
const ref = (r: string, b: string) => r + ':' + b;

function host() {
  const events: string[] = [];
  const branches = new Map([[ref(repo, 'main'), base], [ref('example/other', 'main'), base]]);
  const pulls = new Map<string, Pull>();
  const mode = { change: '', lose: false, marker: '', fail: false, offline: false, refuse: false };
  let now = Date.now();
  const github: GitHub = {
    async head(r, b) { events.push('read ' + b); return branches.get(ref(r, b)); },
    async file(_r, _commit, path) { expect(path).toBe('.before-it-breaks'); return mode.marker; },
    async stage(t, patch) {
      events.push('stage');
      if (mode.fail) throw new Error(mail + token);
      expect(branches.has(ref(t.repo, t.head))).toBe(false);
      expect(sha256(patch.diff)).toBe(patch.patchSha256);
      branches.set(ref(t.repo, t.head), fresh);
      if (mode.change) branches.set(ref(t.repo, mode.change === 'base' ? t.base : t.head), human);
      return fresh;
    },
    async open(t, expected) {
      events.push('open');
      if (mode.refuse) throw new Error(token);
      if (branches.get(ref(t.repo, t.head)) !== expected || branches.get(ref(t.repo, t.base)) !== t.commit) throw new Error();
      const created: Pull = { number: pulls.size + 1, sha: expected, closed: false };
      pulls.set(ref(t.repo, t.head), created);
      if (mode.lose) throw new Error(mail + token);
      return created;
    },
    async find(t: Target) {
      if (mode.offline) throw new Error(token);
      return pulls.get(ref(t.repo, t.head));
    },
    async close(t, number, expected) {
      events.push('close');
      const p = pulls.get(ref(t.repo, t.head))!;
      if (p.number === number && expected === branches.get(ref(t.repo, t.head))) p.closed = true;
    },
  };
  const service = new PullRequests(github, { repo, base: 'main', commit: base, files: filesSha256(sample) }, () => now);
  return { service, events, branches, pulls, mode, later(ms: number) { now += ms; } };
}

async function installation(n = 1) {
  const { env, input, tools } = await desk();
  return { env: { ...env, installId: 'install-' + n }, tools, input: { scanId: input.scanId, callId: input.callId, level: 'cheap', branch: 'main' } };
}

type Preview = Awaited<ReturnType<PullRequests['preview']>>;
const press = (p: Preview) => ({ proposalId: p.proposalId, patchSha256: p.patch.patchSha256 });

it('shows the whole change first and protects the preview from a different account, file or second click', async () => {
  const { service, events, pulls } = host();
  const { env, input } = await installation();
  const p = await service.preview(env, input);
  expect(p.body).toContain('Type check: not run by us. Your CI will run it.');
  expect(p.body).toContain('This fixes branch main only.');
  expect(p.patch.diff.length).toBeGreaterThan(0);
  expect(events).not.toContain('stage');
  await expect(service.approve({ ...env, person: BEN }, press(p))).rejects.toThrow();
  await expect(service.approve(env, { ...press(p), patchSha256: sha256('short') })).rejects.toThrow();
  await expect(service.approve(env, { ...press(p), repo: 'other' })).rejects.toThrow();
  expect(events).not.toContain('stage');
  const results = await Promise.allSettled([service.approve(env, press(p)), service.approve(env, press(p))]);
  expect(results.filter(r => r.status === 'fulfilled')).toHaveLength(1);
  expect(pulls.size).toBe(1);
  expect(events.slice(-3)).toEqual(['read main', 'read ' + p.head, 'open']);
});

it.each(['base', 'patch'])('stops without opening if a person edits the %s branch during staging', async change => {
  const { service, events, mode, branches } = host();
  const { env, input } = await installation();
  const p = await service.preview(env, input);
  mode.change = change;
  expect(await service.approve(env, press(p))).toMatchObject({ patch: p.patch, say: expect.stringMatching(/code moved/i) });
  expect(events).not.toContain('open');
  expect([...branches.values()]).toContain(human);
});

it('requires a one-line site file at the checked commit outside the configured sample', async () => {
  const { service, mode, events } = host();
  const { env, input } = await installation();
  await saveRevision(env, input.scanId, { kind: 'commit', name: base + ' (main)', url: 'https://github.com/example/other' });
  for (const marker of ['', 'other', env.person.site + '\nother']) {
    mode.marker = marker;
    expect((await service.preview(env, input)).proposalId).toBeUndefined();
  }
  mode.marker = env.person.site + '\n';
  const p = await service.preview(env, input);
  expect(p.repo).toBe('example/other');
  mode.marker = 'other';
  expect(await service.approve(env, press(p))).toMatchObject({ say: expect.stringContaining('site'), patch: p.patch });
  expect(events).not.toContain('stage');
  mode.marker = env.person.site;
  const second = await service.preview(env, input);
  expect(await service.approve(env, press(second))).toHaveProperty('number');
});

it('reserves one place per install and twenty in all, leaving the full patch when the limit is reached', async () => {
  const { service, pulls, events, later, branches } = host();
  const seats = await Promise.all(Array.from({ length: 21 }, (_, n) => installation(n)));
  const first = seats[0]!;
  const p = await service.preview(first.env, first.input);
  await service.approve(first.env, press(p));
  const one = await service.preview(first.env, first.input);
  expect(one.proposalId).toBeUndefined();
  expect(one.say).toMatch(/install.*close/i);
  expect(one.patch.diff).toBe(p.patch.diff);
  const others = await Promise.all(seats.slice(1).map(async ({ env, input }) => ({ env, p: await service.preview(env, input) })));
  const results = await Promise.all(others.map(({ env, p }) => service.approve(env, press(p))));
  expect(pulls.size).toBe(20);
  const full = results.filter(r => !('number' in r));
  expect(full).toHaveLength(1);
  expect(full[0]!.say).toMatch(/20.*close/i);
  expect(full[0]!.say).not.toContain('\n');
  expect(full[0]!.patch).toEqual(p.patch);
  later(day - 1);
  await service.sweep();
  expect(events).not.toContain('close');
  branches.set(ref(repo, p.head), human);
  later(1);
  await service.sweep();
  expect(events.filter(e => e === 'close')).toHaveLength(19);
  expect(pulls.get(ref(repo, p.head))?.closed).toBe(false);
  expect((await service.preview(first.env, first.input)).proposalId).toBeUndefined();
  const another = seats[1]!;
  expect((await service.preview(another.env, another.input)).proposalId).toBeTruthy();
});

it('finds a lost creation reply by branch and releases a failed stage without logging the error', async () => {
  const { service, mode, pulls, events } = host();
  const { env, input, tools } = await installation();
  mode.fail = true;
  const p = await service.preview(env, input);
  const failed = await service.approve(env, press(p));
  expect(failed).toMatchObject({ patch: p.patch });
  mode.fail = false;
  mode.lose = true;
  const again = await service.preview(env, input);
  const found = await service.approve(env, press(again));
  expect(found).toMatchObject({ number: 1 });
  expect(events.filter(e => e === 'open')).toHaveLength(1);
  expect(pulls.size).toBe(1);
  for (const s of [mail, token]) expect(JSON.stringify([tools.lines, failed, found])).not.toContain(s);
});

it('lets an expired approval do nothing and frees a failed opening only after a definite read', async () => {
  const { service, mode, later, events } = host();
  const { env, input } = await installation();
  const old = await service.preview(env, input);
  later(15 * 60_000);
  await expect(service.approve(env, press(old))).rejects.toThrow();
  expect(events).not.toContain('stage');
  const p = await service.preview(env, input);
  mode.offline = mode.refuse = true;
  expect(await service.approve(env, press(p))).toMatchObject({ patch: p.patch });
  later(60_001);
  await service.sweep();
  expect((await service.preview(env, input)).proposalId).toBeUndefined();
  mode.offline = mode.refuse = false;
  await service.sweep();
  const next = await service.preview(env, input);
  expect(next.proposalId).toBeTruthy();
  expect(await service.approve(env, press(next))).toHaveProperty('number');
});

it('leaves a known human edit alone even if the person later restores the branch', async () => {
  const { service, branches, events, later } = host();
  const { env, input } = await installation();
  const p = await service.preview(env, input);
  await service.approve(env, press(p));
  branches.set(ref(repo, p.head), human);
  await service.sweep();
  branches.set(ref(repo, p.head), fresh);
  later(day);
  await service.sweep();
  expect(events).toContain('open');
  expect(events).not.toContain('close');
});
