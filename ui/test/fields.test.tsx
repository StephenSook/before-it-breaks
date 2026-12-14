import { renderToStaticMarkup } from 'react-dom/server';
import { expect, it } from 'vitest';
import { View } from '../src/App.tsx';
import { fieldSize } from '../src/DotField.tsx';
import { reach } from './states.ts';

it.each([50, 51, 60, 4641, 10_000])('shows the share returned for %i items', (total) => {
  const { filled, slots } = fieldSize(50, total, false);
  expect(Math.abs(filled / slots - 50 / total)).toBeLessThan(1 / slots);
  expect(fieldSize(total, total, true)).toEqual({ filled: total, slots: total });
  expect(fieldSize(total - 1, total, false).filled).toBe(slots - 1);
  if (total === 60) expect(slots - filled).toBe(10);
});

it('draws only answers that arrived and updates the fourth field during the count', async () => {
  const { flow, site } = await reach('film', 'verdict');
  const proof = flow.state.proof!;
  const view = () => renderToStaticMarkup(<View flow={flow} state={flow.state} site={site} />);
  expect(view().match(/<canvas/g)).toHaveLength(4);
  flow.state.said = { text: '', n: 0 };
  proof.verdict = null;
  proof.counted = 27;
  proof.countDone = false;
  proof.asking = 'walk';
  const partial = view();
  expect(partial).toContain('Asking your Jira');
  expect(partial).toContain('<p class="num">27</p>');
  expect(partial).not.toContain('Same answer');
  proof.reads = { old: proof.reads.old! };
  proof.counted = null;
  proof.asking = 'swap';
  expect(view().match(/<canvas/g)).toHaveLength(1);
});

it('keeps timing visible between the three reads and the verdict', async () => {
  const { flow, site } = await reach('film', 'verdict');
  const proof = flow.state.proof!;
  proof.verdict = null;
  flow.state.said = { text: '', n: 0 };
  for (const step of ['old2', 'old3', 'swap2', 'new2', 'finish'] as const) {
    proof.asking = step;
    const markup = renderToStaticMarkup(<View flow={flow} state={flow.state} site={site} />);
    expect(markup).toContain('Asking your Jira');
    expect(markup).toContain('class="seconds"');
    expect(markup).not.toContain('Same answer');
  }
});
