import { describe, expect, it } from 'vitest';
import { ANNA, bench, rust } from '../../test/help/app.ts';
import { authenticationError } from '../../test/help/jira.ts';
import { makeSpaceCalls } from './spaces.ts';

// Where a work item can go: the space of the board that was just checked, and the spaces a person can pick instead.

const WRONG = 'The page sent something that we do not understand. Reload the page and try again.';
const reply = (status: number, data: unknown) => ({ status, body: JSON.stringify(data), headers: {} });

const SPACES = [
  { id: '10004', key: 'AHD', name: 'Account Help Desk', projectTypeKey: 'service_desk' },
  { id: '10002', key: 'MKT', name: 'Marketing', projectTypeKey: 'business' },
  { id: '10001', key: 'PT', name: 'Platform Tools', projectTypeKey: 'software' },
  { id: '10003', key: 'SUP', name: 'Support Desk', projectTypeKey: 'service_desk' },
];

const TYPES = '/rest/api/3/issue/createmeta/10001/issuetypes';

function desk({ board = { location: { projectId: 10001 } } as unknown, spaces = SPACES as unknown[], extra = false, status = 200, dueField = true } = {}) {
  const tools = bench(rust);
  const asked: string[] = [];
  tools.jira.before = ({ method, path }) => {
    asked.push(`${method} ${path}`);
    if (path.startsWith('/rest/agile/1.0/board/')) return board === null ? reply(404, {}) : reply(200, board);
    if (path === TYPES) return reply(200, { issueTypes: [{ id: '3', name: 'Task', subtask: false }] });
    if (path === TYPES + '/3') {
      const fields = ['summary', 'description', 'assignee'].map(fieldId => ({ fieldId, required: true }));
      if (dueField) fields.push({ fieldId: 'duedate', required: false });
      if (extra) fields.push({ fieldId: 'customfield_10001', required: true });
      return reply(status, { fields });
    }
    const query = new URLSearchParams(path.split('?')[1]);
    const id = query.get('id');
    const text = (query.get('query') ?? '').toLowerCase();
    const values = spaces.filter((space) => {
      const { id: own, name } = space as { id: string; name: string };
      return (id === null || own === id) && name.toLowerCase().includes(text);
    });
    return reply(200, { values });
  };
  return { tools, asked, calls: makeSpaceCalls({ tools: () => tools }) };
}
const anna = () => ANNA;

async function said(run: () => Promise<unknown>): Promise<string> {
  const error = await run().then(() => new Error('it answered'), (found: Error) => found);
  expect(error.stack).toBe(error.message === 'it answered' ? error.stack : error.message);
  return error.message;
}

describe('workSpaces', () => {
  it('names the board space when its fields fit, using only reads', async () => {
    const { calls, asked } = desk();
    expect(await calls.workSpaces(anna, { boardId: '7' })).toEqual({ home: { id: '10001', key: 'PT', name: 'Platform Tools' }, spaces: [] });
    expect(asked).toEqual([
      'GET /rest/agile/1.0/board/7', 'GET /rest/api/3/project/search?maxResults=1&action=create&id=10001',
      'GET ' + TYPES, 'GET ' + TYPES + '/3',
    ]);
  });

  it('offers no default when the board space needs an extra field', async () => {
    const { calls, tools } = desk({ extra: true });
    expect(await calls.workSpaces(anna, { boardId: '7' })).toEqual({ home: null, spaces: [] });
    expect(tools.lines).toContainEqual({ step: 'home', fit: false });
  });

  it('offers a board space without a due date field for an undated item', async () => {
    const { calls } = desk({ dueField: false });
    expect((await calls.workSpaces(anna, { dated: false, boardId: '7' })).home?.key).toBe('PT');
  });

  it.each([{ boardId: '7' }, { boardId: '7', dated: true }])('requires a due date field for %j', async input => {
    const { calls, tools } = desk({ dueField: false });
    expect(await calls.workSpaces(anna, input)).toEqual({ home: null, spaces: [] });
    expect(tools.lines).toContainEqual({ step: 'home', fit: false });
  });

  it.each([403, 429, 503])('keeps the board space when the field read returns %i', async status => {
    const { calls, asked } = desk({ status });
    expect((await calls.workSpaces(anna, { boardId: '7' })).home?.key).toBe('PT');
    expect(asked.at(-1)).toBe('GET ' + TYPES + '/3');
  });

  it('names no space when the board has none, can not be read, or lies in a space that takes no work item from this person', async () => {
    for (const board of [{}, { location: {} }, { location: { projectId: 'x' } }, null, { location: { projectId: 10999 } }]) {
      const { calls } = desk({ board });
      expect([JSON.stringify(board), await calls.workSpaces(anna, { boardId: '7' })]).toEqual([JSON.stringify(board), { home: null, spaces: [] }]);
    }
    // The same question about a board in a space this person can use does name it.
    expect((await desk().calls.workSpaces(anna, { boardId: '7' })).home?.key).toBe('PT');
  });

  it('lists the spaces a person can make work in, and never puts a service desk first', async () => {
    const { calls, asked } = desk();
    const { home, spaces } = await calls.workSpaces(anna, { search: '' });
    expect(home).toBeNull();
    expect(spaces.map(({ key }) => key)).toEqual(['MKT', 'PT', 'AHD', 'SUP']);
    expect(spaces[0]).toEqual({ id: '10002', key: 'MKT', name: 'Marketing' });
    expect(asked).toEqual(['GET /rest/api/3/project/search?maxResults=50&action=create']);
    // A site that has service desks only still gets its list.
    const only = desk({ spaces: SPACES.filter(({ projectTypeKey }) => projectTypeKey === 'service_desk') });
    expect((await only.calls.workSpaces(anna, { search: '' })).spaces.map(({ key }) => key)).toEqual(['AHD', 'SUP']);
  });

  it('sends the search to Jira as text, up to 50 spaces come back', async () => {
    const { calls, asked } = desk();
    expect((await calls.workSpaces(anna, { search: '  desk ' })).spaces.map(({ key }) => key)).toEqual(['AHD', 'SUP']);
    expect(asked).toEqual(['GET /rest/api/3/project/search?maxResults=50&action=create&query=desk']);
    const many = desk({ spaces: Array.from({ length: 60 }, (_, n) => ({ id: String(n + 1), key: `K${n}`, name: `Space ${n}`, projectTypeKey: 'software' })) });
    expect((await many.calls.workSpaces(anna, { search: 'a&b #1' })).spaces).toHaveLength(0);
    expect(many.asked[0]).toBe('GET /rest/api/3/project/search?maxResults=50&action=create&query=a%26b%20%231');
    expect((await many.calls.workSpaces(anna, { search: 'space' })).spaces).toHaveLength(50);
  });

  it('refuses what it does not understand, before it asks Jira', async () => {
    const { calls, asked } = desk();
    const inputs = [undefined, null, 5, [], {}, { search: 5 }, { search: 'a'.repeat(201) }, { boardId: 7 }, { boardId: '7/../1' }, { boardId: '' }, { boardId: '7', search: '' }, { search: '', projectId: '1' },
      { boardId: '7', dated: 'false' }, { boardId: '7', dated: undefined }, { boardId: '7', dated: false, extra: true }, { search: '', dated: true },
    ];
    for (const input of inputs) expect([JSON.stringify(input), await said(() => calls.workSpaces(anna, input))]).toEqual([JSON.stringify(input), WRONG]);
    expect(asked).toEqual([]);
  });

  it('wants a person on a Jira site, and passes on the request for access as Forge threw it', async () => {
    const { calls, tools, asked } = desk();
    expect(await said(() => calls.workSpaces(() => ({ ...ANNA, site: '' }), { search: '' }))).toBe('Open the page on your Jira site.');
    expect(asked).toEqual([]);
    tools.jira.before = () => {
      throw authenticationError();
    };
    await expect(calls.workSpaces(anna, { search: '' })).rejects.toMatchObject({ name: 'NEEDS_AUTHENTICATION_ERR' });
  });

  it('says one plain sentence when Jira does not give the list or gives a space we can not read', async () => {
    const refused = desk();
    refused.tools.jira.before = () => reply(403, {});
    expect(await said(() => refused.calls.workSpaces(anna, { search: '' }))).toBe('Could not read the spaces. Try again.');
    const odd = desk({ spaces: [{ id: '1', key: 'lower', name: 'Odd', projectTypeKey: 'software' }] });
    expect(await said(() => odd.calls.workSpaces(anna, { search: '' }))).toBe('We could not read this space. Pick another space.');
  });
});
