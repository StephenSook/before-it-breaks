import type { Pins, Need, RepairOutcome, RunRecord, ScanReport, SourceFile, Verdict, Walk } from '@bib/contracts';
// @ts-expect-error These two files have their types beside `index.mjs`, which also brings in the TypeScript compiler.
import { canonical as exactText } from '../../../../tests/reference/canonical.mjs';
// @ts-expect-error The same.
import { verdict as byTheTable } from '../../../../tests/reference/verdict.mjs';
import { Plain } from '../../plain.ts';
import type { ProofEngine } from '../engine.ts';
import { filesSha256 } from '../hash.ts';
import recorded from './sample.json' with { type: 'json' };

// Holds the place of the Rust engine until it is on main. Delete this folder then.
//
// `sample.json` is what our own finder wrote about the app in `sample/`, with `bib scan`, `bib repair` and
// `bib swapOnly`. Nobody typed a repair by hand. For any other app there is no answer here, and it says so.
// The verdict and the exact text come from the reference in `tests/reference`.

const NOT_YET = 'This build can read only our sample app. The part that reads other apps comes next.';

const { report, cheap, fallback, swap } = recorded as unknown as {
  report: ScanReport;
  cheap: RepairOutcome & { kind: 'patched' };
  fallback: RepairOutcome;
  swap: SourceFile[];
};

const withChanges = (files: readonly SourceFile[], changed: readonly SourceFile[]): SourceFile[] => files.map((file) => changed.find(({ path }) => path === file.path) ?? file);

/** `files` is the app in `sample/`. The answers hold for exactly those bytes. */
export function standInFor(files: readonly SourceFile[]): ProofEngine {
  const known = filesSha256(files);
  const mustBeTheSample = (given: readonly SourceFile[], callId?: string): void => {
    if (filesSha256(given) !== known || (callId !== undefined && callId !== report.calls[0]?.id)) throw new Plain(NOT_YET);
  };
  return {
    scan(given) {
      mustBeTheSample(given);
      return structuredClone(report);
    },
    repair(given, callId, level) {
      mustBeTheSample(given, callId);
      return level === 'cheap' ? { ...cheap, files: withChanges(given, cheap.files) } : fallback;
    },
    swapOnly(given, callId) {
      mustBeTheSample(given, callId);
      return withChanges(given, swap);
    },
    /** The sample is plain JavaScript already. Its page is not code that a check runs. */
    toJs: (given) => given.filter(({ path }) => path.endsWith('.js')),
    verdict: (pins: Pins, needs: Need[], runs: RunRecord[], walk?: Walk): Verdict => byTheTable(pins, needs, runs, walk) as Verdict,
    canonical(tagged) {
      const found = exactText(tagged) as ReturnType<ProofEngine['canonical']>;
      return found.ok ? found : { ok: false, why: found.why.replace(/^it holds /, '') };
    },
  };
}
