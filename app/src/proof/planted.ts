import type { SourceFile } from '@bib/contracts';
import { Plain } from '../plain.ts';
import { filesSha256, hashParts } from './hash.ts';

// Three wrong repairs that a person can put into our own sample, to see whether the check catches them. The reads are
// live, so this is a real check of broken code. It can never read SAME, it is never signed and no work item takes it.

export const PLANTS = ['lost-row', 'page-length', 'other-board'] as const;
export type PlantId = (typeof PLANTS)[number];

/** On every screen, in every sentence and in every answer of a check with a planted fault. */
export const PLANTED = 'We broke this repair on purpose.';

/** What each one changes in the repaired code, and what it does to the person who reads the app. */
const CHANGES: Record<PlantId, readonly [from: string, to: string]> = {
  // Both totals still match. One item is gone from the list.
  'lost-row': ['page.issues.map(', 'page.issues.slice(1).map('],
  // The length of one page stands where the total was.
  'page-length': ['waiting: total,', 'waiting: page.issues.length,'],
  // Another board answers. Its number can look fine.
  'other-board': ['/board/${boardId}/backlog?', '/board/${Number(boardId) + 1}/backlog?'],
};

/** The repaired files with one fault in them. Only our own sample may be broken like this, never a person's code. */
export function plant(id: PlantId, { files, repaired, sample }: Record<'files' | 'repaired' | 'sample', SourceFile[]>): { files: SourceFile[]; patchSha256: string } {
  if (filesSha256(files) !== filesSha256(sample)) throw new Plain('We only break our own sample app.');
  const [from, to] = CHANGES[id];
  const places = repaired.reduce((sum, { text }) => sum + text.split(from).length - 1, 0);
  if (places !== 1) throw new Plain('This fault does not fit this repair. Pick another one.');
  const broken = repaired.map(({ path, text }) => ({ path, text: text.replace(from, () => to) }));
  return { files: broken, patchSha256: hashParts(['planted', id, filesSha256(broken)]) };
}
