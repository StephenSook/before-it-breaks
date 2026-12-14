import { renderToStaticMarkup } from 'react-dom/server';
import { expect, it } from 'vitest';
import { View } from '../src/App.tsx';
import { countWords } from '../src/words.ts';
import { reach } from './states.ts';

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
