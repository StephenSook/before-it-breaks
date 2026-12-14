// Reads a patch for the screen. Only the lines that changed are shown, old beside new.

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
