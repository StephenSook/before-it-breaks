import type { SourceFile } from '@bib/contracts';
import { Plain } from '../plain.ts';
import { filesSha256, hashParts } from './hash.ts';

// Wrong repairs that a person can put into our own sample, to see whether the check catches them. The reads are
// live, so this is a real check of broken code. It can never read SAME, it is never signed and no work item takes it.

export const PLANTS = ['lost-row', 'page-length', 'other-board', 'parent-null'] as const;
export type PlantId = (typeof PLANTS)[number];

/** On every screen, in every sentence and in every answer of a check with a planted fault. */
export const PLANTED = 'We broke this repair on purpose.';

/** What each one changes in the repaired code, and what it does to the person who reads the app. */
const CHANGES: Record<PlantId, readonly [from: string | RegExp, to: string]> = {
  // Both totals still match. One item is gone from the list.
  'lost-row': ['page.issues.map(', 'page.issues.slice(1).map('],
  // The length of one page stands where the total was.
  'page-length': ['waiting: total,', 'waiting: page.issues.length,'],
  // Another board answers. Its number can look fine.
  'other-board': ['/board/${boardId}/backlog?', '/board/${Number(boardId) + 1}/backlog?'],
  // Keep the board page. Replace only the count of all its pages with the wrong filter.
  'parent-null': [
    /let total = 0;\s+let countToken;[\s\S]*?while \(countToken\);/,
    "const count = await api.asUser().requestJira(route`/rest/software/1.0/board/${boardId}/issue/approximate-count?jql=${'parent = null'}`);\n" +
    "  if (!count.ok) throw new Error('The count failed.');\n  const total = (await count.json()).count;\n" +
    "  if (!Number.isSafeInteger(total) || total < 0) throw new Error('The count is missing.');",
  ],
};

/** The repaired files with one fault in them. Only our own sample may be broken like this, never a person's code. */
export function plant(id: PlantId, { files, repaired, sample }: Record<'files' | 'repaired' | 'sample', SourceFile[]>): { files: SourceFile[]; patchSha256: string } {
  if (filesSha256(files) !== filesSha256(sample)) throw new Plain('We only break our own sample app.');
  const [from, to] = CHANGES[id];
  const target = id === 'parent-null' ? 'src/no-epic.js' : 'src/backlog.js';
  const file = repaired.find(({ path }) => path === target);
  if (!file || file.text === files.find(({ path }) => path === target)?.text || file.text.split(from).length !== 2) {
    throw new Plain('This fault does not fit this repair. Pick another one.');
  }
  const broken = repaired.map((one) => one === file ? { ...file, text: file.text.replace(from, () => to) } : one);
  return { files: broken, patchSha256: hashParts(['planted', id, filesSha256(broken)]) };
}
