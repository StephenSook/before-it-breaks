import { renderToStaticMarkup } from 'react-dom/server';
import { expect, it, vi } from 'vitest';
import { View } from '../src/App.tsx';
import { bridgeCalls } from '../src/calls.ts';
import { reach, type Reached } from './states.ts';

const draw = ({ flow, site }: Reached) => renderToStaticMarkup(<View state={flow.state} flow={flow} site={site} />);
const start = (invoke: () => Promise<unknown>) => reach('film', 'open', { wrap: () => bridgeCalls(invoke) });

it('opens the list on request and shows each work item as a link with its verdict', async () => {
  const invoke = vi.fn().mockResolvedValue({ rows: [{ key: 'WORK-3', word: 'SAME ANSWER' }, { key: 'WORK-2', word: 'DIFFERENT ANSWER' }], left: 1 });
  const run = await start(invoke);
  expect(draw(run)).toContain('class="link">Receipts</button>');
  expect(invoke).not.toHaveBeenCalled();
  await run.flow.toReceipts();
  expect(invoke).toHaveBeenCalledExactlyOnceWith('receiptItems', {});
  const html = draw(run);
  expect(html).toContain('Your receipts in Jira');
  expect(html).toContain('From Teamwork Graph, read as you.');
  expect(html).toMatch(/<button[^>]*class="link[^"]*"[^>]*>.*?WORK-3.*?<\/button>.*?SAME ANSWER.*?WORK-2.*?DIFFERENT ANSWER/);
  expect(html).toContain('1 not shown yet.');
  expect(html).toContain('>Back<');
});

it('shows the empty sentence only after a complete read', async () => {
  const run = await start(async () => ({ rows: [], left: 0 }));
  await run.flow.toReceipts();
  expect(draw(run)).toContain('No work item has one of our receipts yet.');
  expect(draw(run)).not.toContain('not shown yet');
});

it('shows the graph failure in place of an empty list', async () => {
  const say = 'Teamwork Graph is not available to this app on this site.';
  const run = await start(async () => ({ rows: [], left: 0, say }));
  await run.flow.toReceipts();
  expect(draw(run)).toContain(say);
  expect(draw(run)).not.toContain('No work item');
});

it('keeps a partial read distinct from an empty list', async () => {
  const run = await start(async () => ({ rows: [], left: 2 }));
  await run.flow.toReceipts();
  expect(draw(run)).toContain('2 not shown yet.');
  expect(draw(run)).not.toContain('No work item');
});
