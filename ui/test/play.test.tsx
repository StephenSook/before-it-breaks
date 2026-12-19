import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { View } from '../src/App.tsx';
import type { Backend } from '../src/calls.ts';
import { PLAY_MS, playsWhole } from '../src/flow.ts';
import { pastAnswers, reach, type Reached } from './states.ts';

const html = ({ flow, site }: Reached): string => renderToStaticMarkup(<View state={flow.state} flow={flow} site={site} />);

/** Every call that reaches the backend, by its name and, for a read, by which read it is. */
function listening(asked: string[]): (inner: Backend) => Backend {
  return (inner) =>
    new Proxy(inner, {
      get: (target, name: string) => {
        const call = target[name as keyof Backend] as ((input: { which?: string }) => unknown) | undefined;
        if (typeof call !== 'function') return call;
        return (input: { which?: string }) => (asked.push(input.which === undefined ? name : `${name} ${input.which}`), call(input));
      },
    });
}

describe('one press plays the whole proof', () => {
  it('lights the answers in their order, shows both tests, and ends on the receipt', async () => {
    const asked: string[] = [];
    const run = await reach('film', 'verdict', { calls: listening(asked) });
    const { flow } = run;
    const said: string[] = [];
    let heard = flow.state.said.n;
    flow.subscribe(() => {
      if (flow.state.said.n === heard) return;
      heard = flow.state.said.n;
      said.push(flow.state.said.text);
    });
    expect(playsWhole(flow.state)).toBe(true);
    const before = asked.length;
    const playing = flow.playAll();
    expect(flow.state.tour).toEqual({ at: 'answers', frame: 'old' });
    for (const frame of ['swap', 'new', 'walk']) {
      await run.pass(PLAY_MS.answer);
      expect(flow.state.tour).toEqual({ at: 'answers', frame });
    }
    await run.pass(PLAY_MS.answer);
    expect(flow.state.tour).toEqual({ at: 'tests' });
    expect(flow.state.proof?.hidden).toMatchObject({ at: 0, tests: [{ what: 'item', caught: true }, { what: 'count', caught: true }] });
    await run.pass(PLAY_MS.test);
    expect(flow.state.proof?.hidden).toMatchObject({ at: 1 });
    expect(flow.state.stage).toBe('prove');
    await run.pass(PLAY_MS.test);
    await playing;
    expect(flow.state).toMatchObject({ stage: 'receipt', tour: null });
    expect(flow.state.proof?.hidden).toBeNull();
    expect(said).toEqual([
      'App today: 4,641.',
      'New address, no repair: no total, 50 rows.',
      'Repaired: 4,641.',
      'Counted one by one: 4,641.',
      'We hid DEMO-1. Both totals stayed at 4,641. The item check noticed. Caught.',
      '', // Clear the item key when its test leaves the live region.
      'We played the count back one lower. Caught.',
      'Who can check this? Any phone can check it.',
    ]);
    // The whole run asked the backend for one thing: the reading that both tests are played from. Nothing is written.
    expect(asked.slice(before)).toEqual(['runStep control']);
  });

  it('stops where it is when the person presses Stop, and no later beat comes', async () => {
    const run = await reach('film', 'verdict');
    const { flow } = run;
    const playing = flow.playAll();
    await run.pass(PLAY_MS.answer);
    flow.stopPlay();
    expect(flow.state).toMatchObject({ stage: 'prove', tour: null });
    await run.pass(PLAY_MS.answer * 10 + PLAY_MS.test * 3);
    await playing;
    expect(flow.state).toMatchObject({ stage: 'prove', tour: null });
    expect(flow.state.proof?.hidden).toBeNull();
  });

  it('gives a pick its own answer, and never the late answer of the test that was stopped', async () => {
    // Each reading for a test waits here until the test lets it go, so the two can come back in either order.
    const waiting: (() => void)[] = [];
    const run = await reach('film', 'verdict', { calls: (inner) => ({ ...inner, runStep: async (input) => (input.which === 'control' && (await new Promise<void>((go) => waiting.push(go))), inner.runStep(input)) }) });
    const { flow } = run;
    void flow.playAll();
    await pastAnswers(run);
    expect(flow.state.proof?.hidden).toBe('asking');
    flow.stopPlay();
    void flow.hideOne(7);
    await run.pass(0);
    expect(waiting).toHaveLength(2);
    // The stopped reading comes back first. It is nobody's any more, so the pick keeps waiting for its own.
    waiting[0]!();
    await run.pass(0);
    expect(flow.state.proof?.hidden).toBe('asking');
    waiting[1]!();
    await run.pass(0);
    expect(flow.state.proof?.hidden).toMatchObject({ at: 0, picked: 7, tests: [{ what: 'item', position: 7, key: 'DEMO-7' }] });
    expect(flow.state.tour).toBeNull();
  });

  it('asks for no second reading when the test on the screen is put back while it plays', async () => {
    let readings = 0;
    const run = await reach('film', 'verdict', { calls: (inner) => ({ ...inner, runStep: (input) => ((readings += input.which === 'control' ? 1 : 0), inner.runStep(input)) }) });
    const { flow } = run;
    const playing = flow.playAll();
    await pastAnswers(run);
    expect(flow.state.proof?.hidden).toMatchObject({ at: 0 });
    flow.putBack();
    await run.pass(PLAY_MS.test);
    await run.pass(PLAY_MS.test);
    await playing;
    expect(readings).toBe(1);
    expect(flow.state).toMatchObject({ stage: 'prove', tour: null });
    expect(flow.state.proof?.hidden).toBeNull();
  });

  it('stops before the receipt when the replay returned no test', async () => {
    const run = await reach('film', 'verdict', { calls: (inner) => ({ ...inner, runStep: async (input) => (input.which === 'control' ? { ...(await inner.runStep(input)), controls: [] } : inner.runStep(input)) }) });
    const playing = run.flow.playAll();
    await pastAnswers(run);
    await run.pass(PLAY_MS.test);
    await playing;
    expect(run.flow.state).toMatchObject({ stage: 'prove', tour: null, said: { text: 'Could not replay this test.' } });
  });

  it('ends calmly on the result when the test can not be shown again', async () => {
    const run = await reach('tests-used-up', 'verdict');
    const { flow } = run;
    const playing = flow.playAll();
    await pastAnswers(run);
    await playing;
    expect(flow.state).toMatchObject({ stage: 'prove', tour: null, stop: null });
    expect(flow.state.proof).toMatchObject({ hidden: null, testSays: 'This check has shown its test 3 times. Run a new check to see it again.' });
  });

  it('is offered only for one plain SAME ANSWER whose tests were caught', async () => {
    expect(playsWhole((await reach('film', 'verdict')).flow.state)).toBe(true);
    for (const play of ['asks-as-app', 'call-only', 'different', 'control-not-caught', 'old-call-gone'] as const) {
      const run = await reach(play, 'verdict');
      expect(playsWhole(run.flow.state), play).toBe(false);
      await run.flow.playAll();
      expect(run.flow.state.tour, play).toBeNull();
    }
    // A repair that was broken on purpose and a check that asked Jira nothing are never played as a proof.
    const broken = await reach('film', 'verdict', { sample: true });
    await broken.flow.plant('lost-row');
    expect(playsWhole(broken.flow.state)).toBe(false);
    const played = await reach('film', 'verdict');
    await played.flow.playSwitchOff();
    expect(playsWhole(played.flow.state)).toBe(false);
  });
});

describe('the screen of the one press', () => {
  it('has one clear button beside the single steps', async () => {
    const page = html(await reach('film', 'verdict'));
    // Its name is in it as text. Where the row is full it is drawn as a picture, and then the same name is read out and shown on hover.
    expect(page).toContain('<button type="button" class="act act-play" title="Play the proof"><span>Play the proof</span></button>');
    expect(page).toContain('>Test it: hide one item</button>');
    expect(page).toContain('<button type="button" class="act act-main">See the change</button>');
    for (const play of ['asks-as-app', 'call-only'] as const) expect(html(await reach(play, 'verdict')), play).not.toContain('Play the proof');
    expect(html(await reach('tests-used-up', 'verdict').then(async (run) => (await run.flow.hideOne(), run)))).not.toContain('Play the proof');
  });

  it('shows one answer at a time, then each test, with Stop as the only way out', async () => {
    const run = await reach('film', 'verdict');
    void run.flow.playAll();
    const first = html(run);
    expect(first).toMatch(/<div class="answers" data-tour="answers">/);
    expect(first.match(/data-now="true"/g)).toHaveLength(1);
    expect(first).toMatch(/<figure class="answer-box" data-which="old"[^>]*data-now="true"/);
    expect(first.match(/<button /g)).toHaveLength(1);
    expect(first).toContain('<button type="button" class="act">Stop</button>');
    expect(first).toContain('<span class="beats" aria-hidden="true"><i data-on="true"></i><i></i><i></i><i></i></span>');
    await pastAnswers(run);
    const item = html(run);
    expect(item).toContain('<strong class="mark caught">Caught.</strong>');
    expect(item).not.toMatch(/Test it|Put it back|See the change/);
    expect(item).toContain('<span class="beats" aria-hidden="true"><i data-on="true"></i><i data-on="true"></i><i></i><i></i></span>');
    await run.pass(PLAY_MS.test);
    expect(html(run)).toContain('<span class="beats" aria-hidden="true"><i data-on="true"></i><i data-on="true"></i><i data-on="true"></i><i></i></span>');
    expect(html(run)).toContain('We played the count back one lower.');
  });
});
