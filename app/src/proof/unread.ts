import { lookup } from '@bib/catalogue';
import type { CallFacts, EntryPoint, RecipeId, ScanReport, SourceFile, TapeEntry } from '@bib/contracts';
import { filesBehind } from '../../../packages/engine/src/files.ts';
export { filesBehind };

// How much of the code behind this function nobody could read. One thing is enough to say NOT PROVEN.

export interface Unread {
  /** Parts that stay unread, whatever a run shows. */
  always: number;
  /** Calls whose address the code makes while it runs. A run shows where they went, or that they never ran. */
  untilRun: number;
}

/**
 * Repair A11 gives the code an answer of the old shape, so it does not matter which parts of that answer the code reads.
 * It is the only one that the engine offers when it can't follow them all. What the code makes of them is compared in
 * full, like for every other repair.
 */
export function unreadFor(entry: EntryPoint, facts: Pick<CallFacts, 'unread'>, report: Pick<ScanReport, 'unreadable' | 'skipped'>, files: readonly SourceFile[], recipe?: RecipeId): Unread {
  const behind = filesBehind(entry, files, report.skipped.map(({ path }) => path));
  return {
    always: (recipe === 'A11' ? 0 : facts.unread.length) + report.skipped.filter(({ path }) => behind.has(path)).length,
    untilRun: report.unreadable.filter(({ file }) => behind.has(file)).length,
  };
}

/**
 * True when a run showed every address that it used, and none of them is another call that Atlassian retires. Then no
 * call of this run is unread any more. A run that was cut may have more to show, so it never counts.
 */
export function showedAll(state: string, tape: readonly Pick<TapeEntry, 'role' | 'method' | 'path'>[]): boolean {
  return state === 'ok' && tape.length > 0 && tape.every(({ role, method, path }) => {
    if (role !== 'other') return true;
    const entry = lookup(method, path);
    return entry === null || entry.status === 'withdrawn';
  });
}
