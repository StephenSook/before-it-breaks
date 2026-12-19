import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { View } from '../src/App.tsx';
import { itemOf, layOut, originOf, squareAt, squareOf, stepTo } from '../src/board.ts';
import { picksItem } from '../src/flow.ts';
import { tested } from '../src/words.ts';
import { reach, type Reached } from './states.ts';

const html = ({ flow, site }: Reached): string => renderToStaticMarkup(<View state={flow.state} flow={flow} site={site} />);

/** The film's board in a frame of the film's size: 4,641 squares of 2 on a step of 3. */
const FILM = layOut(243, 174, 4641, 1);

describe('the square under a point', () => {
  const [left, top] = originOf(FILM, 243, 174);

  it('is found from the middle of the block, where the block is drawn', () => {
    expect(FILM).toMatchObject({ each: 1, step: 3, side: 2 });
    expect(left).toBe(Math.floor((243 - (FILM.cols - 1) * 3 - 2) / 2));
    expect(squareAt(FILM, 243, 174, left, top)).toBe(0);
    expect(squareAt(FILM, 243, 174, left + 1, top + 1)).toBe(0);
    // The gap after a square belongs to that square, so no point inside the block is nobody's.
    expect(squareAt(FILM, 243, 174, left + 2, top + 2)).toBe(0);
    expect(squareAt(FILM, 243, 174, left + 3, top)).toBe(1);
    expect(squareAt(FILM, 243, 174, left, top + 3)).toBe(FILM.cols);
    expect(squareAt(FILM, 243, 174, left + 3 * 5 + 1, top + 3 * 2)).toBe(2 * FILM.cols + 5);
  });

  it('is nothing outside the block and past the last square of a ragged row', () => {
    expect(squareAt(FILM, 243, 174, left - 1, top)).toBeNull();
    expect(squareAt(FILM, 243, 174, left, top - 1)).toBeNull();
    expect(squareAt(FILM, 243, 174, left + FILM.cols * 3, top)).toBeNull();
    expect(squareAt(FILM, 243, 174, left, top + FILM.rows * 3)).toBeNull();
    const last = FILM.cells - 1;
    const [col, row] = [last % FILM.cols, Math.floor(last / FILM.cols)];
    expect(squareAt(FILM, 243, 174, left + col * 3, top + row * 3)).toBe(last);
    if (col + 1 < FILM.cols) expect(squareAt(FILM, 243, 174, left + (col + 1) * 3, top + row * 3)).toBeNull();
    expect(squareAt(layOut(0, 0, 0, 1), 0, 0, 0, 0)).toBeNull();
  });

  it('stands for its first item, and an item lies in one square, also when a square is many items', () => {
    expect([itemOf(FILM, 0), itemOf(FILM, 6), squareOf(FILM, 1), squareOf(FILM, 7)]).toEqual([1, 7, 0, 6]);
    const small = layOut(100, 60, 4641, 1);
    expect(small.each).toBeGreaterThan(1);
    expect(itemOf(small, 0)).toBe(1);
    expect(itemOf(small, 2)).toBe(2 * small.each + 1);
    expect(squareOf(small, small.each)).toBe(0);
    expect(squareOf(small, small.each + 1)).toBe(1);
  });
});

describe('the arrow keys on the board', () => {
  it('move one square, or one row, and stay among the squares that can be picked', () => {
    const { cols } = FILM;
    expect(stepTo(FILM, 0, 'ArrowRight', 4641)).toBe(1);
    expect(stepTo(FILM, 1, 'ArrowLeft', 4641)).toBe(0);
    expect(stepTo(FILM, 0, 'ArrowLeft', 4641)).toBe(0);
    expect(stepTo(FILM, 0, 'ArrowDown', 4641)).toBe(cols);
    expect(stepTo(FILM, cols + 2, 'ArrowUp', 4641)).toBe(2);
    expect(stepTo(FILM, 2, 'ArrowUp', 4641)).toBe(2);
    expect(stepTo(FILM, 4640, 'ArrowRight', 4641)).toBe(4640);
    // The row below the last whole row is ragged: a step down from above its gap stays where it is.
    expect(stepTo(FILM, 4640 - 1, 'ArrowDown', 4641)).toBe(4640 - 1);
    expect(stepTo(FILM, 17, 'Home', 4641)).toBe(0);
    expect(stepTo(FILM, 17, 'End', 4641)).toBe(4640);
    expect(stepTo(FILM, 17, 'a', 4641)).toBe(17);
    // With 50 squares to pick from, the keys never leave them.
    expect(stepTo(FILM, 49, 'ArrowRight', 50)).toBe(49);
    expect(stepTo(FILM, 0, 'End', 50)).toBe(49);
  });
});

describe('the item a person picks', () => {
  it('never turns an invalid position into a request for the default test', async () => {
    const asked: unknown[] = [];
    const { flow } = await reach('film', 'verdict', { calls: (inner) => ({ ...inner, runStep: (input) => (input.which === 'control' && asked.push(input), inner.runStep(input)) }) });
    for (const position of [0, -1, 1.5, NaN, 4642]) await flow.hideOne(position);
    expect(asked).toEqual([]);
  });

  it.each(['pick', 'row', 'count'] as const)('rejects a mismatched %s for a row that was read', async (wrong) => {
    const run = await reach('film', 'verdict', {
      calls: (inner) => ({
        ...inner,
        runStep: async (input) => {
          if (input.which !== 'control') return inner.runStep(input);
          const answer = await inner.runStep({ ...input, position: wrong === 'count' ? 51 : wrong === 'row' ? 8 : 7 });
          return { ...answer, picked: { position: wrong === 'pick' ? 8 : 7, key: 'DEMO-8' } };
        },
      }),
    });
    await run.flow.hideOne(7);
    expect(run.flow.state.said.text).toBe('Could not replay this test.');
    expect(html(run)).not.toContain('DEMO-8');
  });

  it('is hidden in a reading of its own, with its key, and it can be put back', async () => {
    const asked: unknown[] = [];
    const run = await reach('film', 'verdict', { calls: (inner) => ({ ...inner, runStep: (input) => (input.which === 'control' && asked.push(input), inner.runStep(input)) }) });
    const { flow } = run;
    expect(picksItem(flow.state)).toBe(true);
    await flow.hideOne(7);
    expect(asked).toEqual([{ proofId: flow.state.proof?.proofId, which: 'control', position: 7 }]);
    expect(flow.state.proof?.hidden).toEqual({ at: 0, picked: 7, tests: [{ what: 'item', shown: 4641, rows: 49, sameTotal: true, position: 7, caught: true, key: 'DEMO-7' }] });
    expect(flow.state.said.text).toBe('We hid DEMO-7. Both totals stayed at 4,641. The item check noticed. Caught.');
    const page = html(run);
    expect(page).toContain('<p class="say"><span class="named">We hid <bdi>DEMO-7</bdi>. Both totals stayed at 4,641. The item check noticed.</span> <strong class="mark caught">Caught.</strong></p>');
    // One test was picked, so no second one waits behind it. The way back is the main action.
    expect(page).toContain('<button type="button" class="act act-main">Put it back</button>');
    expect(page).not.toContain('Test it:');
    flow.putBack();
    expect(flow.state.proof?.hidden).toBeNull();
    expect(html(run)).not.toContain('DEMO-7');
  });

  it.each(['change', 'receipt'] as const)('drops a late pick on the %s screen', async (stage) => {
    const run = await reach('film', 'verdict');
    const { flow } = run;
    const pending = flow.hideOne(7);
    expect(flow.state.proof?.hidden).toBe('asking');
    flow.go(stage);
    await pending;
    expect(flow.state.proof?.hidden).toBeNull();
    expect(html(run)).not.toContain('DEMO-7');
  });

  it('keeps a late request for access off the receipt', async () => {
    const { flow } = await reach('film', 'verdict', {
      calls: (inner) => ({ ...inner, runStep: (input) => input.which === 'control' ? Promise.reject(new Error('NEEDS_AUTHENTICATION_ERR')) : inner.runStep(input) }),
    });
    const pending = flow.hideOne(7);
    flow.go('receipt');
    await pending;
    expect(flow.state.stop).toBeNull();
  });

  it('is played as a count one lower when the repaired code never read it, and then no key is shown', async () => {
    const run = await reach('film', 'verdict');
    await run.flow.hideOne(2317);
    expect(run.flow.state.proof?.hidden).toEqual({ at: 0, picked: 2317, tests: [{ what: 'count', shown: 4640, rows: 50, sameTotal: false, position: null, caught: true }] });
    expect(run.flow.state.said.text).toBe('The code only counted this item. Caught.');
    expect(html(run)).toContain('<p class="say">The code only counted this item. <strong class="mark caught">Caught.</strong></p>');
  });

  it('can be picked again while a test is shown, and the next press of the button is the plain test again', async () => {
    const run = await reach('film', 'hidden');
    await run.flow.hideOne(3);
    expect(run.flow.state.proof?.hidden).toMatchObject({ at: 0, picked: 3, tests: [{ key: 'DEMO-3' }] });
    run.flow.putBack();
    await run.flow.hideOne();
    expect(run.flow.state.proof?.hidden).toMatchObject({ at: 0, tests: [{ what: 'item', position: 1 }, { what: 'count' }] });
    expect(run.flow.state.proof?.hidden).not.toHaveProperty('picked');
    expect(run.flow.state.proof?.hidden).toHaveProperty('tests.0.key', 'DEMO-1');
    expect(html(run)).not.toContain('DEMO-3');
  });

  it.each([
    [1, 'SCRUM-16', 'SCRUM-16'],
    [2, 'SCRUM-16', 'Item 1'],
    [1, 'not a key', 'Item 1'],
    [1, undefined, 'Item 1'],
  ] as const)('names the automatic pick only with a matching key (%s, %s)', async (position, key, label) => {
    const run = await reach('film', 'hidden', {
      calls: (inner) => ({
        ...inner,
        runStep: async (input) => {
          const answer = await inner.runStep(input);
          return input.which === 'control' ? { ...answer, picked: { position, ...(key ? { key } : {}) } } : answer;
        },
      }),
    });
    expect(html(run)).toContain(`<span class="loupe" aria-hidden="true"><canvas></canvas><bdi>${label}</bdi></span>`);
    await run.flow.hideOne();
    expect(html(run)).not.toContain('class="loupe"');
    expect(html(run)).not.toContain('SCRUM-16');
  });

  it('does not put a changed Jira answer beside the old totals and call them a match', async () => {
    const run = await reach('film', 'verdict', {
      calls: (inner) => ({
        ...inner,
        runStep: async (input) => {
          const answer = await inner.runStep(input);
          if (input.which !== 'control') return answer;
          const shown = answer.shown! + 1;
          return { ...answer, shown, run: { ...answer.run, answerSha256: 'changed' }, controls: answer.controls!.map((test) => ({ ...test, shown })) };
        },
      }),
    });
    await run.flow.hideOne(7);
    expect(run.flow.state.said.text).toBe('Could not replay this test.');
    expect(html(run)).not.toContain('DEMO-7');
    expect(run.flow.state.proof?.reads.new?.shown).toBe(4641);
  });

  it('says so when nothing came back for that place', async () => {
    const run = await reach('film', 'verdict', { calls: (inner) => ({ ...inner, runStep: async (input) => (input.which === 'control' ? { ...(await inner.runStep(input)), controls: [] } : inner.runStep(input)) }) });
    await run.flow.hideOne(9);
    expect(run.flow.state.proof?.hidden).toEqual({ at: 0, picked: 9, tests: [] });
    expect(run.flow.state.said.text).toBe('Could not replay this test.');
    expect(html(run)).not.toContain('Not caught.');
  });

  it('is offered only where a test of this check was caught and can still be shown', async () => {
    for (const play of ['film', 'asks-as-app'] as const) expect(picksItem((await reach(play, 'verdict')).flow.state), play).toBe(true);
    for (const play of ['different', 'control-not-caught', 'old-call-gone', 'not-pinned'] as const) expect(picksItem((await reach(play, 'verdict')).flow.state), play).toBe(false);
    const used = await reach('tests-used-up', 'verdict');
    await used.flow.hideOne();
    expect(picksItem(used.flow.state)).toBe(false);
    const playing = await reach('film', 'verdict');
    void playing.flow.playAll();
    expect(picksItem(playing.flow.state)).toBe(false);
  });

  it('names the hidden item and the unchanged total from the replay', () => {
    expect(tested({ what: 'item', sameTotal: true, shown: 12345, caught: true, key: 'WORK-9' })[0]).toBe('We hid WORK-9. Both totals stayed at 12,345. The item check noticed.');
  });

  it('says the key in the sentence that is read out, between the same words', () => {
    expect(tested({ shown: 4641, what: 'item', sameTotal: true, caught: true, key: 'DEMO-7' })).toEqual(['We hid DEMO-7. Both totals stayed at 4,641. The item check noticed.', 'Caught.']);
    expect(tested({ shown: 4641, what: 'item', sameTotal: false, caught: true, key: 'DEMO-2317' })).toEqual(['We hid DEMO-2317 from the repaired code.', 'Caught.']);
    expect(tested({ shown: 4641, what: 'item', sameTotal: false, caught: false, key: null })).toEqual(['We hid one item from the repaired code.', 'The answer did not change. Not caught.']);
    expect(tested({ shown: 4641, what: 'count', sameTotal: false, caught: true, key: 'DEMO-7' })).toEqual(['We played the count back one lower.', 'Caught.']);
  });
});

describe('the screen that invites a pick', () => {
  it('says so in three words beside the key of the board, and only where no other way on stands', async () => {
    const film = html(await reach('film', 'verdict'));
    expect(film).toContain('<span class="hint">Click any square.</span>');
    // The hint is one line of guidance. A screen that points to the next call has its guidance already.
    for (const play of ['two-calls', 'different', 'asks-as-app', 'call-only'] as const) expect(html(await reach(play, 'verdict')), play).not.toContain('class="hint"');
    expect(html(await reach('film', 'hidden'))).not.toContain('class="hint"');
  });

  it('gives the board of the repaired answer a name and a place in the keyboard order, and no other board', async () => {
    const frames = html(await reach('film', 'verdict')).split('<figure ').slice(1);
    expect(frames.map((frame) => /data-which="(\w+)"/.exec(frame)?.[1])).toEqual(['old', 'swap', 'new', 'walk']);
    // The keys move over the items as over a scale: its value is the item, and it says which one.
    const picks = '<canvas tabindex="0" role="slider" aria-label="Item to hide" aria-valuemin="1" aria-valuemax="4641" aria-valuenow="1" aria-valuetext="Item 1" title="Click any square."></canvas>';
    expect(frames.map((frame) => frame.includes(picks))).toEqual([false, false, true, false]);
    expect(frames.filter((frame) => frame.includes('<canvas aria-hidden="true"></canvas>'))).toHaveLength(3);
    expect(html(await reach('different', 'verdict'))).not.toContain('role="slider"');
  });
});
