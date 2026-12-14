import type { PageCalls, StepResult, Which } from '@bib/contracts';

// One whole check through the page calls and nothing else. The test of the built app uses it, and so does the small page
// that we put on a test site to try the same thing on live Jira. It gives numbers, states and reasons, never a title.

export type Invoke = <Name extends keyof PageCalls>(name: Name, input: Parameters<PageCalls[Name]>[0]) => ReturnType<PageCalls[Name]>;

export interface Line {
  step: string;
  shown?: number | null;
  state?: string;
  items?: number;
  requests?: number;
  /** In the function, as it measured itself. */
  ms?: number;
  /** As the page waited for it. */
  waited: number;
  points?: number;
  note?: string;
}

export interface Driven {
  lines: Line[];
  ended: string;
}

export async function drive(invoke: Invoke, say: (line: Line) => void = () => {}): Promise<Driven> {
  const lines: Line[] = [];
  const tell = (line: Line): void => {
    lines.push(line);
    say(line);
  };
  const timed = async <T>(step: string, run: () => Promise<T>, note: (value: T) => Omit<Line, 'step' | 'waited'>): Promise<T> => {
    const started = Date.now();
    const value = await run();
    tell({ step, waited: Date.now() - started, ...note(value) });
    return value;
  };
  const of = ({ run, shown }: StepResult): Omit<Line, 'step' | 'waited'> => ({
    shown,
    state: run.state,
    items: run.items,
    requests: run.requests,
    ms: run.ms,
    points: run.pointsEstimate,
    ...(run.cutWhy || run.failures.length > 0 ? { note: `${run.cutWhy ?? ''} ${run.failures.map(({ role, status }) => `${role} ${status}`).join(', ')}`.trim() } : {}),
  });

  const { scanId, report } = await timed('scan', () => invoke('startScan', { source: { kind: 'sample' } }), ({ report }) => ({ note: `${report.calls.length} of ${report.calls.length + report.otherAtlassianCalls} calls stop` }));
  const callId = report.calls[0]?.id ?? '';
  const level = 'cheap';
  const repair = await timed('repair', () => invoke('getRepair', { scanId, callId, level }), (one) => ({ note: one.kind === 'patched' ? `recipe ${one.recipe}, patch ${one.patchSha256.slice(0, 12)}` : `refused ${one.code}` }));
  if (repair.kind === 'refused') return { lines, ended: repair.message };
  const input = await timed('board', () => invoke('bestInput', { scanId, callId }), (one) => ('none' in one ? { note: one.none } : { items: one.items, points: one.pointsEstimate, note: `board ${String(one.args[0])}` }));
  if ('none' in input) return { lines, ended: input.none };
  const proof = await timed('start', () => invoke('startProof', { scanId, callId, args: input.args, level, app: 'Backlog Brief' }), (one) => ({ points: one.pointsEstimate }));
  if ('refused' in proof) return { lines, ended: proof.refused };
  const { proofId } = proof;

  const read = async (which: Which): Promise<StepResult> => {
    const { controls = [], ...one } = await timed(which, () => invoke('runStep', { proofId, which }), of);
    for (const control of controls) tell({ step: `${which}, ${control.run.hid?.what === 'count' ? 'count one lower' : 'one item hidden'}`, waited: 0, ...of(control) });
    return one;
  };
  const old = await read('old');
  await read('swap');
  const fresh = await read('new');
  await read('old2');
  if (repair.holdsTotal) {
    let done = false;
    while (!done) done = (await timed('our own count', () => invoke('walkStep', { proofId }), ({ items }) => ({ items, shown: items }))).done;
  }
  await read('old3');
  await read('swap2');
  if (old.run.answerSha256 === undefined || fresh.run.answerSha256 !== old.run.answerSha256) await read('new2');
  const { verdict, swap } = await timed('finish', () => invoke('finishProof', { proofId }), ({ verdict, swap }) => ({ note: `repair ${verdict.result} (${verdict.reason}, hidden item ${verdict.control}), address only ${swap.result} (${swap.reason})` }));
  await read('control');
  return { lines, ended: `${verdict.result} / ${swap.result}` };
}
