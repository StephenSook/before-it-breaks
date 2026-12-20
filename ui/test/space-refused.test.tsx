import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { View } from '../src/App.tsx';
import type { Backend } from '../src/calls.ts';
import { reach, type Reached } from './states.ts';

// A space can take no work item of ours: its form asks for fields that we do not fill, or Jira says no at the last
// step. The person then needs another space, and the page must never ask Jira for the same one again.

const NEEDS = 'This space needs different fields. Pick another space.';
const html = ({ flow, site }: Reached): string => renderToStaticMarkup(<View state={flow.state} flow={flow} site={site} />);
const rows = (markup: string): string[] => [...markup.matchAll(/<input type="radio"([^>]*) name="target"[^>]*\/><strong><bdi>(.*?)<\/bdi>/g)].map((found) => `${found[2]}${found[1]?.includes('disabled') ? ' (off)' : ''}`);

/** The page at the step where the result is handed over, with a note of every space a work item was asked for. */
async function atHand(options: { noSpace?: boolean; wrap?: (inner: Backend) => Backend } = { noSpace: true }) {
  const asked: string[] = [];
  const run = await reach('space-refused', 'hand', {
    ...options,
    wrap: (inner) => {
      const mine = options.wrap ? options.wrap(inner) : inner;
      return {
        ...mine,
        proposeWork: (input) => (asked.push(input.projectId), mine.proposeWork(input)),
        reviewWork: (input) => (asked.push(input.projectId), mine.reviewWork(input)),
      };
    },
  });
  return { run, asked };
}

describe('a space that takes no work item of ours', () => {
  it('opens the list of spaces at once, with no stop and nothing to try again', async () => {
    const { run, asked } = await atHand();
    expect(run.flow.state.space?.key).toBe('PT');
    await run.flow.proposeWork();
    expect(asked).toEqual(['10018']);
    expect(run.flow.state.stop).toBeNull();
    expect(run.flow.state.work).toEqual({ at: 'refused', why: NEEDS, space: true });
    expect([run.flow.state.picking, run.flow.state.space, run.flow.state.targets?.length]).toEqual([true, null, 15]);
    const markup = html(run);
    expect(markup).toContain(`<p class="lead"><bdi>${NEEDS}</bdi></p>`);
    expect(markup).toContain('type="search" class="find-space"');
    expect(markup).not.toContain('Try again');
    expect(markup).not.toContain('class="quiet goes"');
    // The space that said no stands in the list, and can't be picked. No space is chosen for the person.
    expect(rows(markup)).toHaveLength(15);
    expect(rows(markup).filter((row) => row.endsWith('(off)'))).toEqual(['Platform Tools (off)']);
    expect(markup).not.toContain('checked=""');
    expect(markup).toMatch(/aria-label="Make a Jira work item" aria-describedby="[^"]+" disabled=""/);
  });

  it('never asks Jira for that space again', async () => {
    const { run, asked } = await atHand();
    await run.flow.proposeWork();
    await run.flow.retry();
    await run.flow.proposeWork();
    run.flow.chooseTarget('10018');
    await run.flow.proposeWork();
    expect(asked).toEqual(['10018']);
    expect(run.flow.state.space).toBeNull();
  });

  it('goes on in the space the person picks with one press', async () => {
    const { run, asked } = await atHand();
    await run.flow.proposeWork();
    run.flow.chooseTarget('10015');
    expect([run.flow.state.space?.name, run.flow.state.picking, run.flow.state.work]).toEqual(['Marketing', false, null]);
    const markup = html(run);
    expect(markup).toContain('In <strong><bdi>Marketing</bdi></strong>.');
    // The sentence about the old space is gone from the screen, and so is the list.
    expect(markup).not.toMatch(/class="lead"|type="search"/);
    expect(markup).toMatch(/<button type="button" class="pick" aria-label="Make a Jira work item" aria-describedby="[^"]+">/);
    await run.flow.proposeWork();
    expect(asked).toEqual(['10018', '10015']);
    expect(run.flow.state.work).toMatchObject({ at: 'proposed', by: 'you' });
  });

  it('keeps every space that said no out of reach, also after a search', async () => {
    const { run, asked } = await atHand();
    await run.flow.proposeWork();
    run.flow.chooseTarget('10010');
    await run.flow.proposeWork();
    expect(asked).toEqual(['10018', '10010']);
    expect(run.flow.state.work).toEqual({ at: 'refused', why: NEEDS, space: true });
    expect(rows(html(run)).filter((row) => row.endsWith('(off)'))).toEqual(['Design System (off)', 'Platform Tools (off)']);
    // The whole list never picks for the person while it is open, and a search never does.
    await run.flow.findTargets('s');
    await run.flow.findTargets('');
    expect(run.flow.state.space).toBeNull();
  });

  it('opens the list too when Jira says no at the last step', async () => {
    const refused = 'Jira did not take it. Pick another space.';
    const { run, asked } = await atHand({ noSpace: true, wrap: (inner) => ({ ...inner, approveWork: () => Promise.resolve({ refused }) }) });
    run.flow.changeSpace();
    await run.flow.findTargets('');
    run.flow.chooseTarget('10015');
    await run.flow.proposeWork();
    await run.flow.approveWork();
    expect(run.flow.state.work).toEqual({ at: 'refused', why: refused, space: true });
    expect([run.flow.state.picking, run.flow.state.space, run.flow.state.stop]).toEqual([true, null, null]);
    expect(rows(html(run)).filter((row) => row.endsWith('(off)'))).toEqual(['Marketing (off)']);
    run.flow.chooseTarget('10016');
    await run.flow.proposeWork();
    expect(asked).toEqual(['10015', '10016']);
  });

  it('lets the person leave the space the page was opened from', async () => {
    const { run, asked } = await atHand({ wrap: (inner) => ({ ...inner, proposeWork: (input) => (input.projectId === '10000' ? Promise.reject(new Error(NEEDS)) : inner.proposeWork(input)) }) });
    expect(html(run)).not.toContain('class="quiet goes"');
    await run.flow.proposeWork();
    expect(run.flow.state.work).toEqual({ at: 'refused', why: NEEDS, space: true });
    expect(html(run)).toContain('type="search" class="find-space"');
    run.flow.chooseTarget('10015');
    expect(html(run)).toContain('In <strong><bdi>Marketing</bdi></strong>.');
    await run.flow.proposeWork();
    expect(asked).toEqual(['10000', '10015']);
    expect(run.flow.state.work).toMatchObject({ at: 'proposed' });
  });

  it('keeps a refused space off the next call and falls back to the first other space', async () => {
    const { run } = await atHand();
    await run.flow.proposeWork();
    expect(run.flow.state.misfits).toEqual(['10018']);
    run.flow.choose(run.flow.state.callId as string);
    expect([run.flow.state.misfits, run.flow.state.picking, run.flow.state.work]).toEqual([['10018'], false, null]);
    await run.flow.toPick();
    await run.flow.findSpace();
    expect(run.flow.state.space?.key).toBe('DS');
  });
});

describe('a failure that is not about the space', () => {
  it('still stops with one sentence and one way to try again', async () => {
    const says = 'Could not check. Check your access in Jira.';
    const { run } = await atHand({ noSpace: true, wrap: (inner) => ({ ...inner, proposeWork: () => Promise.reject(new Error(says)) }) });
    await run.flow.proposeWork();
    expect(run.flow.state.stop).toEqual({ kind: 'failed', say: says });
    expect([run.flow.state.work, run.flow.state.picking, run.flow.state.space?.key]).toEqual([null, false, 'PT']);
    expect(html(run)).toContain('Try again');
  });

  it('keeps the way to a work item shut for a refusal that no other space can change', async () => {
    const { run } = await atHand({ noSpace: true, wrap: (inner) => ({ ...inner, approveWork: () => Promise.resolve({ refused: 'This change was already approved once.' }) }) });
    run.flow.changeSpace();
    await run.flow.findTargets('');
    run.flow.chooseTarget('10015');
    await run.flow.proposeWork();
    await run.flow.approveWork();
    expect(run.flow.state.work).toEqual({ at: 'refused', why: 'This change was already approved once.' });
    expect([run.flow.state.picking, run.flow.state.space?.key, run.flow.state.misfits]).toEqual([false, 'MAR', []]);
  });
});
