import { CHECKER_URL, type Receipt } from '@bib/contracts';
import { Window } from 'happy-dom';
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { describe, expect, it, vi } from 'vitest';
import { SHOWCASE } from '../../web/recorded.ts';
import { engine } from '../../web/tests/samples.ts';
import { longDay } from '../../web/verify.ts';
import { View } from '../src/App.tsx';
import { NEXT, PRACTICE } from '../src/words.ts';
import { listening, reach, type Reached } from './states.ts';

const label = 'See a recorded check';

it('dates the sample by the signed day in UTC', () => {
  const receipt = engine()<Receipt>('short_decode', SHOWCASE);
  expect(receipt.keyName).toBe('bib1');
  expect(PRACTICE.earlier).toBe('Sample, ' + longDay(receipt.madeAt));
});

async function openRecording({ flow, site }: Reached, asked: string[], main: string) {
  // Keep file URLs for the test data. Only the page needs a window.
  const browser = new Window();
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  vi.stubGlobal('window', browser);
  vi.stubGlobal('document', browser.document);
  vi.stubGlobal('ResizeObserver', browser.ResizeObserver);
  vi.stubGlobal('cancelAnimationFrame', browser.cancelAnimationFrame);
  const page = document.createElement('div');
  const root = createRoot(page);
  const open = vi.fn();
  try {
    await act(async () => root.render(<View state={flow.state} flow={flow} site={{ ...site, open }} />));
    const buttons = [...page.querySelectorAll<HTMLButtonElement>('.acts button')];
    const primary = buttons.filter(button => button.classList.contains('act-main'));
    expect(primary).toHaveLength(1);
    const recording = main === label ? primary : buttons.filter(button => button.textContent === label);
    expect(recording).toHaveLength(1);
    expect(asked).toContain('bestInput');
    asked.length = 0;
    await act(async () => recording[0]!.click());
    expect(open).toHaveBeenCalledExactlyOnceWith(CHECKER_URL + SHOWCASE);
    expect(asked).toEqual([]);
    expect(primary[0]!.textContent).toBe(main);
    expect(recording[0]!.textContent).toBe(label);
    if (main === label) expect(page.textContent).toContain(PRACTICE.earlier);
    else expect(buttons.indexOf(recording[0]!)).toBeGreaterThan(buttons.indexOf(primary[0]!));
  } finally {
    await act(() => root.unmount());
    await browser.happyDOM.close();
    vi.unstubAllGlobals();
  }
}

it.each(['no-backlog', 'empty-site', 'no-delete'] as const)('opens the home page receipt when no space can take items (%s)', async play => {
  const asked: string[] = [];
  const run = await reach(play, 'pick', { sample: true, noSpace: true, calls: listening(asked) });
  await openRecording(run, asked, label);
});

describe.each([true, false])('when practice is available (sample %s)', sample => {
  it.each(['empty-site', 'one-page', 'too-big', 'too-slow'] as const)('offers the recording after practice for %s', async none => {
    const asked: string[] = [];
    const run = await reach('film', 'pick', {
      sample, held: !sample,
      calls: inner => listening(asked)({ ...inner, bestInput: async () => ({ none }) }),
    });
    expect(run.flow.state.stop).toEqual({ kind: 'no-input', none });
    await openRecording(run, asked, NEXT.practice);
  });
});

it('keeps the recording available for a pull request with one page', async () => {
  const asked: string[] = [];
  const run = await reach('one-page', 'open', { calls: listening(asked) });
  await run.flow.scan({ kind: 'pull-request', url: 'https://github.com/org/project/pull/21' });
  await run.flow.toPick();
  expect(run.flow.state.scan?.pullRequest).toBeDefined();
  await openRecording(run, asked, NEXT.practice);
});

it('offers the recording when practice cannot help', async () => {
  const asked: string[] = [];
  const run = await reach('one-page', 'find', { calls: listening(asked) });
  const { scan, callId } = run.flow.state;
  const entry = scan!.report.entries[callId!]!;
  scan!.report.entries[callId!] = { ...entry, params: [{ name: 'sprint', kind: 'sprint' }] };
  await run.flow.toPick();
  await openRecording(run, asked, NEXT['other-app']);
});

it('offers the recording after the option to finish a batch', async () => {
  const asked: string[] = [];
  const mine = { batchId: 'batch-1', projectId: '10000', name: 'Demo', made: 12, ready: false, closing: false };
  const run = await reach('one-page', 'pick', {
    calls: inner => listening(asked)({ ...inner, practiceSpaces: async () => ({ spaces: [], mine }) }),
  });
  await openRecording(run, asked, PRACTICE.finish);
});
