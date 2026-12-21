// Reads a patch for the screen. Only the lines that changed are shown, old beside new.

import type { Patched } from '@bib/contracts';

/** The first line travels with the patch and stays visible above the code on both pages. */
export const confluenceNotice = (repair: Patched): string | null =>
  repair.recipe === 'C1' ? repair.diff.split('\n', 1)[0]!.trim() : null;

export interface Changed {
  path: string;
  /** Line number of the first changed line in today's file. */
  line: number;
  gone: string[];
  came: string[];
}

/** One entry for each stretch of changed lines in a unified diff. Lines that stay the same are left out. */
export function changedLines(diff: string): Changed[] {
  const found: Changed[] = [];
  let path = '';
  let at = 0;
  let open: Changed | null = null;
  for (const line of diff.split('\n')) {
    if (line.startsWith('--- ')) continue;
    if (line.startsWith('+++ ')) {
      path = line.slice(4).replace(/^b\//, '');
      open = null;
    } else if (line.startsWith('@@')) {
      at = Number(/^@@ -(\d+)/.exec(line)?.[1] ?? 1);
      open = null;
    } else if (line.startsWith('-') || line.startsWith('+')) {
      if (open === null) found.push((open = { path, line: at, gone: [], came: [] }));
      (line.startsWith('-') ? open.gone : open.came).push(line.slice(1));
      if (line.startsWith('-')) at += 1;
    } else {
      open = null;
      at += 1;
    }
  }
  return found;
}

/** A piece of one line. `lit` marks the letters that are not the same on the other side. */
export interface Part {
  text: string;
  lit: boolean;
}

export interface Sides {
  /** `pair`: line for line, with only the changed letters lit. `uneven`: old beside new, whole lines. Or one side only. */
  shape: 'pair' | 'uneven' | 'added' | 'removed';
  gone: Part[][];
  came: Part[][];
}

/** Two lines are told apart letter by letter only when they share more than this part of the longer one. */
const ALIKE = 0.4;

/** One old line and one new line, each cut where they start and stop being the same. */
function apart(old: string, fresh: string): [Part[], Part[]] {
  const most = Math.min(old.length, fresh.length);
  let head = 0;
  while (head < most && old[head] === fresh[head]) head += 1;
  let tail = 0;
  while (tail < most - head && old[old.length - 1 - tail] === fresh[fresh.length - 1 - tail]) tail += 1;
  // A cut inside a word reads badly, so the lit part grows to the word around it.
  const word = /[\w$]/;
  while (head > 0 && word.test(old[head - 1] ?? '') && (word.test(old[head] ?? '') || word.test(fresh[head] ?? ''))) head -= 1;
  while (tail > 0 && word.test(old[old.length - tail] ?? '') && (word.test(old[old.length - tail - 1] ?? '') || word.test(fresh[fresh.length - tail - 1] ?? ''))) tail -= 1;
  if ((head + tail) / Math.max(old.length, fresh.length, 1) < ALIKE) return [whole(old), whole(fresh)];
  const cut = (line: string): Part[] =>
    [
      { text: line.slice(0, head), lit: false },
      { text: line.slice(head, line.length - tail), lit: true },
      { text: line.slice(line.length - tail), lit: false },
    ].filter(({ text }) => text !== '');
  return [cut(old), cut(fresh)];
}

/** A line that is new or gone as a whole. The space it starts with is not lit. */
function whole(line: string): Part[] {
  const indent = /^\s*/.exec(line)?.[0] ?? '';
  return [{ text: indent, lit: false }, { text: line.slice(indent.length), lit: true }].filter(({ text }) => text !== '');
}

/**
 * One stretch of changed lines as a person reads it: old beside new with only the changed letters lit, or the lines
 * that were added or taken away, alone. The space that every line starts with is taken off, so short lines stay short.
 */
export function sidesOf({ gone, came }: Pick<Changed, 'gone' | 'came'>): Sides {
  const lines = [...gone, ...came].filter((line) => line.trim() !== '');
  const indent = Math.min(...lines.map((line) => /^ */.exec(line)?.[0].length ?? 0), Infinity);
  const trim = (line: string): string => (Number.isFinite(indent) ? line.slice(Math.min(indent, /^ */.exec(line)?.[0].length ?? 0)) : line);
  const old = gone.map(trim);
  const fresh = came.map(trim);
  if (old.length === 0) return { shape: 'added', gone: [], came: fresh.map(whole) };
  if (fresh.length === 0) return { shape: 'removed', gone: old.map(whole), came: [] };
  if (old.length !== fresh.length) return { shape: 'uneven', gone: old.map(whole), came: fresh.map(whole) };
  const pairs = old.map((line, i) => apart(line, fresh[i] as string));
  return { shape: 'pair', gone: pairs.map(([before]) => before), came: pairs.map(([, after]) => after) };
}
