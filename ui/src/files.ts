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

const decoded = (part: string): string | null => {
  try {
    return decodeURIComponent(part);
  } catch {
    return null;
  }
};

/** A name that a version can have in git: no space, no control sign, and none of the signs git keeps for itself. */
const isVersion = (name: string): boolean => name !== '' && !/[\s\\~^:?*[\p{Cc}]|\.\.|^\/|\/$|\/\//u.test(name);

/** The usual names of a main line, a version number, or the short or long name of one commit. */
const STANDS_ALONE = /^(?:main|master|develop|dev|trunk|HEAD|v?\d+(?:\.\d+)*|[0-9a-f]{7,40})$/;

/**
 * Reads what a person typed or copied as the address of a public repository. The browser's own address of a folder
 * or a file is taken too: the version is the name after `tree`, `blob` or `src`, and the path after it is left out.
 * A question mark, a place in the page and names written with percent signs are read the way the browser means them.
 * A branch with a slash in its name is taken whole from a `tree` address, unless its first part is a usual main line.
 */
export function repoOf(typed: string): { url: string; ref: string } | null {
  const [plain = ''] = typed.trim().split(/[?#]/);
  const found = /^(?:https?:\/\/)?(?:www\.)?(github\.com|bitbucket\.org)\/([^/\s]+)\/([^/\s]+?)(?:\.git)?(?:\/(tree|blob|raw|blame|src|commit|commits)\/([^\s]+?))?\/?$/i.exec(plain);
  if (!found) return null;
  const [, host, owner, name, kind, rest] = found;
  const names = [decoded(owner as string), decoded(name as string)];
  if (names.some((one) => one === null || !/^[\w.-]+$/.test(one))) return null;
  const url = `https://${(host as string).toLowerCase()}/${names.join('/')}`;
  if (rest === undefined) return { url, ref: 'HEAD' };
  const parts = rest.split('/').map(decoded);
  if (parts.some((part) => part === null)) return null;
  const [first = ''] = parts as string[];
  const whole = (kind as string).toLowerCase() === 'tree' && !STANDS_ALONE.test(first) && !first.includes('/');
  const ref = whole ? (parts as string[]).join('/') : first;
  return isVersion(ref) ? { url, ref } : null;
}
