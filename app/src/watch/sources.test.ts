import { describe, expect, it } from 'vitest';
import replay from './december.json' with { type: 'json' };
import { compare, feedIndex, noticeText, specIndex, specifications } from './sources.ts';

const when = '2026-12-13T22:25:05Z';
const calls = (paths: object) => specIndex({ openapi: '3.0.1', paths });

describe('December public spec excerpts', () => {
  const expected = {
    'jira-software': [
      'board/{boardId}/backlog', 'board/{boardId}/epic/none/issue', 'board/{boardId}/epic/{epicId}/issue',
      'board/{boardId}/issue', 'board/{boardId}/sprint/{sprintId}/issue', 'epic/none/issue',
      'epic/{epicIdOrKey}/issue', 'sprint/{sprintId}/issue',
    ].map(path => 'GET /rest/agile/1.0/' + path),
    'jira-platform-v3': [
      'POST /rest/api/3/expression/evaluate',
      'PUT /rest/api/3/workflow/rule/config',
      'PUT /rest/api/3/workflow/rule/config/delete',
    ],
    bitbucket: ['PUT /repositories/{workspace}/{repo_slug}/branching-model/settings'],
  };
  for (const name of Object.keys(expected) as (keyof typeof expected)[]) {
    const { from, to, before, after } = replay[name];
    it(name + ' from ' + from + ' to ' + to, () => {
      const newer = calls(after);
      const older = name === 'bitbucket' ? specIndex({ swagger: '2.0', paths: before }) : calls(before);
      const changes = compare(name, older, newer, when);
      expect(changes.map(c => c.key).sort()).toEqual(expected[name].sort());
      for (const c of changes) {
        expect(c.url).toBe(specifications[name]);
        expect(c.observedAt).toBe(when);
        expect(c.words).toBeTruthy();
        expect(c.status).toBe('waits for a person');
        if (name === 'jira-software') expect(c.after?.date).toBe('2027-01-30');
        else if (c.key.startsWith('POST')) expect(c.after?.date).toBe('2027-06-07');
        else expect(c.kind).toBe('withdrawn');
      }
      expect(compare(name, newer, newer, when)).toEqual([]);
    });
  }

  it('does not turn search limits, a manifest change or Connect messaging into retirements', () => {
    const index = feedIndex(replay.changes);
    expect(Object.keys(index.items)).toHaveLength(replay.changes.length);
    expect(compare('feed', feedIndex([]), index, when)).toEqual([]);
    expect(noticeText(replay.changes.find(c => c.key === 'CHANGE-3601')?.description)).toContain('2027-01-05');
    expect(noticeText({ type: 'date', attrs: { timestamp: 'bad' } })).toBe('date unknown');
  });
});

const notice = (words: string, key = 'CHANGE-1') => ({
  key, summary: 'API retirement', type: 'Deprecation Notice', date: '2022-01-01',
  description: { type: 'doc', content: [{ type: 'text', text: 'GET /old' }] },
  moreDetails: { type: 'doc', content: [{ type: 'text', text: words }] },
});
it('shows the edited words from deep in moreDetails when the retirement date is unchanged', () => {
  const read = (path: string) => feedIndex([{
    ...notice('Unchanged text. '.repeat(60) + 'Use GET /' + path + '.'),
    description: notice('Will be removed on 2027-04-02.').moreDetails,
  }]);
  const before = read('one');
  const after = read('two');
  const edits = compare('feed', before, after, when);
  expect(edits).toHaveLength(1);
  expect(edits[0]?.kind).toBe('edited words');
  expect(edits[0]?.before?.words).toContain('Use GET /one.');
  expect(edits[0]?.after?.words).toContain('Use GET /two.');
  expect(edits[0]?.words).toBe(edits[0]?.after?.words);
  expect(edits[0]!.words.length).toBeLessThanOrEqual(460);
  expect(compare('feed', after, after, when)).toEqual([]);
});

it('sees late keys, in-place edits in the second half, date moves and withdrawals', () => {
  const old = notice('Will be removed on 2027-04-02.');
  const before = feedIndex([old]);
  const changes = (changes: unknown[]) => compare('feed', before, feedIndex(changes), when);
  expect(changes([{ ...old, date: '2030-01-01' }])).toEqual([]);
  expect(changes([old, notice('Date unknown.', 'CHANGE-2')])).toMatchObject([{ kind: 'new retirement', key: 'CHANGE-2' }]);
  expect(changes([notice('Will be removed on 2027-04-02. Use the next call.')])).toMatchObject([{ kind: 'edited words' }]);
  expect(changes([notice('Will be removed on 2027-04-03.')])).toMatchObject([{
    kind: 'moved date', before: { date: '2027-04-02' }, after: { date: '2027-04-03' },
    url: 'https://developer.atlassian.com/changelog/#CHANGE-1',
  }]);
  expect(changes([notice('Deprecation has been withdrawn.')])[0]?.kind).toBe('withdrawn');
  expect(changes([])[0]?.kind).toBe('withdrawn');
  expect(changes([notice('Will be removed on 2027-02-31.')])[0]?.after?.date).toBeNull();
});
