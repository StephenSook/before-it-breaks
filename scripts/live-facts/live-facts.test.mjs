import { describe, expect, it } from 'vitest';
import { refuse } from './app/src/door.js';
import { callHash, differences, limitHeaders, quotaLeft, sameOrder } from './app/src/measure.js';

describe('the door lets only reads out', () => {
  it('lets a GET and the two read-only POSTs through', () => {
    expect(refuse('GET', '/rest/agile/1.0/board/7/backlog?maxResults=1')).toBe(null);
    expect(refuse('POST', '/rest/api/3/search/jql')).toBe(null);
    expect(refuse('POST', '/rest/api/3/search/approximate-count')).toBe(null);
  });
  it.each([
    ['POST', '/rest/api/3/issue'],
    ['POST', '/rest/api/3/search'],
    ['POST', '/rest/api/3/search/jql/'],
    ['POST', '/rest/api/3/search/jql?x=1'],
    ['POST', '/rest/api/3/search/jql/../../issue'],
    ['PUT', '/rest/api/3/issue/1'],
    ['DELETE', '/rest/api/3/issue/1'],
    ['PATCH', '/rest/api/3/issue/1'],
    ['get', '/rest/api/3/myself'],
    ['GET', '/wiki/rest/api/space'],
    ['GET', '//other.example/rest/api/3/myself'],
    ['GET', '/rest/../secure/x'],
    ['GET', '/rest/%2e%2e/secure/x'],
    ['GET', 'https://other.example/rest/api/3/myself'],
    ['GET', '/rest/api/3/issue/1\\..\\x'],
  ])('refuses %s %s', (method, path) => {
    expect(refuse(method, path)).toMatch(/\w/);
  });
});

describe('reading the answers', () => {
  it('reads the points left from the hourly policy, not from the burst policy', () => {
    const both = '"jira-burst-based";r=348;t=1, "global-app-quota";r=11000;t=600';
    expect(quotaLeft({ 'beta-ratelimit': both })).toEqual({ policy: 'global-app-quota', left: 11000, resetsIn: 600 });
    expect(quotaLeft({ ratelimit: '"tenant-app-quota";r=5;t=9' })).toEqual({ policy: 'tenant-app-quota', left: 5, resetsIn: 9 });
  });
  it('says the number is missing when the header does not carry it', () => {
    expect(quotaLeft({ 'beta-ratelimit': '"global-app-quota";t=3200' })).toEqual({ policy: 'global-app-quota', left: null, resetsIn: 3200 });
    expect(quotaLeft({ ratelimit: '"jira-burst-based";r=348;t=1' })).toBe(null);
    expect(quotaLeft({})).toBe(null);
  });
  it('keeps limit and shutdown headers and drops the ones that name a person', () => {
    const kept = limitHeaders([['X-RateLimit-Limit', '350'], ['Sunset', 'x'], ['Deprecation', '@1'], ['Link', 'l'], ['Set-Cookie', 'secret'], ['X-AAccountId', 'person']]);
    expect(kept).toEqual({ 'x-ratelimit-limit': '350', sunset: 'x', deprecation: '@1', link: 'l' });
  });
  it('tells the same order from the same items in another order', () => {
    expect(sameOrder([['1', '2'], ['1', '2']])).toEqual({ order: true, items: true });
    expect(sameOrder([['1', '2'], ['2', '1']])).toEqual({ order: false, items: true });
    expect(sameOrder([['1', '2'], ['1', '3']])).toEqual({ order: false, items: false });
    expect(sameOrder([[], []])).toEqual({ order: null, items: null });
  });
  it('gives two lists two hashes even when their joined text is the same', () => {
    expect(callHash(['12', '3'])).not.toBe(callHash(['1', '23']));
    expect(callHash(['1', '2'])).toBe(callHash(['1', '2']));
  });
  it('names every place where two answers differ, and nothing else', () => {
    const a = { expand: 'x', issues: [{ id: '1', self: 'l', fields: { n: 1, gone: null, list: [1, 2] } }] };
    expect(differences(a, structuredClone(a))).toEqual([]);
    const b = { expand: 'y', issues: [{ id: '1', self: 'm', fields: { n: '1', list: [1] } }], isLast: true };
    expect(differences(a, b).sort()).toEqual(['expand', 'isLast', 'issues[].fields.gone', 'issues[].fields.list (length)', 'issues[].fields.n', 'issues[].self']);
    expect(differences({ p: 1, q: 2 }, { q: 2, p: 1 })).toEqual([' (name order)']);
  });
});
