import type { SourceFile } from '@bib/contracts';

// Applies a patch to a clean copy. The reads run what comes out of here, so what we prove is the patch itself and not a
// second copy of the repaired files. Nothing is guessed: a line that is not exactly as the patch says ends it.

const NO_NEWLINE = '\\ No newline at end of file';

/** Every line with its own line ending. */
const linesOf = (text: string): string[] => text.match(/[^\n]*\n|[^\n]+$/g) ?? [];

const nameOf = (line: string): string | null => {
  const name = line.slice(4).split('\t')[0] ?? '';
  return name === '/dev/null' ? null : name.replace(/^[ab]\//, '');
};

export function applyPatch(files: readonly SourceFile[], diff: string): SourceFile[] {
  const out = new Map(files.map(({ path, text }) => [path, text]));
  const lines = linesOf(diff);
  const no = (why: string): never => {
    throw new Error(`The patch does not fit: ${why}`);
  };
  let at = 0;
  let changed = 0;

  while (at < lines.length) {
    const line = lines[at] as string;
    if (!line.startsWith('--- ')) {
      if (line.startsWith('@@ ')) no('a change without a file');
      at++;
      continue;
    }
    const from = nameOf(line.trimEnd());
    const second = lines[at + 1] ?? '';
    if (!second.startsWith('+++ ')) no('a file without its new name');
    const to = nameOf(second.trimEnd());
    if (from === null || to === null || from !== to) no('it adds, removes or renames a file');
    const path = from as string;
    const before = linesOf(out.get(path) ?? no(`${path} is not there`));
    const after: string[] = [];
    let taken = 0;
    at += 2;

    while (lines[at]?.startsWith('@@ ')) {
      const found = /^@@ -(\d+)(?:,(\d+))? \+(\d+)(?:,(\d+))? @@/.exec(lines[at] as string) ?? no('a change that does not say where it is');
      const start = Number(found[1]) - (found[2] === '0' ? 0 : 1);
      let [olds, news] = [Number(found[2] ?? 1), Number(found[4] ?? 1)];
      if (start < taken || start > before.length) no('a change in the wrong place');
      after.push(...before.slice(taken, start));
      taken = start;
      at++;
      while (olds > 0 || news > 0) {
        const raw = lines[at++] ?? no('it stops in the middle');
        const kind = raw[0];
        const bare = lines[at]?.trimEnd() === NO_NEWLINE;
        if (bare) at++;
        const text = bare ? raw.slice(1).replace(/\n$/, '') : raw.slice(1);
        if (kind !== '+' && kind !== '-' && kind !== ' ') no('a line that is no change');
        if (kind !== '+') {
          if (before[taken] !== text) no(`${path} is not the file that it was made for`);
          taken++;
          olds--;
        }
        if (kind !== '-') {
          after.push(text);
          news--;
        }
      }
      if (olds !== 0 || news !== 0) no('a change that counts its lines wrong');
      changed++;
    }
    out.set(path, [...after, ...before.slice(taken)].join(''));
  }
  if (changed === 0) no('it changes nothing');
  return files.map(({ path }) => ({ path, text: out.get(path) as string }));
}
