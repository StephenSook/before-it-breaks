import { beforeEach, describe, expect, it, vi } from 'vitest';
import { filterPage } from '../../../tests/mock-jira/filters.ts';
import { page } from '../deliver/page.ts';

// The calls about saved filters, asked through the one door that Forge starts. Only Forge's own parts are pretend.

// Forge starts our code in the app's own folder, where the engine lies. The door looks for it there.
vi.hoisted(() => vi.spyOn(process, 'cwd').mockReturnValue(`${import.meta.dirname}/../..`));
const site = vi.hoisted(() => new Map<string, unknown>());
const jira = vi.hoisted(() => ({ asked: [] as string[], answer: (path: string): { status: number; body: string } => ({ status: 404, body: path }) }));
vi.mock('@forge/api', () => ({
  default: {
    asUser: () => ({
      requestJira: async (path: string, options: { method: string }) => {
        jira.asked.push(`${options.method} ${path}`);
        const { status, body } = jira.answer(path);
        return { status, headers: new Map<string, string>(), text: async () => body };
      },
    }),
  },
  assumeTrustedRoute: (path: string) => path,
  getAppContext: () => ({ permissions: { scopes: ['read:jira-work'] } }),
  fetch: vi.fn(),
}));
vi.mock('@forge/kvs', () => ({ kvs: {
  get: async (key: string) => site.get(key),
  set: async (key: string, value: unknown, options?: { keyPolicy?: string }) => {
    if (options?.keyPolicy === 'FAIL_IF_EXISTS' && site.has(key)) throw new Error('KEY_ALREADY_EXISTS');
    site.set(key, value);
  },
  delete: async (key: string) => void site.delete(key),
} }));

const ANNA = { principal: { accountId: 'anna' }, installContext: 'ari:cloud:jira::site/1' };
const ask = (functionKey: string, payload: unknown, who: object = ANNA): Promise<unknown> =>
  (page as (request: unknown, runtime: unknown) => Promise<unknown>)({ call: { functionKey, payload }, context: {} }, who);

const FILTERS = [
  { id: '10001', name: 'Open work', jql: 'project = DEMO' },
  { id: '10002', name: 'What was in progress', jql: 'status WAS "In Progress"', owner: 'anna' },
];

beforeEach(() => {
  site.clear();
  jira.asked = [];
  jira.answer = (path) => ({ status: 200, body: JSON.stringify(filterPage(new URLSearchParams(path.split('?')[1]), FILTERS)) });
});

describe('quietFilters through the door', () => {
  it('answers a signed-in person with the filters that a change reaches', async () => {
    expect(await ask('quietFilters', {})).toEqual({ read: 2, notRead: 0, hits: [{ id: '10002', name: 'What was in progress', changes: ['CHANGE-3652'], own: true, counts: [] }] });
    expect(jira.asked).toEqual(['GET /rest/api/3/filter/search?expand=jql,favourite,approximateLastUsed,owner&maxResults=100&startAt=0']);
  });

  it('counts one filter and keeps the number in the storage of this site', async () => {
    jira.answer = (path) => (path.endsWith('/approximate-count') ? { status: 200, body: '{"count":2104}' } : { status: 200, body: JSON.stringify(FILTERS[1]) });
    expect(await ask('countFilter', { id: '10002' })).toMatchObject({ id: '10002', counts: [{ count: 2104 }] });
    expect(jira.asked).toEqual(['GET /rest/api/3/filter/10002', 'POST /rest/api/3/search/approximate-count']);
    expect([...site.keys()].filter((key) => key.startsWith('filter-count:'))).toHaveLength(1);
    expect(JSON.stringify([...site])).not.toContain('In Progress');
  });

  it('wants a signed-in person first, and asks Jira nothing before that', async () => {
    const error = await ask('quietFilters', {}, {}).then(() => new Error('it answered'), (found: Error) => found);
    expect(error.message).toBe('Sign in to Jira first. We ask Jira as you.');
    expect(jira.asked).toEqual([]);
  });
});
