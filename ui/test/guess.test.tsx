import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { View } from '../src/App.tsx';
import type { Backend } from '../src/calls.ts';
import { countWords } from '../src/words.ts';
import { pastAnswers, reach, type Reached } from './states.ts';

const html = ({ flow, site }: Reached): string => renderToStaticMarkup(<View state={flow.state} flow={flow} site={site} />);
const ASK = 'Atlassian says: change the address. What will your app say?';

/** Our own words on a screen, the way the rule for every screen counts them. */
const words = (markup: string): number =>
  countWords(markup.replace(/<(bdi|code|pre)\b[^>]*>.*?<\/\1>/gs, ' ').replace(/<(p|legend|span) class="sr"[^>]*>.*?<\/\1>/gs, ' ').replace(/<[^>]+>/g, ' ').replace(/&#x27;/g, "'").replace(/&amp;/g, '&'));

/** A backend that holds the read of the repaired code back until the test lets it go. The two reads before it come at once. */
function held(): { calls: (inner: Backend) => Backend; go: () => void } {
  let go = (): void => {};
  const gate = new Promise<void>((open) => (go = open));
  return { go, calls: (inner) => ({ ...inner, runStep: async (input) => (input.which === 'new' && (await gate), inner.runStep(input)) }) };
}

/** The frame of one answer, cut out of the page. */
const frame = (markup: string, which: string): string => markup.split('<figure ').find((part) => part.includes(`data-which="${which}"`)) ?? '';

describe('guess first, on the sample', () => {
  it('asks once before the second answer is shown, and keeps that answer covered until the person picks', async () => {
    const wait = held();
    const run = await reach('film', 'verdict', { sample: true, pass: 0, calls: wait.calls });
    expect(run.flow.state.proof).toMatchObject({ guess: { picked: null }, asking: 'new' });
    // Jira has answered the address-only read already. The page holds it back, so the guess is a real one.
    expect(run.flow.state.proof?.reads.swap?.run.state).toBe('ok');
    const asked = html(run);
    expect(asked).toMatch(new RegExp(`<h1[^>]*>${ASK.replace('?', '\\?')}</h1>`));
    expect(frame(asked, 'swap')).toContain('data-state="waiting"');
    expect(frame(asked, 'swap')).not.toMatch(/No total|rows/);
    expect(frame(asked, 'old')).toContain('<p class="num">4,641</p>');
    // Two answers to pick from: the number the app gives today, and none. Neither is the main action.
    expect(asked).toContain('<button type="button" class="act"><bdi>4,641</bdi></button><button type="button" class="act">No total</button>');
    expect(asked).not.toContain('act-main');
    expect(words(asked)).toBeLessThanOrEqual(40);
    // The question is read out with the answer it follows. The answer it asks about is not read out before the pick.
    expect(run.flow.state.said.text).toBe(`App today: 4,641. ${ASK}`);

    run.flow.guess('number');
    expect(run.flow.state.proof?.guess).toEqual({ picked: 'number' });
    const told = html(run);
    expect(told).toMatch(/<h1[^>]*>How many items are in this backlog\?<\/h1>/);
    expect(frame(told, 'swap')).toContain('<p class="word">No total</p>');
    // The guess stands under the real answer, struck through: no words, so the screen stays as short as it was.
    expect(frame(told, 'swap')).toContain('<p class="sent guess" data-right="false"><span class="sr">Not what you said.</span><s><bdi>4,641</bdi></s></p>');
    expect(told).not.toContain('<button type="button" class="act"><bdi>4,641</bdi></button>');
    expect(run.flow.state.said.text).toBe('Not what you said. New address, no repair: no total, 50 rows.');

    wait.go();
    await run.pass(0);
    expect(run.flow.state.proof?.verdict?.result).toBe('SAME');
    expect(frame(html(run), 'swap')).toContain('class="sent guess"');
    expect(words(html(run))).toBeLessThanOrEqual(40);
  });

  it('marks a right guess with no words at all', async () => {
    const wait = held();
    const run = await reach('film', 'verdict', { sample: true, pass: 0, calls: wait.calls });
    run.flow.guess('none');
    expect(frame(html(run), 'swap')).toContain('<p class="sent guess" data-right="true"><span class="sr">You were right.</span></p>');
    expect(run.flow.state.said.text).toBe('You were right. New address, no repair: no total, 50 rows.');
    // A second pick changes nothing.
    run.flow.guess('number');
    expect(run.flow.state.proof?.guess).toEqual({ picked: 'none' });
    wait.go();
  });

  it('steps aside when the result comes before a pick, and the answer is shown as it always was', async () => {
    const wait = held();
    const run = await reach('film', 'verdict', { sample: true, pass: 0, calls: wait.calls });
    expect(run.flow.state.proof?.guess).toEqual({ picked: null });
    wait.go();
    await run.pass(0);
    expect(run.flow.state.proof).toMatchObject({ guess: null, verdict: { result: 'SAME' } });
    const done = html(run);
    expect(done).not.toContain(ASK);
    expect(done).not.toContain('class="sent guess"');
    expect(frame(done, 'swap')).toContain('<p class="word">No total</p>');
    // A pick that comes too late is not a guess any more.
    run.flow.guess('number');
    expect(run.flow.state.proof?.guess).toBeNull();
  });

  it('is asked once: not for a check that runs again, and not while the one press plays the proof', async () => {
    const run = await reach('film', 'verdict', { sample: true });
    const said: string[] = [];
    run.flow.subscribe(() => void (said.at(-1) === run.flow.state.said.text || said.push(run.flow.state.said.text)));
    await run.flow.next('again');
    expect(run.flow.state.proof).toMatchObject({ attempt: 2, guess: null, verdict: { result: 'SAME' } });
    void run.flow.playAll();
    await pastAnswers(run);
    expect(run.flow.state.tour).toEqual({ at: 'tests' });
    expect(said).not.toContain(ASK);
    expect(html(run)).not.toContain(ASK);
  });

  it('never appears on a person\'s own app, also when it is the same code', async () => {
    const wait = held();
    // The same sample code, chosen and checked step by step the way a person's own app is.
    const run = await reach('film', 'verdict', { pass: 0, calls: wait.calls });
    expect(run.flow.state.proof).toMatchObject({ guess: null, asking: 'new' });
    expect(html(run)).not.toContain(ASK);
    run.flow.guess('number');
    expect(run.flow.state.proof?.guess).toBeNull();
    wait.go();
    const own = await reach('film', 'verdict', { held: true });
    expect(own.flow.state.sample).toBe(false);
    expect(own.flow.state.proof?.guess).toBeNull();
  });
});
