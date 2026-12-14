import { describe, expect, it } from 'vitest';
import { StopRun } from '@bib/sandbox';
import { catalogue } from '../../packages/catalogue/src/index.ts';
import { guardJira, pointsOf, retryAfterMs, type GuardInput } from '../src/jira/door.ts';
import { makeDescriber } from '../src/proof/describe.ts';
import { authenticationError, pretendJira } from './help/jira.ts';

const entry = catalogue.entries.find(({ id }) => id === 'GET /rest/agile/1.0/board/{boardId}/backlog')!;
const { about } = makeDescriber(entry, []);
const get = (path: string) => ({ method: 'GET', path, as: 'user' as const });
const NEW = '/rest/software/1.0/board/1/backlog';
const busy = (headers: Record<string, string> = {}) => ({ status: 429, headers, body: '{}' });

function guarded(more: Partial<GuardInput> = {}) {
  const jira = pretendJira();
  const waits: number[] = [];
  let now = 0;
  const guard = guardJira({
    ask: (request) => jira.ask(request),
    about,
    points: 10_000,
    endsAt: 10_000,
    clock: () => now,
    wait: async (ms) => {
      waits.push(ms);
      now += ms;
    },
    ...more,
  });
  return { jira, guard, waits };
}
const stopped = (promise: Promise<unknown>) => promise.then(() => 'answered', (error: unknown) => (error instanceof StopRun ? 'stopped' : `${(error as Error).name}: ${(error as Error).message}`));

describe('when Jira says slow down', () => {
  it('waits for as long as Jira says, once, and then goes on', async () => {
    const { jira, guard, waits } = guarded();
    jira.before = (_, n) => (n === 0 ? busy({ 'Retry-After': '2' }) : undefined);
    expect((await guard.door(get(NEW))).status).toBe(200);
    expect([waits, jira.log.length, guard.cut]).toEqual([[2000], 2, undefined]);
  });

  it.each([
    ['a second time', { 'retry-after': '2' }, 2],
    ['for longer than this read has', { 'retry-after': '60' }, 1],
    ['without a time', {}, 1],
  ])('ends the read when it says so %s', async (_name, headers, asked) => {
    const { jira, guard } = guarded();
    jira.before = () => busy(headers as Record<string, string>);
    expect(await stopped(guard.door(get(NEW)))).toBe('stopped');
    expect([jira.log.length, guard.cut, guard.failure]).toEqual([asked, 'rate', { role: 'new-call', path: NEW, status: 429, kind: 'status' }]);
  });

  it('reads seconds and dates', () => {
    expect(retryAfterMs({ 'retry-after': '3' }, 0)).toBe(3000);
    expect(retryAfterMs({ 'Retry-After': 'Thu, 01 Jan 1970 00:00:05 GMT' }, 1000)).toBe(4000);
    expect([retryAfterMs({}, 0), retryAfterMs({ 'retry-after': 'soon' }, 0), retryAfterMs({ 'retry-after': '' }, 0)]).toEqual([undefined, undefined, undefined]);
  });
});

describe('a read that turns in a circle', () => {
  it('ends when the next address gives the same items again', async () => {
    const { jira, guard } = guarded();
    // Jira's new call takes no notice of startAt, so every round reads the first page.
    expect(await stopped(guard.door(get(`${NEW}?startAt=0`)))).toBe('answered');
    expect(await stopped(guard.door(get(`${NEW}?startAt=50`)))).toBe('stopped');
    expect([jira.log.length, guard.cut]).toEqual([2, 'calls']);
  });

  it('ends when the same address is asked a fourth time', async () => {
    const { guard } = guarded();
    const said = [];
    for (let n = 0; n < 4; n++) said.push(await stopped(guard.door(get(NEW))));
    expect(said).toEqual(['answered', 'answered', 'answered', 'stopped']);
  });

  it('is not what normal code does: pages, another size of page, an empty page twice, another call', async () => {
    const { guard } = guarded();
    const paths = ['?startAt=0', '?startAt=50', '?startAt=9000', '?startAt=9050'].map((end) => `/rest/agile/1.0/board/1/backlog${end}`);
    paths.push(NEW, `${NEW}?nextPageToken=t50`, `${NEW}?fields=status`, `${NEW}?maxResults=20`, '/rest/software/1.0/board/2/backlog', '/rest/api/3/myself', '/rest/api/3/myself?a=1');
    for (const path of paths) expect([path, await stopped(guard.door(get(path)))]).toEqual([path, 'answered']);
  });
});

describe('what a read may cost', () => {
  it('counts 1 for each call and 1 for each item, and stops when nothing is left', async () => {
    const { jira, guard } = guarded({ points: 60 });
    await guard.door(get(NEW));
    expect(guard.spent).toBe(51);
    await guard.door(get(`${NEW}?nextPageToken=t50`));
    expect(await stopped(guard.door(get(`${NEW}?nextPageToken=t100`)))).toBe('stopped');
    expect([guard.cut, jira.log.length, guard.spent]).toEqual(['points', 2, 102]);
    expect(pointsOf({ status: 200, headers: {}, body: '{"count":4641}' })).toBe(2);
    expect(pointsOf({ status: 500, headers: {}, body: '' })).toBe(1);
  });
});

describe('a person who has not allowed the app', () => {
  it('gets the very same error that Forge threw', async () => {
    const { jira, guard } = guarded();
    const error = authenticationError();
    jira.before = () => {
      throw error;
    };
    await expect(guard.door(get(NEW))).rejects.toBe(error);
  });

  it('is told apart from a permission that the app lacks', async () => {
    const { jira, guard } = guarded();
    jira.before = ({ path }) => {
      if (path === NEW) throw authenticationError();
    };
    // The person can be read, so this error is about the app. It must not become Jira's "Allow access" button.
    expect(await stopped(guard.door(get(NEW)))).toBe('Error: This app lacks the permission for this call.');
  });
});

it('sends nothing after the read is over, also when a question still waits', async () => {
  let go = () => {};
  const { jira, guard } = guarded({ wait: () => new Promise((done) => (go = done)) });
  jira.before = () => busy({ 'retry-after': '1' });
  const waiting = stopped(guard.door(get(NEW)));
  await new Promise((done) => setTimeout(done, 5));
  guard.close();
  go();
  expect(await waiting).toBe('Error: This read is over.');
  expect(await stopped(guard.door(get(NEW)))).toBe('Error: This read is over.');
  expect(jira.log).toHaveLength(1);
});
