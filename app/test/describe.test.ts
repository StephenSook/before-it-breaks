import { describe, expect, it } from 'vitest';
import type { Entry } from '@bib/contracts';
import { catalogue } from '../../packages/catalogue/src/index.ts';
import { makeDescriber, withoutOrder } from '../src/proof/describe.ts';
import { filesSha256, hashParts } from '../src/proof/hash.ts';

const entry = (id: string): Entry => {
  const found = catalogue.entries.find((one) => one.id === id);
  if (!found) throw new Error(`no entry ${id}`);
  return found;
};
const q = encodeURIComponent;
const get = (path: string) => ({ method: 'GET', path, as: 'user' as const });
const post = (path: string, body: unknown) => ({ method: 'POST', path, as: 'user' as const, body: JSON.stringify(body) });
const COUNT = '/rest/api/3/search/approximate-count';

const BACKLOG = 'GET /rest/agile/1.0/board/{boardId}/backlog';
const SPRINT = 'GET /rest/agile/1.0/sprint/{sprintId}/issue';
const BOARD_SPRINT = 'GET /rest/agile/1.0/board/{boardId}/sprint/{sprintId}/issue';
const SEARCH = 'GET /rest/api/3/search';

describe('the same question has the same target', () => {
  const filter = `status = Done ORDER BY rank`;
  const rows: [string, string, ReturnType<typeof get>[]][] = [
    ['a backlog', BACKLOG, [
      get('/rest/agile/1.0/board/7/backlog'),
      get('/rest/agile/1.0/board/7/backlog?startAt=50&maxResults=50&fields=summary'),
      get('/rest/software/1.0/board/7/backlog?nextPageToken=abc&fields=status&expand=names'),
      get('/rest/software/1.0/board/7/backlog/approximate-count'),
      get('/rest/software/1.0/board/7/backlog?jql='),
    ]],
    ['a backlog with a filter', BACKLOG, [
      get(`/rest/agile/1.0/board/7/backlog?jql=${q(filter)}`),
      get(`/rest/software/1.0/board/7/backlog?jql=${q(' status = Done  order  by created desc')}`),
      get(`/rest/software/1.0/board/7/backlog/approximate-count?jql=${q('status = Done')}`),
    ]],
    ['a sprint', SPRINT, [
      get('/rest/agile/1.0/sprint/5/issue'),
      get('/rest/software/1.0/sprint/5/issue?maxResults=5000'),
      post(COUNT, { jql: 'sprint = 5' }),
      post(COUNT, { jql: 'sprint=5' }),
    ]],
    ['a sprint with a filter that holds OR', SPRINT, [
      get(`/rest/agile/1.0/sprint/5/issue?jql=${q('a = 1 OR b = 2')}`),
      post(COUNT, { jql: 'sprint = 5 AND (a = 1 OR b = 2)' }),
    ]],
    ['a sprint on a board', BOARD_SPRINT, [
      get('/rest/agile/1.0/board/7/sprint/5/issue'),
      get('/rest/software/1.0/board/7/sprint/5/issue'),
      get(`/rest/software/1.0/board/7/issue/approximate-count?jql=${q('sprint = 5')}`),
    ]],
    ['a search, with either verb', SEARCH, [
      get(`/rest/api/3/search?jql=${q('project = DEMO ORDER BY key')}&startAt=0`),
      post('/rest/api/3/search', { jql: 'project = DEMO', startAt: 0, expand: ['names'] }),
      get(`/rest/api/3/search/jql?jql=${q('project = DEMO')}&fields=*navigable`),
      post('/rest/api/3/search/jql', { jql: 'project = DEMO', expand: 'names' }),
      post(COUNT, { jql: 'project = DEMO' }),
    ]],
  ];

  it.each(rows)('%s', (_name, id, requests) => {
    const { about } = makeDescriber(entry(id), []);
    const targets = requests.map((request) => about(request).targetSha256);
    expect(new Set(targets).size).toBe(1);
    expect(targets[0]).toMatch(/^[0-9a-f]{64}$/);
  });

  it('is asked by our own count too, for every call that we repair', () => {
    // The catalogue also lists calls that we only report. They have no family, and nothing of theirs is ever counted.
    const counted = catalogue.entries.filter(({ family }) => family === 'board-issues' || family === 'search');
    expect(counted).toHaveLength(10);
    for (const one of counted) {
      const { about, walkPath } = makeDescriber(one, []);
      const place = one.path.replace(/\{\w+\}/g, '12');
      const old = one.method === 'POST' ? post(place, { jql: 'a = 1 ORDER BY b', color: 'red' }) : get(`${place}?jql=${q('a = 1 ORDER BY b')}&color=red&fields=x`);
      const asking = about(old);
      expect([one.id, asking.role]).toEqual([one.id, 'old-call']);
      const path = walkPath(asking) as string;
      expect(path).toContain('fields=id&maxResults=5000');
      expect(about(get(path))).toMatchObject({ role: 'new-call', targetSha256: asking.targetSha256 });
    }
  });
});

describe('another question has another target', () => {
  it.each([
    ['another board', BACKLOG, get('/rest/agile/1.0/board/7/backlog'), get('/rest/software/1.0/board/8/backlog')],
    ['another list of the board', BACKLOG, get('/rest/agile/1.0/board/7/backlog'), get('/rest/software/1.0/board/7/issue')],
    ['a filter that was lost', BACKLOG, get('/rest/agile/1.0/board/7/backlog?jql=a'), get('/rest/software/1.0/board/7/backlog')],
    ['a filter we do not know', BACKLOG, get('/rest/agile/1.0/board/7/backlog'), get('/rest/software/1.0/board/7/backlog?only=mine')],
    ['a count of another sprint', SPRINT, get('/rest/agile/1.0/sprint/5/issue'), post(COUNT, { jql: 'sprint = 50' })],
    ['a count without the sprint', SPRINT, get('/rest/agile/1.0/sprint/5/issue'), post(COUNT, { jql: 'project = A' })],
    ['an OR that gets out of the sprint', SPRINT, get(`/rest/agile/1.0/sprint/5/issue?jql=${q('a = 1 OR b = 2')}`), post(COUNT, { jql: 'sprint = 5 AND a = 1 OR b = 2' })],
    ['an order inside quotes', SEARCH, get(`/rest/api/3/search?jql=${q('summary ~ "a order by b"')}`), get(`/rest/api/3/search/jql?jql=${q('summary ~ "a')}`)],
  ])('%s', (_name, id, one, two) => {
    const { about } = makeDescriber(entry(id), []);
    expect(about(one).targetSha256).not.toBe(about(two).targetSha256);
  });

  it('also when the parts would be the same text glued together', () => {
    expect(hashParts(['ab', 'c'])).not.toBe(hashParts(['a', 'bc']));
    expect(hashParts(['a1:b'])).not.toBe(hashParts(['a', 'b']));
    const file = (path: string, text: string) => ({ path, text });
    expect(filesSha256([file('a', 'b'), file('c', 'd')])).toBe(filesSha256([file('c', 'd'), file('a', 'b')]));
    expect(filesSha256([file('a', 'b'), file('c', 'd')])).not.toBe(filesSha256([file('a', 'd'), file('c', 'b')]));
  });

  it('cuts the order off only where it is one', () => {
    expect(withoutOrder('  a = 1 ORDER BY b DESC ')).toBe('a = 1');
    expect(withoutOrder('order by b')).toBe('');
    expect(withoutOrder(`text ~ "it's order by" AND b = 'x' order by c`)).toBe(`text ~ "it's order by" AND b = 'x'`);
    expect(withoutOrder('a ~ "\\" order by" ORDER BY c')).toBe('a ~ "\\" order by"');
    expect(withoutOrder('reorder by = 1')).toBe('reorder by = 1');
  });
});

describe('what an answer says', () => {
  const { describe: fresh, about } = makeDescriber(entry(BACKLOG), ['key', 'fields.summary', 'fields.parent.key']);
  const answer = (body: unknown, status = 200) => ({ status, headers: {}, body: typeof body === 'string' ? body : JSON.stringify(body) });
  const item = (n: number, fields: object = { summary: `Item ${n}` }) => ({ id: String(n), key: `A-${n}`, fields });

  it('the old call: its total, its page size, its items and its end', () => {
    const say = fresh();
    const page = (startAt: number, issues: unknown[]) => say(get(`/rest/agile/1.0/board/7/backlog?startAt=${startAt}`), answer({ startAt, maxResults: 2, total: 3, issues }));
    expect(page(0, [item(1), item(2)])).toMatchObject({ role: 'old-call', total: 3, pageSize: 2, items: 2, newItems: 2, ended: false, fieldsSeen: ['key', 'fields.summary'] });
    expect(page(2, [item(2), item(3)])).toMatchObject({ items: 2, newItems: 1, ended: true });
  });

  it('the new call and the count call', () => {
    const say = fresh();
    expect(say(get('/rest/software/1.0/board/7/backlog'), answer({ issues: [item(1, { summary: '', parent: { key: 'A-9' } })], isLast: false, nextPageToken: 'x' }))).toMatchObject({
      role: 'new-call', items: 1, newItems: 1, ended: false, fieldsSeen: ['key', 'fields.parent.key'],
    });
    const last = say(get('/rest/software/1.0/board/7/backlog?nextPageToken=x'), answer({ issues: [], isLast: true }));
    expect(last).toMatchObject({ items: 0, newItems: 0, ended: true });
    expect(last).not.toHaveProperty('total');
    expect(say(get('/rest/software/1.0/board/7/backlog/approximate-count'), answer({ count: 3 }))).toMatchObject({ role: 'count-call', total: 3, items: 0, ended: false });
  });

  it('takes nothing from an answer that failed or makes no sense, and still names the question', () => {
    const say = fresh();
    const target = about(get('/rest/agile/1.0/board/7/backlog')).targetSha256;
    for (const bad of [answer({ total: 5, issues: [item(1)] }, 403), answer('{"total":'), answer('[]'), answer({ total: '5', issues: 'all' }), answer({ total: -1 })]) {
      const notes = say(get('/rest/agile/1.0/board/7/backlog'), bad);
      expect(notes).toMatchObject({ role: 'old-call', targetSha256: target, items: 0, newItems: 0 });
      expect(notes).not.toHaveProperty('total');
    }
  });

  it('calls everything else other, also a part of the same address', () => {
    for (const path of ['/rest/api/3/issue/A-1', '/rest/agile/1.0/board/7', '/rest/agile/1.0/board/7/backlog/more', '/rest/software/1.0/board//backlog', '/rest/api/3/project/search'])
      expect(about(get(path))).toMatchObject({ role: 'other', targetSha256: '' });
    expect(about(post('/rest/agile/1.0/board/7/backlog', {})).role).toBe('other');
    expect(makeDescriber(entry('GET /rest/agile/1.0/epic/{epicIdOrKey}/issue'), []).about(get('/rest/agile/1.0/epic/none/issue')).role).toBe('other');
  });

  it('remembers its items for one run only', () => {
    const body = answer({ startAt: 0, maxResults: 2, total: 1, issues: [item(1)] });
    const ask = get('/rest/agile/1.0/board/7/backlog');
    const [one, two] = [fresh(), fresh()];
    expect([one(ask, body).newItems, one(ask, body).newItems, two(ask, body).newItems]).toEqual([1, 0, 1]);
  });
});
