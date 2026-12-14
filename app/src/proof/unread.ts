import { lookup } from '@bib/catalogue';
import type { CallFacts, EntryPoint, RecipeId, ScanReport, SourceFile, TapeEntry } from '@bib/contracts';

// How much of the code behind this function nobody could read. One thing is enough to say NOT PROVEN.

const IMPORTS = /\b(?:from|import|require)\s*\(?\s*(['"`])(\.{1,2}\/[^'"`\n]*|\.{1,2})\1/g;
const ENDINGS = ['', '.ts', '.tsx', '.mts', '.cts', '.js', '.jsx', '.mjs', '.cjs', '.json', '/index.ts', '/index.tsx', '/index.js', '/index.jsx'];

function join(from: string, wanted: string): string {
  const parts = from.split('/').slice(0, -1);
  for (const part of wanted.split('/')) {
    if (part === '..') parts.pop();
    else if (part !== '.' && part !== '') parts.push(part);
  }
  return parts.join('/');
}

/** The file of the function and every file that it brings in. More than needed is fine here, less is not. */
export function filesBehind(entry: EntryPoint, files: readonly Pick<SourceFile, 'path' | 'text'>[], skipped: readonly string[] = []): Set<string> {
  const known = new Map(files.map(({ path, text }) => [path, text]));
  const all = new Set([...known.keys(), ...skipped]);
  const found = new Set<string>();
  const waiting = [entry.file];
  for (let path = waiting.pop(); path !== undefined; path = waiting.pop()) {
    if (found.has(path)) continue;
    found.add(path);
    for (const [, , wanted = ''] of (known.get(path) ?? '').matchAll(IMPORTS)) {
      const base = join(path, wanted);
      const typed = base.replace(/\.([mc]?)jsx?$/, '');
      for (const start of new Set([base, typed])) for (const ending of ENDINGS) if (all.has(start + ending)) waiting.push(start + ending);
    }
  }
  return found;
}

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
