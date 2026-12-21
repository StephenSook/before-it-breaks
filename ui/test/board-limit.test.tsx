import { renderToStaticMarkup } from 'react-dom/server';
import { expect, it } from 'vitest';
import { View } from '../src/App.tsx';
import { reach } from './states.ts';

it('says which boards it checked when the board search reached its limit', async () => {
  const note = 'We checked only the first 200 boards.';
  const answer = { none: 'empty-site' as const, searchNote: note, passedOver: 0, notAsked: 0 };
  const run = await reach('film', 'pick', { held: true, calls: inner => ({ ...inner, bestInput: async () => answer }) });
  expect(run.flow.state.stop).toMatchObject({ kind: 'no-input', none: 'empty-site', checked: note });
  const html = renderToStaticMarkup(<View state={run.flow.state} site={run.site} flow={run.flow} />);
  expect(html).toContain(`${note} None of them has a backlog with work in it.`);
  expect(html).not.toContain('This Jira has no backlog');
});
