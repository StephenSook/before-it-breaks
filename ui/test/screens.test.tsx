import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { renderToStaticMarkup } from 'react-dom/server';
import { beforeAll, describe, expect, it } from 'vitest';
import { View } from '../src/App.tsx';
import type { Backend } from '../src/calls.ts';
import { faultsOf } from '../src/flow.ts';
import { Act, Screen } from '../src/parts.tsx';
import { formOf, pairsOf } from '../src/form.ts';
import { loadSquare } from '../src/square.ts';
import { HandDetails } from '../src/steps/Hand.tsx';
import { Lists } from '../src/steps/Watch.tsx';
import { FIND, NEVER, TEST, WHY, countWords, filtersLeft, filtersSay, number } from '../src/words.ts';
import type { CaseName } from '../dev/cases.ts';
import { catalogue } from '@bib/catalogue';
import { everyState, reach, type Reached } from './states.ts';

const src = join(import.meta.dirname, '..', 'src');
const sources = (folder: string): string[] => readdirSync(folder, { withFileTypes: true }).flatMap((entry) => (entry.isDirectory() ? sources(join(folder, entry.name)) : [join(folder, entry.name)]));

const html = ({ flow, site }: Reached): string => renderToStaticMarkup(<View state={flow.state} flow={flow} site={site} />);

/** The text a person sees, with their own data taken out: file names, code, boards, and what only a screen reader gets. */
function ourText(markup: string): string {
  return markup
    .replace(/<(bdi|code|pre)\b[^>]*>.*?<\/\1>/gs, ' ')
    .replace(/<(p|legend|span) class="sr"[^>]*>.*?<\/\1>/gs, ' ')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&#x27;/g, "'")
    .replace(/&amp;/g, '&');
}

it('shows the refusal beside the only repair', async () => {
  const { flow, site } = await reach('film', 'pick');
  const state = flow.state;
  const repair = state.repair;
  if (repair?.kind !== 'patched') throw new Error('Missing repair');
  const fallback = { ...repair, level: 'fallback' as const };
  const cheap = { kind: 'refused' as const, code: 'X5' as const, message: 'Count each page instead.' };
  const pick = renderToStaticMarkup(<View state={{ ...state, repair: fallback, options: { cheap, fallback }, level: 'fallback' }} flow={flow} site={site} />);
  expect(pick).toContain(cheap.message);
  expect(pick).not.toContain('name="level"');
});

it('offers the matching fault for each question', async () => {
  const run = await reach('film', 'verdict', { sample: true });
  const scan = run.flow.state.scan!;
  const first = scan.report.calls[0]!;
  const extra = { ...first, id: 'second', file: 'src/no-epic.js', call: { ...first.call, which: '4' as const } };
  const both = { ...scan, report: { ...scan.report, calls: [first, extra] } };
  const selected = { ...run.flow.state, scan: both, callId: extra.id };
  const found = renderToStaticMarkup(<View state={{ ...selected, stage: 'find' }} flow={run.flow} site={run.site} />);
  expect(found).toContain('How much work has no epic?');
  expect(found).toContain('Call 2 of 2.');
  expect(found).toContain(FIND.epic);
  const proof = renderToStaticMarkup(<View state={selected} flow={run.flow} site={run.site} />);
  expect(proof).toContain('How much work has no epic?');
  expect(proof).toContain('Call 2 of 2.');
  expect(proof).toContain(FIND.epic);
  expect(proof).toContain('4,641 items with no epic');
  expect(html(run)).toContain('4,641 backlog items');
  expect(proof).toContain('Test it: break the repair');
  expect(proof).not.toContain('The short way counts');
  expect(faultsOf(selected)).toEqual(['parent-null']);
  expect(faultsOf(run.flow.state)).toEqual(['lost-row', 'page-length', 'other-board']);
});

async function sampleResults(removePractice?: Backend['removePractice']) {
  const run = await reach('practice-two-calls', 'practice', {
    noSpace: true,
    calls: inner => removePractice ? { ...inner, removePractice } : inner,
  });
  // The test data has no call for work without an epic. Both sample calls read the total.
  const calls = run.flow.state.scan!.report.calls;
  const first = calls[0]!;
  calls[0] = { ...first, file: 'src/backlog.js', line: 5 };
  calls[1] = { ...first, id: calls[1]!.id, file: 'src/no-epic.js', line: 5, call: { ...first.call, which: '4' } };
  return run;
}

it('shows the play label on both sample calls', async () => {
  const run = await sampleResults();
  const first = html(run);
  expect(first).toContain('src/backlog.js:5');
  expect(first).toContain('>Check the next call</button>');
  await run.flow.nextCall();
  const second = html(run);
  expect(second).toContain('src/no-epic.js:5');
  expect(second).toContain('How much work has no epic?');
  for (const page of [first, second]) {
    const text = ourText(page).trim().replace(/\s+/g, ' ');
    expect.soft(page.match(/<button[^>]*class="act act-play"[^>]*>.*?<\/button>/)?.[0]).toContain('<span>Play the proof</span>');
    expect.soft(countWords(text), text).toBeLessThanOrEqual(40);
  }
});

it('names the sample tests for the fault each one tries', async () => {
  const run = await sampleResults();
  expect(html(run)).toContain('>Test it: hide one item</button>');
  await run.flow.hideOne();
  expect(html(run)).toContain('>Test it: lower the count</button>');
  run.flow.putBack();
  await run.flow.nextCall();
  const second = ourText(html(run)).trim().replace(/\s+/g, ' ');
  expect(second).toContain('Test it: hide one item');
  expect(second).toContain('Test it: break the repair');
});

it.each(['backlog', 'no-epic'])('explains the counts only for the %s result open at removal', async file => {
  const run = await sampleResults(file === 'backlog' ? undefined : async ({ batchId }) => ({ batchId, removed: 60, left: [] }));
  const { flow } = run;
  if (file === 'no-epic') await flow.nextCall();
  const line = 'Counted before the practice items were removed.';
  const before = html(run);
  expect(before).toContain(`src/${file}.js:5`);
  expect(ourText(before)).not.toContain(line);
  const counts = (page: string) => page.match(/<p class="num">[^<]+<\/p>/g);
  expect(counts(before)).toHaveLength(3);
  expect(before).toContain('No total');
  await flow.removePractice();
  const after = html(run);
  const text = ourText(after).trim().replace(/\s+/g, ' ');
  expect(counts(after)).toEqual(counts(before));
  expect(after).toContain('No total');
  expect.soft(text).toContain(line);
  expect.soft(countWords(text), text).toBeLessThanOrEqual(40);
  expect(text).toContain(file === 'backlog' ? 'Removed 58. We left 2' : 'Removed 60 practice items.');
  flow.go('hand');
  expect(ourText(html(run))).not.toContain(line);
  flow.go('prove');
  expect.soft(ourText(html(run))).toContain(line);
  const id = flow.state.proof!.proofId;
  await flow.next('again');
  expect(flow.state.proof?.verdict?.result).toBe('SAME');
  expect(flow.state.proof?.proofId).not.toBe(id);
  expect(ourText(html(run))).not.toContain(line);
  expect(countWords(ourText(html(run)))).toBeLessThanOrEqual(40);
});

it('waits for a confirmed removal before explaining the counts', async () => {
  const line = 'Counted before the practice items were removed.';
  const run = await sampleResults(async ({ batchId }) => ({ batchId, removed: 0, left: [] }));
  await run.flow.removePractice();
  expect(run.flow.state.practice?.removed?.removed).toBe(0);
  expect(ourText(html(run))).not.toContain(line);

  const other = await sampleResults();
  expect(ourText(html(other))).not.toContain(line);
  await other.flow.removePractice();
  expect(ourText(html(other))).toContain(line);
});

it('keeps a removal from an earlier check off a new result when the retry removes nothing', async () => {
  let step = 0;
  const run = await sampleResults(async ({ batchId }) => {
    step += 1;
    return { batchId, removed: step === 1 ? 30 : 0, left: [], again: step < 3 };
  });
  const { flow } = run;
  await flow.removePractice();
  expect(flow.state.practice?.taken).toBe(30);
  expect(flow.state.practice?.removed).toBeUndefined();
  await flow.next('again');
  expect(flow.state.proof?.verdict?.result).toBe('SAME');
  await flow.removePractice();
  expect(flow.state.practice?.removed?.removed).toBe(30);
  expect(ourText(html(run))).not.toContain('Counted before the practice items were removed.');
});

it('shows the scan headline on the way to the first answer without asking for a choice', async () => {
  const { flow, site } = await reach('two-calls', 'pick');
  const getting = renderToStaticMarkup(<View state={{ ...flow.state, auto: true }} flow={flow} site={site} />);
  expect(getting).toMatch(/<h1[^>]*>2 of 4 Jira calls/);
  expect(getting).not.toContain('Choose the repair');
});

it('keeps thirteen verdicts beside the right files in a personal app', async () => {
  const { flow, site } = await reach('many-calls', 'find');
  const scan = flow.state.scan!;
  const first = scan.report.calls[0]!;
  const calls = [...scan.report.calls, { ...first, id: 'last', file: 'src/last.ts' }];
  expect(calls).toHaveLength(13);
  const results = new Map(calls.map(({ id }, i) => [id, i === 0 ? 'DIFFERENT' : i === 12 ? 'NOT PROVEN' : 'SAME'] as const));
  const state = { ...flow.state, sample: false, results, scan: { ...scan, report: { ...scan.report, calls } } };
  const page = renderToStaticMarkup(<View state={state} flow={flow} site={site} />);
  const rows = page.match(/<label class="call">.*?<\/label>/gs)!;
  expect(rows).toHaveLength(13);
  expect(rows[0]).toContain('Different answer');
  expect(rows.slice(1, 12).every((row) => row.includes('Same answer'))).toBe(true);
  expect(rows[12]).toContain('src/last.ts');
  expect(rows[12]).toContain('Not proven');
  expect(countWords(ourText(page))).toBeLessThanOrEqual(40);
});

it('offers the next check on the verdict, handover and made screens, until both calls have a result', async () => {
  const run = await reach('two-calls', 'verdict');
  const { flow } = run;
  const check = () => {
    const page = html(run);
    expect(page.match(/>Check the next call</g)).toHaveLength(1);
    expect(countWords(ourText(page))).toBeLessThanOrEqual(40);
  };
  check();
  flow.go('hand');
  check();
  await flow.proposeWork();
  expect(html(run)).not.toContain('Check the next call');
  await flow.approveWork();
  expect(html(run)).toContain('Made');
  check();
  await flow.nextCall();
  expect(flow.state.proof?.verdict?.result).toBe('SAME');
  expect(html(run)).not.toContain('Check the next call');
  flow.go('hand');
  expect(html(run)).not.toContain('Check the next call');
  flow.go('find');
  expect(html(run).match(/>Same answer</g)).toHaveLength(2);
});

it.each([24, 31, 0])('says what the short filter counted in this run (%i)', async (shown) => {
  const { flow, site } = await reach('film', 'verdict', { sample: true });
  await flow.plant('page-length');
  const proof = flow.state.proof!;
  expect(proof.verdict?.result).toBe('DIFFERENT');
  const reads = { ...proof.reads, new: { ...proof.reads.new!, shown } };
  const state = { ...flow.state, proof: { ...proof, planted: 'parent-null' as const, reads } };
  const page = renderToStaticMarkup(<View state={state} flow={flow} site={site} />);
  expect(page).toContain(`The short way counts ${shown}.`);
  expect(page).toContain('Different answer');
  expect(countWords(ourText(page))).toBeLessThanOrEqual(40);
});

let states: Reached[] = [];
beforeAll(async () => {
  await loadSquare();
  states = await Promise.all(everyState());
});

/** Long dashes and curly quotes, named by their numbers so that none is written in this file. */
const LONG_DASH_OR_CURLY_QUOTE = new RegExp(`[${String.fromCharCode(0x2012)}-${String.fromCharCode(0x2015)}${String.fromCharCode(0x2018)}-${String.fromCharCode(0x201f)}]`);

describe('every screen', () => {
  it('has a state for each reason, stop and refusal in the plan', () => {
    const names = states.map(({ name }) => name);
    expect(new Set(names).size).toBe(names.length);
    expect(names.length).toBeGreaterThanOrEqual(70);
    for (const reason of Object.keys(WHY)) expect(names.some((name) => name.startsWith(`${reason}:verdict`))).toBe(true);
  });

  it('holds at most 40 of our own words, with one question in a heading', () => {
    const counts = states.map((state) => ({ name: state.name, words: countWords(ourText(html(state))), headings: html(state).split('<h1').length - 1 }));
    expect(counts.filter(({ words }) => words > 40)).toEqual([]);
    expect(counts.filter(({ headings }) => headings !== 1)).toEqual([]);
    // The counter does count: the fullest screen is far from empty.
    expect(Math.max(...counts.map(({ words }) => words))).toBeGreaterThan(30);
  });

  it('has at most one main action', () => {
    const many = states.map((state) => ({ name: state.name, main: html(state).split('act act-main').length - 1 })).filter(({ main }) => main > 1);
    expect(many).toEqual([]);
    expect(html(states[0] as Reached)).toContain('act act-main');
  });

  it('never calls a result safe or certified, and uses no long dash or curly quote', () => {
    for (const state of states) {
      const text = ourText(html(state));
      expect(text, state.name).not.toMatch(NEVER);
      expect(text, state.name).not.toMatch(LONG_DASH_OR_CURLY_QUOTE);
    }
    expect('This is safe').toMatch(NEVER);
    expect(String.fromCharCode(0x2019)).toMatch(LONG_DASH_OR_CURLY_QUOTE);
  });

  it('writes no style into the page, because Jira blocks it', () => {
    for (const state of states) expect(html(state), state.name).not.toMatch(/\sstyle=|<style/);
  });
});

describe('a sentence that our backend sends with a failure', () => {
  const SAYS = "You have used this hour's checks. Try again in 12 minutes.";
  const USED = 'This check has shown its test 3 times. Run a new check to see it again.';

  it('is what the stop says, word for word, and the general line stands only where none came', async () => {
    const run = await reach('limit-reached', 'verdict');
    expect(run.flow.state.stop).toEqual({ kind: 'failed', say: SAYS });
    expect(html(run)).toContain(`>You have used this hour&#x27;s checks. Try again in 12 minutes.</h1>`);
    expect(run.flow.state.said.text).toBe(SAYS);
    expect(html(run)).toContain('<button type="button" class="act act-main">Try again</button>');
    // A failure with no sentence for a person keeps our own line.
    const bare = await reach('backend-failed', 'pick');
    expect(bare.flow.state.stop).toEqual({ kind: 'failed' });
    expect(html(bare)).toMatch(/<h1[^>]*>Our app did not answer\.<\/h1>/);
    expect(html(bare)).not.toContain('PRETEND_FAULT');
  });

  it('ends a check with the sentence that the last step sent, and not with one from a read before it', async () => {
    const run = await reach('film', 'pick');
    const calls = (run.flow as unknown as { calls: { runStep: (input: { which: string }) => Promise<unknown>; finishProof: () => Promise<unknown> } }).calls;
    const read = calls.runStep;
    calls.runStep = (input) => (input.which === 'old3' ? Promise.reject(new Error('This read comes later in the check.')) : read(input));
    calls.finishProof = () => Promise.reject(new Error('Many checks start here right now. Try again in a minute.'));
    await run.flow.prove();
    expect(run.flow.state.stop).toEqual({ kind: 'failed', say: 'Many checks start here right now. Try again in a minute.' });
    // With no sentence at the end, the page says its own line about a check that did not finish.
    const bare = await reach('film', 'pick');
    const other = (bare.flow as unknown as { calls: { runStep: (input: { which: string }) => Promise<unknown>; finishProof: () => Promise<unknown> } }).calls;
    const again = other.runStep;
    other.runStep = (input) => (input.which === 'old3' ? Promise.reject(new Error('This read comes later in the check.')) : again(input));
    other.finishProof = () => Promise.reject(new Error('E_FAILED'));
    await bare.flow.prove();
    expect([bare.flow.state.stop, bare.flow.state.proof?.notFinished]).toEqual([null, true]);
  });

  it('is drawn calmly where the test of a hidden item can not be shown again, with the main action still there', async () => {
    const run = await reach('tests-used-up', 'verdict');
    expect(html(run)).toContain('>Test it: hide one item</button>');
    await run.flow.hideOne();
    expect(run.flow.state.stop).toBeNull();
    expect(run.flow.state.proof).toMatchObject({ hidden: null, testSays: USED });
    const markup = html(run);
    expect(markup).toContain(`<p class="cost"><bdi>${USED}</bdi></p>`);
    expect(markup).not.toMatch(/Test it|Hiding one item/);
    // The result stands as it was, and the way on is the same main action.
    expect(markup).toContain('<strong class="mark mark-solid">Same answer</strong>');
    expect(markup).toContain('<button type="button" class="act act-main">See the change</button>');
    expect(run.flow.state.said.text).toBe(USED);
    // A test that can be shown is still shown: the same press on a check that has shows left.
    const open = await reach('film', 'verdict');
    await open.flow.hideOne();
    expect(open.flow.state.proof).toMatchObject({ testSays: null });
    expect(open.flow.state.proof?.hidden).not.toBeNull();
  });
});

describe('a site with no board that can test the repair', () => {
  it.each(['jql', 'sprint'] as const)('keeps removal on a %s stop, including on a later visit', async kind => {
    const mine = { batchId: 'prior', projectId: '10000', name: 'Demo', made: 60, ready: true, closing: false };
    for (const visit of ['known', 'returning', 'retry']) {
      const lookups: unknown[] = [];
      const removed: string[] = [];
      const run = await reach('film', 'find', {
        calls: inner => ({
          ...inner,
          bestInput: async () => ({ none: 'too-slow' as const }),
          practiceSpaces: async input => {
            lookups.push(input);
            if (visit === 'retry' && lookups.length === 1) throw new Error('Lookup failed');
            return { spaces: [], mine };
          },
          removePractice: async ({ batchId }) => { removed.push(batchId); return { batchId, removed: 60, left: [] }; },
        }),
      });
      const { scan, callId } = run.flow.state;
      const entry = scan!.report.entries[callId!]!;
      scan!.report.entries[callId!] = { ...entry, params: [{ name: kind, kind }] };
      if (visit === 'known') run.flow.state.practice = { ...mine, note: 'Try removal again.' };
      await run.flow.toPick();
      expect(html(run)).toContain('>Remove the practice items</button>');
      expect(html(run)).not.toContain('>Add 60 practice items</button>');
      if (visit === 'known') expect(html(run)).toContain('Try removal again.');
      const tries = visit === 'known' ? 0 : visit === 'retry' ? 2 : 1;
      expect(lookups).toEqual(Array(tries).fill({ mineOnly: true }));
      await run.flow.removePractice();
      expect(removed).toEqual(['prior']);
      expect(html(run)).toContain('Removed 60 practice items.');
      expect(html(run)).not.toContain('>Remove the practice items</button>');
    }
  });

  it.each([['failed', 2], ['NEEDS_AUTHENTICATION_ERR', 1]] as const)('limits quiet practice lookups after %s', async (message, tries) => {
    let calls = 0;
    const { flow } = await reach('film', 'open', {
      calls: inner => ({
        ...inner,
        practiceSpaces: async () => { calls++; throw new Error(message); },
      }),
    });
    await flow.findPractice();
    expect(calls).toBe(tries);
    expect(flow.state).toMatchObject({ busy: null, stop: null, practice: null });
  });

  it.each(['board', 'jql'] as const)('offers practice only when adding 60 goes past one %s page', async kind => {
    for (const [size, items, offered] of [[undefined, 0, true], [59, 0, true], [60, 0, false], [100, 40, false], [100, 41, true], [60, 1, true]] as const) {
      let writes = 0;
      const run = await reach('pick-a-space', 'find', {
        calls: inner => ({
          ...inner,
          bestInput: async () => items ? { none: 'one-page', largest: items } as const : { none: 'empty-site' } as const,
          practiceSpaces: async () => ({ spaces: [
            { projectId: '10000', name: 'Empty', board: 'Empty board', items: 0 },
            { projectId: '10001', name: 'Shop', board: 'Shop board', items: kind === 'board' ? items : 0 },
          ] }),
          makePractice: async input => { writes++; return inner.makePractice(input); },
        }),
      });
      const { scan, callId } = run.flow.state;
      const report = scan!.report;
      report.entries[callId!] = { ...report.entries[callId!]!, params: [{ name: kind, kind }] };
      report.calls = structuredClone(report.calls);
      const call = report.calls.find(call => call.id === callId)!;
      call.params.maxResults = size === undefined ? { kind: 'none' } : { kind: 'fixed', value: size };
      await run.flow.toPick();
      expect(html(run).includes('>Add 60 practice items</button>'), `${items} items, page ${size}`).toBe(offered);
      if (offered && size && size >= 60) {
        expect(run.flow.state.spaces?.list.map(space => space.projectId)).toEqual(kind === 'board' ? ['10001'] : ['10000', '10001']);
        if (kind === 'board') {
          await run.flow.addPractice('10000');
          expect(writes).toBe(0);
        }
      }
      if (!offered) {
        expect(html(run)).toContain('>Check another app</button>');
        expect(run.flow.state.said.text).not.toContain('create a Scrum space');
        await run.flow.addPractice('10000');
        expect(writes).toBe(0);
      }
    }
  });

  it.each(['one-page', 'empty-site'] as const)('lets JQL grow after %s and keeps the same batch on retry', async none => {
    const batches: (string | undefined)[] = [];
    const run = await reach(none === 'empty-site' ? 'pick-a-space' : 'one-page', 'find', {
      calls: inner => ({
        ...inner,
        makePractice: async input => {
          batches.push(input.batchId);
          const step = await inner.makePractice(input);
          return batches.length === 2 ? { ...step, ready: false, stop: 'Wait again.' } : step;
        },
      }),
    });
    const { scan, callId } = run.flow.state;
    const entry = scan!.report.entries[callId!]!;
    scan!.report.entries[callId!] = { ...entry, params: [{ name: 'query', kind: 'jql' }] };
    await run.flow.toPick();
    expect(run.flow.state.stop).toEqual({ kind: 'no-input', none });
    expect(html(run)).toContain('>Add 60 practice items</button>');
    await run.flow.addPractice();
    expect(html(run)).toContain('>Wait again</button>');
    await run.flow.retry();
    expect(batches).toEqual([undefined, 'batch-1', 'batch-1']);
    expect(run.flow.state).toMatchObject({ stop: null, practice: { ready: true }, input: { items: 60 } });
  });

  it.each([
    ['sprint', 'one-page'], ['sprint', 'empty-site'], ['sprint', 'too-big'], ['sprint', 'too-many-points'],
    ['jql', 'too-big'], ['jql', 'too-many-points'], ['jql', 'too-slow'],
  ] as const)('never starts a batch for %s with %s', async (kind, why) => {
    let writes = 0;
    const run = await reach('film', 'find', {
      calls: inner => ({
        ...inner,
        bestInput: why === 'too-many-points' ? inner.bestInput : async () => ({ none: why }),
        startProof: async () => ({ refused: 'too-many-points' as const, pointsEstimate: 12000, limit: 10000 }),
        makePractice: async input => { writes++; return inner.makePractice(input); },
      }),
    });
    const { scan, callId } = run.flow.state;
    const entry = scan!.report.entries[callId!]!;
    scan!.report.entries[callId!] = { ...entry, params: [{ name: kind, kind }] };
    await run.flow.toPick();
    if (why === 'too-many-points') await run.flow.prove();
    expect(run.flow.state.stop).toEqual(why === 'too-many-points'
      ? { kind: why, pointsEstimate: 12000, limit: 10000 } : { kind: 'no-input', none: why });
    expect(html(run)).not.toContain('>Add 60 practice items</button>');
    await run.flow.addPractice('10000');
    expect(writes).toBe(0);
  });

  it('offers practice after NOT PROVEN only when the board can use it', async () => {
    const run = await reach('need-not-tested', 'verdict');
    const { scan, callId, proof } = run.flow.state;
    expect(proof?.verdict?.result).toBe('NOT PROVEN');
    const report = scan!.report;
    report.calls = structuredClone(report.calls);
    const call = report.calls.find(call => call.id === callId)!;
    const entry = report.entries[callId!]!;
    for (const [kind, size, offered] of [['board', 59, true], ['jql', 59, false], ['board', 60, false], ['board', 100, false]] as const) {
      report.entries[callId!] = { ...entry, params: [{ name: kind, kind }] };
      call.params.maxResults = { kind: 'fixed', value: size };
      const markup = html(run);
      expect(markup.includes('>Add 60 practice items</button>'), `${kind} page ${size}`).toBe(offered);
      expect(markup.includes('>Check another app</button>')).toBe(!offered);
    }
  });

  it.each(['jql', 'sprint'] as const)('offers another app instead of practice for a slow %s list', async kind => {
    for (const at of ['pick', 'start']) {
      let lookups = 0;
      const run = await reach('film', 'find', {
        calls: inner => ({
          ...inner,
          bestInput: at === 'pick' ? async () => ({ none: 'too-slow' as const }) : inner.bestInput,
          startProof: async () => ({ refused: 'too-slow' as const, pointsEstimate: 9000, limit: 10000 }),
          practiceSpaces: async input => { if (!input.mineOnly) lookups++; return inner.practiceSpaces!(input); },
        }),
      });
      const { scan, callId } = run.flow.state;
      const entry = scan!.report.entries[callId!]!;
      scan!.report.entries[callId!] = { ...entry, params: [{ name: kind, kind }] };
      await run.flow.toPick();
      if (at === 'start') await run.flow.prove();
      const markup = html(run);
      expect(markup).toContain('This list is too long to read in time. Try a smaller list.');
      expect(markup).toContain('>Check another app</button>');
      expect(markup).not.toContain('practice items');
      expect(markup).not.toContain('create a Scrum space');
      expect(lookups).toBe(0);
    }
  });

  it.each(['pull-request', 'files'] as const)('offers practice when the %s list takes too long to read', async kind => {
    for (const at of ['pick', 'start']) {
      const run = await reach('film', 'open', {
        calls: inner => ({
          ...inner,
          bestInput: at === 'pick' ? async () => ({ none: 'too-slow' as const }) : inner.bestInput,
          startProof: async () => ({ refused: 'too-slow' as const, pointsEstimate: 9000, limit: 10000 }),
        }),
      });
      await run.flow.scan(kind === 'pull-request' ? { kind, url: 'https://github.com/org/project/pull/21' } : { kind, files: [] });
      await run.flow.toPick();
      if (at === 'start') await run.flow.prove();
      const markup = html(run);
      expect(markup).toContain('This list is too long to read in time. Try a smaller list.');
      expect(markup).toContain('>Add 60 practice items</button>');
      expect(markup).not.toContain('>Try again</button>');
    }
  });

  it.each([
    ['pick-a-space', 'This Jira has no backlog with work yet. Add 60 items to try it?', 'This Jira has no backlog with work in it.'],
    ['one-page', 'Every backlog here fits on one page. Add 60 items to try it?', 'Every backlog here fits on one page. That can&#x27;t test the repair.'],
    ['too-big', 'Every backlog here is too big for one check. Add 60 items to try it?', 'Every backlog here would use too many Jira points.'],
  ] as const)('asks whoever pressed the sample for the one thing to do, and tells a person with an own app the plain reason (%s)', async (play, friendly, plain) => {
    const sample = html(await reach(play, 'pick', { sample: true }));
    expect(sample).toMatch(new RegExp(`<h1[^>]*>${friendly.replace(/[.?]/g, '\\$&')}</h1>`));
    expect(sample).not.toContain(plain);
    expect(sample).toContain('>Add 60 practice items</button>');
    expect(countWords(ourText(sample))).toBeLessThanOrEqual(40);
    const own = html(await reach(play, 'pick', { held: true }));
    expect(own).toMatch(new RegExp(`<h1[^>]*>${plain.replace(/[.?]/g, '\\$&')}</h1>`));
    expect(own).not.toContain('to try it?');
  });

  it('keeps the plain reason for the sample too when no space can take practice items', async () => {
    const markup = html(await reach('empty-site', 'pick', { sample: true }));
    expect(markup).toMatch(/<h1[^>]*>This Jira has no backlog with work in it\.<\/h1>/);
    expect(markup).not.toContain('to try it?');
    expect(markup).not.toContain('>Add 60 practice items</button>');
  });
});

describe('the place under Details', () => {
  it('holds only the way to remove practice items, and only on the check of a site that has them', async () => {
    expect(states.length).toBeGreaterThan(70);
    for (const state of states) {
      const markup = html(state);
      if (!markup.includes('acts-under')) continue;
      expect(state.flow.state.practice, state.name).toBeTruthy();
      expect(markup, state.name).toContain('data-place="prove"');
      expect(markup, state.name).toMatch(/<div class="acts-under">(<button type="button" class="act act-quiet"[^>]*>Remove the practice items<\/button>)?<\/div>/);
    }
    // A verdict on a site with practice items has it, as plain text. The same verdict without them has no such row.
    const run = await reach('film', 'verdict');
    expect(html(run)).not.toContain('acts-under');
    run.flow.state.practice = { batchId: 'batch-1', made: 60, ready: true };
    expect(html(run)).toContain('<div class="acts-under"><button type="button" class="act act-quiet">Remove the practice items</button></div>');
    expect(html(run).match(/Remove the practice items/g)).toHaveLength(1);
    // While the check still runs the row is there and empty, so nothing moves when the verdict comes.
    run.flow.state.proof!.verdict = null;
    expect(html(run)).toContain('<div class="acts-under"></div>');
  });

  it('puts what a screen gives it in a row of its own, after Details and inside the actions', () => {
    const markup = renderToStaticMarkup(
      <Screen place="test" ask="A question?" actions={<Act main>Go</Act>} details={<p>More</p>} under={<Act>One more way</Act>}>
        <p>An answer.</p>
      </Screen>,
    );
    expect(markup).toMatch(/<div class="acts"><button type="button" class="act act-main">Go<\/button><button type="button" class="act act-more"[^>]*>Details<\/button><div class="acts-under"><button type="button" class="act">One more way<\/button><\/div><\/div>/);
    // The same screen without it is the screen as it was.
    const plain = renderToStaticMarkup(<Screen place="test" ask="A question?" actions={<Act main>Go</Act>} details={<p>More</p>} />);
    expect(plain).toMatch(/Details<\/button><\/div><\/main>$/);
  });
});

describe('the three answers', () => {
  it('never draws a row count the way it draws a total', async () => {
    const markup = html(await reach('film', 'verdict'));
    const swap = /<figure[^>]*data-which="swap".*?<\/figure>/s.exec(markup)?.[0] ?? '';
    expect(swap).toContain('<figcaption>New address only</figcaption>');
    expect(swap).toContain('<p class="word">No total</p>');
    expect(swap).toContain('<p class="missing"><bdi>Your app would show 50 of 4,641.</bdi></p>');
    expect(swap).not.toContain('class="num"');
    // The other answers are drawn as numbers, so the test would notice a number here.
    expect(/<figure[^>]*data-which="old".*?<\/figure>/s.exec(markup)?.[0]).toContain('<p class="num">4,641</p>');
  });

  it('compares the rows at the new address with the old total', async () => {
    const run = await reach('film', 'verdict');
    const { old, swap } = run.flow.state.proof!.reads;
    old!.shown = 2345;
    swap!.run.items = 25;
    expect(html(run)).toContain('Your app would show 25 of 2,345.');
  });

  it('marks as wrong only an answer that is wrong', async () => {
    const wrong = (markup: string): string[] => [...markup.matchAll(/<figure[^>]*data-which="(\w+)"[^>]*data-wrong="true"/g)].map(([, which]) => which as string);
    expect(wrong(html(await reach('film', 'verdict')))).toEqual(['swap']);
    // In both tests the repaired answer is the wrong one. With the row gone its number is right all the same.
    const same = (markup: string): string[] => [...markup.matchAll(/<figure[^>]*data-which="(\w+)"[^>]*data-same="true"/g)].map(([, which]) => which as string);
    const tested = await reach('film', 'hidden');
    expect(wrong(html(tested))).toEqual(['swap', 'new']);
    expect(same(html(tested))).toEqual(['new']);
    await tested.flow.hideOne();
    expect(wrong(html(tested))).toEqual(['swap', 'new']);
    expect(same(html(tested))).toEqual([]);
    expect(wrong(html(await reach('different', 'verdict')))).toEqual(['swap', 'new']);
    expect(wrong(html(await reach('slow', 'verdict', { pass: 0 })))).toEqual([]);
    expect(html(await reach('film', 'verdict')).match(/data-wrong="false"/g)).toHaveLength(3);
  });

  it('joins the answers that agree with one line into the verdict, and skips the wrong one', async () => {
    const joinOf = (markup: string): { on: boolean; pins: boolean[]; rails: boolean[] } => {
      const join = /<div class="join"[^>]*data-on="(\w+)"[^>]*>(.*?)<\/div>/s.exec(markup);
      const cells = [...(join?.[2] ?? '').matchAll(/<i data-pin="(\w+)" data-rail="(\w+)">/g)];
      return { on: join?.[1] === 'true', pins: cells.map(([, pin]) => pin === 'true'), rails: cells.map(([, , rail]) => rail === 'true') };
    };
    const same = html(await reach('film', 'verdict'));
    expect(joinOf(same)).toEqual({ on: true, pins: [true, false, true, true], rails: [true, true, true, false] });
    expect(same).toContain('<div class="verdict" data-joined="true">');
    // No line while one item is hidden, for another answer, for a result that is not proven, or before the verdict.
    const none = { on: false, pins: [false, false, false, false], rails: [false, false, false, false] };
    for (const run of [reach('film', 'hidden'), reach('different', 'verdict'), reach('data-moved', 'verdict'), reach('our-count-disagrees', 'verdict'), reach('not-finished', 'verdict', { pass: 0 })]) {
      const markup = html(await run);
      expect(joinOf(markup), (await run).name).toEqual(none);
      expect(markup).toContain('<div class="verdict" data-joined="false">');
    }
    // Code that asks as the app: the answers agree as the person, so they are joined.
    expect(joinOf(html(await reach('asks-as-app', 'verdict'))).pins).toEqual([true, false, true, true]);
  });

  it('labels the time of the check in the status line', async () => {
    expect(html(await reach('film', 'verdict'))).toContain('<bdi>Checked 15:00 UTC</bdi>');
    // A screen with no read on it has no time, so it has no label.
    expect(html(await reach('film', 'pick'))).not.toContain('Checked');
  });

  it('shows a dash before a read comes back, never a number', async () => {
    const markup = html(await reach('not-finished', 'verdict', { pass: 0 }));
    const fresh = /<figure[^>]*data-which="new".*?<\/figure>/s.exec(markup)?.[0] ?? '';
    expect(fresh).toContain('Asking your Jira');
    expect(fresh).not.toMatch(/\d,\d{3}/);
    expect(/<figure[^>]*data-which="walk".*?<\/figure>/s.exec(markup)?.[0]).toContain('class="none"');
  });

  it('says that the total is gone wherever a total was meant to be, also when the old call is off', async () => {
    const markup = html(await reach('old-call-gone', 'verdict'));
    expect(/<figure[^>]*data-which="swap".*?<\/figure>/s.exec(markup)?.[0]).toContain('<p class="word">No total</p>');
    expect(/<figure[^>]*data-which="old".*?<\/figure>/s.exec(markup)?.[0]).toContain('<p class="word">Off</p>');
  });

  it('keeps the word approximate off the board, because Details and the change say it with its reason', async () => {
    const run = await reach('film', 'verdict');
    expect(run.flow.state.proof?.verdict?.cautions).toContain('count-is-approximate');
    expect(html(run)).not.toContain('approximate');
    // The change screen of the same run does say it, so the search above is not blind.
    expect(html(await reach('film', 'change'))).toContain('Atlassian calls this count approximate.');
  });

  it('keeps the engine sentence when no unread location is known', async () => {
    const { flow, site } = await reach('not-pinned', 'verdict');
    const { scan, callId, proof } = flow.state;
    const call = scan!.report.calls.find(({ id }) => id === callId)!;
    expect(proof!.verdict!.say).toContain('could not read');
    expect(call.unread).toEqual([]);
    expect(renderToStaticMarkup(<View state={flow.state} flow={flow} site={site} />)).toContain(`<p class="say">${proof!.verdict!.say}</p>`);
    // This reason also covers checks with missing records, even when all the code was readable.
    const say = 'Something in this check was not written down first. Start a new check.';
    const state = { ...flow.state, proof: { ...proof!, verdict: { ...proof!.verdict!, say } } };
    const other = renderToStaticMarkup(<View state={state} flow={flow} site={site} />);
    expect(other).toContain(say);
    expect(other).not.toContain('Review the call');
  });

  it('points to unread lines from the call, even in a different file', async () => {
    const run = await reach('not-pinned', 'verdict');
    const state = structuredClone(run.flow.state);
    const report = state.scan!.report;
    const call = report.calls.find(({ id }) => id === state.callId)!;
    call.unread = ['binding', 'src/helpers.ts:44', 'src/helpers.ts:52'];
    report.unreadable = [{ file: call.file, line: 10, why: 'Unknown address' }];
    const page = renderToStaticMarkup(<View state={state} flow={run.flow} site={run.site} />);
    expect(page).toContain('Review <bdi>src/helpers.ts:44</bdi> and 1 more.</p>');
    expect(page).not.toContain(`Review the call at <bdi>${call.file}:${call.line}</bdi>`);
  });

  it('counts two unread calls on the same line as one location', async () => {
    const run = await reach('not-pinned', 'verdict');
    const state = structuredClone(run.flow.state);
    const report = state.scan!.report;
    const file = report.entries[state.callId!]!.file;
    report.unreadable = [
      { file, line: 23, why: 'Unknown address' },
      { file, line: 23, why: 'Unknown method' },
    ];
    const page = renderToStaticMarkup(<View state={state} flow={run.flow} site={run.site} />);
    expect(page).toContain(`Review <bdi>${file}:23</bdi>.</p>`);
  });

  it('names only unreadable lines and skipped files behind the checked function', async () => {
    const run = await reach('not-pinned', 'verdict');
    const state = structuredClone(run.flow.state);
    const report = state.scan!.report;
    const entry = report.entries[state.callId!]!;
    if (state.repair?.kind !== 'patched') throw new Error('Missing repair');
    state.repair.files = [
      { path: entry.file, text: "import './helper';" },
      { path: 'src/helper.ts', text: "import './skipped';" },
    ];
    report.unreadable = [
      { file: 'src/elsewhere.ts', line: 5, why: 'Unknown address' },
      { file: 'src/helper.ts', line: 23, why: 'Unknown address' },
    ];
    report.skipped = [{ path: 'src/skipped.js', why: 'Too large' }, { path: 'src/unrelated.js', why: 'Too large' }];
    const draw = () => renderToStaticMarkup(<View state={state} flow={run.flow} site={run.site} />);
    expect(draw()).toContain('Review <bdi>src/helper.ts:23</bdi> and 1 more.</p>');
    // Watching every request resolves the imported address, but never the skipped file.
    state.proof!.watched = 1;
    expect(draw()).toContain('Review <bdi>src/skipped.js</bdi>.</p>');
    delete state.proof!.watched;
    state.repair.files = [];
    expect(draw()).toContain(`<p class="say">${state.proof!.verdict!.say}</p>`);
  });

  it('shows both lines for code that asks as the app', async () => {
    const text = ourText(html(await reach('asks-as-app', 'verdict')));
    expect(text.replace(/\s+/g, ' ')).toContain('Asked as you Same answer Asked as the app Not proven');
  });

  it('says that the code was not run when only the calls were compared', async () => {
    expect(html(await reach('call-only', 'verdict'))).toContain('The calls agree. Your code was not run.');
  });

  it('shows the first field that differs, with both values and Check again', async () => {
    const markup = html(await reach('different', 'verdict'));
    expect(markup).toContain('<p class="where">Answer field: <bdi>total</bdi></p>');
    expect(markup).toMatch(/<dt>Old:<\/dt><dd><bdi>[^<]+<\/bdi>/);
    expect(markup).toMatch(/<dt>New:<\/dt><dd><bdi>[^<]+<\/bdi>/);
    expect(markup).toContain('>Check again</button>');
    expect(markup).not.toContain('hide one item');
    // The same search finds the test's button on a result that has one.
    expect(html(await reach('film', 'verdict'))).toContain('>Test it: hide one item</button>');
  });

  const repaired = (markup: string): string => /<figure[^>]*data-which="new".*?<\/figure>/s.exec(markup)?.[0] ?? '';

  it('shows the missing row first: caught, with the total as it was and its place marked', async () => {
    const run = await reach('film', 'hidden');
    const markup = html(run);
    expect(markup).toContain('We hid <bdi>DEMO-1</bdi>. Both totals stayed at 4,641. The item check noticed.</span> <strong class="mark caught">Caught.</strong>');
    expect(repaired(markup)).toContain('<p class="num">4,641</p>');
    expect(repaired(markup)).toMatch(/data-wrong="true" data-same="true"/);
    // The next test is the main action, and the way back stays beside it.
    expect(markup).toContain('<button type="button" class="act act-main">Test it: lower the count</button><button type="button" class="act">Put it back</button>');
  });

  it('shows the lower count with the next press: caught, with the number that test gave', async () => {
    const run = await reach('film', 'hidden');
    await run.flow.hideOne();
    const markup = html(run);
    expect(markup).toContain('We played the count back one lower. <strong class="mark caught">Caught.</strong>');
    expect(repaired(markup)).toContain('<p class="num">4,640</p>');
    expect(repaired(markup)).toMatch(/data-wrong="true" data-same="false"/);
    expect(markup).toContain('<button type="button" class="act act-main">Put it back</button>');
    expect(markup).not.toContain('Test it:');
  });

  it('names the button after the one test a check has, and never says that Jira was changed', async () => {
    const run = await reach('film', 'verdict');
    const proof = run.flow.state.proof!;
    const only = (what: string): string => renderToStaticMarkup(<View state={{ ...run.flow.state, proof: { ...proof, controls: proof.controls.filter(({ run: read }) => read.hid?.what === what) } }} flow={run.flow} site={run.site} />);
    expect(only('count')).toContain('>Test it: lower the count</button>');
    expect(only('count')).not.toContain('hide one item');
    expect(only('item')).toContain('>Test it: hide one item</button>');
    expect(only('none')).not.toContain('Test it:');
    for (const line of Object.values(TEST)) expect(typeof line === 'function' ? line(12, true) : line).not.toMatch(/Jira/);
  });
});

describe("text from a stranger's repo", () => {
  it('is shown as plain letters', async () => {
    const markup = html(await reach('odd-names', 'find'));
    expect(markup).toContain('&lt;img src=x onerror=alert(1)&gt;');
    expect(markup).not.toContain('<img');
  });

  it('is never put into the page as page code', () => {
    const screens = sources(src).filter((file) => file.endsWith('.tsx'));
    expect(screens.length).toBeGreaterThan(8);
    for (const file of screens) expect(readFileSync(file, 'utf8'), file).not.toMatch(/dangerouslySetInnerHTML|innerHTML|style=/);
  });
});

describe('a file that was not sent because it may hold a key', () => {
  it('is said in the open, and the page never says that nothing stops', async () => {
    const clean = html(await reach('nothing-found', 'find', { held: true }));
    expect(clean).toContain('We did not send 1 file that may hold a key.');
    expect(clean).toContain('So we can&#x27;t say this app is fine.');
    expect(clean).not.toContain('Nothing in this app stops working.');
    expect(html(await reach('nothing-found', 'find'))).toContain('Nothing in this app stops working.');
  });

  it('names each call that stops and has no repair, with its line, its date and the plain truth', async () => {
    const alone = html(await reach('stops-no-repair', 'find'));
    for (const part of ['src/rules.ts:12', '/rest/api/3/workflow', 'src/rules.ts:13', 'We have no repair for these yet.']) expect(alone).toContain(part);
    expect(alone).not.toContain('Nothing in this app stops working.');
    expect(alone).not.toContain(FIND.choose);
    // Atlassian's own new address stands under the old one, when Atlassian has given one.
    expect(alone).toContain('<code>GET /rest/api/3/field/{fieldId}/context/defaultValue</code><code class="to" aria-label="New address: GET /rest/api/3/field/{fieldId}/context/defaultValues">GET /rest/api/3/field/{fieldId}/context/defaultValues</code>');
    // A call for which Atlassian has named no new address gets none from us.
    const run = await reach('stops-no-repair', 'find');
    const scan = run.flow.state.scan!;
    const none = { ...scan, report: { ...scan.report, reportOnly: scan.report.reportOnly.map((call) => ({ ...call, path: '/rest/agile/1.0/epic/search', entryId: 'GET /rest/agile/1.0/epic/search' })) } };
    const markup = renderToStaticMarkup(<View state={{ ...run.flow.state, scan: none }} flow={run.flow} site={run.site} />);
    expect(markup).toContain('<code>GET /rest/agile/1.0/epic/search</code>');
    expect(markup).not.toContain('class="to"');
    const both = html(await reach('one-of-each', 'find'));
    for (const part of ['src/backlog', 'src/rules.ts:12', 'We have no repair for this one yet.', FIND.choose]) expect(both).toContain(part);
  });

  it('is said beside a call that was found, and counted as skipped', async () => {
    const markup = html(await reach('film', 'find', { held: true }));
    expect(markup).toContain('We did not send 1 file that may hold a key.');
    expect(markup).toContain('2 files read, 1 skipped.');
  });
});

describe('the first screen follows the calendar', () => {
  it.each([
    ['2026-12-14', false],
    ['2027-01-30', false],
    ['2026-12-14', true],
  ] as const)('keeps the sample and receipts beside the daily read and saved filters on %s (gone: %s)', async (now, gone) => {
    const { flow, site } = await reach('filters-watch', 'open', { now, wrap: calls => ({ ...calls, receiptItems: async () => ({ rows: [], left: 0 }) }) });
    await flow.peekWatch();
    await flow.peekFilters();
    const markup = renderToStaticMarkup(<View state={{ ...flow.state, gone }} flow={flow} site={site} />);
    expect(markup).toContain('class="act act-main">Show me on a sample app</button>');
    expect(markup).toContain('class="link">Receipts</button>');
    expect(markup).toContain('What changed at Atlassian');
    expect(markup).toContain('saved filters');
    expect(countWords(ourText(markup))).toBeLessThanOrEqual(40);
  });

  it('opens on the question, with the retirement fact and a single sample action', async () => {
    const markup = html(await reach('film', 'open'));
    expect(markup).toContain('Before It Breaks');
    expect(markup).toMatch(/<h1[^>]*>Will your Jira app still give the right answer\?<\/h1>/);
    expect(markup).toContain('class="frame fracture" aria-hidden="true"');
    expect(markup).toContain('Show me on a sample app');
  });

  it.each([
    ['2027-01-29T23:59:59Z', '8 calls stop working on 30 January 2027.'],
    ['2027-01-30T00:00:00Z', '8 calls are past their date.'],
    ['2027-01-30T00:00:01Z', '8 calls are past their date.'],
    ['2027-01-31T12:00:00Z', '8 calls are past their date.'],
    ['2027-02-03T08:00:00-08:00', '8 calls are past their date.'],
    ['2027-01-29T16:00:00-08:00', '8 calls are past their date.'],
    ['2027-01-29T15:59:59-08:00', '8 calls stop working on 30 January 2027.'],
  ])('at %s it says: %s', async (now, line) => {
    expect(html(await reach('film', 'open', { now }))).toContain(line);
  });

  it('puts no single date over calls with different dates, and shows each call its own', async () => {
    const markup = html(await reach('many-calls', 'find'));
    expect(markup).toContain('12 of 14 Jira calls are being retired.');
    expect(markup).toContain('<bdi>30 January 2027</bdi>');
    expect(markup).toContain('<bdi>1 May 2025</bdi>');
    expect(html(await reach('two-calls', 'find'))).toContain('2 of 4 Jira calls stop working on 30 January 2027.');
  });

  it('never promises a date in the scan result once the date has passed', async () => {
    expect(html(await reach('film', 'find', { now: '2027-01-29T12:00:00Z' }))).toContain('1 of 3 Jira calls stops working on 30 January 2027.');
    expect(html(await reach('film', 'find', { now: '2027-02-03T00:00:00Z' }))).toContain('1 of 3 Jira calls is past its date, 30 January 2027.');
  });
});

describe('the look lives in one file', () => {
  const page = readFileSync(join(src, 'page.css'), 'utf8').replace(/\/\*.*?\*\//gs, '');

  it('keeps the play label visible on narrow screens', () => {
    expect(page).toContain('.act-play::before');
    const labels = page.match(/\.act-play span\s*\{[^}]*\}/g) ?? [];
    expect(labels.join(' ')).not.toMatch(/clip-path|display:\s*none|visibility:\s*hidden/);
  });

  it('keeps every colour and size in tokens.css', () => {
    expect(page).not.toMatch(/#[0-9a-f]{3,8}\b|rgb|hsl/i);
    const sizes = page.split('\n').filter((line) => /\d(px|rem|em|ms)\b/.test(line) && !line.includes('@container'));
    expect(sizes).toEqual([]);
    // tokens.css is where they are, so the check above is not blind.
    expect(readFileSync(join(src, 'tokens.css'), 'utf8')).toMatch(/#[0-9a-f]{6}\b/);
  });

  it('has no fixed result typed into the page', () => {
    for (const file of sources(src)) expect(readFileSync(file, 'utf8'), file).not.toMatch(/4,?64[01]/);
    expect(readFileSync(join(import.meta.dirname, 'flow.test.ts'), 'utf8')).toMatch(/4,?641/);
  });
});

describe('the sample app in one press', () => {
  it('shows the board from the press on, with every frame waiting and no number', async () => {
    for (const run of [reach('loading', 'verdict', { sample: true, pass: 0 }), reach('board-slow', 'verdict', { sample: true, pass: 0 })]) {
      const markup = html(await run);
      expect(markup).toContain('data-place="prove"');
      expect(markup.match(/data-state="waiting"/g)).toHaveLength(4);
      expect(markup).not.toMatch(/class="num"|class="mark/);
    }
    expect(html(await reach('loading', 'verdict', { sample: true, pass: 0 }))).toMatch(/<h1[^>]*>Reading the app\.<\/h1>/);
    const board = html(await reach('board-slow', 'verdict', { sample: true, pass: 0 }));
    expect(board).toContain('<p class="wait">Looking for a board with enough work.</p>');
    expect(html(await reach('board-slow', 'verdict', { sample: true, pass: 11_000 }))).toContain('Still working. This can take a moment.');
  });

  it('carries the file, the line and the day the call stops in the status line', async () => {
    const markup = html(await reach('film', 'verdict', { sample: true }));
    expect(markup).toMatch(/<bdi>src\/backlog\.ts:21<\/bdi><span[^>]*><bdi>stops 30 January 2027<\/bdi><\/span>/);
    expect(html(await reach('film', 'verdict', { now: '2027-02-03T00:00:00Z' }))).toContain('<bdi>past its date, 30 January 2027</bdi>');
    // Once this site has switched the call off, no date is promised.
    expect(html(await reach('old-call-gone', 'verdict'))).not.toContain('<bdi>stops ');
  });

  it('shows the sample estimate only while checking and days left only before the deadline', async () => {
    const sample = await reach('slow', 'verdict', { sample: true, pass: 0 });
    const running = html(sample);
    const proof = sample.flow.state.proof!;
    expect(proof.verdict).toBeNull();
    expect(proof.pointsEstimate).toBeGreaterThan(0);
    expect(/<header.*?<\/header>/s.exec(running)?.[0]).toContain(`about ${number(proof.pointsEstimate)} Jira points`);
    expect(running).toContain('<button type="button" class="act">Stop</button>');
    const run = await reach('film', 'verdict', { sample: true, now: '2027-01-29T23:59:59Z' });
    expect(run.flow.state.proof!.verdict).not.toBeNull();
    const over = html(run);
    const header = /<header.*?<\/header>/s.exec(over)?.[0];
    expect(header).not.toContain('Jira points');
    expect(header).toContain('1 day left');
    expect(over).not.toContain('>Stop</button>');
    for (const play of ['film', 'old-call-gone'] as const) {
      const now = play === 'film' ? '2027-01-30T00:00:00Z' : '2026-12-16T00:00:00Z';
      expect(html(await reach(play, 'verdict', { now }))).not.toMatch(/days? left/);
    }
  });

  it('stops on the same screen as before when there is no board', async () => {
    expect(html(await reach('empty-site', 'verdict', { sample: true }))).toContain('This Jira has no backlog with work in it.');
  });
});

describe('the day that Jira itself sent', () => {
  it('stands as one quiet line under the first frame, and only there', async () => {
    const markup = html(await reach('film', 'verdict'));
    expect(/<figure[^>]*data-which="old".*?<\/figure>/s.exec(markup)?.[0]).toContain('<p class="sent"><bdi>Jira sent: stops 30 January 2027</bdi></p>');
    expect(markup.match(/class="sent"/g)).toHaveLength(1);
    // A narrow window shows it in the status line, in the place of the catalogue's day.
    expect(markup).toContain('<span class="if-wide"><bdi>stops 30 January 2027</bdi></span><span class="if-narrow"><bdi>Jira sent: stops 30 January 2027</bdi></span>');
    expect(html(await reach('no-day-sent', 'verdict'))).toContain('<span><bdi>stops 30 January 2027</bdi></span>');
  });

  it('has no line when Jira sent no day, or sent something that is not a day', async () => {
    for (const play of ['no-day-sent', 'odd-day-sent'] as const) {
      const run = await reach(play, 'verdict');
      expect(run.flow.state.proof?.sunset, play).toBeNull();
      expect(html(run), play).not.toContain('Jira sent');
    }
    expect((await reach('film', 'verdict')).flow.state.proof?.sunset).toBe('2027-01-30');
  });
});

describe('the receipt', () => {
  const place = (run: Reached): string => /data-place="([^"]+)"/.exec(html(run))?.[1] ?? '';

  it('can be reached from the verdict and from the change, before any patch is saved', async () => {
    const verdict = await reach('film', 'verdict');
    expect(html(verdict)).toMatch(/>See the change<\/button><button type="button" class="act act-square" aria-label="Show the receipt" title="Show the receipt">Receipt<\/button>/);
    verdict.flow.go('receipt');
    expect(place(verdict)).toBe('receipt');
    expect(verdict.flow.state.patchSaved).toBe(false);
    const change = await reach('film', 'change');
    expect(html(change)).toContain('>Get the patch</button><button type="button" class="act">Show the receipt</button>');
  });

  it('is not offered for a result that has none', async () => {
    for (const play of ['different', 'data-moved', 'old-call-gone'] as const) expect(html(await reach(play, 'verdict')), play).not.toContain('Show the receipt');
    // After the date there is a change to see and no receipt, so the way on is to hand it over.
    expect(html(await reach('old-call-gone', 'change'))).toContain('>Get the patch</button><button type="button" class="act">Hand it over</button>');
  });
});

describe('another answer under totals that match', () => {
  it('says which item differs in plain words, with both values and no quote marks', async () => {
    const run = await reach('different-item', 'verdict');
    expect(run.flow.state.proof?.verdict?.firstDifference).toEqual({ path: 'keys[0]', old: '"DEMO-1"', new: '"DEMO-2"' });
    const markup = html(run);
    expect(markup).toContain('<p class="where">First item</p><dl><dt>Old:</dt><dd><bdi>DEMO-1</bdi></dd><dt>New:</dt><dd><bdi>DEMO-2</bdi></dd></dl>');
    expect(markup).not.toContain('Answer field');
    // The place as code names it is not on the screen. It is behind Details.
    expect(markup).not.toContain('keys[0]');
  });

  it('says a value missing from the new answer is missing, never "undefined"', async () => {
    const run = await reach('different-item', 'verdict');
    // What production showed for a pull request that only changed the address: the total was not in the new answer.
    // Copies, so the shared pretend answers stay as they are for the other tests.
    const proof = run.flow.state.proof!;
    run.flow.state.proof = { ...proof, verdict: { ...proof.verdict!, firstDifference: { path: 'waiting', old: '67', new: 'undefined' } } };
    const markup = html(run);
    expect(markup).toContain('<p class="where">Answer field: <bdi>waiting</bdi></p>');
    expect(markup).toContain('<dt>Old:</dt><dd><bdi>67</bdi></dd><dt>New:</dt><dd>Not in the new answer</dd>');
    expect(markup).not.toMatch(/>undefined</);
  });

  it('keeps the matching number light and marks only the frame as the wrong one', async () => {
    const markup = html(await reach('different-item', 'verdict'));
    const repaired = /<figure[^>]*data-which="new".*?<\/figure>/s.exec(markup)?.[0] ?? '';
    expect(repaired).toMatch(/data-wrong="true" data-same="true"/);
    expect(repaired).toContain('<p class="num">4,641</p>');
    // A total that did move is not called the same.
    const moved = html(await reach('different', 'verdict'));
    expect(/<figure[^>]*data-which="new".*?<\/figure>/s.exec(moved)?.[0]).toMatch(/data-wrong="true" data-same="false"/);
  });
});

describe('a repair that we broke on purpose', () => {
  const broken = async (fault: 'lost-row' | 'page-length' | 'other-board'): Promise<Reached> => {
    const run = await reach('film', 'verdict', { sample: true });
    await run.flow.plant(fault);
    return run;
  };

  it('says so above the board, for the whole result', async () => {
    for (const fault of ['lost-row', 'page-length', 'other-board'] as const) {
      expect(html(await broken(fault)), fault).toContain('<p class="label" role="note">We broke this repair on purpose.</p>');
    }
    expect(html(await reach('film', 'verdict', { sample: true }))).not.toContain('on purpose');
  });

  it('shows the lost row in plain words, under totals that match, with its place marked', async () => {
    const markup = html(await broken('lost-row'));
    expect(markup).toContain('<p class="where">First item: <bdi>DEMO-1</bdi> is missing</p>');
    const repaired = /<figure[^>]*data-which="new".*?<\/figure>/s.exec(markup)?.[0] ?? '';
    expect(repaired).toMatch(/data-wrong="true" data-same="true"/);
    expect(repaired).toContain('<p class="num">4,641</p>');
    expect(/<figure[^>]*data-which="old".*?<\/figure>/s.exec(markup)?.[0]).toContain('<p class="num">4,641</p>');
    // The advice about a person's own change is not given for a fault that we made ourselves.
    expect(markup).not.toContain('Do not ship this change.');
    expect(html(await reach('different-item', 'verdict'))).toContain('Do not ship this change.');
    // Without the fault the same difference is not called a missing item: we only know that when we lost it ourselves.
    expect(html(await reach('different-item', 'verdict'))).not.toContain('is missing');
  });

  it('has one way on, the check of the real repair, and no receipt, change or test', async () => {
    for (const fault of ['lost-row', 'page-length', 'other-board'] as const) {
      const markup = html(await broken(fault));
      expect(markup, fault).toContain('<button type="button" class="act act-main">Check again</button>');
      expect(markup, fault).not.toMatch(/Show the receipt|See the change|Test it:|Make a work item|Add 60/);
    }
  });
});

describe('the change', () => {
  it('shows old beside new with only the changed part lit, and no empty frame', async () => {
    const markup = html(await reach('film', 'change'));
    expect(markup).toContain('data-shape="pair"');
    expect(markup).toMatch(/<div class="frame side side-old"><p class="side-name">Today<\/p><pre class="code">.*?<mark>agile<\/mark>/s);
    expect(markup).toMatch(/<div class="frame side side-new"><p class="side-name">Repaired<\/p><pre class="code">.*?<mark>software<\/mark>/s);
    // Every frame holds code. None is drawn empty.
    expect(markup).not.toMatch(/<pre class="code"><\/pre>/);
    expect(markup.match(/<pre class="code">/g)?.length).toBeGreaterThanOrEqual(4);
  });

  it('keeps the inserted count together before the changed return', async () => {
    const page = html(await reach('film', 'change'));
    expect(page.match(/>Added<\/p>/g)).toHaveLength(1);
    const inserted = />Added<\/p><pre class="code">(.*?)<\/pre>/s.exec(page)?.[1];
    expect(inserted).toContain('approximate-count');
    expect(inserted).toContain('const total');
    expect(inserted).not.toContain('return ');
    expect(page.indexOf('>Added<')).toBeLessThan(page.indexOf('return body;'));
  });

  it('may break a long address after a slash, so no word is cut', async () => {
    const markup = html(await reach('film', 'change'));
    expect(markup).toContain('/<wbr/>rest/<wbr/>');
    expect(markup).toMatch(/1\.0\/<wbr\/>board/);
  });

  it('gives a line that was only added the whole width and its own name', async () => {
    const run = await reach('film', 'change');
    const repair = run.flow.state.repair;
    if (repair?.kind !== 'patched') throw new Error('The film has a repair.');
    const diff = ['--- a/src/a.ts', '+++ b/src/a.ts', '@@ -3,2 +3,3 @@', ' one();', '+two();', ' three();', ''].join('\n');
    const markup = renderToStaticMarkup(<View state={{ ...run.flow.state, repair: { ...repair, diff } }} flow={run.flow} site={run.site} />);
    expect(markup).toContain('data-shape="added"');
    expect(markup).toContain('<p class="side-name">Added</p>');
    expect(markup).not.toContain('side-old');
    expect(markup).not.toContain('>Today<');
  });
});

describe('what our checker cannot run', () => {
  it('is not said on the screen before the check, where it means nothing to a person', async () => {
    const markup = html(await reach('other-uses', 'pick'));
    expect(markup).not.toMatch(/Also uses|saved settings|changes to Jira/);
    expect(markup).toContain('We will ask');
  });
});

describe('the file with the one line that stops', () => {
  it('draws a mark for each line above the call and none below it', async () => {
    const markup = html(await reach('film', 'find'));
    const picture = /<div class="frame lines".*?<\/div><p class="call lines-lit">.*?<\/p><\/div>/s.exec(markup)?.[0] ?? '';
    expect(picture).toContain('data-cut="false"');
    // The call is on line 21, so twenty lines are above it.
    expect(picture.match(/<i><\/i>/g)).toHaveLength(20);
    expect(picture).toContain('<bdi>src/backlog.ts:21</bdi><code>GET /rest/agile/1.0/board/{boardId}/backlog</code>');
  });

  it('is drawn for one call only, and a long file is cut at the top and says so', async () => {
    expect(html(await reach('two-calls', 'find'))).not.toContain('class="frame lines"');
    const run = await reach('film', 'find');
    const scan = run.flow.state.scan!;
    const far = { ...scan, report: { ...scan.report, calls: scan.report.calls.map((call) => ({ ...call, line: 400 })) } };
    const markup = renderToStaticMarkup(<View state={{ ...run.flow.state, scan: far }} flow={run.flow} site={run.site} />);
    expect(markup).toContain('data-cut="true"');
    expect(markup.match(/<i><\/i>/g)).toHaveLength(48);
    const first = { ...scan, report: { ...scan.report, calls: scan.report.calls.map((call) => ({ ...call, line: 1 })) } };
    expect(renderToStaticMarkup(<View state={{ ...run.flow.state, scan: first }} flow={run.flow} site={run.site} />)).not.toContain('<i></i>');
  });
});

describe('calls that the engine can only name', () => {
  const NOT_FORGE = 'This call doesn&#x27;t go through Forge, so we can&#x27;t check it on your Jira.';
  const PART_READ = 'We can&#x27;t read the whole address here.';
  const rows = (markup: string): string[] => markup.match(/<li class="call">.*?<\/li>/gs) ?? [];

  it('say the reason of the engine once for each group that shares it, in place of our own line', async () => {
    const markup = html(await reach('named-12', 'find'));
    expect(rows(markup)).toHaveLength(12);
    expect(markup.match(new RegExp(NOT_FORGE.replace(/[.']/g, '\\$&'), 'g'))).toHaveLength(1);
    expect(markup.match(new RegExp(PART_READ.replace(/[.']/g, '\\$&'), 'g'))).toHaveLength(1);
    // Each reason stands above the calls that share it.
    const groups = markup.match(/<section class="named-group">.*?<\/section>/gs) ?? [];
    expect(groups.map((group) => [group.includes(NOT_FORGE), group.includes(PART_READ), rows(group).length])).toEqual([[true, false, 9], [false, true, 3]]);
    expect(groups[0]).toMatch(/^<section class="named-group"><p class="named-why"><bdi>This call/);
    expect(markup).not.toMatch(/We have no repair for (this one|these) yet/);
  });

  it('keep our own line for the calls that came with no reason', async () => {
    const markup = html(await reach('named-40', 'find'));
    expect(rows(markup)).toHaveLength(40);
    const groups = markup.match(/<section class="named-group">.*?<\/section>/gs) ?? [];
    expect(groups.map((group) => rows(group).length)).toEqual([2, 30, 8]);
    expect(groups[0]).toContain('<p class="named-why">We have no repair for these yet.</p>');
    expect(html(await reach('stops-no-repair', 'find'))).toContain('<p class="named-why">We have no repair for these yet.</p>');
    expect(html(await reach('one-of-each', 'find'))).toContain('<p class="named-why">We have no repair for this one yet.</p>');
  });

  it.each(['named-1', 'named-12', 'named-40'] as const)('%s: the call we can repair stands first and keeps the main button', async (play) => {
    const run = await reach(play, 'find');
    const markup = html(run);
    expect(markup.indexOf('class="frame lines"')).toBeGreaterThan(0);
    expect(markup.indexOf('class="frame lines"')).toBeLessThan(markup.indexOf('class="named-group"'));
    expect(markup.match(/act act-main/g)).toHaveLength(1);
    expect(markup).toContain('<button type="button" class="act act-main">Choose the repair</button>');
    // Every one of them counts in the headline.
    const named = run.flow.state.scan!.report.reportOnly.length;
    expect(markup).toMatch(new RegExp(`<h1[^>]*>${named + 1} of ${named + 3} Jira calls`));
  });

  it('show the day that came with the reason when the catalogue has none for the call', async () => {
    const run = await reach('named-12', 'find');
    const group = (html(run).match(/<section class="named-group">.*?<\/section>/gs) ?? [])[1] ?? '';
    expect(group).toContain(PART_READ);
    expect(rows(group)[0]).toContain('<bdi>31 March 2027</bdi>');
    // A call of the catalogue keeps the catalogue's own day, whatever came with the reason.
    const { report } = run.flow.state.scan!;
    const known = { ...report.reportOnly[0]!, entryId: 'GET /rest/agile/1.0/board/{boardId}/backlog', reason: { message: 'A reason.', planFor: '2031-01-01' } };
    const markup = renderToStaticMarkup(<View state={{ ...run.flow.state, scan: { scanId: 'x', report: { ...report, reportOnly: [known] } } }} flow={run.flow} site={run.site} />);
    expect(rows(markup)[0]).toContain('<bdi>30 January 2027</bdi>');
    expect(markup).not.toContain('2031');
  });

  it('put no single day in the headline when the days differ, and one when they agree', async () => {
    // One call of the catalogue for 30 January, and three that came with 31 March.
    expect(html(await reach('named-12', 'find'))).toMatch(/<h1[^>]*>13 of 15 Jira calls are being retired\.<\/h1>/);
    expect(html(await reach('film', 'find'))).toMatch(/<h1[^>]*>1 of 3 Jira calls stops working on 30 January 2027\.<\/h1>/);
  });
});

describe('the wait for a scan', () => {
  it('draws a frame that waits, with the seconds that really passed, while the page knows no number of files', async () => {
    const markup = html(await reach('loading', 'find', { pass: 0 }));
    expect(markup).toMatch(/<h1[^>]*>Reading the app\.<\/h1>/);
    expect(markup).toContain('<div class="frame plot reading" data-state="waiting"><bdi class="seconds">0 s</bdi></div>');
    // No bar, no percent and no number that we do not hold.
    expect(markup).not.toMatch(/%|<canvas|files? sent|progress/);
  });

  it('draws one square for each file of a folder that went, none of them lit before the answer', async () => {
    const run = await reach('loading', 'find', { held: true, pass: 0 });
    expect(run.flow.state.sending).toBe(1);
    const markup = html(run);
    expect(markup).toContain('<div class="frame plot reading" data-state="sent"><canvas aria-hidden="true"></canvas></div>');
    expect(markup).toContain('<p class="reading-says">1 file sent. <bdi class="seconds">0 s</bdi></p>');
    expect(markup).not.toContain('%');
  });

  it('holds a number only for a folder, and says that it still works after ten seconds', async () => {
    expect((await reach('loading', 'find', { pass: 0 })).flow.state.sending).toBeNull();
    expect((await reach('film', 'find')).flow.state.sending).toBeNull();
    expect((await reach('film', 'find', { held: true })).flow.state.sending).toBe(1);
    expect(html(await reach('loading', 'find', { pass: 11_000 }))).toContain('<p>Still working. This can take a moment.</p>');
  });

  it('is not shown on a screen that opens on a result', async () => {
    const markup = html(await reach('film', 'find'));
    expect(markup).toContain('data-place="find:found"');
    expect(markup).not.toContain('class="frame plot reading"');
  });
});

describe('the board before it is asked', () => {
  it('is drawn on the screen before the check, and not when there is no board to draw', async () => {
    const run = await reach('film', 'pick');
    expect(html(run)).toContain('<div class="frame plot plot-ahead"><canvas aria-hidden="true"></canvas></div>');
    const none = renderToStaticMarkup(<View state={{ ...run.flow.state, input: { ...run.flow.state.input!, items: 0 } }} flow={run.flow} site={run.site} />);
    expect(none).not.toContain('plot-ahead');
  });
});

describe('comparing the calls only', () => {
  it('is the one way on where we refused to change the code and the calls can be compared', async () => {
    const markup = html(await reach('refused-X4', 'pick'));
    expect(markup).toContain('<button type="button" class="act act-main">Compare the calls only</button>');
    expect(markup).not.toContain('Make a work item');
    // A refusal that rules the comparison out keeps its own way on.
    expect(html(await reach('refused-X11', 'pick'))).toContain('<button type="button" class="act act-main">Make a work item</button>');
    for (const play of ['refused-X11', 'refused-X12'] as const) expect(html(await reach(play, 'pick')), play).not.toContain('Compare the calls only');
  });

  it('asks for the query first when only the maker of the code knows it', async () => {
    const markup = html(await reach('refused-typed', 'pick'));
    expect(markup).toMatch(/<form class="typed"><label><span>Type the query that your code sends\.<\/span><input type="text" required=""[^>]*\/><\/label><button type="submit" class="act act-main">Compare the calls only<\/button><\/form>/);
    expect(markup.match(/act act-main/g)).toHaveLength(1);
  });

  it('runs a check that says on every screen that the code was not run', async () => {
    const run = await reach('refused-X4', 'pick');
    await run.flow.callsOnly();
    expect(run.flow.state.proof).toMatchObject({ scope: 'call' });
    expect(html(run)).toContain('<p class="label" role="note">Your code was not run.</p>');
  });

  it('is offered on a stop only when the facts of the call allow it', async () => {
    // Our checker can pick this board itself, so the code can be run and nothing else is offered.
    const run = await reach('empty-site', 'pick');
    expect(html(run)).not.toContain('Compare the calls only');
    // A function with an input that only its maker knows can't be run by us. Its calls can still be compared.
    const scan = run.flow.state.scan!;
    const call = scan.report.calls[0]!;
    const entries = { ...scan.report.entries, [call.id]: { ...scan.report.entries[call.id]!, params: [{ name: 'view', kind: 'text' as const }] } };
    const markup = renderToStaticMarkup(<View state={{ ...run.flow.state, scan: { ...scan, report: { ...scan.report, entries } } }} flow={run.flow} site={run.site} />);
    expect(markup).toContain('This Jira has no backlog with work in it.');
    expect(markup).toContain('>Compare the calls only</button>');
  });
});

describe('while Jira catches up with new practice items', () => {
  const ways = (markup: string): string[] => [...markup.matchAll(/<div class="frame way" data-known="(\w+)"><dt>([^<]+)<\/dt><dd><bdi>([^<]+)<\/bdi>/g)].map(([, known, name, value]) => `${name}: ${value} ${known}`);

  it('shows what the list held before and what each way to count says now', async () => {
    const markup = html(await reach('practice-adding', 'practice', { pass: 0 }));
    expect(markup).toContain('Made 30 of 60.');
    expect(ways(markup)).toEqual(['Before: 12 true', 'Old call: 42 true', 'New call: 42 true', 'Jira&#x27;s count: 42 true', 'Counted one by one: - false']);
  });

  it('says that it waits once all 60 are made, with the count that lags behind', async () => {
    const markup = html(await reach('practice-lags', 'practice', { pass: 0 }));
    expect(markup).toMatch(/<h1[^>]*>Waiting until Jira counts them all\.<\/h1>/);
    expect(ways(markup)).toEqual(['Before: 12 true', 'Old call: 72 true', 'New call: 72 true', 'Jira&#x27;s count: 63 true', 'Counted one by one: - false']);
  });

  it.each([199_999, 200_000])('keeps the practice deadline neutral after a %i ms pause', async pause => {
    let calls = 0;
    const run = await reach('one-page', 'practice', {
      pass: 0,
      calls: inner => ({
        ...inner,
        makePractice: async input => {
          if (++calls === 3) return new Promise<never>(() => {});
          const step = await inner.makePractice(input);
          return step.made < 60 ? step : { ...step, ready: false, pending: true, retryMs: pause };
        },
      }),
    });
    await run.pass(199_999);
    const expected = pause === 199_999 ? 3 : 2;
    expect(calls).toBe(expected);
    expect(html(run)).toContain('Waiting until Jira counts them all.');
    await run.pass(1);
    expect(run.flow.state.busy).toBeNull();
    expect(ourText(html(run))).toContain('Jira is still counting. Wait again, or remove the practice items.');
    expect(html(run)).toContain('>Wait again</button>');
    expect(html(run)).toContain('>Remove the practice items</button>');
    await run.flow.removePractice();
    expect(run.flow.state.practice?.removed?.removed).toBe(58);
    await run.pass(40_000);
    expect(calls).toBe(expected);
  });

  it('shows the filter message only when the backend reports it', async () => {
    const stop = "None of this space's boards shows new items. Its boards filter by team or label.";
    const run = await reach('one-page', 'practice', {
      calls: inner => ({
        ...inner,
        makePractice: async input => {
          const step = await inner.makePractice(input);
          return step.made < 60 ? step : { ...step, ready: false, stop };
        },
      }),
    });
    expect(ourText(html(run))).toContain(stop);
    expect(html(run)).toContain('>Wait again</button>');
    expect(html(run)).toContain('>Remove the practice items</button>');
  });

  it('draws nothing when the backend sent neither', async () => {
    const run = await reach('practice-adding', 'practice', { pass: 0 });
    const { batchId, made, ready } = run.flow.state.practice!;
    expect(renderToStaticMarkup(<View state={{ ...run.flow.state, practice: { batchId, made, ready } }} flow={run.flow} site={run.site} />)).not.toContain('class="ways"');
  });
});

describe('a stop', () => {
  it('shows the sentence that our backend sent, word for word, and the general one when none came', async () => {
    const run = await reach('practice-not-counted', 'practice');
    expect(run.flow.state.stop).toEqual({ kind: 'failed', say: 'Jira has not counted all 60 yet. Wait a minute.' });
    const markup = html(run);
    expect(markup).toMatch(/<h1[^>]*>Jira has not counted all 60 yet\. Wait a minute\.<\/h1>/);
    // The items are made, so the press waits again for the same ones, with what each way to count says.
    expect(markup).toContain('<button type="button" class="act act-main">Wait again</button>');
    expect(markup).toContain('class="ways"');
    expect(html(await reach('backend-failed', 'pick'))).toMatch(/<h1[^>]*>Our app did not answer\.<\/h1>/);
    expect(html(await reach('backend-failed', 'pick'))).toContain('>Try again</button>');
  });

  it('says beside the button that Jira may send notices, before the press that makes the items', async () => {
    const markup = html(await reach('one-page', 'pick'));
    expect(markup).toContain('>Add 60 practice items</button><p class="cost">People in this space may get notices.</p>');
  });

  it('lists the spaces first when the page was opened outside a space, and makes nothing by that', async () => {
    const run = await reach('pick-a-space', 'pick', { noSpace: true });
    expect(html(run)).toContain('We add 60 labelled items to <bdi>Demo</bdi>. One press removes them.');
    expect(html(run)).toContain('>Change</');
    expect(html(run)).toContain('<canvas');
    expect(run.flow.state.practice).toBeNull();
    const markup = html(run);
    expect(markup).toContain('<legend class="sr">Which space gets the 60 practice items?</legend>');
    expect(markup).toMatch(/<input type="radio" name="space" checked=""\/><strong><bdi>Demo<\/bdi><\/strong><bdi>Demo board: 0 items now<\/bdi>/);
    expect(markup).toContain('<bdi>Team board: 12 items now</bdi>');
    expect(markup).toContain('People in this space may get notices.');
    await run.flow.addPractice('10002');
    expect(run.flow.state.practice).toMatchObject({ projectId: '10002', made: 60 });
  });

  it('keeps the space name separate from the instructions when Jira refuses creation', async () => {
    const run = await reach('empty-site', 'pick', {
      sample: true,
      wrap: inner => ({ ...inner, practiceSpaces: async () => ({ spaces: [], why: 'You may not add work items to Shop & Co. (no board).' }) }),
    });
    const markup = html(run);
    expect(markup).toContain('You need permission to add work items to <bdi>Shop &amp; Co. (no board)</bdi>.');
    expect(markup).toContain('Space settings &gt; People');
    expect(markup).toContain('ask your Jira admin');
    expect(markup).not.toContain('create a Scrum space');
    expect(countWords(ourText(markup))).toBeLessThanOrEqual(40);
    expect(markup).toContain('See a recorded check');
    expect(markup).toContain('Sample pull request');
    expect(markup).not.toContain('Add 60 practice items');
  });

  it('names the missing delete permission and the space on the sample screen', async () => {
    const run = await reach('no-delete', 'pick', { sample: true, noSpace: true });
    const markup = html(run);
    expect(markup).toContain('To clean up, you need permission to delete work items in <bdi>Demo</bdi>.');
    expect(markup).toContain('Space settings &gt; People for the Administrators role');
    expect(markup).not.toMatch(/create a Scrum space|Add 60 practice items|Try again/);
    expect(run.flow.state.said.text).toContain('delete work items in Demo.');
    expect(run.flow.state.said.text).toContain('ask your Jira admin');
    expect(countWords(ourText(markup))).toBeLessThanOrEqual(40);
  });

  it('explains the missing backlog before asking for a Scrum space', async () => {
    const run = await reach('no-backlog', 'pick', { sample: true, noSpace: true });
    expect(html(run)).toMatch(/Your boards here have no backlog\.<\/h1>.*create a Scrum space/s);
    expect(run.flow.state.said.text).toBe('Your boards here have no backlog. To try this here, create a Scrum space.');
  });

  it('says why when no space can take the items, and offers no button that would do nothing', async () => {
    const run = await reach('empty-site', 'pick', { noSpace: true });
    const markup = html(run);
    expect(markup).toContain('To try this here, create a Scrum space');
    expect(markup).toContain('See a recorded check');
    expect(markup).toContain('Sample pull request');
    expect(markup).not.toContain('Add 60 practice items');
    expect(markup).toContain('>Check another app</button>');
  });
});

describe('our own count', () => {
  const frames = (markup: string): string[] => [...markup.matchAll(/<figure[^>]*data-which="(\w+)"/g)].map(([, which]) => which as string);

  it('has its frame also when only the calls are compared, whatever the repair holds', async () => {
    const run = await reach('refused-X4', 'pick');
    await run.flow.callsOnly();
    expect(run.flow.state.repair?.kind).toBe('refused');
    expect(run.flow.state.proof).toMatchObject({ scope: 'call', countDone: true });
    expect(frames(html(run))).toEqual(['old', 'swap', 'new', 'walk']);
    expect(/<figure[^>]*data-which="walk".*?<\/figure>/s.exec(html(run))?.[0]).toContain('<p class="num">4,641</p>');
  });

  it('has no frame for a check of code whose repair does not hold the total', async () => {
    const run = await reach('film', 'verdict');
    const repair = run.flow.state.repair;
    if (repair?.kind !== 'patched') throw new Error('The film has a repair.');
    expect(frames(renderToStaticMarkup(<View state={{ ...run.flow.state, repair: { ...repair, holdsTotal: false } }} flow={run.flow} site={run.site} />))).toEqual(['old', 'swap', 'new']);
  });
});

describe('an old call that is off', () => {
  const today = (markup: string): string => /<figure[^>]*data-which="old".*?<\/figure>/s.exec(markup)?.[0] ?? '';

  it('is called off with its own status when it answers only 404 and the line says that it no longer answers', async () => {
    // No recorded row holds this, so the reads of a failed check are changed by hand: every old read answers 404 with
    // no items, and the new read brings its items with no failure.
    const run = await reach('read-failed', 'verdict');
    const proof = run.flow.state.proof!;
    const silent = Object.fromEntries(
      Object.entries(proof.reads).map(([which, read]) => {
        const failures = which.startsWith('old') ? [{ role: 'old-call' as const, path: '/rest/agile/1.0/board/1/backlog', status: 404, kind: 'status' as const }] : [];
        const items = which.startsWith('old') ? 0 : 50;
        return [which, { ...read, run: { ...read.run, state: 'ok' as const, failures, items } }];
      }),
    );
    const markup = renderToStaticMarkup(<View state={{ ...run.flow.state, proof: { ...proof, reads: silent, controls: [] } }} flow={run.flow} site={run.site} />);
    expect(markup).toContain('This old call no longer answers.');
    expect(today(markup)).toContain('<p class="word">Off</p><p class="sub"><bdi>404</bdi></p>');
  });

  it("is not called off when the same 404 means a board this person can't open", async () => {
    const run = await reach('no-access-to-board', 'verdict');
    expect(html(run)).toContain('You can&#x27;t open this board.');
    expect(today(html(run))).not.toContain('>Off<');
  });
});

describe('a result that was signed before', () => {
  it('stands under a check that could not prove one, always with its day', async () => {
    expect(html(await reach('signed-before', 'verdict'))).toContain('<p class="earlier"><bdi>Signed on 11 December 2026: same answer.</bdi></p>');
    expect(html(await reach('data-moved', 'verdict'))).not.toContain('class="earlier"');
  });
});

describe('the day the call stops, played before it comes', () => {
  it('asks Jira nothing and says so on the screen, with the old call off', async () => {
    const run = await reach('film', 'verdict');
    await run.flow.playSwitchOff();
    expect(run.flow.state.proof).toMatchObject({ origin: 'simulated', receipt: null });
    const markup = html(run);
    expect(markup).toContain('<p class="label" role="note">Simulated. No live request.</p>');
    expect(markup).toContain('On that day the old call answers 410.');
    expect(markup).not.toMatch(/This site|Show the receipt/);
  });
});

describe('practice items that we left', () => {
  it('are listed where the result is handed over, each with its reason', async () => {
    const run = await reach('film', 'hand');
    const practice = { batchId: 'batch-1', made: 60, ready: true, kept: [{ key: 'DEMO-7', why: 'changed by a person' }, { key: 'DEMO-9', why: 'moved to another space' }], removed: { removed: 58, left: 2 } };
    const markup = renderToStaticMarkup(<View state={{ ...run.flow.state, practice }} flow={run.flow} site={run.site} />);
    expect(markup).toContain('Removed 58. We left 2, and here is why.');
    expect(markup).toContain('<li class="call"><strong><bdi>DEMO-7</bdi></strong><bdi>changed by a person</bdi></li><li class="call"><strong><bdi>DEMO-9</bdi></strong><bdi>moved to another space</bdi></li>');
    // Nothing is listed when every item went.
    const none = renderToStaticMarkup(<View state={{ ...run.flow.state, practice: { ...practice, kept: [], removed: { removed: 60, left: 0 } } }} flow={run.flow} site={run.site} />);
    expect(none).toContain('Removed 60 practice items.');
    expect(none).not.toContain('class="frame calls kept"');
  });

  it('are listed after the press that takes the items away', async () => {
    const run = await reach('one-page', 'practice');
    run.flow.go('hand');
    await run.flow.removePractice();
    expect(html(run)).toMatch(/<bdi>DEMO-7<\/bdi><\/strong><bdi>changed<\/bdi>/);
  });
});

const handDetails = ({ flow, site }: Reached): string => renderToStaticMarkup(<HandDetails state={flow.state} site={site} />);

describe('where the result can go', () => {
  const picks = (markup: string): string[] => markup.match(/<button type="button" class="pick".*?<\/button>/gs) ?? [];

  it('shows the verdict of this check on the work item card', async () => {
    const run = await reach('film', 'hand');
    const verdict = run.flow.state.proof!.verdict!;
    for (const result of ['SAME', 'DIFFERENT', 'NOT PROVEN'] as const) {
      verdict.result = result;
      expect(handDetails(run)).toContain(`<strong>${result === 'NOT PROVEN' ? result : result + ' ANSWER'}</strong>`);
    }
  });

  it('names each choice in one line and keeps its picture in Details', async () => {
    const run = await reach('film', 'hand');
    const [item = '', patch = '', ...more] = picks(html(run));
    expect(more).toEqual([]);
    // The work item: the call, where it stands, the three answers of the check, the day it stops and the receipt's square.
    expect(item).toContain('aria-label="Make a Jira work item"');
    expect(item).toContain('Track the fix in Jira.');
    expect(patch).toContain('Download the code changes.');
    expect(html(run)).not.toMatch(/art-item|art-patch/);
    expect(html(run)).toContain('act-more');
    const details = handDetails(run);
    expect(details.replace(/<wbr\/>/g, '')).toContain('<strong><bdi>GET /rest/agile/1.0/board/{boardId}/backlog</bdi></strong><bdi>src/backlog.ts:21</bdi>');
    const total = number(run.flow.state.proof!.reads.old!.shown!);
    expect(details).toContain(`<span><b><bdi>${total}</bdi></b>App today</span><span><b><bdi>${total}</bdi></b>Repaired</span><span><b><bdi>${total}</bdi></b>Counted one by one</span>`);
    expect(details).toContain('<span class="art-day">stops 30 January 2027</span>');
    expect(details).toContain('<svg class="square"');
    expect(details).toContain('</svg>Receipt</span>');
    expect(item).toContain('<span class="act act-main" aria-hidden="true">Make a Jira work item</span>');
    // The patch file: its name and its own first lines, word for word.
    expect(patch).toContain('aria-label="Get the patch"');
    const repair = run.flow.state.repair;
    if (repair?.kind !== 'patched') throw new Error('The film has a repair.');
    const first = repair.diff.split('\n').slice(0, 3);
    expect(first[0]).toMatch(/^(diff|---) /);
    const drawn = /<code>(.*?)<\/code>/s.exec(details)?.[1]?.replace(/<[^>]+>/g, '').replace(/&#x27;/g, "'").replace(/&gt;/g, '>').replace(/&lt;/g, '<').replace(/&amp;/g, '&') ?? '';
    expect(drawn.split('\n').slice(0, 3)).toEqual(first);
    expect(patch).toContain('<span class="act" aria-hidden="true">Get the patch</span>');
    for (const one of [item, patch]) expect(one).toMatch(/aria-describedby="([^"]+)"><span class="pick-art" id="\1">/);
  });

  it('gives the patch from its picture, in one press', async () => {
    const run = await reach('film', 'change');
    const saved: string[] = [];
    run.site.download = (name) => void saved.push(name);
    run.flow.go('hand');
    expect(run.flow.state.patchSaved).toBe(false);
    expect(html(run)).not.toContain('Patch saved.');
    run.flow.patchWasSaved();
    expect(html(run)).toContain('<p class="quiet">Patch saved.</p>');
  });

  it('draws only what the page holds: no numbers without a check, no patch without a repair, no day once a call is off', async () => {
    const refused = await reach('refused-X4', 'hand');
    refused.flow.go('hand');
    const [item = '', ...more] = picks(html(refused));
    expect(more).toEqual([]);
    expect(item).toContain('aria-label="Make a Jira work item"');
    expect(handDetails(refused)).not.toMatch(/art-answers|class="square"/);
    const run = await reach('film', 'hand');
    const gone = renderToStaticMarkup(<HandDetails state={{ ...run.flow.state, gone: true }} site={run.site} />);
    expect(gone).not.toContain('art-day');
    expect(handDetails(run)).toContain('art-day');
  });

  it('closes the way to a work item for a result that was only played, and says why', async () => {
    const run = await reach('film', 'verdict');
    await run.flow.playSwitchOff();
    run.flow.go('hand');
    await run.flow.proposeWork();
    const markup = html(run);
    expect(markup).toMatch(/<button type="button" class="pick" aria-label="Make a Jira work item" aria-describedby="[^"]+" disabled="">/);
    expect(markup).toContain('This was only played. No work item is made from it.');
    expect(markup).not.toContain('act act-main');
    // The same picture on a live result is open.
    expect(html(await reach('film', 'hand'))).toMatch(/<button type="button" class="pick" aria-label="Make a Jira work item" aria-describedby="[^"]+">/);
  });
});

describe('a pull request', () => {
  const picks = (markup: string): string[] => markup.match(/<button type="button" class="pick".*?<\/button>/gs) ?? [];
  const plain = (markup: string): string => markup.replace(/<[^>]+>/g, '').replace(/&#x27;/g, "'").replace(/&gt;/g, '>').replace(/&lt;/g, '<').replace(/&quot;/g, '"').replace(/&amp;/g, '&');
  type Calls = { calls: { previewPull: (input: unknown) => Promise<unknown>; openPull: (input: unknown) => Promise<unknown> } };

  it('is neither asked for nor drawn when the backend has no call for it', async () => {
    const run = await reach('film', 'hand');
    expect(run.flow.state.pull).toBeNull();
    const markup = html(run);
    expect(picks(markup)).toHaveLength(2);
    expect(markup).not.toMatch(/pick-wait|pick-no|pull request/i);
  });

  it('keeps the place of the third picture while it asks, and shows two ways until the answer is there', async () => {
    const run = await reach('pull-asking', 'hand');
    expect(run.flow.state.pull).toEqual({ at: 'asking' });
    const markup = html(run);
    expect(picks(markup)).toHaveLength(2);
    expect(markup).toContain('<span class="frame pick-wait" aria-hidden="true"></span>');
    expect(markup).not.toContain('Open a pull request');
  });

  it('is drawn as a third way once the backend says it can: the repository, the base, the branch and the lines', async () => {
    const run = await reach('pull', 'hand');
    const [, , third = '', ...more] = picks(html(run));
    expect(more).toEqual([]);
    expect(third).toContain('aria-label="Open a pull request"');
    expect(handDetails(run).replace(/<wbr\/>/g, '')).toContain('<strong><bdi>example/backlog-brief</bdi></strong><span class="art-branch"><bdi>main</bdi><i class="into"></i><bdi>bib/821b8c7e6906-7960</bdi></span>');
    // The two numbers are counted from the patch itself.
    const repair = run.flow.state.repair;
    if (repair?.kind !== 'patched') throw new Error('The film has a repair.');
    const lines = repair.diff.split('\n');
    const [plus, minus] = ['+', '-'].map((sign) => lines.filter((line) => line.startsWith(sign) && !line.startsWith(sign.repeat(3))).length);
    expect(plus).toBeGreaterThan(minus as number);
    expect(handDetails(run)).toContain(`<span class="art-lines"><b><bdi>+${plus}</bdi></b><b data-sign="-"><bdi>-${minus}</bdi></b></span>`);
    expect(third).toContain('<span class="act" aria-hidden="true">Open a pull request</span>');
    // Still one main way, and nothing was opened by asking.
    expect(html(run).split('act act-main').length - 1).toBe(1);
  });

  it('is asked for only where one can be: not for code from a folder, and not for a result that was only played', async () => {
    const folder = await reach('pull', 'hand', { held: true });
    expect(folder.flow.state.pull).toBeNull();
    const played = await reach('pull', 'verdict');
    await played.flow.playSwitchOff();
    played.flow.go('hand');
    await played.flow.findPull();
    expect(played.flow.state.pull).toBeNull();
    // The same result, live and from our sample, is asked about.
    expect((await reach('pull', 'hand')).flow.state.pull?.at).toBe('offered');
  });

  it('shows the exact text before the yes, with the one sentence of our backend, and Cancel opens nothing', async () => {
    const run = await reach('pull', 'hand');
    const opens: unknown[] = [];
    const calls = (run.flow as unknown as Calls).calls;
    const open = calls.openPull;
    calls.openPull = (input) => (opens.push(input), open(input));
    await run.flow.reviewPull();
    const pull = run.flow.state.pull;
    if (pull?.at !== 'review') throw new Error('The text of the pull request is open.');
    const markup = html(run);
    expect(markup).toContain('data-place="hand:pull"');
    expect(plain(/<p class="draft">(.*?)<\/p>/s.exec(markup)?.[1] ?? '')).toBe(pull.preview);
    expect(pull.preview).toContain('Jira repair checked on 4,641 items: SAME ANSWER');
    expect(markup).toContain('<p class="quiet"><bdi>Check the full patch and branch before you approve.</bdi></p>');
    expect(markup).toContain('<button type="button" class="act act-main">Approve</button><button type="button" class="act">Cancel</button>');
    expect(markup).not.toContain('class="picks"');
    run.flow.leavePull();
    expect(run.flow.state.pull?.at).toBe('offered');
    expect(picks(html(run))).toHaveLength(3);
    expect(opens).toEqual([]);
  });

  it('ends on its number, large and as the link to it, and says that a person reviews it and we never merge', async () => {
    const run = await reach('pull', 'hand');
    const opened: string[] = [];
    run.site.open = (url) => void opened.push(url);
    await run.flow.reviewPull();
    await run.flow.openPull();
    expect(run.flow.state.pull).toMatchObject({ at: 'open', number: 12, fresh: true, state: 'open', where: { repo: 'example/backlog-brief', base: 'main' } });
    const markup = html(run);
    expect(markup).toContain('data-place="hand:opened"');
    expect(markup).toMatch(/<h1[^>]*>Pull request<\/h1>/);
    expect(markup).toContain('<button type="button" class="link made-key"><bdi>#12</bdi></button><div class="made-says"><p class="lead">A person reviews it. We never merge.</p></div>');
    expect(markup.replace(/<wbr\/>/g, '')).toContain('<strong><bdi>example/backlog-brief</bdi></strong><span class="art-branch"><bdi>main</bdi><i class="into"></i><bdi>bib/821b8c7e6906-7960</bdi></span>');
    expect(markup).toContain('<button type="button" class="act act-main">Start again</button>');
    expect(run.flow.state.said.text).toBe('Pull request 12. A person reviews it. We never merge.');
  });

  it('shows one that is open already as it is, calmly, with the way to it and no second offer', async () => {
    const run = await reach('pull-open', 'hand');
    expect(run.flow.state.pull).toMatchObject({ at: 'open', number: 12, state: 'open', fresh: false });
    const markup = html(run);
    const [, , third = ''] = picks(markup);
    expect(third).toContain('aria-label="See the pull request"');
    expect(handDetails(run)).toContain('<span class="art-number"><b><bdi>#12</bdi></b><bdi>open</bdi></span>');
    expect(markup).toContain('data-place="hand:start"');
    expect(markup).not.toMatch(/Open a pull request|pick-no|data-tone="look"/);
  });

  it('says why none can be opened in the words of our backend, in the place of the picture and not as a fault', async () => {
    const refused = html(await reach('pull-refused', 'hand'));
    expect(picks(refused)).toHaveLength(2);
    expect(refused).toContain('<p class="frame pick-no"><bdi>Scan a GitHub branch or open the sample first.</bdi></p>');
    const other = html(await reach('pull-other-open', 'hand'));
    expect(other).toContain('<p class="frame pick-no"><bdi>This site already has an open pull request for this patch. Your patch file is ready.</bdi></p>');
    for (const markup of [refused, other]) expect(markup).not.toMatch(/Open a pull request|class="lead"/);
  });

  it('leads the person who opened one from an earlier check to it, by its number, in the place of the sentence', async () => {
    const run = await reach('pull-mine-open', 'hand');
    const markup = html(run);
    expect(run.flow.state.pull).toEqual({ at: 'open', number: 12, url: 'https://github.com/example/backlog-brief/pull/12', branch: 'bib/821b8c7e6906-7960', state: 'open', fresh: false, where: null });
    expect(markup).toContain('See the pull request');
    expect(markup).toContain('<bdi>#12</bdi>');
    expect(markup).not.toMatch(/pick-no|already has an open pull request|Open a pull request/);
    // The same sentence with no pull request of this person stays the plain sentence.
    expect(html(await reach('pull-other-open', 'hand'))).toContain('<p class="frame pick-no"><bdi>This site already has an open pull request for this patch. Your patch file is ready.</bdi></p>');
  });

  it('asks for the offer again when it has run out, before the text is shown', async () => {
    const run = await reach('pull', 'hand');
    const asked: unknown[] = [];
    const calls = (run.flow as unknown as Calls).calls;
    const preview = calls.previewPull;
    calls.previewPull = (input) => (asked.push(input), preview(input));
    await run.flow.reviewPull();
    expect(asked).toHaveLength(0);
    run.flow.leavePull();
    const pull = run.flow.state.pull;
    if (pull?.at !== 'offered') throw new Error('The offer is back.');
    // The same offer with ten seconds left is not one to say yes to.
    (run.flow as unknown as { state: unknown }).state = { ...run.flow.state, pull: { ...pull, until: run.site.now() + 10_000 } };
    await run.flow.reviewPull();
    expect(asked).toHaveLength(1);
    expect(run.flow.state.pull?.at).toBe('review');
  });

  it('shows the sentence of our backend when the yes is refused, and claims no pull request', async () => {
    const run = await reach('pull', 'hand');
    (run.flow as unknown as Calls).calls.openPull = async () => ({ refused: 'The code moved. Scan the branch again.' });
    await run.flow.reviewPull();
    await run.flow.openPull();
    expect(run.flow.state.pull).toEqual({ at: 'no', why: 'The code moved. Scan the branch again.' });
    const markup = html(run);
    expect(markup).toContain('<p class="frame pick-no"><bdi>The code moved. Scan the branch again.</bdi></p>');
    expect(markup).not.toMatch(/made-key|We never merge/);
  });
});

describe('the work item', () => {
  const text = (markup: string): string => markup.replace(/<[^>]+>/g, '').replace(/&#x27;/g, "'");

  const item = (markup: string): string => /<div class="item">(.*)<\/details><\/div>/s.exec(markup)?.[0] ?? '';

  it('draws the item as the document that goes to Jira: where, the title, the first sentence, the four answers, the receipt, the steps and two closed folds', async () => {
    const run = await reach('film', 'proposed');
    const work = run.flow.state.work;
    if (work?.at !== 'proposed' || work.form === null) throw new Error('The film has a proposal with a form.');
    const markup = html(run);
    expect(markup).toContain('<div class="frame preview" data-by="you" data-form="true"><p class="warn"><bdi>You just counted this space. Its count may change.</bdi></p><div class="item">');
    const drawn = item(markup);
    expect(drawn).toContain('<p class="item-goes"><bdi>Space Demo (DEMO). Task. Assigned to you. Due 2027-01-23 UTC.</bdi></p><p class="item-title"><bdi>Replace a Jira call that stops on 30 Jan 2027 (src/backlog.ts:21)</bdi></p>');
    expect(drawn).toContain('<p><bdi>Atlassian stops </bdi><code>GET /rest/agile/1.0/board/{boardId}/backlog</code><bdi> on 30 January 2027. The repaired code gives the same answer on this Jira.</bdi></p>');
    // The four answers of the check, each under its name. A number is set as a number, and words are never set as one.
    const total = number(run.flow.state.proof!.reads.old!.shown!);
    expect([...drawn.matchAll(/<div><dt><bdi>([^<]+)<\/bdi><\/dt><dd class="(num|word)"><bdi>([^<]+)<\/bdi><\/dd><\/div>/g)].map(([, name, kind, value]) => `${name}: ${value} ${kind}`)).toEqual([
      `App today: ${total} num`,
      'New address without a repair: no total word',
      `Repaired: ${total} num`,
      `Counted one by one: ${total} num`,
    ]);
    // The receipt is one line that ends in its address, and the address is the link.
    expect(drawn.replace(/<wbr\/>/g, '')).toMatch(/<p data-ends="address"><bdi>Receipt <\/bdi><button type="button" class="link item-card"><bdi>[\w./#-]+pretend-receipt-[\w-]+<\/bdi><\/button><\/p>/);
    expect(drawn).toContain('<h2 class="item-head"><bdi>Do this</bdi></h2><ol class="item-steps"><li><p><bdi>Download the patch from Before It Breaks and apply it.</bdi></p></li><li><p><bdi>Ship it to every version your customers still use.</bdi></p></li><li><p><bdi>Run a new check, then close this item from the panel.</bdi></p></li></ol>');
    // The two folded parts are closed. One press opens each, and all their words are on the page before the approval.
    expect(drawn.match(/<details class="item-fold"><summary><bdi>([^<]+)<\/bdi><\/summary>/g)).toEqual(['<details class="item-fold"><summary><bdi>Where the date comes from</bdi></summary>', '<details class="item-fold"><summary><bdi>What we did not check</bdi></summary>']);
    expect(drawn).not.toContain('<details class="item-fold" open');
    expect(drawn).toContain('<button type="button" class="link"><bdi>Atlassian changelog</bdi></button><bdi> (read 13 Dec 2026). </bdi><bdi>No wording available.</bdi></p></details>');
    expect(markup).toContain('>Approve</button><button type="button" class="act">Cancel</button>');
    expect(markup).not.toContain('From your agent');
  });

  it('leaves out no word of the document, and adds none of its own', async () => {
    for (const [play, upto] of [['film', 'proposed'], ['not-pinned', 'proposed'], ['work-odd-words', 'proposed']] as const) {
      const run = await reach(play, upto);
      const work = run.flow.state.work;
      if (work?.at !== 'proposed' || work.form === null) throw new Error(`${play} has a proposal with a form.`);
      // Every text of the form, in the order of the document. A link says its words, a card its address.
      const said = (parts: { type: string; text?: string; attrs?: { url: string } }[]): string => parts.map((part) => part.text ?? part.attrs?.url ?? '').join('');
      const words = [work.form.destination, work.form.title, ...work.form.description.content.flatMap((block) => {
        if (block.type === 'paragraph' || block.type === 'heading') return [said(block.content)];
        // The page sets each answer under its name, so it reads the table column by column.
        if (block.type === 'table') return block.content[0]!.content.flatMap((name, n) => [said(name.content[0]!.content), said(block.content[1]!.content[n]!.content[0]!.content)]);
        if (block.type === 'orderedList') return block.content.map((step) => said(step.content[0]!.content));
        return [block.attrs.title, ...block.content.map((line) => said(line.content))];
      })];
      const onPage = text(item(html(run)).replace(/<wbr\/>/g, '').replace(/<\/(p|dt|dd|h2|summary)>/g, '\n')).replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/https:\/\//g, '');
      expect([play, onPage.split('\n').map((one) => one.trim()).filter(Boolean)]).toEqual([play, words.map((one) => one.replace(/https:\/\//g, '').trim())]);
      expect(ourText(item(html(run))).trim()).toBe('');
    }
  });

  it('makes a link only of a link field, and of nothing that the text itself holds', async () => {
    const run = await reach('work-odd-words', 'proposed');
    const markup = item(html(run));
    // A file name written like page code and like a link is letters and nothing else.
    expect(markup).toContain('(&lt;b&gt;src&lt;/b&gt;/[click|https://outside.invalid] &lt;a href=&quot;javascript:alert(1)&quot;&gt;x&lt;/a&gt;.ts:21)</bdi></p>');
    expect(markup).not.toMatch(/<b>|<a |<script/);
    // The only links are the two link fields of the form: the receipt and the source of the date.
    expect([...markup.matchAll(/<button type="button" class="link[^"]*"><bdi>(.*?)<\/bdi>/g)].map((found) => found[1]!.replace(/<wbr\/>/g, '').slice(0, 19))).toEqual(['beforeitbreaks.verc', 'Atlassian changelog']);
    // A link field that is no plain https address is shown whole and can not be pressed.
    const work = run.flow.state.work;
    if (work?.at !== 'proposed' || work.form === null) throw new Error('It has a form.');
    const bad = { ...work.form, description: { ...work.form.description, content: [
      { type: 'paragraph' as const, content: [
        { type: 'text' as const, text: 'Open', marks: [{ type: 'link' as const, attrs: { href: 'javascript:alert(1)' } }] as [{ type: 'link'; attrs: { href: string } }] },
        { type: 'inlineCard' as const, attrs: { url: 'http://plain.invalid/x' } },
        { type: 'inlineCard' as const, attrs: { url: 'https://ok.invalid/a b' } },
      ] },
    ] } };
    const odd = renderToStaticMarkup(<View state={{ ...run.flow.state, work: { ...work, form: bad } }} flow={run.flow} site={run.site} />);
    expect(odd).toContain('<p><bdi>Open (javascript:alert(1))</bdi><bdi>http://plain.invalid/x</bdi><bdi>https://ok.invalid/a b</bdi></p>');
    expect(/<div class="item">.*?<\/div>/s.exec(odd)?.[0]).not.toContain('<button');
  });

  it('draws only a form that it knows, and shows the plain text when it does not', async () => {
    const run = await reach('film', 'proposed');
    const work = run.flow.state.work;
    if (work?.at !== 'proposed' || work.form === null) throw new Error('The film has a proposal with a form.');
    const good = work.form;
    expect(formOf(good)).toBe(good);
    const content = good.description.content;
    const withBlock = (block: unknown): unknown => ({ ...good, description: { ...good.description, content: [...content, block] } });
    const unknown = [
      null, 'text', [], {}, { ...good, title: 5 }, { ...good, warning: undefined }, { ...good, destination: null }, { ...good, description: null }, { ...good, description: { type: 'doc', content: 'x' } },
      withBlock({ type: 'panel', content: [] }), withBlock({ type: 'paragraph', content: [{ type: 'mention', attrs: { id: '1' } }] }),
      withBlock({ type: 'paragraph', content: [{ type: 'text', text: 'x', marks: [{ type: 'strong' }] }] }), withBlock({ type: 'paragraph', content: [{ type: 'text', text: 'x', marks: [{ type: 'code' }, { type: 'code' }] }] }),
      withBlock({ type: 'paragraph', content: [{ type: 'text', text: 'x', marks: [{ type: 'link', attrs: {} }] }] }), withBlock({ type: 'paragraph', content: [{ type: 'text', text: 5 }] }),
      withBlock({ type: 'paragraph', content: [{ type: 'text', text: 'x', html: '<b>' }] }), withBlock({ type: 'expand', attrs: {}, content: [] }), withBlock({ type: 'expand', attrs: { title: 'x' }, content: [{ type: 'table' }] }),
      withBlock({ type: 'orderedList', content: [{ type: 'bullet' }] }), withBlock({ type: 'table', content: [{ type: 'tableRow', content: [{ type: 'cell', content: [] }] }] }), withBlock({ type: 'media' }),
    ];
    for (const one of unknown) expect([JSON.stringify(one)?.slice(0, 60), formOf(one)]).toEqual([JSON.stringify(one)?.slice(0, 60), null]);
    // A table that is not names over one row of values is drawn as a plain table, with every cell.
    const wide = { type: 'table' as const, attrs: { isNumberColumnEnabled: false as const, layout: 'default' as const }, content: [0, 1, 2].map((n) => ({ type: 'tableRow' as const, content: [{ type: 'tableCell' as const, content: [{ type: 'paragraph' as const, content: [{ type: 'text' as const, text: `cell ${n}` }] }] }] })) };
    expect(pairsOf(wide)).toBeNull();
    const table = renderToStaticMarkup(<View state={{ ...run.flow.state, work: { ...work, form: withBlock(wide) as typeof good } }} flow={run.flow} site={run.site} />);
    expect(table).toContain('<table class="item-table"><tbody><tr><td><bdi>cell 0</bdi> </td></tr><tr><td><bdi>cell 1</bdi> </td></tr><tr><td><bdi>cell 2</bdi> </td></tr></tbody></table>');

    // A backend that sends no form, or one that the page does not know: the plain text, word for word, in its own order.
    const plain = await reach('work-no-form', 'proposed');
    const old = plain.flow.state.work;
    if (old?.at !== 'proposed') throw new Error('It has a proposal.');
    expect(old.form).toBeNull();
    const preview = /<div class="frame preview" data-by="you" data-form="false">(.*?)<\/div>/s.exec(html(plain))?.[1] ?? '';
    expect(preview).toContain('<p class="warn"><bdi>You just counted this space. Its count may change.</bdi></p>');
    expect(preview).toContain('<strong>Space Demo (DEMO). Task. Assigned to you. Due 2027-01-23 UTC.</strong>');
    expect(text(preview.replace(/<\/p>/g, '\n')).trim()).toBe(old.preview);
  });

  it('ends on the key of the new item, large and as the link to it, with what is in it and what happens next', async () => {
    const run = await reach('film', 'made');
    const made = html(run);
    expect(made).toMatch(/<h1[^>]*>Made<\/h1>/);
    expect(made).toContain('<button type="button" class="link made-key"><bdi>DEMO-4642</bdi></button>');
    expect(made).toContain('<p class="outcome lead" data-tone="ok"><bdi>Saved as approved.</bdi></p><p class="lead">Close it after a new check.</p>');
    // What is in it: the item that the person approved, without the warning that was only for the moment before.
    expect(made).not.toContain('made-holds');
    expect(made).toContain('act-more');
    expect(handDetails(run)).toContain('<div class="frame preview made-holds" data-form="true"><div class="item"><p class="item-goes"><bdi>Space Demo (DEMO). Task. Assigned to you. Due 2027-01-23 UTC.</bdi></p>');
    expect(item(handDetails(run))).toBe(item(html(await reach('film', 'proposed'))));
    expect(made).not.toContain('You just counted this space');
    expect(made).toContain('<button type="button" class="act act-main">Start again</button>');
    expect(made).not.toContain('class="picks"');
    expect(run.flow.state.said.text).toBe('Made DEMO-4642. Saved as approved.');
    // Without a form the same place holds the plain text.
    const holds = /<div class="frame preview made-holds" data-form="false">(.*?)<\/div>/s.exec(handDetails(await reach('work-no-form', 'made')))?.[1] ?? '';
    expect(text(holds)).toBe('Space Demo (DEMO). Task. Assigned to you. Due 2027-01-23 UTC.\nReplace GET /rest/agile/1.0/board/{boardId}/backlog\nsrc/backlog.ts:21\nGET /rest/agile/1.0/board/{boardId}/backlog\nPlan for 2027-01-30 UTC.\nSAME ANSWER on 14 Dec 2026 UTC for snapshot 0a1b2c3d4e5f.\nShip this to each version your customers still use.');
  });

  it('shows what Jira confirmed word for word, and calls only one line a plain success', async () => {
    const differs = html(await reach('work-differs', 'made'));
    expect(differs).toContain('<p class="outcome lead" data-tone="look"><bdi>Saved but different: title, due date.</bdi></p><p class="lead">Close it after a new check.</p>');
    const unsure = html(await reach('work-not-checked', 'made'));
    expect(unsure).toContain('<p class="outcome lead" data-tone="look"><bdi>Could not check. Look in Jira before you try again.</bdi></p>');
    // Without a saved note of the item we can't promise that a check closes it.
    expect(unsure).not.toContain('Close it after a new check.');
    expect(html(await reach('film', 'made'))).toContain('data-tone="ok"');
  });

  it('says an item was there already and shows no text that Jira did not get', async () => {
    const run = await reach('film', 'made');
    const state = { ...run.flow.state, work: { at: 'made' as const, key: 'DEMO-7', say: 'DEMO-7 already covers this call.', preview: 'A new text that Jira never got', form: null } };
    const page = renderToStaticMarkup(<View state={state} flow={run.flow} site={run.site} />);
    expect(page).toMatch(/<h1[^>]*>Already in Jira<\/h1>/);
    expect(page).not.toMatch(/<h1[^>]*>Made<\/h1>/);
    expect(page).toContain('<bdi>DEMO-7 already covers this call.</bdi>');
    expect(page).not.toContain('A new text that Jira never got');
    expect(renderToStaticMarkup(<HandDetails state={state} site={run.site} />)).toBe('');
    // A new item still ends on Made and its approved text.
    expect(handDetails(run)).toContain('made-holds');
  });

  it('never makes a link of a key that is not a key of Jira', async () => {
    const run = await reach('film', 'made');
    const odd = renderToStaticMarkup(<View state={{ ...run.flow.state, work: { at: 'made', key: 'javascript:alert(1)', say: 'Saved as approved.', preview: 'x', form: null } }} flow={run.flow} site={run.site} />);
    expect(odd).toContain('<p class="made-key"><bdi>javascript:alert(1)</bdi></p>');
    expect(odd).not.toContain('class="link made-key"');
  });

  it("draws an agent's proposal as one that waits, in the list and in its preview, and never as approved", async () => {
    const run = await reach('work-from-agent', 'hand');
    const list = html(run);
    expect(list).toContain('<div class="frame preview waits" data-by="agent"><p class="by">From your agent. Not approved.</p>');
    expect(list).toContain('<bdi>src/search.ts:40</bdi></strong><code>GET /rest/api/3/search</code><bdi>15:20 UTC</bdi><button type="button" class="act">Review</button>');
    await run.flow.reviewWork(run.flow.state.pending[0]!);
    expect(run.flow.state.work).toMatchObject({ at: 'proposed', by: 'agent' });
    const preview = html(run);
    expect(preview).toContain('<div class="frame preview" data-by="agent" data-form="true"><p class="by">From your agent. Not approved.</p><div class="item">');
    // What the agent said about itself is in a folded part. It is on the page, word for word, before the yes.
    expect(preview).toContain('<details class="item-fold"><summary><bdi>What we did not check</bdi></summary><p><bdi>Proposed through Before It Breaks MCP (client name unknown) for the assignee.</bdi></p>');
    expect(preview).not.toMatch(/data-tone|Saved as approved|data-by="you"/);
    expect(html(await reach('film', 'hand'))).not.toContain('From your agent');
  });
});

describe('the space a work item goes to', () => {
  const line = (name: string): string => `<p class="quiet goes">In <strong><bdi>${name}</bdi></strong>. <button type="button" class="link">Change</button></p>`;
  const names = (markup: string): string[] => [...markup.matchAll(/<input type="radio" name="target"[^>]*\/><strong><bdi>(.*?)<\/bdi>/g)].map((found) => found[1] ?? '');

  it('is the space of the board that was just checked, named in one quiet line with no list', async () => {
    const run = await reach('many-spaces', 'hand', { noSpace: true });
    expect(run.flow.state.space).toEqual({ id: '10018', name: 'Platform Tools', key: 'PT' });
    const markup = html(run);
    expect(markup).toContain(line('Platform Tools'));
    expect(markup).not.toMatch(/type="radio"|type="search"|Account Help/);
    expect(markup).toMatch(/<button type="button" class="pick" aria-label="Make a Jira work item" aria-describedby="[^"]+">/);
    // A page that was opened from a space has its space already and shows no line.
    expect(html(await reach('many-spaces', 'hand'))).not.toContain('class="quiet goes"');
  });

  it('opens the list only when the person asks to change it, with a search field and no service desk first', async () => {
    const run = await reach('many-spaces', 'hand', { noSpace: true });
    run.flow.changeSpace();
    await run.flow.findTargets('');
    const markup = html(run);
    expect(markup).toContain('<legend class="sr">Which space gets the work item?</legend><input type="search" class="find-space" aria-label="Search for a space" placeholder="Search for a space"');
    const listed = names(markup);
    expect(listed).toHaveLength(15);
    expect(listed.slice(0, 2)).toEqual(['Design System', 'Finance Operations']);
    expect(listed.slice(-2)).toEqual(['Account Help Desk', 'Customer Support']);
    // The space of the board stays chosen in the open list.
    expect(markup).toMatch(/<input type="radio" name="target" checked=""\/><strong><bdi>Platform Tools<\/bdi>/);
    expect(markup).not.toContain('class="quiet goes"');
  });

  it('searches with what is typed, never picks from a search by itself, and shows only the answer to the last search', async () => {
    const run = await reach('many-spaces', 'hand', { noSpace: true });
    run.flow.changeSpace();
    const [slow, fast] = [run.flow.findTargets('s'), run.flow.findTargets('plat')];
    await Promise.all([slow, fast]);
    expect(run.flow.state.targets).toEqual([{ id: '10018', name: 'Platform Tools', key: 'PT' }]);
    await run.flow.findTargets('desk');
    expect(names(html(run))).toEqual(['Account Help Desk']);
    expect(run.flow.state.space?.key).toBe('PT');
    // An empty list with nothing typed means that no space takes a work item. The page of a search says less: see the browser test.
    await run.flow.findTargets('no such space');
    expect(run.flow.state.targets).toEqual([]);
    expect(html(run)).toContain('<p class="quiet">You can make work items in no space here.</p>');
  });

  it('goes to the space the person picks, and the list closes again', async () => {
    const run = await reach('many-spaces', 'hand', { noSpace: true });
    run.flow.changeSpace();
    await run.flow.findTargets('');
    // The arrow keys move the choice and leave the list open.
    run.flow.chooseTarget('10015', false);
    expect([run.flow.state.space?.name, run.flow.state.picking]).toEqual(['Marketing', true]);
    run.flow.chooseTarget('10010');
    expect(run.flow.state.picking).toBe(false);
    expect(html(run)).toContain(line('Design System'));
    await run.flow.proposeWork();
    expect(run.flow.state.work).toMatchObject({ at: 'proposed', by: 'you' });
  });

  it('takes the first space that is no service desk when the board has no space for this person', async () => {
    const run = await reach('no-home', 'hand', { noSpace: true });
    expect(run.flow.state.space?.name).toBe('Design System');
    expect(html(run)).toContain(line('Design System'));
  });

  it('still finds a space on a backend that only has the first list of spaces', async () => {
    const run = await reach('film', 'receipt', { noSpace: true });
    const old = (run.flow as unknown as { calls: { workSpaces?: unknown } }).calls;
    delete old.workSpaces;
    run.flow.go('hand');
    await run.flow.findSpace();
    expect(run.flow.state.space).toEqual({ id: '10001', name: 'Demo', key: 'DEMO' });
    expect(html(run)).toContain(line('Demo'));
  });

  it('closes the way to a work item on a Jira with no space that takes one, and says so', async () => {
    const run = await reach('film', 'hand', { noSpace: true });
    const none = renderToStaticMarkup(<View state={{ ...run.flow.state, work: null, targets: [], space: null }} flow={run.flow} site={run.site} />);
    expect(none).toContain('<p>You can make work items in no space here.</p>');
    expect(none).toMatch(/aria-label="Make a Jira work item" aria-describedby="[^"]+" disabled=""/);
    expect(none).not.toContain('act act-main');
    // While we have not asked yet, the page says nothing about spaces.
    const early = renderToStaticMarkup(<View state={{ ...run.flow.state, work: null, targets: null, space: null, spaceAsked: false }} flow={run.flow} site={run.site} />);
    expect(early).not.toMatch(/no space|Open this page from a space/);
    // When the list could not be read, it does not claim that there is no space.
    const unread = renderToStaticMarkup(<View state={{ ...run.flow.state, work: null, targets: null, space: null }} flow={run.flow} site={run.site} />);
    expect(unread).toContain('<p>Open this page from a space to make a work item.</p>');
  });
});

describe('what changed at Atlassian', () => {
  const read = async (play: 'watch' | 'watch-nothing-new' | 'watch-all-read' | 'watch-many' | 'film'): Promise<Reached> => {
    const run = await reach(play, 'open');
    await run.flow.peekWatch();
    return run;
  };

  it('is offered on the first screen only when our backend gave the daily read', async () => {
    expect(html(await read('watch'))).toContain('>What changed at Atlassian</button>');
    // A backend that can't give it leaves no button that would lead nowhere.
    const none = await read('film');
    expect(none.flow.state.watch).toBeNull();
    expect(html(none)).not.toContain('What changed at Atlassian');
  });

  it('draws each change as one row: the call, the old day struck, the new day, the words, the link and the day we saw it', async () => {
    const run = await read('watch');
    run.flow.go('watch');
    const markup = html(run);
    expect(markup).toMatch(/<h1[^>]*>What changed at Atlassian\?<\/h1>/);
    const row = /<li class="frame shift" data-status="waits">.*?<\/li>/s.exec(markup)?.[0] ?? '';
    expect(row).toContain('<p class="shift-call"><strong><bdi>GET /<wbr/>rest/<wbr/>agile/<wbr/>1.0/<wbr/>board/<wbr/>{boardId}/<wbr/>backlog</bdi></strong><bdi>moved date</bdi></p>');
    // The day it had is struck through, the day it has now stands as itself. Each is named for a screen reader.
    expect(row).toContain('<del><span class="sr">Was </span><bdi>30 January 2027</bdi></del><ins data-day="true"><span class="sr">Now </span><bdi>1 March 2027</bdi></ins>');
    expect(row).toContain('<p><bdi>We are extending the deprecation period for the board issue operations.</bdi></p>');
    expect(row).toContain('<button type="button" class="link"><bdi>developer.atlassian.com/<wbr/>cloud/<wbr/>jira/<wbr/>software/<wbr/>changelog/</bdi></button>');
    expect(row).toContain('<p class="shift-saw"><span>We saw it</span> <bdi>13 December 2026</bdi></p>');
    expect(row.match(/<button type="button" class="act">Seen<\/button>/g)).toHaveLength(1);
  });

  it('shows both stop dates for the same call beside their own read dates', async () => {
    const { flow, site } = await read('watch');
    flow.go('watch');
    const watch = flow.state.watch!;
    const change = { ...watch.changes[0]!, before: null, kind: 'new retirement' };
    const words = 'GET /old will be removed on 2027-03-01.';
    const changes = [
      { ...change, key: 'GET /old', source: 'jira-software', url: 'https://developer.atlassian.com/cloud/jira/software/swagger.v3.json',
        words: 'Will be removed on 2027-01-30.', after: { date: '2027-01-30', words: 'Will be removed on 2027-01-30.' }, observedAt: '2026-12-13T22:25:05Z' },
      { ...change, id: 'feed', key: 'CHANGE-1', source: 'feed', url: 'https://developer.atlassian.com/changelog/#CHANGE-1',
        words, after: { date: '2027-03-01', words }, observedAt: '2026-12-14T09:00:00Z' },
    ];
    const markup = renderToStaticMarkup(<View state={{ ...flow.state, watch: { ...watch, changes } }} flow={flow} site={site} />);
    const rows = markup.replace(/<wbr\/>/g, '').match(/<li class="frame shift".*?<\/li>/gs) ?? [];
    expect(rows).toHaveLength(2);
    expect(rows[0]).toMatch(/GET \/old.*30 January 2027.*swagger\.v3\.json.*13 December 2026/s);
    expect(rows[1]).toMatch(/CHANGE-1.*1 March 2027.*GET \/old.*changelog.*14 December 2026/s);
  });

  it('makes up no day: a change with none says so, and a day that did not move is not struck', async () => {
    const run = await read('watch');
    run.flow.go('watch');
    const rows = html(run).match(/<li class="frame shift".*?<\/li>/gs) ?? [];
    expect(rows).toHaveLength(3);
    // A new retirement that has no day yet.
    expect(rows[1]).toContain('<p class="shift-days"><ins data-day="false"><span class="sr">Now </span>No date</ins></p>');
    // Words that were edited under the same day: the day once, the old words struck above the new ones.
    expect(rows[2]).toContain('<p class="shift-days"><ins data-day="true"><span class="sr">Now </span><bdi>1 May 2025</bdi></ins></p>');
    expect(rows[2]).toContain('<del><bdi>Deprecated.</bdi></del><p><bdi>Use the evaluate operation.</bdi></p>');
    expect(html(run)).not.toMatch(/<bdi>-<\/bdi>/);
  });

  it('keeps a change that was marked, quiet and without its button', async () => {
    const run = await read('watch');
    run.flow.go('watch');
    expect(html(run).match(/>Seen<\/button>/g)).toHaveLength(2);
    await run.flow.markSeen('c1');
    const markup = html(run);
    expect(markup.match(/>Seen<\/button>/g)).toHaveLength(1);
    expect(markup.match(/<li class="frame shift" data-status="seen">/g)).toHaveLength(2);
    expect(markup).toContain('<span class="seen" role="img" aria-label="Seen"></span>');
    expect(markup.replace(/<wbr\/>/g, '')).toContain('GET /rest/agile/1.0/board/{boardId}/backlog');
  });

  it('loads the next waiting change and keeps discarded history out of the waiting count', async () => {
    const rows = (await read('watch')).flow.state.watch!.changes.filter(row => row.status !== 'seen');
    let page = 0;
    const run = await reach('watch', 'open', { wrap: inner => ({
      ...inner,
      getWatch: async () => ({ changes: [rows[page]!], more: 1 - page, dropped: 7, sources: [] }),
      markWatchSeen: async () => { page++; return true; },
    }) });
    await run.flow.peekWatch();
    run.flow.go('watch');
    expect(html(run)).toContain('<bdi>+1</bdi>');
    await run.flow.markSeen(rows[0]!.id);
    expect(run.flow.state.watch!.changes[0]?.id).toBe(rows[1]!.id);
    expect(html(run)).not.toContain('<bdi>+');
    expect(html(run)).toContain('7 older changes are no longer available.');
    await run.flow.markSeen(rows[1]!.id);
    expect(html(run)).toContain('Nothing new.');
  });

  it('shows four changes at once, the ones that wait first, and counts the ones behind them', async () => {
    const run = await read('watch-many');
    run.flow.go('watch');
    const markup = html(run);
    expect(markup.match(/<li class="frame shift" data-status="waits">/g)).toHaveLength(4);
    expect(markup).not.toContain('data-status="seen"');
    // Two more wait on the page and three are still with our backend.
    expect(markup).toContain('<p class="quiet"><bdi>+5</bdi></p>');
    // Marking one brings the next one up, and the marked one gives its row to a change that waits.
    await run.flow.markSeen(run.flow.state.watch!.changes[0]!.id);
    const after = html(run);
    expect(after.match(/data-status="waits"/g)).toHaveLength(4);
    expect(after).toContain('<bdi>+4</bdi>');
  });

  it('answers first: since when nothing is new, then how many lists we read and when', async () => {
    const run = await read('watch-all-read');
    run.flow.go('watch');
    const markup = html(run);
    expect(markup).not.toContain('class="shifts"');
    expect(markup).toContain('<p class="none-new">Nothing new since <bdi>13 December</bdi>.</p>');
    // One square for each list, and the line that counts them.
    expect(markup).toContain(`<p class="quiet lists-read"><span class="lists" aria-hidden="true">${'<i data-read="true"></i>'.repeat(8)}</span>8 of Atlassian&#x27;s lists, read today.</p>`);
    // The table of the lists is in Details, which is closed.
    expect(markup).not.toContain('<table');
    expect(markup).toContain('aria-expanded="false"');
    expect(markup).not.toContain('class="unread"');
    // In another year the day says its year.
    const later = await reach('watch-all-read', 'open', { now: '2027-01-05T09:00:00Z' });
    await later.flow.peekWatch();
    later.flow.go('watch');
    expect(html(later)).toContain('<p class="none-new">Nothing new since <bdi>13 December 2026</bdi>.</p>');
    expect(html(later)).toContain('8 of Atlassian&#x27;s lists, read <bdi>14 December 2026</bdi>.</p>');
  });

  it('names a list that could not be read on the main view, and never counts it as read', async () => {
    const run = await read('watch-nothing-new');
    run.flow.go('watch');
    const markup = html(run);
    expect(markup).toContain('<p class="none-new">Nothing new since <bdi>13 December</bdi>.</p>');
    expect(markup).toContain('<i data-read="true"></i><i data-read="true"></i><i data-read="false"></i><i data-read="true"></i></span>3 of Atlassian&#x27;s 4 lists, read today.</p>');
    expect(markup).toContain('<p class="unread"><bdi>Service Management</bdi>, last read <bdi>11 December</bdi>.</p>');
    // The same line stands under changes that wait.
    const full = await read('watch');
    full.flow.go('watch');
    expect(html(full)).toContain('class="shifts"');
    expect(html(full)).not.toContain('class="none-new"');
    expect(html(full)).toContain('<p class="unread"><bdi>Service Management</bdi>, last read <bdi>11 December</bdi>.</p>');
  });

  it('says nothing is new only while no change waits, and then since the newest change', async () => {
    const run = await read('watch');
    run.flow.go('watch');
    expect(html(run)).not.toContain('Nothing new');
    await run.flow.markSeen('c1');
    expect(html(run)).not.toContain('Nothing new');
    await run.flow.markSeen('c2');
    const markup = html(run);
    expect(markup).toContain('<p class="none-new">Nothing new since <bdi>13 December</bdi>.</p>');
    expect(markup.match(/<li class="frame shift" data-status="seen">/g)).toHaveLength(3);
    // A backend that sends no day gets no day made up.
    const bare = renderToStaticMarkup(<View state={{ ...run.flow.state, watch: { sources: run.flow.state.watch!.sources, changes: [] } }} flow={run.flow} site={run.site} />);
    expect(bare).toContain('<p class="none-new">Nothing new.</p>');
  });

  it('keeps the table of the lists in Details, with names a person knows', async () => {
    const run = await read('watch-many');
    const all = renderToStaticMarkup(<Lists sources={run.flow.state.watch!.sources} />);
    expect([...all.matchAll(/<th scope="row"><bdi>(.*?)<\/bdi><\/th>/g)].map((found) => found[1])).toEqual(['Jira', 'Jira Software', 'Service Management', 'Service Management Operations', 'Confluence (old)', 'Confluence (new)', 'Bitbucket', 'Changelog']);
    const some = renderToStaticMarkup(<Lists sources={[...(await read('watch')).flow.state.watch!.sources, { name: 'a-new-list', lastRead: '2026-12-14T04:10:00Z', failedAt: null, stale: false }]} />);
    expect(some).toContain('<table class="pages"><thead><tr><th scope="col">Lists we read</th><th scope="col">Last read</th><th scope="col">Not read on</th></tr></thead>');
    expect(some).toContain('<tr data-stale="false"><th scope="row"><bdi>Jira Software</bdi></th><td data-label="Last read"><bdi>14 December 2026, 04:10 UTC</bdi></td><td><bdi></bdi></td></tr>');
    expect(some).toContain('<tr data-stale="true" title="This list was not read for two days."><th scope="row"><bdi>Service Management</bdi></th><td data-label="Last read"><bdi>11 December 2026, 04:10 UTC</bdi></td><td data-label="Not read on"><bdi>14 December 2026</bdi></td></tr>');
    // A list that we have no name for keeps the one it came with.
    expect(some).toContain('<th scope="row"><bdi>a-new-list</bdi></th>');
  });
});

describe('your saved filters', () => {
  const JANUARY = '2027-01-12T10:00:00Z';
  /** The first screen once the filters were read, the daily read with them, their own screen, and that screen after a count. */
  const at = async (play: CaseName, where: 'first' | 'daily' | 'own' | 'counted', now?: string): Promise<Reached> => {
    const run = await reach(play, 'open', now === undefined ? {} : { now });
    if (where === 'first') await run.flow.peekFilters();
    if (where === 'daily') {
      await run.flow.peekWatch();
      await run.flow.peekFilters();
      run.flow.go('watch');
    }
    if (where === 'own' || where === 'counted') await run.flow.toFilters('open');
    if (where === 'counted') await run.flow.countFilters();
    return run;
  };
  const line = (words: string): string => `<button type="button" class="link filters-line"><span>${words}</span></button>`;
  const rows = (markup: string): string[] => markup.match(/<li class="call filter".*?<\/li>/gs) ?? [];
  const tallies = (markup: string): string[][] => rows(markup).map((row) => [...row.matchAll(/<span class="tally" data-lower="(true|false)"><b><bdi>([^<]+)<\/bdi><\/b><bdi>([^<]+)<\/bdi><\/span>/g)].map(([, lower, count, day]) => `${count} on ${day}${lower === 'true' ? ', lower' : ''}`));

  it('get one small line on the first screen, only when a change reaches at least one', async () => {
    expect(html(await at('filters-some', 'first'))).toContain(line('4 saved filters, from <bdi>11 January 2027</bdi>.'));
    expect(html(await at('filters-one', 'first'))).toContain(line('1 saved filter, from <bdi>11 January 2027</bdi>.'));
    // From the day the change holds, the line says since.
    expect(html(await at('filters-some', 'first', JANUARY))).toContain(line('4 saved filters, since <bdi>11 January 2027</bdi>.'));
    for (const play of ['filters-none', 'filters-allow', 'film'] as const) expect([play, html(await at(play, 'first')).includes('filters-line')]).toEqual([play, false]);
  });

  it('get one line on the daily read: the way to them, that none is hit, or the way to read them', async () => {
    expect(html(await at('filters-some', 'daily'))).toContain(line('4 saved filters, from <bdi>11 January 2027</bdi>.'));
    expect(html(await at('filters-watch', 'daily'))).toContain(line('4 saved filters, from <bdi>11 January 2027</bdi>.'));
    const none = html(await at('filters-none', 'daily'));
    expect(none).toContain('<p class="quiet">None of your 12 filters is hit.</p>');
    expect(none).not.toContain('filters-line');
    // They could not be read yet, so the line is the way to read them. It claims nothing.
    expect(html(await at('filters-allow', 'daily'))).toContain('<button type="button" class="link filters-line">Your saved filters</button>');
    // A backend that can not read filters leaves no line that would lead nowhere.
    const without = await reach('watch-all-read', 'open');
    await without.flow.peekWatch();
    without.flow.go('watch');
    expect(html(without)).not.toMatch(/filters/i);
  });

  it('say the numbers first, in one or two sentences, and say what was not read', async () => {
    const said = async (play: CaseName): Promise<string> => /<p class="none-new filters-say"[^>]*>(.*?)<\/p>/.exec(html(await at(play, 'own')))?.[1] ?? '';
    expect(await said('filters-one')).toBe('1 of your 12 filters looks at history.');
    expect(await said('filters-some')).toBe('3 of your 12 filters look at history. 1 searches links or worklogs.');
    expect(await said('filters-none')).toBe('None of your 12 filters is hit.');
    expect(await said('filters-limit')).toBe('3 of the first 1,000 filters look at history. 1 searches links or worklogs.');
    expect(html(await at('filters-limit', 'own'))).toContain('<p class="unread">204 more were not read.</p>');
    expect(html(await at('filters-some', 'own'))).not.toContain('class="unread"');
    // Every way the sentence can go, from the numbers alone.
    expect(filtersSay({ history: 0, limits: 2, read: 12, cut: false })).toEqual(['2 of your 12 filters search links or worklogs.']);
    expect(filtersSay({ history: 0, limits: 1, read: 1, cut: false })).toEqual(['1 of your 1 filter searches links or worklogs.']);
    expect(filtersSay({ history: 0, limits: 0, read: 1, cut: false })).toEqual(['Your filter is not hit.']);
    expect(filtersSay({ history: 0, limits: 0, read: 1000, cut: true })).toEqual(['None of the first 1,000 filters is hit.']);
    expect(filtersSay({ history: 0, limits: 0, read: 0, cut: false })).toEqual(['You have no saved filters.']);
    // With nothing read and something left, nobody may say that there are no filters.
    expect(filtersSay({ history: 0, limits: 0, read: 0, cut: true })).toEqual(['We could not read your filters.']);
    expect([filtersLeft(1), filtersLeft(204), filtersLeft(null)]).toEqual(['1 more was not read.', '204 more were not read.', 'More were not read.']);
  });

  it('draw each filter as one row: a mark for what it searches, its name as the link, and room for its counts', async () => {
    const markup = html(await at('filters-some', 'own'));
    expect(rows(markup)).toHaveLength(4);
    expect(rows(markup)[0]).toBe('<li class="call filter" data-kind="history" data-own="true"><i class="kind" aria-hidden="true"></i><span class="sr">History</span><button type="button" class="link"><bdi>Sprint history: what was In Progress</bdi></button><span class="tallies" data-state="none"></span></li>');
    expect(rows(markup)[3]).toContain('data-kind="limits" data-own="false"><i class="kind" aria-hidden="true"></i><span class="sr">Links or worklogs</span>');
    // Before a count the one thing to do is to count. No number stands there that nobody asked Jira for.
    expect(markup).toContain('<button type="button" class="act act-main">Count now</button><button type="button" class="act">Back</button>');
    expect(tallies(markup).flat()).toEqual([]);
    // With no filter that is reached there is nothing to count, and the way back is the one action.
    const none = html(await at('filters-none', 'own'));
    expect([rows(none).length, none.includes('Count now')]).toEqual([0, false]);
    expect(none).toContain('<button type="button" class="act act-main">Back</button>');
  });

  it('show ten filters and count the rest', async () => {
    const markup = html(await at('filters-many', 'own'));
    expect(rows(markup)).toHaveLength(10);
    expect(markup).toContain('<p class="quiet"><bdi>+4</bdi></p>');
    expect(html(await at('filters-some', 'own'))).not.toContain('<bdi>+');
  });

  it('keep a name as text, whatever it holds, and never put it into an address', async () => {
    const run = await at('filters-odd-names', 'own');
    const markup = html(run);
    expect(markup).toContain('<bdi>&lt;script&gt;alert(1)&lt;/script&gt; &amp; &quot;quotes&quot; &lt;b&gt;bold&lt;/b&gt;</bdi>');
    expect(markup).not.toContain('<script>');
    // A name of nothing but spaces could not be pressed, so Jira's own number stands for it.
    expect(rows(markup)[4]).toContain('<button type="button" class="link"><bdi>10005</bdi></button>');
    expect(rows(markup)[0]).toContain('used by the monthly report)</bdi>');
  });

  it('show each count as a number with its day, and make the way back the one action once all are counted today', async () => {
    const markup = html(await at('filters-some', 'counted'));
    expect(tallies(markup)).toEqual([['2,104 on 14 December'], ['318 on 14 December'], ['12,640 on 14 December'], ['57 on 14 December']]);
    expect(rows(markup)[0]).toContain('<span class="tallies" data-state="counted"><span class="tally" data-lower="false"><b><bdi>2,104</bdi></b><bdi>14 December</bdi></span></span>');
    expect(markup).toContain('<button type="button" class="act act-main">Back</button><button type="button" class="act">Count now</button>');
    // Before the day of the change nothing is said about fewer items or about what will be lost.
    expect(markup).not.toContain('class="fewer"');
    expect(ourText(markup)).not.toMatch(/fewer|lose|lost|less|missing/i);
    expect(markup).toContain('<p class="notice-day">From <bdi>11 January 2027</bdi></p>');
  });

  it('show the first count beside the new one, and say fewer items only for a lower count after the limit started', async () => {
    const before = html(await at('filters-lower', 'own', JANUARY));
    expect(tallies(before)[0]).toEqual(['2,104 on 14 December 2026']);
    expect(before).not.toContain('class="fewer"');
    expect(before).toContain('<button type="button" class="act act-main">Count now</button>');
    const run = await at('filters-lower', 'counted', JANUARY);
    const markup = html(run);
    expect(tallies(markup)).toEqual([
      ['2,104 on 14 December 2026', '1,377 on 12 January, lower'],
      ['318 on 14 December 2026', '318 on 12 January'],
      ['12,640 on 14 December 2026', '9,815 on 12 January, lower'],
      ['57 on 14 December 2026', '61 on 12 January'],
    ]);
    expect(markup).toContain('<p class="fewer">Fewer items. Atlassian&#x27;s new limit started on <bdi>11 January</bdi>.</p>');
    expect(markup).toContain('<p class="notice-day">Since <bdi>11 January 2027</bdi></p>');
    // It never says that the limit is why: items can also be deleted.
    expect(ourText(markup)).not.toMatch(/because|due to|caused|so your|removed by/i);

    // The same lower count before the day the limit starts is only a number.
    const saved = run.flow.state.saved;
    const early = { ...saved, list: { ...saved.list!, hits: saved.list!.hits.map((hit) => ({ ...hit, counts: hit.counts.map((count, n) => (n === 1 ? { ...count, at: '2027-01-10T10:00:00.000Z' } : count)) })) } };
    const then = renderToStaticMarkup(<View state={{ ...run.flow.state, saved: early }} flow={run.flow} site={{ ...run.site, now: () => Date.parse('2027-01-10T12:00:00Z') }} />);
    expect(tallies(then)[0]).toEqual(['2,104 on 14 December 2026', '1,377 on 10 January']);
    expect(then).not.toContain('class="fewer"');
    expect(then).toContain('<p class="notice-day">From <bdi>11 January 2027</bdi></p>');
    // Two counts of one day say nothing about time, so only the newer one stands.
    const sameDay = { ...saved, list: { ...saved.list!, hits: saved.list!.hits.map((hit) => ({ ...hit, counts: [{ count: 9, at: '2027-01-12T08:00:00.000Z' }, { count: 5, at: '2027-01-12T10:00:00.000Z' }] })) } };
    const once = renderToStaticMarkup(<View state={{ ...run.flow.state, saved: sameDay }} flow={run.flow} site={run.site} />);
    expect(tallies(once)[0]).toEqual(['5 on 12 January']);
    expect(once).not.toContain('class="fewer"');
  });

  it("says what to do in Atlassian's own words, with the link to them", async () => {
    const history = catalogue.quiet.find(({ id }) => id === 'CHANGE-3652')!;
    const links = catalogue.quiet.find(({ id }) => id === 'CHANGE-3657')!;
    const markup = html(await at('filters-some', 'own')).replace(/<wbr\/>/g, '');
    const notices = markup.match(/<div class="frame notice">.*?<\/div><\/div>/gs) ?? [];
    expect(notices).toHaveLength(2);
    expect(notices[0]).toContain('<p><bdi>Default limit: The search window is one year by default.</bdi></p><p><bdi>Configuration: Administrators can configure a window between one and three years per site in General Configuration.</bdi></p>');
    expect(notices[0]).toContain('<button type="button" class="link"><bdi>developer.atlassian.com/changelog/#CHANGE-3652</bdi></button>');
    expect(notices[1]).toContain('<button type="button" class="link"><bdi>developer.atlassian.com/changelog/#CHANGE-3657</bdi></button>');
    // Every line of them is a line of the notice as we read it, word for word.
    const shown = [...notices.join('').matchAll(/<p><bdi>(.*?)<\/bdi><\/p>/g)].map((found) => found[1]);
    expect(shown).toHaveLength(4);
    for (const one of shown) expect([one, `${history.words}\n${links.words}`.split('\n').includes(one!)]).toEqual([one, true]);
    // A person whose filters only look at history gets that notice alone.
    const one = html(await at('filters-one', 'own'));
    expect([one.includes('CHANGE-3652'), one.includes('CHANGE-3657')]).toEqual([true, false]);
    expect(html(await at('filters-none', 'own'))).not.toContain('class="frame notice"');
  });

  it('show the sentence of our backend when a count could not be made, beside the numbers that came', async () => {
    const markup = html(await at('filters-hour-full', 'counted'));
    expect(markup).toContain('<p class="unread"><bdi>You have asked Jira enough for this hour, so try again in 12 minutes.</bdi></p>');
    expect(tallies(markup).map((row) => row.length)).toEqual([1, 1, 0, 0]);
    expect(markup).toContain('<button type="button" class="act act-main">Count now</button>');
  });

  it('give a person a way back when the filters can not be read', async () => {
    const markup = html(await at('filters-allow', 'own'));
    expect(markup).toContain('Jira is asking for your yes. Press Allow access.');
    expect(markup).toContain('<button type="button" class="act act-main">Try again</button><button type="button" class="act">Back</button>');
  });
});

it('shows untraced text on its own without calling the app clean or offering a repair', async () => {
  const untraced = ['search', 'workflow', 'fieldconfiguration'].map((name, i) => ({
    file: 'only.ts', line: 3 + i, entryId: 'GET /rest/api/3/' + name, path: '/rest/api/3/' + name,
  }));
  const page = html(await reach('nothing-found', 'find', { wrap: calls => ({
    ...calls,
    startScan: async input => {
      const scan = await calls.startScan(input);
      return { ...scan, report: { ...scan.report, untraced, untracedMore: { 'GET /rest/api/3/search': 3 } } };
    },
  }) }));
  expect(page).not.toContain(FIND.nothing);
  expect(page).toContain('only.ts:3');
  expect(page).toContain('<code>/rest/api/3/workflow</code>');
  expect(page).toContain('GET /rest/api/3/workflows/search');
  expect(page).toContain('POST /rest/api/3/workflows/create');
  expect(page).toContain('July 2026');
  expect(page).not.toContain('1 July 2026');
  expect(page).toContain('GET /rest/api/3/search');
  expect(page).toContain('/rest/api/3/search/jql');
  expect(page).toContain('1 May 2025');
  expect(page).toContain('and 3 more');
  expect(page).toContain('/rest/api/3/search');
  expect(page).toContain('could not trace');
  expect(page).toContain('by hand');
  expect(page).not.toContain(FIND.choose);
  expect(page).not.toContain('type="radio"');
});
