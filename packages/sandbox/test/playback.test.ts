import { describe, expect, it } from 'vitest';
import type { CallRole } from '@bib/contracts';
import { Refused, sha256, type Door, type DoorAnswer, type DoorRequest } from '../src/door.ts';
import { countHideable, playbackDoor, recordingDoor, type Recorded } from '../src/playback.ts';
import { MAX_ANSWER_BYTES, MAX_ANSWERS_BYTES } from '../src/sizes.ts';

const LIST = '/rest/software/1.0/board/1/backlog';
const COUNT = `${LIST}/approximate-count`;
const SPRINTS = '/rest/agile/1.0/board/1/sprint';

const get = (path: string): DoorRequest => ({ method: 'GET', path, as: 'user' });
const json = (value: unknown, status = 200) => ({ status, headers: { 'content-type': 'application/json' }, body: JSON.stringify(value) });
const issue = (id: string) => ({ id, key: `DEMO-${id}`, fields: { summary: `Item ${id}` } });
const roleOf = ({ path }: DoorRequest): CallRole =>
  path.includes('approximate-count') ? 'count-call' : path.startsWith('/rest/software/') ? 'new-call' : 'other';

/** Two pages that share item 3, a sprint list whose first id looks like an item's id, and two counts. */
const recorded: Recorded[] = [
  { request: get(SPRINTS), answer: json({ values: [{ id: '1', name: 'Sprint 1' }], total: 1 }) },
  { request: get(LIST), answer: json({ issues: ['1', '2', '3'].map(issue), isLast: false, nextPageToken: 't3' }) },
  { request: get(`${LIST}?nextPageToken=t3`), answer: json({ issues: ['3', '4'].map(issue), isLast: true }) },
  { request: get(COUNT), answer: json({ count: 4641 }) },
  { request: get(`${COUNT}?jql=x`), answer: json({ count: 0 }) },
];
const ids = (body: string) => (JSON.parse(body) as { issues: { id: string }[] }).issues.map((i) => i.id).join();

describe('recordingDoor', () => {
  it('remembers every answer in the order the questions were asked', async () => {
    const waits = [30, 1, 10];
    const inner: Door = async ({ path }) => {
      const n = Number(path.at(-1));
      await new Promise((done) => setTimeout(done, waits[n]));
      return json({ n });
    };
    const door = recordingDoor(inner);
    const answers = await Promise.all([0, 1, 2].map((n) => door(get(`/rest/api/3/issue/${n}`))));
    expect(answers.map((a) => a.body)).toEqual(['{"n":0}', '{"n":1}', '{"n":2}']);
    expect(door.recorded.map((r) => r.request.path.at(-1))).toEqual(['0', '1', '2']);
    expect(door.recorded.map((r) => r.answer)).toEqual(answers);
  });

  it('does not remember a call that failed, and passes the failure on', async () => {
    let fail = true;
    const door = recordingDoor(async () => {
      if (fail) throw new Error('no line');
      return json({});
    });
    await expect(door(get('/rest/api/3/myself'))).rejects.toThrow('no line');
    expect(door.recorded).toEqual([]);
    fail = false;
    await door(get('/rest/api/3/myself'));
    expect(door.recorded).toHaveLength(1);
  });
});

describe('what a recordingDoor keeps', () => {
  const ask = async (answer: DoorAnswer) => {
    const door = recordingDoor(async () => answer);
    return { got: await door(get('/rest/api/3/myself')), kept: door.recorded.map((one) => one.answer) };
  };

  it('is the cleaned answer, the same one that the code gets', async () => {
    const { got, kept } = await ask({ status: 200, headers: { 'Content-Type': 'a', 'X-Api-Key': 'secret', 'Content-Length': '2', ETag: 'b' }, body: '{}' });
    expect(got).toEqual({ status: 200, headers: { 'content-type': 'a' }, body: '{}' });
    expect(kept).toEqual([got]);
  });

  it('is nothing above the limit, for one answer and for all together', async () => {
    const body = 'x'.repeat(MAX_ANSWER_BYTES);
    expect((await ask({ status: 200, headers: {}, body: `${body}x` })).kept).toEqual([]);
    expect((await ask({ status: 200, headers: {}, body })).kept).toHaveLength(1);
    const door = recordingDoor(async () => ({ status: 200, headers: {}, body }));
    for (let i = 0; i < 6; i++) await door(get(`/rest/api/3/issue/${i}`));
    expect(door.recorded).toHaveLength(MAX_ANSWERS_BYTES / MAX_ANSWER_BYTES);
  });

  it('gives a played-back answer nothing that tells it apart, also after an item is gone', async () => {
    const jira = { status: 200, headers: { 'content-type': 'a', 'content-length': '99', etag: 'b', 'x-arequestid': 'c' }, body: JSON.stringify({ issues: [issue('1'), issue('2')], isLast: false, nextPageToken: 't' }) };
    const door = recordingDoor(async () => jira);
    const live = await door(get(LIST));
    const hidden = playbackDoor(door.recorded, { what: 'item', position: 1 }, () => 'new-call');
    expect((await hidden(get(LIST))).headers).toEqual(live.headers);
    expect((await hidden(get(`${LIST}?nextPageToken=t`))).headers).toEqual(live.headers);
    expect(live.headers).toEqual({ 'content-type': 'a' });
  });
});

describe('playbackDoor', () => {
  it('gives the same bytes back when nothing is hidden, and an unknown question is an error', async () => {
    const door = playbackDoor(recorded);
    for (const { request, answer } of recorded) expect(await door(request)).toEqual(answer);
    expect(door.hid).toBeUndefined();
    const refused = async (request: DoorRequest) => {
      const error: unknown = await playbackDoor(recorded)(request).catch((e: unknown) => e);
      expect(error).toBeInstanceOf(Refused);
      expect((error as Refused).refusal).toEqual({ method: request.method, path: request.path, reason: 'bad-path', detail: 'This call was not recorded.' });
    };
    await refused(get(`${LIST}?maxResults=1`));
    // Another person, another verb and another body are other questions.
    await refused({ ...get(LIST), as: 'app' });
    await refused({ ...get(LIST), method: 'POST' });
    await refused({ ...get(LIST), body: '' });
  });

  it('finds an answer by its question, not by its place, whatever the order of the query', async () => {
    const two: Recorded[] = [
      { request: get('/rest/api/3/search/jql?jql=a&fields=id'), answer: json({ n: 1 }) },
      { request: get('/rest/api/3/search/jql?jql=b&fields=id'), answer: json({ n: 2 }) },
    ];
    const door = playbackDoor(two);
    expect((await door(get('/rest/api/3/search/jql?fields=id&jql=b'))).body).toBe('{"n":2}');
    expect((await door(get('/rest/api/3/search/jql?jql=a&fields=id'))).body).toBe('{"n":1}');
  });

  it('answers a repeated question in the recorded order, and never more often than it was recorded', async () => {
    const twice: Recorded[] = [1, 2].map((n) => ({ request: get(LIST), answer: json({ n }) }));
    const door = playbackDoor(twice);
    expect((await door(get(LIST))).body).toBe('{"n":1}');
    expect((await door(get(LIST))).body).toBe('{"n":2}');
    await expect(door(get(LIST))).rejects.toThrow('not recorded');
  });

  it('takes one item out of every page that holds it, and leaves the counts alone', async () => {
    const door = playbackDoor(recorded, { what: 'item', position: 3 }, roleOf);
    const bodies = [];
    for (const { request } of recorded) bodies.push((await door(request)).body);
    expect(bodies[0]).toBe(recorded[0]?.answer.body);
    expect(ids(bodies[1]!)).toBe('1,2');
    expect(ids(bodies[2]!)).toBe('4');
    expect(JSON.parse(bodies[1]!)).toMatchObject({ isLast: false, nextPageToken: 't3' });
    expect(bodies[3]).toBe('{"count":4641}');
    expect(door.hid).toEqual({ what: 'item', inCall: LIST, role: 'new-call', position: 3, tried: 1, itemSha256: sha256(JSON.stringify(issue('3'))) });
  });

  it('takes 1 and "1" for two different items', async () => {
    const rows = [{ id: 1, n: 'number' }, { id: '1', n: 'text' }];
    const two: Recorded[] = [{ request: get(LIST), answer: json({ issues: rows }) }];
    expect(countHideable(two, 'item', roleOf)).toBe(2);
    expect((await playbackDoor(two, { what: 'item', position: 1 }, roleOf)(get(LIST))).body).toBe(JSON.stringify({ issues: [rows[1]] }));
  });

  it('counts positions over different items, not over rows', async () => {
    expect(countHideable(recorded, 'item', roleOf)).toBe(4);
    const door = playbackDoor(recorded, { what: 'item', position: 4 }, roleOf);
    expect(ids((await door(get(`${LIST}?nextPageToken=t3`))).body)).toBe('3');
    expect(() => playbackDoor(recorded, { what: 'item', position: 5 }, roleOf)).toThrow('nothing to hide');
    expect(() => playbackDoor(recorded, { what: 'item', position: 0 }, roleOf)).toThrow('nothing to hide');
  });

  it('hides an item of the new call, not of a list that comes before it', async () => {
    const door = playbackDoor(recorded, { what: 'item', position: 1 }, roleOf);
    expect((await door(get(SPRINTS))).body).toBe(recorded[0]?.answer.body);
    expect(door.hid).toBeUndefined();
    expect(ids((await door(get(LIST))).body)).toBe('2,3');
    expect(door.hid).toMatchObject({ position: 1, inCall: LIST });
  });

  it('leaves a different call alone even when its list and row id match the pick', async () => {
    const other = get('/rest/api/3/search/jql');
    const first = json({ issues: [{ id: '1', key: 'OTHER-1' }] });
    const door = playbackDoor([{ request: other, answer: first }, ...recorded], { what: 'item', position: 1 }, roleOf);
    expect(await door(other)).toEqual(first);
    expect(door.hid).toBeUndefined();
    expect(door.key).toBeUndefined();
    expect(ids((await door(get(LIST))).body)).toBe('2,3');
    expect(door.key).toBe('DEMO-1');
  });

  it('makes every count one less, and leaves the lists and a count of 0 alone', async () => {
    const door = playbackDoor(recorded, { what: 'count' }, roleOf);
    const bodies = [];
    for (const { request } of recorded) bodies.push((await door(request)).body);
    expect(bodies.slice(0, 3)).toEqual(recorded.slice(0, 3).map((r) => r.answer.body));
    expect(bodies.slice(3)).toEqual(['{"count":4640}', '{"count":0}']);
    expect(door.hid).toEqual({ what: 'count', inCall: COUNT, role: 'count-call', position: 4641, tried: 1, itemSha256: sha256('4641') });
  });

  it('refuses to hide a count of 0, a failed answer or an answer it can not read', () => {
    const only = (body: string, status = 200): Recorded[] => [{ request: get(COUNT), answer: { status, headers: {}, body } }];
    expect(() => playbackDoor(only('{"count":0}'), { what: 'count' }, roleOf)).toThrow('nothing to hide');
    expect(() => playbackDoor(only('{"count":5}', 500), { what: 'count' }, roleOf)).toThrow('nothing to hide');
    expect(() => playbackDoor(only('{"count":"5"}'), { what: 'count' }, roleOf)).toThrow('nothing to hide');
    expect(() => playbackDoor(only('<html>'), { what: 'count' }, roleOf)).toThrow('nothing to hide');
    expect(() => playbackDoor(only('{"count":5}'), { what: 'count' }, roleOf)).not.toThrow();
  });

  it('works without roles, and then says the role is other', async () => {
    const door = playbackDoor(recorded, { what: 'item', position: 1 });
    expect(JSON.parse((await door(get(SPRINTS))).body)).toEqual({ values: [], total: 1 });
    // The first item of the other list has the same id, but it is another kind of thing.
    expect(ids((await door(get(LIST))).body)).toBe('1,2,3');
    expect(door.hid).toMatchObject({ role: 'other', inCall: SPRINTS });
  });

  describe('the page after the last one, for code that fills its page', () => {
    const first = json({ expand: 'names', issues: ['1', '2'].map(issue), isLast: false, nextPageToken: 'x2' });
    const jql = (extra: object): DoorRequest => ({ method: 'POST', path: '/rest/api/3/search/jql', as: 'user', body: JSON.stringify({ jql: 'a', ...extra }) });
    const role = (): CallRole => 'new-call';
    const hide = { what: 'item', position: 1 } as const;

    it.each([
      ['in the query', get(`${LIST}?fields=id&maxResults=2`), get(`${LIST}?nextPageToken=x2&fields=id&maxResults=1`)],
      ['in the body', jql({ maxResults: 2 }), jql({ nextPageToken: 'x2', maxResults: 1 })],
    ])('is empty and the last, with the token %s', async (_name, asked, more) => {
      const door = playbackDoor([{ request: asked, answer: first }], hide, role);
      await door(asked);
      expect(await door(more)).toEqual({ status: 200, headers: first.headers, body: '{"issues":[],"isLast":true}' });
    });

    const asked = get(`${LIST}?fields=id`);
    const only: Recorded[] = [{ request: asked, answer: first }];
    it.each([
      ['another token', only, get(`${LIST}?fields=id&nextPageToken=x9`)],
      ['no token', only, get(`${LIST}?fields=id&maxResults=9`)],
      ['other fields', only, get(`${LIST}?fields=key&nextPageToken=x2`)],
      ['another board', only, get('/rest/software/1.0/board/2/backlog?fields=id&nextPageToken=x2')],
      ['a page that was recorded, asked twice', [...only, { request: get(`${LIST}?fields=id&nextPageToken=x2`), answer: json({ issues: [], isLast: true }) }], get(`${LIST}?fields=id&nextPageToken=x2`)],
      ['a token from a page that was not the last', [...only, { request: get(`${LIST}?fields=id`), answer: json({ issues: [issue('3')], nextPageToken: 'x3' }) }], get(`${LIST}?fields=id&nextPageToken=x2`)],
    ])('is refused for %s', async (_name, answers, more) => {
      const door = playbackDoor(answers, hide, role);
      if (answers.length === 2) await door(more).catch(() => {});
      await expect(door(more)).rejects.toThrow('not recorded');
    });

    it('is refused when nothing is hidden, when a count is hidden, and for a call that is not the new one', async () => {
      const more = get(`${LIST}?fields=id&nextPageToken=x2`);
      const counted: Recorded[] = [...only, { request: get(COUNT), answer: json({ count: 2 }) }];
      await expect(playbackDoor(only, undefined, role)(more)).rejects.toThrow('not recorded');
      await expect(playbackDoor(counted, { what: 'count' }, roleOf)(more)).rejects.toThrow('not recorded');
      const other: Recorded[] = [...only, { request: get('/rest/agile/1.0/board?a=1'), answer: json({ values: [{ id: '9' }], nextPageToken: 'x2' }) }];
      await expect(playbackDoor(other, hide, roleOf)(get('/rest/agile/1.0/board?a=1&nextPageToken=x2'))).rejects.toThrow('not recorded');
      // The control: the same question goes through when an item is hidden.
      expect((await playbackDoor(only, hide, role)(more)).status).toBe(200);
    });
  });

  it('does not change the recorded answers', async () => {
    const before = JSON.stringify(recorded);
    await playbackDoor(recorded, { what: 'item', position: 1 }, roleOf)(get(LIST));
    expect(JSON.stringify(recorded)).toBe(before);
  });
});
