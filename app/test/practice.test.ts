import { describe, expect, it, vi } from 'vitest';
import { LABEL, makePractice, practiceSpaces, removePractice, COUNT_MS, DIED_MS, WAIT_MS, type PracticeStep, type Removed } from '../src/jira/practice.ts';
import { TITLES } from '../src/jira/practice-titles.ts';
import type { Person } from '../src/proof/check.ts';
import { ANNA, BEN, bench, prove, rust, sample, type Bench } from './help/app.ts';
import { authenticationError } from './help/jira.ts';
import { pretendSpaces, type PretendSpace, type Spaces } from './help/spaces.ts';

const LATE = 'Jira is still counting. Wait again, or remove the practice items.';

// Practice items on a pretend Jira that can be written to. What goes in must come out again, and nothing else may.

vi.setConfig({ testTimeout: 60_000 });

const SHOP: PretendSpace = { id: '10001', name: 'Shop', boards: [{ id: 1, name: 'Shop board', items: 0 }] };
const TEAM: PretendSpace = { id: '10002', name: 'Team', boards: [{ id: 2, name: 'Team board', items: 7 }] };

interface World extends Bench {
  spaces: Spaces;
}

/** Waiting moves the clock, so two minutes pass in no time. */
function world(...all: PretendSpace[]): World {
  const tools = bench(rust);
  const spaces = pretendSpaces(all.length > 0 ? all : [SHOP, TEAM], tools.clock);
  return { ...tools, spaces, ask: (request) => spaces.ask(request), wait: async (ms) => tools.later(ms) };
}

const posts = ({ spaces }: World) => spaces.log.filter(({ method }) => method !== 'GET');

/** Presses once and lets the steps run, the way the page does. */
async function setUp(tools: World, projectId = SHOP.id, person: Person = ANNA, most = 200): Promise<PracticeStep[]> {
  const steps: PracticeStep[] = [];
  tools.spaces.who = person.account;
  for (let n = 0; n < most; n++) {
    const last = steps.at(-1);
    const step = await makePractice(tools, person, { projectId, ...(last ? { batchId: last.batchId } : {}) });
    steps.push(step);
    if (step.ready || step.stop !== undefined) return steps;
  }
  return steps;
}
const last = (steps: PracticeStep[]): PracticeStep => steps.at(-1) as PracticeStep;

describe('the practice items', () => {
  it('prefers an empty one-person space with one board, even after five others', async () => {
    const spaces = Array.from({ length: 7 }, (_, n) => ({
      id: String(n + 1), name: 'Team ' + n, boards: [{ id: n + 1, name: 'Board', items: 0 }],
    }));
    spaces[1]!.boards.push({ id: 20, name: 'Other', items: 0 });
    const tools = world(...spaces);
    tools.spaces.before = ({ path }) => {
      const project = /^\/rest\/api\/3\/project\/(\d+)$/.exec(path)?.[1];
      if (project) return { status: 200, headers: {}, body: JSON.stringify({ id: project, key: 'P' + project, name: 'Space', projectTypeKey: 'software', simplified: project === '7' }) };
      if (path.includes('/user/permission/search')) {
        const key = new URLSearchParams(path.split('?')[1]).get('projectKey');
        if (key === 'P3') return { status: 403, headers: {}, body: '{}' };
        const people = key === 'P2' || key === 'P7' ? [ANNA] : [ANNA, BEN];
        return { status: 200, headers: {}, body: JSON.stringify(people.map(p => ({ accountType: 'atlassian', accountId: p.account }))) };
      }
    };
    const result = await practiceSpaces(tools, ANNA, {});
    expect(result.spaces[0]?.projectId).toBe('7');
    expect(result.spaces.map(one => one.projectId)).toContain('3');
    expect(posts(tools)).toEqual([]);
  });

  it.each(['busy', 'throws'])('leaves no claim when the lock is %s', async failure => {
    const tools = world();
    const { lockBatch } = tools.store;
    tools.store.lockBatch = async () => {
      if (failure === 'throws') throw new Error('Lock failed');
      return undefined;
    };
    const press = () => makePractice(tools, ANNA, { projectId: SHOP.id });
    if (failure === 'throws') await expect(press()).rejects.toThrow('Lock failed');
    else expect((await press()).made).toBe(0);
    expect(posts(tools)).toHaveLength(0);
    expect(tools.kv.keys().filter(key => key.includes('-part-'))).toEqual([]);
    tools.store.lockBatch = lockBatch;
    expect((await press()).made).toBeGreaterThan(0);
  });

  it.each([1, -1])('can clean up after a lost reply when the board moves by %i', async change => {
    const board = { id: 22, name: 'Work', items: 3 };
    const tools = world({ ...SHOP, boards: [board] });
    const { ask } = tools;
    let lose = true;
    tools.ask = async request => {
      if (request.method === 'POST' && lose) {
        lose = false;
        throw new Error('No answer');
      }
      return ask(request);
    };
    const press = () => makePractice(tools, ANNA, { projectId: SHOP.id });
    await expect(press()).rejects.toThrow('No answer');
    board.items += change;
    tools.later(WAIT_MS + 1);
    const confirmed = tools.spaces.made.size;
    const step = await press();
    expect(step.stop).toMatch(/remove/i);
    expect(step.made).toBe(confirmed);
    const done = await removePractice(tools, ANNA, step);
    expect(done).toMatchObject({ removed: confirmed, again: false });
    expect(done.left).toContainEqual({ key: expect.stringMatching(/^before-it-breaks-/), why: expect.stringMatching(/could not confirm/i) });
    expect(tools.spaces.made.size).toBe(0);
    expect(last(await setUp(tools))).toMatchObject({ made: 60, ready: true });
  });

  it('can remove the known parts directly after the search stops answering', async () => {
    const tools = world();
    loseReply(tools);
    await expect(makePractice(tools, ANNA, { projectId: SHOP.id })).rejects.toThrow('dead');
    const { mine } = await practiceSpaces(tools, ANNA, { mineOnly: true });
    tools.spaces.before = ({ path }) => path.includes('/search/jql') ? { status: 503, headers: {}, body: '{}' } : undefined;
    tools.later(WAIT_MS + 1);
    const done = await removePractice(tools, ANNA, mine!);
    expect(done).toMatchObject({ removed: 20, again: false, left: [{ key: expect.stringMatching(/^before-it-breaks-/) }] });
    expect(tools.spaces.made.size).toBe(10);
    expect((await practiceSpaces(tools, ANNA, { mineOnly: true })).mine).toBeUndefined();
  });

  it('keeps every accepted id when all three replies also name a refusal', async () => {
    const tools = world();
    const { ask } = tools;
    tools.ask = async request => {
      if (request.method !== 'POST') return ask(request);
      const { issueUpdates } = JSON.parse(request.body!);
      const made = await ask({ ...request, body: JSON.stringify({ issueUpdates: issueUpdates.slice(0, 9) }) });
      return { ...made, body: JSON.stringify({ ...JSON.parse(made.body), errors: [{ failedElementNumber: 9 }] }) };
    };
    const step = await makePractice(tools, ANNA, { projectId: SHOP.id });
    expect(step).toMatchObject({ made: 27, stop: expect.stringMatching(/Remove/) });
    expect((await practiceSpaces(tools, ANNA, { mineOnly: true })).mine?.made).toBe(27);
    expect(await removePractice(tools, ANNA, step)).toMatchObject({ removed: 27, again: false });
    expect(tools.spaces.made.size).toBe(0);
  });

  it('keeps both accepted parts when Jira refuses the first one', async () => {
    const tools = world();
    let once = true;
    tools.spaces.before = ({ method }) => {
      if (method === 'POST' && once) {
        once = false;
        return { status: 400, headers: {}, body: '{}' };
      }
    };
    const made = await makePractice(tools, ANNA, { projectId: SHOP.id });
    expect(made).toMatchObject({ made: 20, stop: expect.stringMatching(/Remove/) });
    expect(await removePractice(tools, ANNA, made)).toMatchObject({ removed: 20, again: false });
    expect(tools.spaces.made.size).toBe(0);
  });

  it('ends a step within twenty seconds even if storage stalls before a write', async () => {
    const tools = world();
    const { lockBatch } = tools.store;
    vi.useFakeTimers();
    try {
      tools.store.lockBatch = async (...args) => {
        await new Promise(resolve => setTimeout(resolve, 30_000));
        return lockBatch(...args);
      };
      const outcome = makePractice(tools, ANNA, { projectId: SHOP.id }).then(() => 'made', () => 'stopped');
      const limit = new Promise<string>(resolve => setTimeout(() => resolve('late'), 20_000));
      const first = Promise.race([outcome, limit]);
      await vi.advanceTimersByTimeAsync(30_001);
      expect(await first).toBe('stopped');
      expect(posts(tools)).toHaveLength(0);
      tools.store.lockBatch = lockBatch;
      expect(last(await setUp(tools))).toMatchObject({ ready: true, made: 60 });
    } finally {
      vi.useRealTimers();
    }
  });

  it('ends with a way out when one part needs almost a whole step', async () => {
    const tools = world();
    tools.spaces.before = ({ method }) => { if (method === 'POST') tools.later(17_000 / 3); };
    const { lockBatch } = tools.store;
    tools.store.lockBatch = async (...args) => {
      tools.later(600);
      return lockBatch(...args);
    };
    const steps = await setUp(tools);
    expect(steps.length).toBeLessThan(5);
    expect(last(steps)).toMatchObject({ ready: false, made: expect.any(Number), stop: expect.stringContaining('emove') });
  });

  it('starts no part when the slowest one would use up the remaining time', async () => {
    const tools = world();
    let once = true;
    tools.spaces.before = ({ method }) => {
      if (method === 'POST' && once) {
        once = false;
        tools.later(12_000);
      }
    };
    const first = await makePractice(tools, ANNA, { projectId: SHOP.id });
    const { lockBatch } = tools.store;
    tools.store.lockBatch = async (...args) => {
      tools.later(6000);
      return lockBatch(...args);
    };
    const second = await makePractice(tools, ANNA, { projectId: SHOP.id, batchId: first.batchId });
    expect(first.made).toBeGreaterThan(0);
    expect(second.made).toBe(first.made);
    expect(tools.spaces.made.size).toBe(first.made);
    tools.store.lockBatch = lockBatch;
    expect(last(await setUp(tools))).toMatchObject({ made: 60, ready: true });
  });

  it('are 60 different titles that read like real work', () => {
    expect(TITLES).toHaveLength(60);
    expect(new Set(TITLES).size).toBe(60);
    for (const title of TITLES) {
      expect(title).not.toMatch(/test|sample|lorem|example|dummy|practice/i);
      expect(title.length).toBeGreaterThan(15);
    }
  });

  it('keeps the claim across two presses while the label search is late', async () => {
    const tools = world();
    loseReply(tools);
    tools.spaces.late.search = 5 * WAIT_MS;
    const press = () => makePractice(tools, ANNA, { projectId: SHOP.id });
    await expect(press()).rejects.toThrow('dead');
    tools.later(DIED_MS);
    const both = await Promise.all([press(), press()]);
    await press();
    expect(tools.spaces.made.size).toBe(30);
    expect(both.some(step => step.stop === 'Jira is still counting. Try again in a minute.')).toBe(true);
    tools.later(5 * WAIT_MS);
    expect(last(await setUp(tools))).toMatchObject({ made: 60, ready: true });
    expect(tools.spaces.made.size).toBe(60);
  });

  it('keeps a batch removable until its late items are visible', async () => {
    const tools = world();
    loseReply(tools);
    tools.spaces.late.search = 5 * WAIT_MS;
    await expect(makePractice(tools, ANNA, { projectId: SHOP.id })).rejects.toThrow('dead');
    const { mine } = await practiceSpaces(tools, ANNA, { mineOnly: true });
    const remove = () => removePractice(tools, ANNA, { batchId: mine!.batchId });
    tools.later(DIED_MS);
    expect(await remove()).toMatchObject({ again: true, stop: 'Jira is still counting. Try again in a minute.' });
    tools.later(121_000 - DIED_MS);
    expect(await remove()).toMatchObject({ removed: 0, again: true });
    tools.later(5 * WAIT_MS);
    expect(await remove()).toMatchObject({ removed: 30, again: false });
    expect(tools.spaces.made.size).toBe(0);
  });

  it('does not forget another window after a refused first part', async () => {
    const tools = world();
    tools.spaces.before = ({ method }) => method === 'POST' ? { status: 400, headers: {}, body: '{}' } : undefined;
    const press = () => makePractice(tools, ANNA, { projectId: SHOP.id });
    const { dropOwn } = tools.store;
    tools.store.dropOwn = async (owner, name) => {
      await dropOwn(owner, name);
      if (name.endsWith('-part-0')) {
        tools.store.dropOwn = dropOwn;
        tools.spaces.before = undefined;
        await press();
      }
    };
    await press();
    const { mine } = await practiceSpaces(tools, ANNA, { mineOnly: true });
    if (mine) await removePractice(tools, ANNA, { batchId: mine.batchId });
    expect(tools.spaces.made.size).toBe(0);
    expect(last(await setUp(tools))).toMatchObject({ made: 60, ready: true });
  });

  it('go in with six calls, each with the label, the kind by its id and nobody on it, and the ids are kept after each', async () => {
    const tools = world();
    const steps = await setUp(tools);
    expect(steps.map(({ made, ready }) => [made, ready])).toEqual([[30, false], [60, false], [60, true]]);
    expect(last(steps)).toMatchObject({ before: 0, seen: { old: 60, new: 60, count: 60, walk: 60 } });
    expect(posts(tools).map(({ method, path }) => `${method} ${path}`)).toEqual(Array(6).fill('POST /rest/api/3/issue/bulk'));
    const made = [...tools.spaces.made.values()];
    expect(made.map(({ fields }) => fields.summary)).toEqual(TITLES);
    const own = (made[0]?.fields.labels as string[])[1];
    expect(own).toMatch(/^before-it-breaks-[0-9a-f]{8}$/);
    for (const { fields, space } of made) expect([fields.labels, fields.issuetype, fields.assignee, space]).toEqual([[LABEL, own], { id: '10007' }, null, SHOP.id]);
  });

  it.each([true, false])('counts the batch on the first board that shows it (offered board filtered: %s)', async filtered => {
    const tools = world({ ...SHOP, boards: [
      { id: 4, name: 'Team', items: 0, ...(filtered && { requiresLabel: 'team' }) },
      { id: 2, name: 'All', items: 7 },
    ] });
    const total = filtered ? 67 : 60;
    const step = last(await setUp(tools));
    expect(step).toMatchObject({ made: 60, ready: true, before: total - 60, seen: { old: total, count: total, new: total, walk: total } });
    const label = (Array.from(tools.spaces.made.values())[0]!.fields.labels as string[])[1];
    const probes = tools.spaces.log.filter(({ path }) => path.includes('/backlog?') && path.includes('jql='));
    expect(probes.map(({ path }) => path.split('?')[0])).toContain(`/rest/agile/1.0/board/${filtered ? 2 : 4}/backlog`);
    for (const { path } of probes) {
      const query = new URLSearchParams(path.split('?')[1]);
      expect(query.get('jql')).toBe(`labels = "${label}"`);
      expect(query.get('maxResults')).toBe('1');
      expect(query.get('fields')).toBe('id');
    }
    expect(posts(tools)).toHaveLength(6);
  });

  it.each([
    [401, 'visible'], [404, 'visible'], [410, 'visible'], [410, 'filtered'], [410, 'failed'],
  ] as const)('probes by label after a %i when the second board is %s', async (status, result) => {
    const tools = world({ ...SHOP, boards: [
      { id: 1, name: 'Team', items: 0, requiresLabel: 'team' },
      { id: 2, name: 'Second', items: 7, ...(result === 'filtered' && { requiresLabel: 'another' }) },
    ] });
    tools.spaces.before = ({ path }) => {
      if (path.includes('/rest/agile/') && path.includes('/backlog?')) return { status, headers: {}, body: '{}' };
      if (result === 'failed' && path.includes('/board/2/backlog/approximate-count?')) return { status: 503, headers: {}, body: '{}' };
    };
    const step = last(await setUp(tools));
    const probes = tools.spaces.log.filter(({ path }) => path.includes('/board/2/backlog/approximate-count?'));
    expect(probes.length).toBeGreaterThan(0);
    const label = (Array.from(tools.spaces.made.values())[0]!.fields.labels as string[])[1];
    expect(new URLSearchParams(probes[0]!.path.split('?')[1]).get('jql')).toBe(`labels = "${label}"`);
    if (result === 'visible') {
      expect(step).toMatchObject({ ready: true, before: 7, seen: { old: null, count: 67, new: 67, walk: 67 } });
    } else {
      expect(step.stop).toBe(result === 'filtered' ? "None of this space's boards shows new items. Its boards filter by team or label." : LATE);
    }
  });

  it('skips a fallback above 200 items and accepts one at the limit', async () => {
    const tools = world({ ...SHOP, boards: [
      { id: 1, name: 'Team', items: 0, requiresLabel: 'team' },
      { id: 2, name: 'Large', items: 201 },
      { id: 3, name: 'Fits', items: 140 },
    ] });
    const step = last(await setUp(tools));
    expect(step).toMatchObject({ ready: true, before: 140, seen: { walk: 200 } });
    expect(tools.spaces.log.some(({ path }) => path === '/rest/software/1.0/board/2/backlog/approximate-count')).toBe(true);
    expect(tools.spaces.log.some(({ path }) => path.startsWith('/rest/software/1.0/board/2/backlog?'))).toBe(false);
  });

  it('keeps the reason neutral when only an oversized board shows the batch', async () => {
    const tools = world({ ...SHOP, boards: [
      { id: 1, name: 'Team', items: 0, requiresLabel: 'team' },
      { id: 2, name: 'Large', items: 201 },
    ] });
    expect(last(await setUp(tools))).toMatchObject({ ready: false, stop: LATE });
  });

  it('reuses the matched board while the new count catches up', async () => {
    const tools = world({ ...SHOP, boards: [
      { id: 1, name: 'Team', items: 0, requiresLabel: 'team' },
      { id: 2, name: 'All', items: 7 },
    ] });
    tools.spaces.late.new = 10_000;
    const first = last(await setUp(tools, SHOP.id, ANNA, 3));
    expect(first).toMatchObject({ ready: false, before: 7, seen: { old: 67, new: 7 } });
    const at = tools.spaces.log.length;
    const steps = await setUp(tools);
    expect(steps.length).toBeGreaterThan(1);
    expect(last(steps)).toMatchObject({ ready: true, before: 7, seen: { walk: 67 } });
    const later = tools.spaces.log.slice(at);
    expect(later.some(({ path }) => path.includes('/board/2/backlog'))).toBe(true);
    expect(later.filter(({ path }) => path.includes('/board?') || path.includes('jql=') || path.includes('/board/1/'))).toEqual([]);
  });

  it('probes at most 30 boards per step including the offer and continues past board 30', async () => {
    const boards = Array.from({ length: 30 }, (_, i) => ({ id: i + 1, name: 'Team', items: 0, requiresLabel: 'team' }));
    const tools = world({ ...SHOP, boards: [...boards, { id: 31, name: 'All', items: 4 }] });
    const first = last(await setUp(tools, SHOP.id, ANNA, 3));
    const probes = () => tools.spaces.log.filter(({ path }) => path.includes('/backlog?jql='));
    expect(probes()).toHaveLength(30);
    expect(first.ready).toBe(false);
    tools.later(101_000);
    const next = await makePractice(tools, ANNA, { projectId: SHOP.id, batchId: first.batchId });
    expect(next).toMatchObject({ ready: true, before: 4, seen: { walk: 64 } });
    expect(probes().slice(30).length).toBeLessThanOrEqual(30);
  });

  it('explains when all boards filter the batch and still removes the items', async () => {
    const tools = world({ ...SHOP, boards: [
      { id: 4, name: 'First team', items: 0, requiresLabel: 'first' },
      { id: 3, name: 'Second team', items: 60, requiresLabel: 'second' },
    ] }, TEAM);
    const start = tools.clock();
    const step = last(await setUp(tools));
    expect(step).toMatchObject({ made: 60, ready: false, stop: "None of this space's boards shows new items. Its boards filter by team or label." });
    expect(tools.clock() - start).toBeGreaterThanOrEqual(COUNT_MS);
    expect(tools.clock() - start).toBeLessThan(COUNT_MS + 20_000);
    expect(posts(tools)).toHaveLength(6);
    expect(await removePractice(tools, ANNA, step)).toMatchObject({ removed: 60, again: false });
    expect(tools.spaces.made.size).toBe(0);
  });

  it.each([false, true])('waits when search sees the batch 140 seconds before the board counts (old call gone: %s)', async gone => {
    const tools = world();
    if (gone) tools.spaces.before = ({ path }) => path.startsWith('/rest/agile/1.0/board/1/backlog?')
      ? { status: 410, headers: {}, body: '{}' } : undefined;
    Object.assign(tools.spaces.late, { old: 140_000, count: 140_000 });
    const step = last(await setUp(tools));
    expect(step).toMatchObject({ made: 60, ready: true, seen: { old: gone ? null : 60, count: 60, walk: 60 } });
    expect(posts(tools)).toHaveLength(6);
  });

  it('waits for the index when all the counts lag together for 140 seconds', async () => {
    const tools = world();
    Object.assign(tools.spaces.late, { old: 140_000, new: 140_000, count: 140_000, search: 140_000 });
    const step = last(await setUp(tools));
    expect(step).toMatchObject({ made: 60, ready: true });
    expect(posts(tools)).toHaveLength(6);
  });

  it.each(['offered', 'other', 'list', 'partial list', 'invalid total', 'count', 'search', 'late search'] as const)(
    'retries an unfinished filter check on the next press after a miss on the %s', async failure => {
      const tools = world({ ...SHOP, boards: [
        { id: 1, name: 'First', items: 0, requiresLabel: 'first' },
        { id: 2, name: 'Second', items: 0, requiresLabel: 'second' },
      ] });
      const failed = { status: 403, headers: {}, body: '{}' };
      tools.spaces.before = ({ path }) => {
        if (!tools.spaces.made.size) return;
        if (path.includes('/board?')) {
          if (failure === 'list') return failed;
          if (failure === 'partial list') return path.includes('startAt=0')
            ? { ...failed, status: 200, body: '{"values":[{"id":1}],"isLast":false}' } : failed;
        }
        if (path.endsWith('/approximate-count') && failure === 'count') return failed;
        if (path.includes('/search/jql') && failure === 'search') return failed;
        if (path.includes('/search/jql') && failure === 'late search') return { ...failed, status: 200, body: '{"issues":[],"isLast":true}' };
        if (!path.includes('jql=')) return;
        if (failure === 'invalid total') return { ...failed, status: 200 };
        if (path.includes('/board/1/') && failure === 'offered') return failed;
        if (path.includes('/board/2/') && failure === 'other') return failed;
      };
      const first = last(await setUp(tools));
      expect(first).toMatchObject({ made: 60, ready: false, stop: LATE });
      tools.spaces.before = undefined;
      const retry = await makePractice(tools, ANNA, { projectId: SHOP.id, batchId: first.batchId });
      expect(retry.stop).toBe("None of this space's boards shows new items. Its boards filter by team or label.");
      expect(posts(tools)).toHaveLength(6);
    },
  );

  it('make a board that a whole check can use', async () => {
    const tools = world();
    await setUp(tools);
    const done = await prove(tools, { files: sample, args: ['1'] });
    expect([done.verdict.result, done.steps.old?.shown, done.steps.swap?.shown, done.steps.swap?.run.items, done.steps.new?.shown, done.counted]).toEqual(['SAME', 60, null, 50, 60, 60]);
  });

  it('on a board that had items before, the number to wait for is both together', async () => {
    const tools = world();
    expect(last(await setUp(tools, TEAM.id))).toMatchObject({ ready: true, made: 60, before: 7, seen: { old: 67, new: 67, count: 67, walk: 67 } });
  });
});

describe('before the press', () => {
  const full = (id: string, more: Partial<PretendSpace>): PretendSpace => ({ id, name: `Space ${id}`, boards: [{ id: Number(id), name: 'A board', items: 0 }], ...more });
  const rows: [string, Partial<PretendSpace>, RegExp][] = [
    ['a service desk', { type: 'service_desk' }, /is a service desk, and its customers could get mail/],
    ['an archived space', { archived: true }, /is archived/],
    ['no right to add', { rights: ['DELETE_ISSUES'] }, /may not add work items to Space 20001/],
    ['no right to delete, because then nobody could clean up', { rights: ['CREATE_ISSUES'] }, /may not delete work items in Space 20001/],
    ['no board', { boards: [] }, /no board with a backlog/],
    ['a board without a backlog', { boards: [{ id: 5, name: 'Kanban', items: 'none' }] }, /no board with a backlog/],
    ['a backlog that is long enough', { boards: [{ id: 6, name: 'Big', items: 4641 }] }, /long enough already/],
    ['a field that only a person can fill in', { types: [{ id: '1', name: 'Task', level: 0, needs: ['customfield_10042'] }] }, /needs fields that only you can fill in/],
    ['no kind that takes a label', { types: [{ id: '1', name: 'Task', level: 0, lacks: ['labels'] }] }, /needs fields that only you can fill in/],
  ];

  it.each(rows)('says no to %s, before and after the press, and adds nothing', async (_, change, why) => {
    const tools = world(full('20001', change), SHOP);
    const { spaces, why: first } = await practiceSpaces(tools, ANNA, { projectId: '20001' });
    expect([spaces, first]).toEqual([[], expect.stringMatching(why)]);
    expect(await makePractice(tools, ANNA, { projectId: '20001' })).toMatchObject({ batchId: '', made: 0, ready: false, stop: expect.stringMatching(why) });
    expect([posts(tools), tools.spaces.made.size, tools.kv.keys().filter((key) => key.startsWith('own:'))]).toEqual([[], 0, []]);
    // The space beside it is fine.
    expect(last(await setUp(tools))).toMatchObject({ ready: true, made: 60 });
  });

  it('names the empty Scrum space that lacks delete permission after two boards without backlogs', async () => {
    const teams = [1, 2].map(id => full(String(id), { boards: [{ id, name: 'Team board', items: 'none' }] }));
    const scrum = full('3', { name: 'Shop', rights: ['CREATE_ISSUES'] });
    const tools = world(...teams, scrum);
    expect(await practiceSpaces(tools, ANNA, {})).toEqual({ spaces: [], why: 'You may not delete work items in Shop.' });
    expect(posts(tools)).toEqual([]);
    expect(JSON.stringify(tools.lines)).not.toContain('Shop');
    expect(await practiceSpaces(world(...teams), ANNA, {})).toEqual({ spaces: [], why: 'This space has no board with a backlog. Pick another one.' });
  });

  it('ranks only permissions on usable backlogs, then missing fields, then other reasons, then no backlog', async () => {
    const none = full('1', { boards: [{ id: 1, name: 'Team board', items: 'none' }], rights: ['CREATE_ISSUES'] });
    const archived = full('2', { archived: true });
    const fields = full('3', { types: [{ id: '1', name: 'Task', needs: ['duedate'] }] });
    const add = full('4', { rights: [] });
    const remove = full('5', { rights: ['CREATE_ISSUES'] });
    const why = async (...spaces: PretendSpace[]) => (await practiceSpaces(world(...spaces), ANNA, {})).why;
    expect(await why(none, archived)).toContain('archived');
    expect(await why(none, archived, fields)).toContain('needs fields');
    expect(await why(none, archived, fields, add)).toContain('add work items to Space 4');
    expect(await why(none, archived, fields, add, remove)).toContain('delete work items in Space 5');
    expect(await why(remove, add, fields, archived, none)).toContain('delete work items in Space 5');
  });

  it('offers the spaces that can take them, the emptiest first, and only reads', async () => {
    const tools = world(TEAM, full('20001', { type: 'service_desk' }), full('20002', { boards: [{ id: 5, name: 'Kanban', items: 'none' }] }), SHOP);
    expect(await practiceSpaces(tools, ANNA, {})).toEqual({
      spaces: [{ projectId: '10001', name: 'Shop', board: 'Shop board', items: 0 }, { projectId: '10002', name: 'Team', board: 'Team board', items: 7 }],
    });
    expect(posts(tools)).toEqual([]);
    // The service desk was not even looked at.
    expect(tools.spaces.log.some(({ path }) => path.includes('20001'))).toBe(false);
    expect(await practiceSpaces(world({ id: '1', name: 'Empty' }), ANNA, {})).toEqual({ spaces: [], why: 'You have no board yet. Make a space with a backlog first.' });
  });

  it('picks the kind by its level, in any language, and never an epic or a subtask', async () => {
    const types = [{ id: '7', name: 'Task', level: 1 }, { id: '8', name: 'Task', level: -1, subtask: true }, { id: '9', name: '작업', level: 0, needs: ['duedate'] }, { id: '10', name: '스토리', level: 0 }];
    const tools = world({ ...SHOP, types });
    await setUp(tools);
    expect(new Set([...tools.spaces.made.values()].map(({ fields }) => (fields.issuetype as { id: string }).id))).toEqual(new Set(['10']));
  });
});

describe('the wait', () => {
  const none = { old: 0, new: 0, count: 0, search: 0 };

  it.each(['old', 'new', 'count'] as const)('goes on until %s shows them too, with the numbers on the way', async (way) => {
    const tools = world();
    Object.assign(tools.spaces.late, none, { [way]: 20_000 });
    const started = tools.clock();
    const steps = await setUp(tools);
    expect(last(steps)).toMatchObject({ ready: true, seen: { old: 60, new: 60, count: 60, walk: 60 } });
    expect(tools.clock() - started).toBeGreaterThan(19_000);
    const waited = steps.filter(({ made, ready }) => made === 60 && !ready).slice(1);
    expect(waited.length).toBeGreaterThan(3);
    expect(new Set(waited.map(({ seen }) => seen?.[way]))).toEqual(new Set([0]));
  });

  it.each(['one item indexed late', 'one id repeated on page two'] as const)(
    'waits for the one-by-one count with %s and never creates another item', async problem => {
      const tools = world();
      const batch = last(await setUp(tools, SHOP.id, ANNA, 2));
      expect(batch).toMatchObject({ made: 60, ready: false });
      const writes = posts(tools);
      const rows = [...tools.spaces.made.keys()].map(id => ({ id }));
      const tokens: (string | null)[] = [];
      tools.spaces.before = ({ path }) => {
        const query = new URLSearchParams(path.split('?')[1]);
        if (!path.includes('/backlog?') || query.get('maxResults') !== '5000') return;
        const token = query.get('nextPageToken');
        tokens.push(token);
        // All the other counts say 60. Only 59 different ids are visible to our walk.
        const page = problem === 'one item indexed late' ? { issues: rows.slice(0, -1), isLast: true }
          : token === null ? { issues: rows.slice(0, 30), isLast: false, nextPageToken: 'second' }
          : { issues: rows.slice(29, -1), isLast: true };
        return { status: 200, headers: {}, body: JSON.stringify(page) };
      };
      const press = () => makePractice(tools, ANNA, { projectId: SHOP.id, batchId: batch.batchId });
      expect(await press()).toMatchObject({ ready: false, seen: { old: 60, count: 60, new: 60, walk: 59 } });
      expect(tokens).toEqual(problem === 'one item indexed late' ? [null] : [null, 'second']);
      tools.spaces.before = undefined;
      expect(await press()).toMatchObject({ ready: true, made: 60, seen: { walk: 60 } });
      expect(posts(tools)).toEqual(writes);
      expect(tools.spaces.made.size).toBe(60);
    },
  );

  it('does not take four equal old numbers for the new one', async () => {
    const tools = world();
    Object.assign(tools.spaces.late, { old: 10_000, new: 10_000, count: 10_000 });
    const steps = await setUp(tools, TEAM.id);
    const early = steps.filter(({ seen }) => seen?.old === 7);
    expect(early.length).toBeGreaterThan(2);
    for (const { seen, ready } of early) expect([seen?.count, ready]).toEqual([7, false]);
    expect(last(steps)).toMatchObject({ ready: true, seen: { old: 67 } });
  });

  it('does not count somebody else\'s items as ours', async () => {
    // Sixty other items arrive on the board, and ours do not. Every number is right, and it is still not ready.
    const tools = world({ ...SHOP, boards: [{ id: 1, name: 'Shop board', items: 0 }] });
    await setUp(tools, SHOP.id, ANNA, 2);
    for (const one of tools.spaces.made.values()) one.id = `other-${one.id}`;
    const steps = await setUp(tools);
    expect(last(steps).ready).toBe(false);
    expect(last(steps)).toMatchObject({ stop: LATE, seen: { old: 60, new: 60, count: 60, walk: 60 } });
  });

  it.each([
    ['old', { old: 7, count: 67 }],
    ['count', { old: 67, count: 7 }],
    ['new', { old: 67, new: 7, count: 67, walk: 7 }],
  ] as const)('stops after three minutes when %s is late, shows its number, and a new press waits again', async (way, seen) => {
    const tools = world();
    tools.spaces.late[way] = COUNT_MS + 60_000;
    const started = tools.clock();
    const steps = await setUp(tools, TEAM.id);
    expect(last(steps)).toMatchObject({ stop: LATE, seen, ready: false, made: 60 });
    expect(tools.clock() - started).toBeGreaterThanOrEqual(COUNT_MS);
    expect(tools.clock() - started).toBeLessThan(COUNT_MS + 20_000);
    expect(last(await setUp(tools, TEAM.id))).toMatchObject({ ready: true, seen: { old: 67, new: 67, count: 67, walk: 67 } });
    expect(tools.spaces.made.size).toBe(60);
  });

  it.each([410, 404, 401])('does without the old call when it is gone (%i), and does not when it only breaks', async (status) => {
    const tools = world();
    const answer = (code: number): Spaces['before'] => ({ path }) => (path.startsWith('/rest/agile/1.0/board/1/') ? { status: code, headers: {}, body: '{}' } : undefined);
    tools.spaces.before = answer(503);
    expect(last(await setUp(tools))).toMatchObject({ stop: LATE, seen: { old: null, count: 60 } });
    tools.spaces.before = answer(status);
    expect(last(await setUp(tools))).toMatchObject({ ready: true, seen: { old: null, new: 60, count: 60, walk: 60 } });
  });
});

it('a space that takes no item sets the person free, and one that took some has to be cleaned first', async () => {
  const tools = world();
  const refuse: Spaces['before'] = ({ method }) => (method === 'POST' ? { status: 400, headers: {}, body: '{"issues":[],"errors":[]}' } : undefined);
  tools.spaces.before = refuse;
  expect(last(await setUp(tools))).toMatchObject({ batchId: '', made: 0, stop: 'Jira did not take these practice items. Pick another space.' });
  expect(tools.kv.keys().filter((key) => key.startsWith('own:'))).toEqual([]);
  tools.spaces.before = undefined;
  const { batchId } = await makePractice(tools, ANNA, { projectId: TEAM.id });
  tools.spaces.before = refuse;
  expect(await makePractice(tools, ANNA, { projectId: TEAM.id, batchId })).toMatchObject({ batchId, made: 30, stop: 'Jira did not take these practice items. Remove the ones that are there.' });
  tools.spaces.before = undefined;
  expect(await removePractice(tools, ANNA, { batchId })).toMatchObject({ removed: 30, again: false });
});

/** Jira makes the items, and its answer never reaches us. `skip` lets that many answers through first. */
function loseReply(tools: World, skip = 0): void {
  const { ask } = tools;
  let n = 0;
  tools.ask = async (request) => {
    const answer = await ask(request);
    if (request.method === 'POST' && n++ === skip) throw new Error('The line went dead.');
    return answer;
  };
}

describe('a setup that stopped in the middle', () => {

  it('finds its own items again and adds only the rest', async () => {
    const tools = world();
    loseReply(tools);
    await expect(makePractice(tools, ANNA, { projectId: SHOP.id })).rejects.toThrow('The line went dead.');
    expect(tools.spaces.made.size).toBe(30);
    // The page was closed. Another one opens and sees what is there.
    const { mine } = await practiceSpaces(tools, ANNA, {});
    expect(mine).toMatchObject({ name: 'Shop', projectId: SHOP.id, made: 20, ready: false, closing: false });
    const soon = await makePractice(tools, ANNA, { projectId: SHOP.id });
    expect([soon.made, tools.spaces.made.size]).toEqual([20, 30]);
    tools.later(DIED_MS);
    expect(last(await setUp(tools))).toMatchObject({ batchId: mine?.batchId, ready: true, made: 60 });
    expect(tools.spaces.made.size).toBe(60);
  });

  it('waits after a lost reply when a late search hit is repeated on the second page', async () => {
    const tools = world();
    loseReply(tools);
    const press = () => makePractice(tools, ANNA, { projectId: SHOP.id });
    await expect(press()).rejects.toThrow('dead');
    tools.later(DIED_MS);
    const writes = posts(tools);
    const { ask } = tools;
    const pages: (string | null)[] = [];
    tools.ask = async request => {
      const answer = await ask(request);
      if (!request.path.startsWith('/rest/api/3/search/jql')) return answer;
      const { issues } = JSON.parse(answer.body) as { issues: { id: string }[] };
      const token = new URLSearchParams(request.path.split('?')[1]).get('nextPageToken');
      pages.push(token);
      // The first bulk reply was lost. Its first id is missing, then on both pages.
      const page = pages.length === 1 ? { issues: issues.slice(1), isLast: true }
        : token === null ? { issues: issues.slice(0, 1), isLast: false, nextPageToken: 'again' }
        : { issues, isLast: true };
      return { ...answer, body: JSON.stringify(page) };
    };
    expect(await press()).toMatchObject({ ready: false, pending: true, made: 29 });
    expect(await press()).toMatchObject({ ready: false, pending: true, made: 29 });
    expect(pages).toEqual([null, null, 'again']);
    expect(posts(tools)).toEqual(writes);
    tools.ask = ask;
    expect(last(await setUp(tools))).toMatchObject({ ready: true, made: 60 });
    expect(tools.spaces.made.size).toBe(60);
  });

  it('allows a fresh start after cleanup when none of them ever arrived', async () => {
    const tools = world();
    tools.spaces.before = ({ method }) => {
      if (method === 'POST') throw new Error('The line was dead.');
    };
    await expect(makePractice(tools, ANNA, { projectId: SHOP.id })).rejects.toThrow('The line was dead.');
    tools.spaces.before = undefined;
    tools.later(WAIT_MS + 1);
    const stopped = last(await setUp(tools));
    expect(stopped.stop).toMatch(/remove/i);
    expect(posts(tools)).toHaveLength(0);
    expect(await removePractice(tools, ANNA, stopped)).toMatchObject({ removed: 0, again: false });
    expect(last(await setUp(tools))).toMatchObject({ ready: true, made: 60 });
    expect(tools.spaces.made.size).toBe(60);
  });

  it('can be removed, with the items that nobody wrote down', async () => {
    const tools = world();
    loseReply(tools);
    await makePractice(tools, ANNA, { projectId: SHOP.id }).catch(() => {});
    const batchId = (await practiceSpaces(tools, ANNA, {})).mine?.batchId ?? '';
    // Another window may still be at it, so it waits for that first.
    expect(await removePractice(tools, ANNA, { batchId })).toMatchObject({ removed: 0, again: true, stop: expect.stringContaining('still being made') });
    expect(tools.spaces.made.size).toBe(30);
    // And from that press on, nothing is added any more.
    expect(await makePractice(tools, ANNA, { projectId: SHOP.id, batchId })).toMatchObject({ stop: expect.stringContaining('wait to be removed') });
    tools.later(DIED_MS);
    expect(await removePractice(tools, ANNA, { batchId })).toEqual({ batchId, removed: 30, left: [], again: false });
    expect([tools.spaces.made.size, tools.kv.keys().filter((key) => key.startsWith('own:'))]).toEqual([0, []]);
    // And a new setup starts clean.
    expect(last(await setUp(tools))).toMatchObject({ ready: true, made: 60 });
  });

  it('two windows that press at once add 60 and not 120', async () => {
    const tools = world();
    const [one, two] = await Promise.all([setUp(tools), setUp(tools)]);
    expect([last(one).ready, last(two).ready, last(one).batchId === last(two).batchId]).toEqual([true, true, true]);
    expect(tools.spaces.made.size).toBe(60);
  });

  it('two windows add 60 also when storage shows a new record late', async () => {
    const tools = world();
    const { openOwn } = tools.store;
    let late = 4;
    // Each window looks twice before it claims the first part. All four looks miss the claim of the other window.
    tools.store.openOwn = async (owner, name) => (name.endsWith('-part-0') && late-- > 0 ? undefined : openOwn(owner, name));
    await Promise.all([makePractice(tools, ANNA, { projectId: SHOP.id }), makePractice(tools, ANNA, { projectId: SHOP.id })]);
    expect(late).toBeLessThanOrEqual(0);
    expect(tools.spaces.made.size).toBe(30);
    expect(last(await setUp(tools))).toMatchObject({ ready: true, made: 60 });
    expect(tools.spaces.made.size).toBe(60);
  });

  it('gives the request for access back as it came, keeps nothing, and goes on after the yes', async () => {
    const tools = world();
    const error = authenticationError();
    tools.spaces.before = ({ method }) => {
      if (method === 'POST') throw error;
    };
    await expect(makePractice(tools, ANNA, { projectId: SHOP.id })).rejects.toBe(error);
    tools.spaces.before = undefined;
    const { made } = await makePractice(tools, ANNA, { projectId: SHOP.id });
    expect(made).toBe(30);
  });

  it.each([
    [429, 'Jira is busy', 30],
    // After this one nobody can say what Jira did, so the next press does not add them again at once.
    [503, 'gave no clear answer', 0],
  ])('says so when Jira answers %i, and the next press goes on', async (status, words, next) => {
    const tools = world();
    tools.spaces.before = ({ method }) => (method === 'POST' ? { status, headers: {}, body: '{"issues":[],"errors":[]}' } : undefined);
    const stopped = await makePractice(tools, ANNA, { projectId: SHOP.id });
    expect(stopped).toMatchObject({ batchId: expect.stringMatching(/^[0-9a-f-]{36}$/), made: 0, ready: false, stop: expect.stringContaining(words) });
    tools.spaces.before = undefined;
    expect((await makePractice(tools, ANNA, { projectId: SHOP.id })).made).toBe(next);
  });
});

describe('taking them away', () => {
  async function ready(...all: PretendSpace[]): Promise<{ tools: World; batchId: string; ids: string[] }> {
    const tools = world(...all);
    const { batchId } = last(await setUp(tools));
    return { tools, batchId, ids: [...tools.spaces.made.keys()] };
  }

  it('removes every item that nobody has changed, with one press', async () => {
    const { tools, batchId } = await ready();
    expect(await removePractice(tools, ANNA, { batchId })).toEqual({ batchId, removed: 60, left: [], again: false });
    expect(tools.spaces.made.size).toBe(0);
    expect((await practiceSpaces(tools, ANNA, {})).mine).toBeUndefined();
    expect((await removePractice(tools, ANNA, { batchId })).stop).toContain('could not find these practice items');
  });

  it('leaves each item that somebody has touched in any way, and names it', async () => {
    const { tools, batchId, ids } = await ready();
    const { touch, made } = tools.spaces;
    const changes: Parameters<Spaces['touch']>[1][] = [{ changelog: 1 }, { comment: 1 }, { worklog: 1 }, { attachment: [{}] }, { subtasks: [{}] }, { issuelinks: [{}] }, { labels: [LABEL] }];
    changes.forEach((change, n) => touch(ids[n * 7] as string, change));
    const touched = changes.map((_, n) => ids[n * 7] as string);
    const keys = touched.map((id) => made.get(id)?.key);
    const done = await removePractice(tools, ANNA, { batchId });
    expect(done).toMatchObject({ removed: 53, again: false });
    expect(done.left).toEqual(keys.map((key) => ({ key, why: 'Somebody changed it.' })));
    expect([...made.keys()]).toEqual(touched);
  });

  it('leaves what it can not see into', async () => {
    const { tools, batchId, ids } = await ready();
    const closed = `/rest/api/3/issue/${ids[0]}?`;
    tools.spaces.before = ({ method, path }) => (method === 'GET' && path.startsWith(closed) ? { status: 200, headers: {}, body: '{"fields":{"labels":[]}}' } : undefined);
    const done = await removePractice(tools, ANNA, { batchId });
    expect(done).toMatchObject({ removed: 59, left: [{ why: 'We could not see whether somebody changed it.' }] });
    expect([...tools.spaces.made.keys()]).toEqual([ids[0]]);
  });

  it.each(['worklog', 'attachment', 'subtasks', 'issuelinks'])('leaves an item whose %s has a shape that we do not know, and takes one without that field', async (name) => {
    const odd = async (value: unknown): Promise<Removed> => {
      const { tools, batchId, ids } = await ready();
      tools.spaces.before = ({ method, path }) => {
        if (method !== 'GET' || !path.startsWith(`/rest/api/3/issue/${ids[0]}?`)) return undefined;
        const fields = { ...tools.spaces.made.get(ids[0] as string)?.fields, comment: { total: 0 }, worklog: { total: 0 }, attachment: [], subtasks: [], issuelinks: [], [name]: value };
        return { status: 200, headers: {}, body: JSON.stringify({ fields, changelog: { total: 0 } }) };
      };
      const done = await removePractice(tools, ANNA, { batchId });
      expect(tools.spaces.made.size).toBe(60 - done.removed);
      return done;
    };
    expect(await odd({ nodes: 3 })).toMatchObject({ removed: 59, left: [{ why: 'We could not see whether somebody changed it.' }] });
    expect(await odd(undefined)).toMatchObject({ removed: 60, left: [] });
  });

  it('says so when it could not look for copies', async () => {
    const { tools, batchId } = await ready();
    tools.spaces.before = ({ path }) => (path.startsWith('/rest/api/3/search/jql') ? { status: 503, headers: {}, body: '' } : undefined);
    const done = await removePractice(tools, ANNA, { batchId });
    expect(done).toMatchObject({ removed: 60, again: false, left: [{ why: 'We could not look for copies of these items. Search Jira for this label.' }] });
    expect(done.left[0]?.key).toMatch(/^before-it-breaks-[0-9a-f]{8}$/);
  });

  it('names a copy that the search finds only on the second press', async () => {
    const { tools, batchId, ids } = await ready();
    const copy = tools.spaces.clone(ids[5] as string, { linked: false });
    const key = tools.spaces.made.get(copy)?.key;
    tools.spaces.before = ({ method, path }) => {
      if (path.startsWith('/rest/api/3/search/jql')) return { status: 503, headers: {}, body: '' };
      return method === 'DELETE' && path.endsWith(`/${ids[1]}`) ? { status: 503, headers: {}, body: '' } : undefined;
    };
    expect((await removePractice(tools, ANNA, { batchId })).again).toBe(true);
    tools.spaces.before = undefined;
    const second = await removePractice(tools, ANNA, { batchId });
    expect(second).toMatchObject({ removed: 1, again: false });
    expect(second.left.map((one) => one.key)).toContain(key);
    expect([...tools.spaces.made.keys()]).toEqual([copy]);
  });

  it('goes on with the next press after Jira said no or the time was over', async () => {
    const { tools, batchId, ids } = await ready();
    tools.spaces.before = ({ method, path }) => {
      if (method !== 'DELETE') return undefined;
      tools.later(300);
      return path.endsWith(`/${ids[1]}`) ? { status: 503, headers: {}, body: '' } : undefined;
    };
    const first: Removed = await removePractice(tools, ANNA, { batchId });
    expect(first.again).toBe(true);
    expect(first.removed).toBeGreaterThan(20);
    expect(first.removed + first.left.length).toBe(60);
    expect(new Set(first.left.map(({ why }) => why))).toEqual(new Set(['Jira did not delete it.', 'There was no time left for it. Press remove again.']));
    tools.spaces.before = undefined;
    const second = await removePractice(tools, ANNA, { batchId });
    expect(second).toEqual({ batchId, removed: 60 - first.removed, left: [], again: false });
    expect(tools.spaces.made.size).toBe(0);
  });

  it('tells a person who may not delete any more', async () => {
    const { tools, batchId } = await ready();
    tools.spaces.before = ({ method }) => (method === 'DELETE' ? { status: 403, headers: {}, body: '' } : undefined);
    const done = await removePractice(tools, ANNA, { batchId });
    expect([done.removed, done.left.length, done.left[0]?.why, done.again]).toEqual([0, 60, 'You may not delete it.', false]);
    expect(tools.spaces.made.size).toBe(60);
  });

  it('two people in one space never touch each other\'s items', async () => {
    const tools = world();
    const anna = last(await setUp(tools));
    const ben = last(await setUp(tools, SHOP.id, BEN));
    expect([ben.ready, ben.before, tools.spaces.made.size]).toEqual([true, 60, 120]);
    const refused = { removed: 0, left: [], stop: expect.stringContaining('somebody else made them') };
    const before = posts(tools).length;
    expect(await removePractice(tools, BEN, { batchId: anna.batchId })).toMatchObject(refused);
    expect(await removePractice(tools, ANNA, { batchId: ben.batchId })).toMatchObject(refused);
    expect(await makePractice(tools, BEN, { projectId: SHOP.id, batchId: anna.batchId })).toMatchObject({ batchId: '', made: 0, stop: expect.stringContaining('somebody else made them') });
    expect(posts(tools)).toHaveLength(before);
    // The same press by the right person does remove them, and the other 60 stay.
    const label = ([...tools.spaces.made.values()][60]?.fields.labels as string[])[1];
    expect(await removePractice(tools, ANNA, { batchId: anna.batchId })).toMatchObject({ removed: 60 });
    expect([...tools.spaces.made.values()].map(({ fields }) => (fields.labels as string[])[1])).toEqual(Array.from({ length: 60 }, () => label));
  });

  it('a page that opens later finds the setup again without one question to Jira', async () => {
    const { tools, batchId } = await ready();
    const asked = tools.spaces.log.length;
    expect(await practiceSpaces(tools, ANNA, { mineOnly: true })).toEqual({ spaces: [], mine: { batchId, projectId: SHOP.id, name: 'Shop', made: 60, ready: true, closing: false } });
    expect(await practiceSpaces(tools, BEN, { mineOnly: true })).toEqual({ spaces: [] });
    expect(tools.spaces.log).toHaveLength(asked);
  });

  it('a second space has to wait until the first one is clean', async () => {
    const { tools, batchId } = await ready();
    expect(await makePractice(tools, ANNA, { projectId: TEAM.id })).toMatchObject({ batchId, made: 60, ready: false, stop: 'You have practice items in Shop already. Remove those first.' });
    expect(tools.spaces.made.size).toBe(60);
  });
});

const NOT_OURS = 'We can not be sure that we made this one. Look at it, and delete it yourself if nobody needs it.';

describe('an answer that says less than it should', () => {
  const bulk = (tools: World, change: (answer: { status: number; headers: Record<string, string>; body: string }) => { status: number; headers: Record<string, string>; body: string }): void => {
    const { ask } = tools;
    tools.ask = async (request) => {
      const answer = await ask(request);
      return request.method === 'POST' ? change(answer) : answer;
    };
  };

  it('does not repeat accepted batches after three 504s while search and counts lag together', async () => {
    const tools = world();
    Object.assign(tools.spaces.late, { old: 140_000, new: 140_000, count: 140_000, search: 140_000 });
    let replies = 0;
    bulk(tools, answer => ++replies <= 3 ? { status: 504, headers: {}, body: '' } : answer);
    const press = () => makePractice(tools, ANNA, { projectId: SHOP.id });
    expect(await press()).toMatchObject({ made: 0, ready: false, pending: true });
    expect(tools.spaces.made.size).toBe(30);

    tools.later(121_000);
    const waiting = await press();
    await press();
    expect.soft(posts(tools)).toHaveLength(3);
    expect.soft(waiting).toMatchObject({ ready: false, pending: true, stop: expect.stringMatching(/try again|wait/i) });

    tools.later(20_000);
    const ready = last(await setUp(tools));
    expect(ready).toMatchObject({ made: 60, ready: true });
    expect.soft(posts(tools)).toHaveLength(6);
    expect.soft(tools.spaces.made.size).toBe(60);
    expect(new Set([...tools.spaces.made.values()].map(item => item.fields.summary)).size).toBe(60);
    expect(await removePractice(tools, ANNA, ready)).toMatchObject({ removed: 60, again: false });
    expect(tools.spaces.made.size).toBe(0);
  });

  it.each([
    ['201 with a text that nobody can read', 201, '<html>'],
    ['408, where Jira may still have done the work', 408, ''],
    ['200 with nothing in it', 200, '{}'],
  ])('%s is a lost answer, so the items are never made twice', async (_, status, body) => {
    const tools = world();
    let once = true;
    bulk(tools, (answer) => {
      if (!once) return answer;
      once = false;
      return { status, headers: {}, body };
    });
    expect(await makePractice(tools, ANNA, { projectId: SHOP.id })).toMatchObject({ made: 20, stop: expect.stringContaining('Wait half a minute') });
    expect((await makePractice(tools, ANNA, { projectId: SHOP.id })).made).toBe(20);
    expect(tools.spaces.made.size).toBe(30);
    tools.later(DIED_MS);
    expect(last(await setUp(tools))).toMatchObject({ ready: true, made: 60 });
    expect(tools.spaces.made.size).toBe(60);
  });

  it('fewer ids than items: the missing ones are found by the press that removes', async () => {
    const tools = world();
    bulk(tools, (answer) => {
      const { issues, errors } = JSON.parse(answer.body) as { issues: unknown[]; errors: unknown[] };
      return { ...answer, body: JSON.stringify({ issues: issues.slice(0, issues.length - 3), errors }) };
    });
    const { batchId, made } = await makePractice(tools, ANNA, { projectId: SHOP.id });
    expect([made, tools.spaces.made.size]).toEqual([21, 30]);
    expect(await removePractice(tools, ANNA, { batchId })).toEqual({ batchId, removed: 30, left: [], again: false });
    expect(tools.spaces.made.size).toBe(0);
    const steps = await setUp(tools);
    expect(steps[0]?.made).toBe(21);
    expect(last(steps)).toMatchObject({ ready: true, made: 60 });
    expect(tools.spaces.made.size).toBe(60);
    expect(await removePractice(tools, ANNA, last(steps))).toMatchObject({ removed: 60, left: [], again: false });
  });
});

it('can be made again when the note about an old setup is over, also by two windows at once', async () => {
  const tools = world();
  await makePractice(tools, ANNA, { projectId: SHOP.id });
  tools.later(90 * 24 * 3_600_000);
  const two = await Promise.all([makePractice(tools, ANNA, { projectId: SHOP.id }), makePractice(tools, ANNA, { projectId: SHOP.id })]);
  expect(two.map(({ stop }) => stop)).toEqual([undefined, undefined]);
  expect(new Set(two.map(({ batchId }) => batchId)).size).toBe(1);
  expect(last(await setUp(tools))).toMatchObject({ ready: true, made: 60 });
});

describe('a press on remove while another window still works', () => {
  it('lets that window add nothing after it', async () => {
    const tools = world();
    const { batchId } = await makePractice(tools, ANNA, { projectId: SHOP.id });
    const { lockBatch } = tools.store;
    // The window about to claim the next three parts loses the lock to removal.
    tools.store.lockBatch = async (...args) => {
      tools.store.lockBatch = lockBatch;
      expect(await removePractice(tools, ANNA, { batchId })).toMatchObject({ removed: 30, again: false });
      return lockBatch(...args);
    };
    await makePractice(tools, ANNA, { projectId: SHOP.id, batchId });
    expect(tools.spaces.made.size).toBe(0);
    // A new setup starts with nothing of the old one.
    expect(last(await setUp(tools))).toMatchObject({ ready: true, made: 60 });
    expect(tools.spaces.made.size).toBe(60);
  });

  it('is not taken back by a window that has just finished waiting', async () => {
    const tools = world();
    const steps = [await makePractice(tools, ANNA, { projectId: SHOP.id })];
    steps.push(await makePractice(tools, ANNA, { projectId: SHOP.id }));
    const { batchId } = last(steps);
    // Our own count has its answer, and before the window can write it down everything is removed.
    const { ask } = tools;
    let removed = 0;
    tools.ask = async (request) => {
      const answer = await ask(request);
      if (request.path.includes('maxResults=5000')) {
        tools.ask = ask;
        ({ removed } = await removePractice(tools, ANNA, { batchId }));
      }
      return answer;
    };
    expect(await makePractice(tools, ANNA, { projectId: SHOP.id, batchId })).toMatchObject({ ready: false, made: 0, stop: expect.any(String) });
    expect([removed, tools.spaces.made.size]).toEqual([60, 0]);
    expect((await practiceSpaces(tools, ANNA, { mineOnly: true })).mine).toBeUndefined();
  });
});

describe('an item that we did not make', () => {
  it.each([
    ['another person', { by: 'ben' }],
    ['the same person', { by: 'anna' }],
    ['the same person, with the same title and no link between them', { by: 'anna', linked: false }],
  ])('a copy of a practice item, made by %s, stays and is named', async (_, how) => {
    const tools = world();
    const { batchId } = last(await setUp(tools));
    const [first = ''] = tools.spaces.made.keys();
    const copy = tools.spaces.clone(first, how);
    // Nothing about the copy looks touched: the label is there and the history is empty.
    expect(tools.spaces.made.get(copy)).toMatchObject({ fields: { labels: tools.spaces.made.get(first)?.fields.labels }, touched: { changelog: 0, comment: 0 } });
    const done = await removePractice(tools, ANNA, { batchId });
    expect(done.left).toContainEqual({ key: tools.spaces.made.get(copy)?.key, why: NOT_OURS });
    expect(tools.spaces.made.has(copy)).toBe(true);
    expect(posts(tools).some(({ method, path }) => method === 'DELETE' && path.endsWith(`/${copy}`))).toBe(false);
    // The rest did go. With a link to its copy, the first one was touched, so it stays too.
    const linked = !('linked' in how);
    expect([done.removed, done.again, tools.spaces.made.size]).toEqual([linked ? 59 : 60, false, linked ? 2 : 1]);
  });

  describe('when the answer to the call that makes them was lost', () => {
    async function lost(): Promise<{ tools: World; batchId: string; ids: string[] }> {
      const tools = world();
      loseReply(tools);
      await makePractice(tools, ANNA, { projectId: SHOP.id }).catch(() => {});
      return { tools, batchId: (await practiceSpaces(tools, ANNA, {})).mine?.batchId ?? '', ids: [...tools.spaces.made.keys()] };
    }

    const rows: [string, (spaces: Spaces, ids: string[]) => string[], number][] = [
      ['a linked copy by the same person', (spaces, ids) => [spaces.clone(ids[3] as string), ids[3] as string], 29],
      ['a copy with the same title and no link, so either can be the copy', (spaces, ids) => [spaces.clone(ids[3] as string, { linked: false }), ids[3] as string], 29],
      ['a copy by another person', (spaces, ids) => [spaces.clone(ids[3] as string, { by: 'ben', linked: false })], 30],
      ['a copy with a title of its own', (spaces, ids) => [spaces.clone(ids[3] as string, { summary: 'Call the printer', linked: false })], 30],
    ];

    it.each(rows)('%s stays when the items are removed', async (_, change, removed) => {
      const { tools, batchId, ids } = await lost();
      const stay = change(tools.spaces, ids);
      tools.later(DIED_MS);
      const done = await removePractice(tools, ANNA, { batchId });
      expect(new Set(tools.spaces.made.keys())).toEqual(new Set(stay));
      expect(new Set(done.left.map(({ key }) => key))).toEqual(new Set(stay.map((id) => tools.spaces.made.get(id)?.key)));
      expect(done).toMatchObject({ removed, again: false });
    });

    it.each(rows)('%s is not taken in when the setup goes on', async (_, change) => {
      const { tools, batchId, ids } = await lost();
      const stay = change(tools.spaces, ids);
      tools.later(DIED_MS);
      await setUp(tools, SHOP.id, ANNA, 4);
      const done = await removePractice(tools, ANNA, { batchId });
      expect(new Set(tools.spaces.made.keys())).toEqual(new Set(stay));
      expect(done.left).toHaveLength(stay.length);
    });

    it('a copy that was made later stays, also when it looks the same in every other way', async () => {
      const { tools, batchId, ids } = await lost();
      const [first = ''] = ids;
      tools.later(10 * 60_000);
      const copy = tools.spaces.clone(first, { linked: false });
      tools.spaces.made.delete(first);
      const done = await removePractice(tools, ANNA, { batchId });
      expect(done).toMatchObject({ removed: 29, left: [{ key: tools.spaces.made.get(copy)?.key, why: NOT_OURS }] });
    });

    it('a linked copy stays also when the first one is gone', async () => {
      const { tools, batchId, ids } = await lost();
      const [first = ''] = ids;
      const copy = tools.spaces.clone(first);
      tools.spaces.made.delete(first);
      tools.later(DIED_MS);
      const done = await removePractice(tools, ANNA, { batchId });
      expect(done).toMatchObject({ removed: 29, left: [{ key: tools.spaces.made.get(copy)?.key, why: NOT_OURS }] });
      expect([...tools.spaces.made.keys()]).toEqual([copy]);
    });

    it('items that the search showed too late for the setup are still found by the press that removes', async () => {
      const { tools, batchId, ids } = await lost();
      tools.later(DIED_MS);
      const hidden = new Set(ids.slice(5, 10));
      tools.spaces.before = ({ path }) => {
        if (!path.startsWith('/rest/api/3/search/jql')) return undefined;
        const { made } = tools.spaces;
        const seen = [...made.values()].filter(({ id }) => !hidden.has(id));
        return { status: 200, headers: {}, body: JSON.stringify({ isLast: true, issues: seen.map((one) => ({ id: one.id, key: one.key, fields: { summary: one.fields.summary, creator: { accountId: one.by }, created: new Date(one.at).toISOString(), issuelinks: [], labels: one.fields.labels } })) }) };
      };
      expect((await makePractice(tools, ANNA, { projectId: SHOP.id, batchId })).made).toBe(25);
      tools.spaces.before = undefined;
      expect(await removePractice(tools, ANNA, { batchId })).toEqual({ batchId, removed: 30, left: [], again: false });
      expect(tools.spaces.made.size).toBe(0);
    });
  });

  it('is left alone when the search still shows one that is gone', async () => {
    const tools = world();
    const { batchId } = last(await setUp(tools));
    tools.spaces.before = ({ path }) => (path.startsWith('/rest/api/3/search/jql') ? { status: 200, headers: {}, body: '{"isLast":true,"issues":[{"id":"49999","key":"NEW-0","fields":{}}]}' } : undefined);
    expect(await removePractice(tools, ANNA, { batchId })).toEqual({ batchId, removed: 60, left: [], again: false });
  });
});

it('no line of the log holds a name, a title or a key', async () => {
  const tools = world();
  const { batchId } = last(await setUp(tools));
  await removePractice(tools, ANNA, { batchId });
  expect(tools.lines.length).toBeGreaterThan(3);
  expect(JSON.stringify(tools.lines)).not.toMatch(/NEW-|Shop|anna|delivery/);
});

it('says in the log why each kind of work item was passed over, with no names', async () => {
  const space: PretendSpace = { id: '20003', name: 'Space 20003', boards: [{ id: 31, name: 'A board', items: 0 }], types: [{ id: '1', name: 'Task', level: 0, needs: ['customfield_10042'] }, { id: '2', name: 'Story', level: 0, lacks: ['labels'] }] };
  const tools = world(space);
  const { why } = await practiceSpaces(tools, ANNA, { projectId: '20003' });
  expect(why).toMatch(/needs fields that only you can fill in/);
  const line = tools.lines.find((row) => (row as { step?: string }).step === 'practice-types') as { status: number; types: number; seen: string } | undefined;
  expect(line).toMatchObject({ status: 200, types: 2 });
  expect(line?.seen).toMatch(/^200:\d+:s:l:customfield_10042 200:\d+:s:-$/);
  expect(JSON.stringify(line)).not.toMatch(/Task|Story|Space/);
});

describe('a site that Atlassian is migrating', () => {
  const restricted = { status: 403, headers: {}, body: JSON.stringify({ errorMessages: ['Tenant is restricted: migration'] }) };
  const space: PretendSpace = { id: '20004', name: 'Space 20004', boards: [{ id: 31, name: 'A board', items: 0 }] };

  it('says the site is being migrated, not that the space needs fields', async () => {
    const tools = world(space);
    tools.spaces.before = ({ path }) => (path.includes('/createmeta/') ? restricted : undefined);
    const { why } = await practiceSpaces(tools, ANNA, { projectId: '20004' });
    expect(why).toMatch(/migrating this Jira site/);
    expect(why).not.toMatch(/needs fields/);
  });

  it('says so when the backlog count is closed to apps', async () => {
    const tools = world(space);
    tools.spaces.before = ({ path }) => (path.includes('/approximate-count') ? restricted : undefined);
    const { why } = await practiceSpaces(tools, ANNA, { projectId: '20004' });
    expect(why).toMatch(/migrating this Jira site/);
  });

  it('never blames fields for a kind that Jira did not describe', async () => {
    const tools = world(space);
    tools.spaces.before = ({ path }) => (/\/createmeta\/\d+\/issuetypes\/[^?]+\?/.test(path) ? { status: 500, headers: {}, body: '{}' } : undefined);
    const { why } = await practiceSpaces(tools, ANNA, { projectId: '20004' });
    expect(why).toMatch(/did not tell us what a new work item in this space needs/);
  });
});
