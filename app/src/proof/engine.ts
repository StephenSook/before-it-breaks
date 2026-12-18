import type { Level, Need, Pins, RepairOutcome, RunRecord, ScanReport, SourceFile, Verdict, Walk } from '@bib/contracts';
import type { Engine } from '@bib/engine';

// What a check needs from the engine. The engine finds, repairs and decides. This folder only runs and writes down.

export interface ProofEngine {
  scan(files: SourceFile[]): ScanReport;
  functionNames: Engine['functionNames'];
  repair(files: SourceFile[], callId: string, level: Level): RepairOutcome;
  /** Only the address changes. It is what most people do. */
  swapOnly(files: SourceFile[], callId: string): SourceFile[];
  /** Takes the types out, so that the box can run the files. */
  toJs(files: SourceFile[]): SourceFile[];
  verdict(pins: Pins, needs: Need[], runs: RunRecord[], walk?: Walk): Verdict;
  /** The one exact text of an answer, or why it has none, for example "a Map". */
  canonical(tagged: string): { ok: true; text: string } | { ok: false; why: string };
}
