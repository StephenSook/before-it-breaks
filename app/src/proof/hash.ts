import { createHash } from 'node:crypto';
import type { SourceFile } from '@bib/contracts';

export const sha256 = (text: string): string => createHash('sha256').update(text).digest('hex');

/**
 * One hash for several texts. The length in bytes goes in front of each, so `ab` and `c` can never look like `a` and `bc`,
 * whatever a name or a query holds.
 */
export function hashParts(parts: readonly string[]): string {
  const hash = createHash('sha256');
  for (const part of parts) hash.update(`${Buffer.byteLength(part)}:`).update(part);
  return hash.digest('hex');
}

/** The same files give the same hash, in any order. One other byte gives another one. */
export function filesSha256(files: readonly SourceFile[]): string {
  const sorted = [...files].sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0));
  return hashParts(sorted.flatMap(({ path, text }) => [path, text]));
}

export const argsSha256 = (args: readonly unknown[]): string => hashParts(['args', JSON.stringify(args)]);
