import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { checkRequest, readOnlyDoor, Refused, type Door, type DoorRequest } from '../src/door.ts';

/** A door that remembers every request that got through to it. */
function openDoor(): { door: Door; sent: DoorRequest[] } {
  const sent: DoorRequest[] = [];
  const door: Door = async (request) => {
    sent.push(request);
    return { status: 200, headers: {}, body: '{}' };
  };
  return { door, sent };
}

const get = (path: string): DoorRequest => ({ method: 'GET', path, as: 'user' });

describe('readOnlyDoor', () => {
  it.each([
    get('/rest/api/3/myself'),
    get('/rest/agile/1.0/board/1/backlog?startAt=50&maxResults=50'),
    get('/rest/software/1.0/board/1/backlog/approximate-count'),
    get('/rest/api/3/search/jql?jql=summary%20~%20%22..%2F%2Fa%22'),
    { ...get('/rest/api/3/myself'), method: 'get' },
    { method: 'POST', path: '/rest/api/3/search/jql', as: 'app', body: '{"jql":"project = A"}' } as const,
    { method: 'POST', path: '/rest/api/3/search/approximate-count', as: 'user', body: '{"jql":"sprint = 5"}' } as const,
  ])('lets $method $path through once, unchanged', async (request) => {
    const { door, sent } = openDoor();
    const guarded = readOnlyDoor(door);
    expect((await guarded(request)).status).toBe(200);
    expect(sent).toEqual([{ ...request, method: request.method.toUpperCase() }]);
    expect(guarded.refusals).toEqual([]);
  });

  it('writes spaces and other letters in the query the way a web address does', async () => {
    const { door, sent } = openDoor();
    await readOnlyDoor(door)(get('/rest/api/3/search/jql?jql=project = DÉMO&fields=id'));
    expect(sent[0]?.path).toBe('/rest/api/3/search/jql?jql=project%20=%20D%C3%89MO&fields=id');
  });

  const refused: [string, DoorRequest, string][] = [
    ['POST to an issue', { ...get('/rest/api/3/issue'), method: 'POST', body: '{}' }, 'write'],
    ['POST to the old search', { ...get('/rest/api/3/search'), method: 'POST', body: '{}' }, 'write'],
    ['POST to the search with a query', { ...get('/rest/api/3/search/jql?x=1'), method: 'POST', body: '{}' }, 'write'],
    ['POST to the search with a last slash', { ...get('/rest/api/3/search/jql/'), method: 'POST', body: '{}' }, 'write'],
    ['POST to another letter case', { ...get('/rest/api/3/Search/jql'), method: 'POST', body: '{}' }, 'write'],
    ['POST to the search without a body', { ...get('/rest/api/3/search/jql'), method: 'POST' }, 'write'],
    ['POST to the search with a body that is not JSON', { ...get('/rest/api/3/search/jql'), method: 'POST', body: 'a=1' }, 'write'],
    ['PUT', { ...get('/rest/api/3/issue/A-1'), method: 'PUT', body: '{}' }, 'write'],
    ['DELETE', { ...get('/rest/api/3/issue/A-1'), method: 'DELETE' }, 'write'],
    ['PATCH', { ...get('/rest/api/3/issue/A-1'), method: 'PATCH', body: '{}' }, 'write'],
    ['HEAD', { ...get('/rest/api/3/issue/A-1'), method: 'HEAD' }, 'write'],
    ['TRACE', { ...get('/rest/api/3/issue/A-1'), method: 'TRACE' }, 'write'],
    ['a verb with spaces', { ...get('/rest/api/3/issue/A-1'), method: ' GET ' }, 'write'],
    ['a verb with a new line', { ...get('/rest/api/3/issue/A-1'), method: 'GET\r\nX: y' }, 'write'],
    ['GET with a body', { ...get('/rest/api/3/issue/A-1'), body: '{}' }, 'write'],
    ['a read that leaves a mark on the account', get('/rest/api/3/issue/A-1?updateHistory=true'), 'write'],
    ['a verb hidden in the query', get('/rest/api/3/issue/A-1?_method=DELETE'), 'write'],
    ['two dots', get('/rest/api/../../secure/admin'), 'bad-path'],
    ['one dot', get('/rest/./api/3/myself'), 'bad-path'],
    ['two dots with a semicolon', get('/rest/api/..;/..;/secure'), 'bad-path'],
    ['dots written as codes', get('/rest/%2e%2e/secure'), 'bad-path'],
    ['dots written as codes, capitals', get('/rest/.%2E/secure'), 'bad-path'],
    ['dots written as codes twice', get('/rest/%252e%252e/secure'), 'bad-path'],
    ['a slash written as a code', get('/rest/api%2f..%2fsecure'), 'bad-path'],
    ['a backslash written as a code', get('/rest/api%5c..%5csecure'), 'bad-path'],
    ['two slashes', get('/rest//api/3/myself'), 'bad-path'],
    ['another host after two slashes', get('//other.example/rest/api/3/myself'), 'bad-path'],
    ['a full address', get('https://other.example/rest/api/3/myself'), 'bad-path'],
    ['a full address with a sign-in', get('https://a:b@other.example/rest/'), 'bad-path'],
    ['a backslash host', get('/\\other.example/rest/'), 'bad-path'],
    ['a backslash in the path', get('/rest\\..\\secure'), 'bad-path'],
    ['a fragment', get('/rest/api/3/myself#/../..'), 'bad-path'],
    ['a new line', get('/rest/api/3/myself\r\nX-Evil: 1'), 'bad-path'],
    ['a tab that a web address would drop', get('/rest/.\t./secure'), 'bad-path'],
    ['a zero character', get('/rest/api/3/myself\0/../x'), 'bad-path'],
    ['a delete character', get('/rest/api/3/my\u007fself'), 'bad-path'],
    ['half a character', get('/rest/api/3/search?jql=\ud800'), 'bad-path'],
    ['a code that is cut off', get('/rest/api/3/issue/%4'), 'bad-path'],
    ['a path outside /rest/', get('/secure/admin/ViewApplicationProperties.jspa'), 'bad-path'],
    ['a path that only starts like /rest/', get('/restless/api'), 'bad-path'],
    ['no slash at the start', get('rest/api/3/myself'), 'bad-path'],
    ['an empty path', get(''), 'bad-path'],
    ['letters that look like dots', get('/rest/．．/secure'), 'bad-path'],
    ['a very long path', get('/rest/api/3/search?jql=' + 'a'.repeat(9000)), 'bad-path'],
  ];

  it.each(refused)('refuses %s and writes it down', async (_name, request, reason) => {
    const { door, sent } = openDoor();
    const guarded = readOnlyDoor(door);
    const error = await guarded(request).then(() => null, (e: unknown) => e);
    expect(error).toBeInstanceOf(Refused);
    expect(guarded.refusals).toHaveLength(1);
    expect(guarded.refusals[0]).toMatchObject({ reason });
    expect(guarded.refusals[0]?.detail).not.toBe('');
    expect((error as Refused).refusal).toEqual(guarded.refusals[0]);
    expect(sent).toEqual([]);
    // The control: the same door still works.
    expect((await guarded(get('/rest/api/3/myself'))).status).toBe(200);
    expect(sent).toHaveLength(1);
  });

  it('refuses a redirect, because the address it names is not ours to trust', async () => {
    let status = 302;
    const guarded = readOnlyDoor(async () => ({ status, headers: {}, body: '' }));
    await expect(guarded(get('/rest/api/3/attachment/content/1'))).rejects.toBeInstanceOf(Refused);
    expect(guarded.refusals).toMatchObject([{ reason: 'other-site', detail: 'Jira sent us to another address.' }]);
    for (status of [200, 204, 403, 404, 500]) expect((await guarded(get('/rest/api/3/myself'))).status).toBe(status);
    expect(guarded.refusals).toHaveLength(1);
  });

  it('gives every refused write the hash of its body, so two versions can be matched', async () => {
    const guarded = readOnlyDoor(openDoor().door);
    const put = (body?: string) => ({ ...get('/rest/api/3/issue/A-1'), method: 'PUT', ...(body === undefined ? {} : { body }) });
    for (const body of ['{"a":1}', '{"a":1}', '{"a":2}', undefined]) await guarded(put(body)).catch(() => {});
    const [a, b, c, none] = guarded.refusals.map((r) => r.bodySha256);
    expect(a).toMatch(/^[0-9a-f]{64}$/);
    expect(b).toBe(a);
    expect(c).not.toBe(a);
    expect(none).toMatch(/^[0-9a-f]{64}$/);
  });

  it('shortens what it writes down, so a huge address can not fill the record', async () => {
    const guarded = readOnlyDoor(openDoor().door);
    await guarded(get('/secure/' + 'x'.repeat(100_000))).catch(() => {});
    expect(JSON.stringify(guarded.refusals).length).toBeLessThan(2000);
  });

  it('never lets an address through that leaves /rest/ on the same site', () => {
    const piece = fc.constantFrom('/', '//', '..', '.', '%2e', '%2E', '%2f', '%5c', '%25', '\\', ';', '?', '#', '@', ':', 'rest', 'api', '3',
      'a', ' ', '\t', '\n', '\0', 'é', '%c0%ae', '%', 'https:', 'evil.example', '&', '=', '․', '\ud83d');
    let allowed = 0;
    fc.assert(fc.property(fc.array(piece, { maxLength: 12 }), fc.boolean(), (pieces, prefix) => {
      const path = (prefix ? '/rest/' : '') + pieces.join('');
      const check = checkRequest(get(path));
      if (!check.ok) return;
      allowed++;
      const url = new URL(check.request.path, 'https://site.example');
      expect(url.origin).toBe('https://site.example');
      expect(url.pathname + url.search).toBe(check.request.path);
      expect(url.pathname.startsWith('/rest/')).toBe(true);
      let plain = url.pathname;
      for (let i = 0; i < 5; i++) plain = decodeURIComponent(plain);
      expect(plain.split('/').some((part) => /^\.+(;|$)/.test(part))).toBe(false);
      expect(plain).not.toMatch(/\/\/|\\|\p{Cc}/u);
    }), { seed: 20261214, numRuns: 20_000 });
    expect(allowed).toBeGreaterThan(200);
  });
});
