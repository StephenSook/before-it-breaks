// Picks what to send from a folder. It runs in the browser, before anything leaves this computer.
// What may go is decided in `sendable.ts`. A file that stays by its name is never opened.
import type { SourceFile } from '@bib/contracts';
import { KEY_REASON, isCode, whyNotByName, whyNotByText } from './sendable.ts';

export const FOLDER_LIMIT_BYTES = 500_000;
export const FILE_LIMIT_COUNT = 400;

export interface Picked {
  path: string;
  size: number;
}

export interface Left {
  path: string;
  why: string;
}

export function sift(picked: Picked[]): { keep: Picked[]; left: Left[] } {
  const keep: Picked[] = [];
  const left: Left[] = [];
  for (const file of picked) {
    const why = whyNotByName(file.path, file.size);
    if (why === undefined) keep.push(file);
    else left.push({ path: file.path, why });
  }
  return { keep, left };
}

/** A file that stayed because it may hold a key. The person can read the reason and send it after all. */
export interface Held {
  path: string;
  read(): Promise<string>;
}

export type Folder =
  | { ok: true; files: SourceFile[]; left: Left[]; held: Held[] }
  | { ok: false; problem: 'too-big' | 'no-code' };

interface PickedFile extends Picked {
  text(): Promise<string>;
}

/**
 * Reads only the files that may go, then looks inside each one for a key. A file with one stays behind,
 * listed with the reason and never with its text. A folder with no code or too much of it comes back with the reason.
 */
export async function readFolder(picked: PickedFile[]): Promise<Folder> {
  const { keep, left } = sift(picked);
  if (!keep.some(({ path }) => isCode(path))) return { ok: false, problem: 'no-code' };
  if (keep.length > FILE_LIMIT_COUNT || keep.reduce((sum, { size }) => sum + size, 0) > FOLDER_LIMIT_BYTES) return { ok: false, problem: 'too-big' };
  const byPath = new Map(picked.map((file) => [file.path, file]));
  const files: SourceFile[] = [];
  for (const { path } of keep) {
    const text = await (byPath.get(path) as PickedFile).text();
    const why = whyNotByText(text);
    if (why === undefined) files.push({ path, text });
    else left.push({ path, why });
  }
  if (!files.some(({ path }) => isCode(path))) return { ok: false, problem: 'no-code' };
  // Only a file held for a key can be sent after all. It is read again then, and not kept in memory until then.
  const held = left.filter(({ why }) => why === KEY_REASON).map(({ path }) => ({ path, read: () => (byPath.get(path) as PickedFile).text() }));
  return { ok: true, files, left, held };
}

/** Reads what a person typed as the address of a public repository. A link to a branch or a commit names the version. */
export function repoOf(typed: string): { url: string; ref: string } | null {
  const found = /^(?:https?:\/\/)?(?:www\.)?(github\.com|bitbucket\.org)\/([\w.-]+)\/([\w.-]+?)(?:\.git)?(?:\/(?:tree|commit|src|commits)\/([\w./-]+?))?\/?$/i.exec(typed.trim());
  if (!found) return null;
  const [, host, owner, name, ref] = found;
  return { url: `https://${(host as string).toLowerCase()}/${owner}/${name}`, ref: ref ?? 'HEAD' };
}
