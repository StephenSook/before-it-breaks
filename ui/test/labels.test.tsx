import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { View } from '../src/App.tsx';
import { labelsOf, type Proof, type Stage, type State, type Stop } from '../src/flow.ts';
import { NOT_RUN, ORIGIN, PLANT, before, callOnly, countWords } from '../src/words.ts';
import { reach, type Reached } from './states.ts';

// What stands on every screen of a check that is not a check of the person's own code on their own Jira.

const html = ({ flow, site }: Reached, change: Partial<State> = {}): string => renderToStaticMarkup(<View state={{ ...flow.state, ...change }} flow={flow} site={site} />);
const ourWords = (markup: string): number => countWords(markup.replace(/<(bdi|code|pre)\b[^>]*>.*?<\/\1>|<p class="sr"[^>]*>.*?<\/p>|<legend class="sr"[^>]*>.*?<\/legend>/gs, ' ').replace(/<[^>]+>/g, ' '));

describe('what stands on every screen', () => {
  const STAGES: Stage[] = ['find', 'pick', 'prove', 'change', 'receipt', 'hand'];
  const STOPS: Stop[] = [{ kind: 'allow' }, { kind: 'no-reply' }, { kind: 'failed' }, { kind: 'no-input', none: 'one-page' }, { kind: 'too-many-points', pointsEstimate: 12_000, limit: 10_000 }];

  it.each([
    ['a played check', 'old-call-gone', { origin: 'simulated' }, ORIGIN.simulated, STAGES],
    ['a recorded run', 'film', { origin: 'recorded' }, ORIGIN.recorded, STAGES],
    ['a check of the calls only', 'call-only', { scope: 'call' }, NOT_RUN, STAGES],
    // A repair that we broke has no change to take away and no receipt, so those two screens can't be reached.
    ['a repair that we broke on purpose', 'different-item', { planted: 'lost-row' }, PLANT.label, ['find', 'pick', 'prove', 'hand']],
  ] as const)('%s is named on each step and each stop', async (_, play, change, label, stages) => {
    const seen = await reach(play, 'verdict');
    const { proof: live, ...state } = seen.flow.state;
    const reads = Object.fromEntries(Object.entries((live as Proof).reads).map(([which, read]) => [which, { ...read, ...change }]));
    const proof = { ...(live as Proof), ...change, reads };
    const screens = [...stages.map((stage) => ({ stage, proof })), ...STOPS.map((stop) => ({ stop, proof }))].map((one) => [JSON.stringify({ ...one, proof: 0 }), html(seen, { ...state, ...one })] as const);
    expect(screens.filter(([, markup]) => !markup.includes(label))).toEqual([]);
    expect(screens.map(([name, markup]) => [name, ourWords(markup)]).filter(([, words]) => (words as number) > 40)).toEqual([]);
    // A live check of the code has none of it.
    const plain = await reach('film', 'verdict');
    for (const stage of STAGES) expect(html(plain, { stage })).not.toContain(label);
    expect(labelsOf(plain.flow.state)).toEqual([]);
  });

  it('a played check of the calls only has both, also while an item is hidden', async () => {
    const seen = await reach('call-only', 'hidden');
    const proof = { ...(seen.flow.state.proof as Proof), origin: 'simulated' as const, scope: 'call' as const };
    expect(html(seen, { proof })).toContain(`${ORIGIN.simulated} ${NOT_RUN}`);
  });

  it('a played check never says that this site did something', async () => {
    const seen = await reach('old-call-gone', 'verdict');
    expect(html(seen)).toContain('This site answered 410');
    const { proof } = seen.flow.state;
    const reads = Object.fromEntries(Object.entries(proof!.reads).map(([which, read]) => [which, { ...read, origin: 'simulated' }]));
    const markup = html(seen, { proof: { ...proof!, origin: 'simulated', reads } });
    expect(markup).not.toMatch(/This site|switched/);
    expect(markup).toContain('On that day the old call answers 410.');
  });
});

describe('what this check can still show after a 410', () => {
  const line = 'Your repair answered 4,641. We counted 4,641 one by one and caught the hidden item.';

  it('keeps the verdict, the time of the 410 and the earlier signed result', async () => {
    const seen = await reach('old-call-gone', 'verdict');
    const proof = seen.flow.state.proof!;
    const signed = { receipt: 'earlier', result: 'DIFFERENT' as const, madeAt: Date.parse('2027-01-05T12:00:00Z') };
    const markup = html(seen, { proof: { ...proof, before: signed } });
    expect(proof.verdict).toMatchObject({ result: 'NOT PROVEN', reason: 'old-call-gone' });
    expect(markup).toContain('Not proven');
    expect(markup).toContain('This site answered 410 at 15:00 UTC. Atlassian has switched this call off here.');
    expect(markup).toContain(line);
    expect(markup).toContain('Signed on 5 January 2027: different answer.');
    expect(ourWords(markup)).toBeLessThanOrEqual(40);
  });

  it('keeps the simulated label and uses the totals from the played check', async () => {
    const seen = await reach('film', 'verdict');
    await seen.flow.playSwitchOff();
    const proof = seen.flow.state.proof!;
    const markup = html(seen);
    expect(proof.verdict).toMatchObject({ result: 'NOT PROVEN', reason: 'old-call-gone' });
    expect(markup).toContain(ORIGIN.simulated);
    expect(markup).toContain('Not proven');
    expect(markup).toContain('On that day the old call answers 410.');
    expect(markup).toContain(line);
    expect(markup).not.toContain('This site');
    const reads = { ...proof.reads, new: { ...proof.reads.new!, shown: 120 } };
    const other = html(seen, { proof: { ...proof, reads, counted: 120 } });
    expect(other).toContain('Your repair answered 120. We counted 120 one by one and caught the hidden item.');
  });

  it('needs the total, a complete matching count and a caught item in this check', async () => {
    const seen = await reach('old-call-gone', 'verdict');
    const proof = seen.flow.state.proof!;
    const fresh = proof.reads.new!;
    const verdict = proof.verdict!;
    expect(html(seen)).toContain(line);
    expect(html(seen, { proof: { ...proof, scope: 'call' } })).toContain('The new call answered 4,641.');
    const changes: Partial<Proof>[] = [
      { counted: proof.counted! - 1 },
      { counted: null },
      { countDone: false },
      { reads: {} },
      { reads: { ...proof.reads, new: { ...fresh, shown: null } } },
      { reads: { ...proof.reads, new: { ...fresh, run: { ...fresh.run, state: 'cut' } } } },
      { controls: [] },
      { controls: proof.controls.filter(({ run }) => run.hid?.what === 'count') },
      { verdict: { ...verdict, control: 'not-caught' } },
      { verdict: { ...verdict, control: 'not-run' } },
      { verdict: { ...verdict, reason: 'read-failed' } },
    ];
    for (const change of changes) {
      expect(html(seen, { proof: { ...proof, ...change } })).not.toContain('caught the hidden item');
    }
  });
});

describe('the sentences', () => {
  it('for the calls only are three, and end the same way', () => {
    const lines = (['SAME', 'DIFFERENT', 'NOT PROVEN'] as const).map((result) => callOnly({ result }));
    expect(lines).toEqual(['The calls agree. Your code was not run.', 'The calls differ. Your code was not run.', 'The calls are not proven. Your code was not run.']);
  });

  it('for a result from before always hold its date', () => {
    expect(before({ result: 'SAME', madeAt: Date.parse('2026-12-20T23:30:00Z') })).toBe('Signed on 20 December 2026: same answer.');
    expect(before({ result: 'DIFFERENT', madeAt: Date.parse('2027-01-05T00:30:00Z') })).toBe('Signed on 5 January 2027: different answer.');
  });
});
