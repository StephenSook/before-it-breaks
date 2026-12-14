// Picks what to send from a folder. It runs in the browser, before anything leaves this computer,
// and a file that is dropped here is never opened.
import type { SourceFile } from '@bib/contracts';

export const CODE_ENDINGS = ['.js', '.jsx', '.mjs', '.cjs', '.ts', '.tsx', '.mts', '.cts'];
export const FOLDER_LIMIT_BYTES = 500_000;
export const FILE_LIMIT_BYTES = 200_000;
export const FILE_LIMIT_COUNT = 400;

const TOOL_FOLDERS = new Set(['node_modules', 'dist', 'build', 'out', 'target', 'coverage', '.next', '.git', '.turbo', '.cache', '.vercel', '.forge']);
const BUILT = ['.min.js', '.bundle.js', '.chunk.js', '.map'];
const LOCKS = new Set(['package-lock.json', 'yarn.lock', 'pnpm-lock.yaml', 'bun.lockb', 'npm-shrinkwrap.json']);
/** Read for the app's permissions. Never for anything secret. */
const ALSO_READ = new Set(['manifest.yml', 'manifest.yaml', 'package.json']);
const SECRET = /^\.env(\.|$)|^\.npmrc$|^\.pypirc$|^id_(rsa|dsa|ecdsa|ed25519)|\.(pem|key|p12|pfx|keystore|jks)$|^service-account.*\.json$|^credentials.*\.json$|secret/i;

export interface Picked {
  path: string;
  size: number;
}

/** Why this file stays on the computer, or nothing when it may go. */
export function whyLeft({ path, size }: Picked): string | undefined {
  const parts = path.split('/');
  const name = (parts.at(-1) ?? '').toLowerCase();
  if (SECRET.test(name)) return 'may hold a key';
  if (parts.slice(0, -1).some((part) => TOOL_FOLDERS.has(part))) return 'a tool folder';
  if (LOCKS.has(name)) return 'a lock file';
  if (BUILT.some((ending) => name.endsWith(ending))) return 'built code';
  if (!ALSO_READ.has(name) && !CODE_ENDINGS.some((ending) => name.endsWith(ending))) return 'not code';
  if (size > FILE_LIMIT_BYTES) return 'over 200 KB';
  return undefined;
}

export function sift(picked: Picked[]): { keep: Picked[]; left: { path: string; why: string }[] } {
  const keep: Picked[] = [];
  const left: { path: string; why: string }[] = [];
  for (const file of picked) {
    const why = whyLeft(file);
    if (why === undefined) keep.push(file);
    else left.push({ path: file.path, why });
  }
  return { keep, left };
}

export type Folder =
  | { ok: true; files: SourceFile[]; left: { path: string; why: string }[] }
  | { ok: false; problem: 'too-big' | 'no-code' };

interface PickedFile extends Picked {
  text(): Promise<string>;
}

/** Reads only the files that may go. A folder with no code or too much of it is sent back with the reason. */
export async function readFolder(picked: PickedFile[]): Promise<Folder> {
  const { keep, left } = sift(picked);
  const code = keep.filter(({ path }) => CODE_ENDINGS.some((ending) => path.toLowerCase().endsWith(ending)));
  if (code.length === 0) return { ok: false, problem: 'no-code' };
  if (keep.length > FILE_LIMIT_COUNT || keep.reduce((sum, { size }) => sum + size, 0) > FOLDER_LIMIT_BYTES) return { ok: false, problem: 'too-big' };
  const byPath = new Map(picked.map((file) => [file.path, file]));
  const files: SourceFile[] = [];
  for (const { path } of keep) files.push({ path, text: await (byPath.get(path) as PickedFile).text() });
  return { ok: true, files, left };
}

/** Reads what a person typed as the address of a public repository. A link to a branch or a commit names the version. */
export function repoOf(typed: string): { url: string; ref: string } | null {
  const found = /^(?:https?:\/\/)?(?:www\.)?(github\.com|bitbucket\.org)\/([\w.-]+)\/([\w.-]+?)(?:\.git)?(?:\/(?:tree|commit|src|commits)\/([\w./-]+?))?\/?$/i.exec(typed.trim());
  if (!found) return null;
  const [, host, owner, name, ref] = found;
  return { url: `https://${(host as string).toLowerCase()}/${owner}/${name}`, ref: ref ?? 'HEAD' };
}
