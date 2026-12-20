import { readFileSync } from 'node:fs';
import { Window } from 'happy-dom';
import { act, StrictMode } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { parse } from 'yaml';
import { View } from '../src/App.tsx';
import type { PageSite } from '../src/site.ts';
import { reach, type Reached } from './states.ts';

const scan = 'Ask the agent';
const check = 'Ask the agent about this check';
const failed = 'Rovo did not open. Try Ask Rovo in the top bar.';
const isEnabled = vi.fn<() => Promise<boolean>>();
const open = vi.fn<typeof import('@forge/bridge').rovo.open>();
const target = { type: 'forge', agentName: 'Before It Breaks', agentKey: 'calls-agent' };
let browser: Window;
let root: Root;
let page: HTMLElement;
let site: PageSite;

beforeEach(() => {
  // Keep Node's file URLs for the test cases and give the page its own window.
  browser = new Window();
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  vi.stubGlobal('window', browser);
  vi.stubGlobal('document', browser.document);
  vi.stubGlobal('ResizeObserver', browser.ResizeObserver);
  vi.stubGlobal('cancelAnimationFrame', browser.cancelAnimationFrame);
  vi.stubGlobal('matchMedia', () => ({ matches: false }));
  isEnabled.mockReset().mockResolvedValue(true);
  open.mockReset().mockResolvedValue(undefined);
  page = document.createElement('div');
  page.id = 'root';
  document.body.append(page);
  root = createRoot(page);
});

afterEach(async () => {
  await act(() => root.unmount());
  await browser.happyDOM.close();
  vi.unstubAllGlobals();
});

// Load the real page settings. Leave the opening animation and the Jira frame out of the test.
async function load(withRovo = true) {
  vi.resetModules();
  vi.doMock('@forge/bridge', () => ({
    view: { getContext: async () => ({}) },
    ...(withRovo ? { rovo: { isEnabled, open } } : {}),
  }));
  vi.doMock('../src/start.tsx', () => ({
    startPage: (_root: HTMLElement, _calls: unknown, settings: PageSite) => { site = settings; },
  }));
  await import('../src/main.tsx');
}

async function show({ flow }: Reached) {
  await act(async () => {
    root.render(<StrictMode><View state={flow.state} flow={flow} site={site} /></StrictMode>);
  });
}

async function click(label: string) {
  const buttons = [...page.querySelectorAll('button')].filter(button => button.textContent === label);
  expect(buttons).toHaveLength(1);
  expect(buttons[0]!.classList.contains('act-main')).toBe(false);
  await act(async () => buttons[0]!.click());
}

it.each(['off', 'rejected', 'thrown', 'missing'])('stays quiet on both screens when the site check is %s', async reason => {
  if (reason === 'off') isEnabled.mockResolvedValue(false);
  if (reason === 'rejected') isEnabled.mockRejectedValue(new Error('Unavailable'));
  if (reason === 'thrown') isEnabled.mockImplementation(() => { throw new Error('Unavailable'); });
  await load(reason !== 'missing');
  for (const step of ['find', 'verdict'] as const) {
    await show(await reach('film', step));
    expect(page.querySelector('main')?.dataset.place).toBe(step === 'find' ? 'find:found' : 'prove');
    expect(page.textContent).not.toContain(scan);
    expect(page.textContent).not.toContain(failed);
    expect(page.textContent).not.toContain('Unavailable');
  }
  expect(isEnabled).toHaveBeenCalledTimes(reason === 'missing' ? 0 : 1);
  expect(open).not.toHaveBeenCalled();
  // A new page can see the button again.
  isEnabled.mockResolvedValue(true);
  await load();
  await show(await reach('film', 'find'));
  expect(page.textContent).toContain(scan);
});

it('checks once and waits for a yes before offering the sample check', async () => {
  let answer!: (enabled: boolean) => void;
  isEnabled.mockReturnValue(new Promise(resolve => { answer = resolve; }));
  await load();
  await show(await reach('film', 'find'));
  expect(page.textContent).not.toContain(scan);
  await act(async () => answer(true));
  expect(open).not.toHaveBeenCalled();
  await click(scan);
  expect(open.mock.calls).toEqual([[{ ...target, prompt: 'Check the sample app on my Jira and give me the receipt.' }]]);
  await show(await reach('film', 'verdict'));
  expect(page.textContent).toContain(check);
  expect(isEnabled).toHaveBeenCalledTimes(1);
});

it('asks what breaks next for a personal app', async () => {
  await load();
  const run = await reach('film', 'find');
  await run.flow.scan({ kind: 'files', files: [{ path: 'app.js', text: '' }] });
  expect(run.flow.state.sample).toBe(false);
  await show(run);
  await click(scan);
  expect(open.mock.calls).toEqual([[{ ...target, prompt: 'What breaks next in my app?' }]]);
});

it.each([['film', 'SAME'], ['different', 'DIFFERENT'], ['data-moved', 'NOT PROVEN']] as const)(
  'asks about the full proof id for %s', async (name, result) => {
    await load();
    const run = await reach(name, 'verdict');
    const proof = run.flow.state.proof!;
    expect(proof.verdict?.result).toBe(result);
    expect(proof.proofId).toMatch(/^[0-9a-f-]{36}$/);
    await show(run);
    await click(check);
    const prompt = `Explain the check with proof id ${proof.proofId}. Repeat the result word, the four counts and the receipt link.`;
    expect(open.mock.calls).toEqual([[{ ...target, prompt }]]);
  },
);

it('opens the agent named in the manifest', async () => {
  const manifest = parse(readFileSync(new URL('../../app/manifest.yml', import.meta.url), 'utf8'));
  await load();
  await show(await reach('film', 'find'));
  await click(scan);
  const [payload] = open.mock.calls[0]!;
  if (payload.type !== 'forge') throw new Error('Missing agent');
  const { agentKey, agentName } = payload;
  expect(manifest.modules['rovo:agent']).toContainEqual(expect.objectContaining({ key: agentKey, name: agentName }));
});

it('gives one way to open the chat by hand if the click fails', async () => {
  open.mockRejectedValueOnce(new Error('Private details'));
  await load();
  const run = await reach('film', 'verdict');
  run.flow.state.practice = { batchId: 'batch-1', made: 60, ready: true };
  await show(run);
  expect(page.textContent).toContain('Remove the practice items');
  await click(check);
  expect(page.querySelector('[role="alert"]')?.textContent).toBe(failed);
  expect(page.textContent).not.toContain('Private details');
  await click(check);
  expect(page.textContent).not.toContain(failed);
});
