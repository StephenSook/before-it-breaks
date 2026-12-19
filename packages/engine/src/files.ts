import type { EntryPoint, SourceFile } from '@bib/contracts';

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
