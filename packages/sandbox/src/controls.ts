import type { BoxRun, Hid } from '@bib/contracts';
import { describeNothing, runInBox, type BoxInput, type Describe } from './box.ts';
import { countHideable, playbackDoor, type Hide, type Recorded, type RoleOf } from './playback.ts';
import { checkTagged } from './tagged.ts';

// The test that must fail. We run the repaired code again on the answers it just got, with one thing missing, and look
// whether its answer changes. No call goes to Jira: the only door here is the one that plays recorded answers back.

export interface ControlInput extends Omit<BoxInput, 'door' | 'describe'> {
  /** What Jira said in the read that we test, from `recordingDoor`. Same files, arguments, clock and seed as that read. */
  recorded: readonly Recorded[];
  /** The answer of that read, as it left the box. */
  tagged: string;
  /** Which tests to run, `mustCatch` in the pins. */
  kinds: readonly Hid['what'][];
  /** Makes a new `describe` for each run, because it remembers which items it has seen. */
  describe?: () => Describe;
  maxTries?: number;
  maxMs?: number;
}

export interface Control {
  what: Hid['what'];
  /** True when the answer changed, so a loss like this one would be seen. */
  noticed: boolean;
  /** What was hidden. Not there when there was nothing to hide, or when the code never asked for it. */
  hid?: Hid;
  /** The run with the thing hidden. Not there when there was nothing to hide. */
  run?: BoxRun;
}

/** The answer with the names of every object in one order, as the verdict sees it. */
function inOrder(tagged: string): string {
  const sort = (value: unknown): unknown => {
    const [kind, inner] = value as [string, unknown];
    if (kind === 'a') return [kind, (inner as unknown[]).map(sort)];
    if (kind !== 'o') return value;
    const pairs = (inner as [string, unknown][]).map(([name, one]) => [name, sort(one)] as const);
    return [kind, pairs.sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))];
  };
  return JSON.stringify(sort(JSON.parse(tagged)));
}

/** First the first one, then the last one, then the ones between them. */
function* places(count: number): Generator<number> {
  if (count > 0) yield 1;
  if (count > 1) yield count;
  for (let position = 2; position < count; position++) yield position;
}

/** One hidden-item run gets less time than a normal read, because they share one page call. A caller can't make it longer. */
const CONTROL_WALL_MS = 5_000;

export async function runControls(input: ControlInput): Promise<Control[]> {
  const { recorded, tagged, kinds, describe, maxTries = 100, maxMs = 3_000, ...same } = input;
  const limits = { ...input.limits, wallMs: Math.min(input.limits?.wallMs ?? CONTROL_WALL_MS, CONTROL_WALL_MS) };
  const roleOf = (): RoleOf => {
    const notes = describe?.() ?? describeNothing;
    return (request, answer) => notes(request, answer).role;
  };

  const given = checkTagged(tagged);
  if (!given) throw new TypeError('The answer of the recorded read is not exact text.');
  const before = inOrder(tagged);
  const play = async (hide?: Hide): Promise<{ run: BoxRun; hid: Hid | undefined; changed: boolean }> => {
    const door = playbackDoor(recorded, hide, roleOf());
    const run = await runInBox({ ...same, limits, door, ...(describe ? { describe: describe() } : {}) });
    const changed = run.state === 'ok' && run.refusals.length === 0 && run.tagged !== undefined && inOrder(run.tagged) !== before;
    return { run, hid: door.hid, changed };
  };

  // With nothing hidden the answer must be the same again. If it is not, a change below would prove nothing.
  const plain = await play();
  if (plain.changed || plain.run.state !== 'ok' || plain.run.refusals.length > 0) return kinds.map((what) => ({ what, noticed: false, run: plain.run }));

  const controls: Control[] = [];
  for (const what of kinds) {
    const count = countHideable(recorded, what, roleOf());
    const started = performance.now();
    let tried = 0;
    let first: Control | undefined;
    let noticed: Control | undefined;
    for (const position of places(count)) {
      if (tried > 0 && (tried >= maxTries || performance.now() - started >= maxMs)) break;
      tried++;
      const { run, hid, changed } = await play(what === 'item' ? { what, position } : { what });
      // A change from one thing we can't compare to another proves nothing: no verdict could see it.
      const comparable = given.comparable && run.tagged !== undefined && checkTagged(run.tagged)?.comparable === true;
      const control: Control = { what, noticed: changed && comparable && hid !== undefined, run, ...(hid ? { hid } : {}) };
      first ??= control;
      if (control.noticed) {
        noticed = control;
        break;
      }
    }
    const told = noticed ?? first ?? { what, noticed: false };
    controls.push(told.hid ? { ...told, hid: { ...told.hid, tried } } : told);
  }
  return controls;
}
