import type { SourceFile } from '@bib/contracts';

// Finds the file an `import` means, the way Forge's own bundler does.

const ENDINGS = ['.ts', '.tsx', '.mts', '.js', '.jsx', '.mjs', '.json'];

export type Found = { path: string } | { problem: string };

/** One name for each file: forward slashes, no `./` in front. */
export function tidyPath(path: string): string {
  return path.replaceAll('\\', '/').replace(/^(\.?\/)+/, '');
}

export function makeResolver(files: readonly Pick<SourceFile, 'path'>[]): (from: string, wanted: string) => Found {
  const known = new Set(files.map(({ path }) => tidyPath(path)));

  return (from, wanted) => {
    const parts = from.split('/').slice(0, -1);
    for (const part of wanted.split('/')) {
      if (part === '.' || part === '') continue;
      if (part !== '..') parts.push(part);
      else if (parts.pop() === undefined) return { problem: `${wanted} is outside the app` };
    }
    const base = parts.join('/');
    const typed = base.replace(/\.(m?)jsx?$/, '');
    // Exact first. Then `./a.js` may mean `a.ts`. Then an ending we know. Then the index file of a folder.
    const steps = [
      [base],
      typed === base ? [] : [`${typed}.ts`, `${typed}.tsx`, `${typed}.mts`],
      ENDINGS.map((ending) => base + ending),
      ENDINGS.map((ending) => `${base === '' ? '' : `${base}/`}index${ending}`),
    ];
    for (const step of steps) {
      const here = step.filter((path) => known.has(path));
      if (here.length === 1) return { path: here[0] as string };
      // Two files fit. Picking one would be a guess.
      if (here.length > 1) return { problem: `${wanted} could be ${here.join(' or ')}` };
    }
    return { problem: `${wanted} is not in the files we were given` };
  };
}
