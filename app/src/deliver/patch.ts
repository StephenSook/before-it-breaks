import type { Patched, SourceFile } from '@bib/contracts';
import { Plain } from '../plain.ts';
import { filesSha256, sha256 } from '../proof/hash.ts';
import { applyPatch } from '../proof/patch.ts';

export type Revision = { kind: 'branch' | 'tag' | 'commit' | 'snapshot'; name: string };
export const describeRevision = ({ kind, name }: Revision): string => kind + ' ' + name;

/** Only the bytes the checker ran. A download must never shorten or convert the patch. */
export function patchFile(before: SourceFile[], repair: Patched, revision: Revision) {
  const { diff, patchSha256 } = repair;
  if (sha256(diff) !== patchSha256 || filesSha256(applyPatch(before, diff)) !== filesSha256(repair.files)) {
    throw new Plain('The patch changed. Scan the app again.');
  }
  const originals = new Map(before.map(file => [file.path, file.text]));
  const changed = repair.files.filter(file => originals.get(file.path) !== file.text);
  // The only manifest edit the repair engine makes is edit::scope, including inline lists.
  const addsPermission = changed.some(({ path }) => /(^|\/)manifest\.ya?ml$/i.test(path));
  const source = changed.map(({ path }) => originals.get(path)).join('');
  const endings = /\r\n/.test(source) ? (/(?<!\r)\n/.test(source) ? 'LF and CRLF' : 'CRLF') : 'LF';
  const note = [
    repair.recipe === 'C1' ? diff.split('\n', 1)[0] :
      addsPermission && "Each site's admin must approve the new permission. Sites keep the old code until then unless you use Rolling Releases. Check the permission before the new call.",
    'This fixes ' + describeRevision(revision) + ' only.',
    repair.usesApproximate && 'The Jira count is approximate.',
    'Type check: not run by us. Your CI will run it.',
    'Line endings: ' + endings + '. If they differ, use the changed files.',
  ].filter(Boolean).join('\n');
  return { name: 'before-it-breaks-' + patchSha256.slice(0, 12) + '.patch', diff, patchSha256, note, addsPermission, changed };
}
