// Every state the page can be in, reached by walking the journey on the pretend backend. No browser needed.
import { catalogue } from '@bib/catalogue';
import { CASES, type CaseName } from '../dev/cases.ts';
import { loadGolden } from '../dev/golden.ts';
import { pretend } from '../dev/pretend.ts';
import type { Backend, Timers } from '../src/calls.ts';
import { Flow, PLAY_MS } from '../src/flow.ts';
import { KEY_REASON } from '../src/sendable.ts';
import type { PageSite } from '../src/site.ts';

export const golden = loadGolden();

export type Upto = 'open' | 'find' | 'pick' | 'verdict' | 'hidden' | 'change' | 'saved' | 'receipt' | 'hand' | 'proposed' | 'made' | 'rejected' | 'practice';

export interface Reached {
  name: string;
  flow: Flow;
  site: PageSite;
  /** Moves the clock on, runs every timer that is due, and lets the answers come in. */
  pass(ms: number): Promise<void>;
}

/** Every call that reaches the backend, by its name and, for a read, by which read it is. */
export function listening(asked: string[]): (inner: Backend) => Backend {
  return (inner) =>
    new Proxy(inner, {
      get: (target, name: string) => {
        const call = target[name as keyof Backend] as ((input: { which?: string }) => unknown) | undefined;
        if (typeof call !== 'function') return call;
        return (input: { which?: string }) => (asked.push(input.which === undefined ? name : `${name} ${input.which}`), call(input));
      },
    });
}

const settle = async (): Promise<void> => {
  for (let i = 0; i < 20; i += 1) await new Promise((resolve) => setTimeout(resolve, 0));
};

export async function reach(play: CaseName, upto: Upto, options: { now?: string; noSpace?: boolean; pass?: number; held?: boolean; sample?: boolean; calls?: (inner: Backend) => Backend; wrap?: (inner: Backend) => Backend } = {}): Promise<Reached> {
  // A clock that only moves when the test says so, so "slow" and "no reply" can be reached without waiting.
  let now = Date.parse(options.now ?? '2026-12-14T15:00:00Z');
  let ids = 0;
  const waiting = new Map<number, { at: number; run: () => void }>();
  const timers: Timers = { now: () => now, set: (run, ms) => (waiting.set((ids += 1), { at: now + ms, run }), ids), clear: (id) => void waiting.delete(id as number) };
  const site: PageSite = { project: options.noSpace ? null : { id: '10000', key: 'DEMO' }, entries: catalogue.entries, now: () => now, open: () => {}, download: () => {} };
  const backend = pretend(golden, CASES[play]);
  const around = options.wrap ?? options.calls;
  const flow = new Flow(around ? around(backend) : backend, site, timers);
  const name = `${play}:${upto}${options.now ? `:${options.now.slice(0, 10)}` : ''}${options.noSpace ? ':no-space' : ''}${options.pass ? `:after-${options.pass / 1000}s` : ''}${options.held ? ':key-held-back' : ''}${options.sample ? ':one-press' : ''}`;
  const due = (): void => {
    for (const [id, timer] of [...waiting]) {
      if (timer.at > now) continue;
      waiting.delete(id);
      timer.run();
    }
  };
  const pass = async (ms: number): Promise<void> => {
    now += ms;
    due();
    await settle();
  };
  const done = { name, flow, site, pass };
  const order: Upto[] = ['open', 'find', 'pick', 'verdict', 'hidden', 'change', 'saved', 'receipt', 'hand', 'proposed', 'made'];
  const reaches = (step: Upto): boolean => order.indexOf(upto) >= order.indexOf(step);

  const walk = async (): Promise<void> => {
    if (upto === 'open') return;
    // One press on the sample app. It goes as far as it can by itself.
    if (options.sample) return flow.sample();
    if (options.held) await flow.scan({ kind: 'files', files: [{ path: 'src/index.ts', text: '' }] }, [{ path: 'src/credentials.ts', why: KEY_REASON }]);
    else await flow.scan({ kind: 'sample' });
    if (upto === 'find' || flow.state.stop) return;
    await flow.toPick();
    if (upto === 'practice') return void (await flow.addPractice());
    if (upto === 'pick' || flow.state.stop || flow.state.repair?.kind !== 'patched') return;
    await flow.prove();
    if (upto === 'verdict' || flow.state.stop) return;
    if (upto === 'hidden') return flow.hideOne();
    flow.go('change');
    if (upto === 'change') return;
    flow.patchWasSaved();
    if (upto === 'saved') return;
    if (reaches('receipt')) flow.go('receipt');
    if (upto === 'receipt') return;
    flow.go('hand');
    if (upto === 'hand') return;
    await flow.proposeWork();
    if (upto === 'proposed') return;
    if (upto === 'rejected') return flow.rejectWork();
    await flow.approveWork();
  };

  const walking = walk();
  if (options.pass !== undefined) {
    await settle();
    now += options.pass;
    due();
    await settle();
    return done;
  }
  await walking;
  // What a screen reads quietly as it opens, such as the spaces that can take a work item, has come by now.
  await settle();
  return done;
}

/** Lets the one press show each of its four answers for its whole time, so the first test is on the screen after it. */
export async function pastAnswers(run: Reached): Promise<void> {
  for (let answer = 0; answer < 4; answer += 1) await run.pass(PLAY_MS.answer);
}

const REASONS = [
  'not-pinned', 'read-missing', 'read-failed', 'tried-to-change-jira', 'reads-saved-settings', 'old-call-gone', 'wrong-question',
  'not-comparable', 'data-moved', 'our-count-failed', 'our-count-disagrees', 'need-not-tested', 'control-not-caught', 'difference-not-repeated',
] as const satisfies CaseName[];
const REFUSED = ['X1', 'X2', 'X3', 'X4', 'X5', 'X6', 'X7', 'X8', 'X9', 'X10', 'X11', 'X12'].map((code) => `refused-${code}` as CaseName);

/** One entry for each state named in the plan, and the screens on the way to them. */
export function everyState(): Promise<Reached>[] {
  return [
    reach('film', 'open'),
    reach('film', 'open', { now: '2027-01-30T00:00:00Z' }),
    ...(['watch', 'watch-nothing-new', 'watch-all-read', 'watch-many'] as const).flatMap((play) => [
      reach(play, 'open').then(async (run) => (await run.flow.peekWatch(), { ...run, name: `${play}:offered` })),
      reach(play, 'open').then(async (run) => (await run.flow.peekWatch(), run.flow.go('watch'), { ...run, name: `${play}:read` })),
    ]),
    // A person's saved filters: the line on the first screen and on the daily read, then their own screen in each state.
    reach('filters-some', 'open').then(async (run) => (await run.flow.peekFilters(), { ...run, name: 'filters-some:offered' })),
    ...(['filters-some', 'filters-none', 'filters-watch', 'filters-allow'] as const).map((play) =>
      reach(play, 'open').then(async (run) => (await run.flow.peekWatch(), await run.flow.peekFilters(), run.flow.go('watch'), { ...run, name: `${play}:on-the-daily-read` })),
    ),
    ...(['filters-none', 'filters-one', 'filters-some', 'filters-many', 'filters-odd-names', 'filters-limit', 'filters-allow'] as const).map((play) =>
      reach(play, 'open').then(async (run) => (await run.flow.toFilters('open'), { ...run, name: `${play}:read` })),
    ),
    ...(['filters-one', 'filters-some', 'filters-many', 'filters-hour-full'] as const).map((play) =>
      reach(play, 'open').then(async (run) => (await run.flow.toFilters('open'), await run.flow.countFilters(), { ...run, name: `${play}:counted` })),
    ),
    reach('filters-lower', 'open', { now: '2027-01-12T10:00:00Z' }).then(async (run) => (await run.flow.toFilters('open'), { ...run, name: 'filters-lower:before' })),
    reach('filters-lower', 'open', { now: '2027-01-12T10:00:00Z' }).then(async (run) => (await run.flow.toFilters('open'), await run.flow.countFilters(), { ...run, name: 'filters-lower:counted' })),
    reach('loading', 'find', { pass: 0 }),
    reach('loading', 'find', { pass: 11_000 }),
    reach('loading', 'find', { pass: 31_000 }),
    reach('allow-access', 'find'),
    reach('loading', 'verdict', { sample: true, pass: 0 }),
    reach('board-slow', 'verdict', { sample: true, pass: 0 }),
    reach('board-slow', 'verdict', { sample: true, pass: 11_000 }),
    reach('slow', 'verdict', { sample: true, pass: 0 }),
    reach('film', 'verdict', { sample: true }),
    ...(['lost-row', 'page-length', 'other-board'] as const).map((fault) => reach('film', 'verdict', { sample: true }).then(async (run) => (await run.flow.plant(fault), { ...run, name: `film:broken:${fault}` }))),
    reach('empty-site', 'verdict', { sample: true }),
    reach('film', 'find'),
    reach('film', 'find', { now: '2027-02-03T00:00:00Z' }),
    reach('two-calls', 'find'),
    reach('many-calls', 'find'),
    reach('nothing-found', 'find'),
    reach('stops-no-repair', 'find'),
    reach('one-of-each', 'find'),
    ...(['named-1', 'named-12', 'named-40'] as const).map((play) => reach(play, 'find')),
    reach('no-code', 'find'),
    reach('files-skipped', 'find'),
    reach('calls-not-read', 'find'),
    reach('only-calls-not-read', 'find'),
    reach('odd-names', 'find'),
    reach('film', 'find', { held: true }),
    reach('nothing-found', 'find', { held: true }),
    reach('film', 'pick'),
    reach('other-uses', 'pick'),
    reach('backend-failed', 'pick'),
    reach('empty-site', 'pick'),
    reach('empty-site', 'pick', { noSpace: true }),
    reach('empty-site', 'pick', { noSpace: true }).then(async (run) => (await run.flow.findSpaces(), { ...run, name: 'empty-site:no-space-anywhere' })),
    reach('pick-a-space', 'pick', { noSpace: true }).then(async (run) => (await run.flow.findSpaces(), { ...run, name: 'pick-a-space:listed' })),
    reach('practice-not-counted', 'practice'),
    reach('one-page', 'pick'),
    reach('too-big', 'pick'),
    reach('one-page', 'practice'),
    reach('practice-adding', 'practice', { pass: 0 }),
    reach('practice-lags', 'practice', { pass: 0 }),
    reach('too-many-points', 'verdict'),
    reach('refused-typed', 'pick'),
    ...REFUSED.map((refused) => reach(refused, 'pick')),
    reach('film', 'verdict'),
    reach('asks-as-app', 'verdict'),
    reach('asks-as-app', 'hidden'),
    reach('call-only', 'verdict'),
    reach('different', 'verdict'),
    reach('different-item', 'verdict'),
    ...REASONS.map((reason) => reach(reason, 'verdict')),
    reach('no-access-to-board', 'verdict'),
    reach('signed-before', 'verdict'),
    reach('film', 'verdict').then(async (run) => (await run.flow.playSwitchOff(), { ...run, name: 'film:played' })),
    reach('slow-down', 'verdict'),
    reach('not-finished', 'verdict', { pass: 0 }),
    reach('not-finished', 'verdict', { pass: 11_000 }),
    reach('not-finished', 'verdict', { pass: 31_000 }),
    reach('allow-access-in-proof', 'verdict'),
    reach('film', 'hidden'),
    reach('film', 'hidden').then(async (run) => (await run.flow.hideOne(), { ...run, name: 'film:lower-count' })),
    // The one press that plays the whole proof: at its first answer, at the hidden item and at the lower count.
    reach('film', 'verdict').then((run) => (void run.flow.playAll(), { ...run, name: 'film:play:answers' })),
    reach('film', 'verdict').then(async (run) => (void run.flow.playAll(), await pastAnswers(run), { ...run, name: 'film:play:item' })),
    reach('film', 'verdict').then(async (run) => (void run.flow.playAll(), await pastAnswers(run), await run.pass(PLAY_MS.test), { ...run, name: 'film:play:count' })),
    reach('film', 'change'),
    reach('film', 'saved'),
    reach('old-call-gone', 'change'),
    reach('film', 'receipt'),
    reach('film', 'hand'),
    reach('film', 'hand', { noSpace: true }),
    reach('film', 'proposed'),
    reach('film', 'made'),
    reach('film', 'rejected'),
    reach('work-refused', 'made'),
    reach('work-no-form', 'proposed'),
    reach('work-no-form', 'made'),
    reach('work-odd-words', 'proposed'),
    reach('not-pinned', 'proposed'),
    reach('work-differs', 'made'),
    reach('work-not-checked', 'made'),
    ...(['pull', 'pull-asking', 'pull-open', 'pull-other-open', 'pull-refused'] as const).map((play) => reach(play, 'hand')),
    reach('pull', 'hand').then(async (run) => (await run.flow.reviewPull(), { ...run, name: 'pull:review' })),
    reach('pull', 'hand').then(async (run) => (await run.flow.reviewPull(), await run.flow.openPull(), { ...run, name: 'pull:opened' })),
    reach('many-spaces', 'hand', { noSpace: true }),
    reach('many-spaces', 'hand', { noSpace: true }).then(async (run) => (run.flow.changeSpace(), await run.flow.findTargets(''), { ...run, name: 'many-spaces:list' })),
    reach('work-from-agent', 'hand'),
    reach('work-from-agent', 'hand').then(async (run) => (await run.flow.reviewWork(run.flow.state.pending[0]!), { ...run, name: 'work-from-agent:reviewed' })),
    reach('work-from-agent', 'hand', { noSpace: true }),
    reach('refused-X4', 'hand'),
  ];
}
