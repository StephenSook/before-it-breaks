import { renderToStaticMarkup } from 'react-dom/server';
import { expect, it } from 'vitest';
import { catalogue } from '@bib/catalogue';
import { loadEngine } from '@bib/engine';
import { groupCalls, headline } from '../src/flow.ts';
import { removalDay } from '../src/schedule.ts';
import { View } from '../src/App.tsx';
import { countWords } from '../src/words.ts';
import { reach } from './states.ts';

async function scanOffset(path: string) {
  const engine = await loadEngine();
  const text = "import api, { route } from '@forge/api';\n" +
    'export async function read(boardId, id, startAt) {\n' +
    '  const res = await api.asUser().requestJira(route`' + path + '?startAt=${startAt}&maxResults=50`);\n' +
    '  return (await res.json()).issues;\n}';
  const report = engine.scan([{ path: 'src/read.js', text }]);
  expect(report.calls).toHaveLength(1);
  expect(report.calls[0]!.alreadyMoved).toBeUndefined();
  return report;
}

it.each([
  ['/rest/software/1.0/board/${boardId}/backlog', null],
  ['/rest/software/1.0/board/${id}/backlog', null],
  ['/rest/software/1.0/board/7/backlog', null],
  ['/rest/api/3/search/jql', null],
  ['/rest/agile/1.0/board/${id}/backlog', '2027-01-30'],
] as const)('classifies the scanned paging address %s', async (path, date) => {
  const report = await scanOffset(path);
  const call = report.calls[0]!;
  expect(call.call.path).toBe(path.replace('$', ''));
  const { entries } = catalogue;
  expect(removalDay(entries, call)).toBe(date);
  const groups = groupCalls(report.calls, entries);
  expect(date ? groups.retiring : groups.paging).toEqual([call]);
  expect(headline(report, entries, Date.UTC(2026, 11, 19), false)).toContain(date ? '30 January 2027' : 'Already moved');
});

it('uses neutral paging advice for boards, including a group with a search', async () => {
  const { flow, site } = await reach('offset-search', 'find');
  const state = structuredClone(flow.state);
  state.said.text = '';
  const search = state.scan!.report.calls[0]!;
  const board = (await scanOffset('/rest/software/1.0/board/${id}/backlog')).calls[0]!;
  state.callId = board.id;
  for (const calls of [[board], [board, search]]) {
    state.scan!.report.calls = calls;
    const page = renderToStaticMarkup(<View state={state} flow={flow} site={site} />);
    expect(page).toContain('The new address uses nextPageToken for paging.');
    expect(page).not.toMatch(/new search ignores|first page today|30 January 2027|Old address/);
  }
});

it('keeps the offset repair but only counts the old address as retiring', async () => {
  const { flow, site } = await reach('offset-search', 'find');
  const state = structuredClone(flow.state);
  const report = state.scan!.report;
  const offset = report.calls[0]!;
  expect(offset).toMatchObject({
    call: { method: 'GET', entryId: 'GET /rest/api/3/search', path: '/rest/api/3/search/jql' },
    params: { startAt: { kind: 'moves-in-loop' } },
  });
  expect(offset.alreadyMoved).toBeUndefined();
  const draw = () => renderToStaticMarkup(<View state={state} flow={flow} site={site} />);
  expect(state.said.text).toContain('1 of 3 Jira calls stops working on 30 January 2027.');
  expect(draw()).toContain('Already moved, still paging with startAt');
  expect(draw()).toContain('The new search ignores startAt. You may get only the first page today.');
  expect(draw()).not.toContain('1 May 2025');
  expect(draw()).toContain('30 January 2027');

  state.said.text = '';
  state.gone = true;
  expect(draw()).toContain('1 of 3 Jira calls is being retired.');
  state.gone = false;
  report.calls = [offset];
  expect(draw()).not.toMatch(/being retired|stops working|past its date|total is gone/);
  expect(draw()).toContain('Already moved, still paging with startAt');
  // The same loop at the old address still counts.
  offset.call.path = '/rest/api/3/search';
  expect(draw()).toContain('past its date, 1 May 2025');
  expect(draw()).not.toContain('Already moved');
  // A replacement that reuses the old path cannot show that the call moved.
  const entries = site.entries.map((entry) => entry.id === offset.call.entryId && entry.replacement
    ? { ...entry, replacement: { ...entry.replacement, path: offset.call.path } }
    : entry);
  expect(renderToStaticMarkup(<View state={state} flow={flow} site={{ ...site, entries }} />)).toContain('past its date, 1 May 2025');
});

it('keeps the offset search on the normal repair path without the old date', async () => {
  const { flow, site } = await reach('offset-search', 'verdict');
  expect(flow.state.repair).toMatchObject({ kind: 'patched', diff: expect.stringContaining('nextPageToken') });
  const page = renderToStaticMarkup(<View state={flow.state} flow={flow} site={site} />);
  expect(page).toContain('Same answer');
  expect(page).not.toContain('1 May 2025');
});

it('separates calls already moved from those that stop', async () => {
  const { flow, site } = await reach('film', 'find');
  const state = structuredClone(flow.state);
  state.said.text = '';
  const report = state.scan!.report;
  const original = report.calls[0]!;
  const moved = { ...original, id: 'moved', alreadyMoved: true, file: 'list.js' };
  report.calls = [original, moved];
  const draw = () => renderToStaticMarkup(<View state={state} flow={flow} site={site} />);
  const title = 'Already moved, and the total is gone';
  expect(draw()).toContain(title);
  expect(draw()).toContain(`1 of ${report.otherAtlassianCalls + 2} Jira calls`);
  expect(draw().indexOf(title)).toBeLessThan(draw().indexOf('list.js'));
  report.calls = [moved];
  state.callId = moved.id;
  expect(draw()).toContain(title);
  expect(draw()).not.toContain('stops working');
});

it('shows the two numbers beside the repair and no receipt', async () => {
  const { flow, site } = await reach('film', 'verdict');
  const state = structuredClone(flow.state);
  state.said.text = '';
  state.scan!.report.calls[0]!.alreadyMoved = true;
  const proof = state.proof!;
  proof.moved = { result: 'differs', app: 50, counted: 4641, repaired: 4641 };
  const draw = () => renderToStaticMarkup(<View state={state} flow={flow} site={site} />);
  expect(draw()).toContain('Your app says 50. We counted 4,641.');
  expect(draw()).toContain('Repaired: 4,641.');
  expect(draw()).not.toMatch(/SAME ANSWER|receipt/i);
  expect(countWords(draw().replace(/<[^>]+>/g, ' '))).toBeLessThanOrEqual(40);
  proof.moved = { result: 'NOT PROVEN', why: 'Try a list with more than one page.' };
  expect(draw()).toContain('NOT PROVEN');
  expect(draw()).toContain('Try a list with more than one page.');
});
