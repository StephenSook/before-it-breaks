// The one rule for what source may be sent to the engine. It has no browser code and no Node code in it,
// so the page and the repo loader can both use it and can never disagree.
//
// The rule is a short list of what the engine reads. Everything else stays where it is. From that short list,
// a file whose name or text may mean a key stays too.

export const CODE_ENDINGS = ['.js', '.jsx', '.mjs', '.cjs', '.ts', '.tsx', '.mts', '.cts'];
/** Read for the app's permissions and packages. */
export const ALSO_READ = ['manifest.yml', 'manifest.yaml', 'package.json'];
export const FILE_LIMIT_BYTES = 200_000;

/** The reason shown for a file that may hold a key. Nothing from the file is ever shown. */
export const KEY_REASON = "May hold a key, so we didn't send it";

/** Code that is not the maker's own: a package, a tool's files or a built copy. */
export const TOOL_FOLDER = 'A tool folder';
export const BUILT_CODE = 'Built code';

const TOOL_FOLDERS = new Set(['node_modules', 'dist', 'build', 'out', 'target', 'coverage', '.next', '.git', '.turbo', '.cache', '.vercel', '.forge']);
const BUILT = ['.min.js', '.bundle.js', '.chunk.js'];
/**
 * Any form of these words in a file's path: secrets.ts, aws-credentials.js, serviceAccount.ts, private_key.mjs.
 * The word "token" alone is not one of them: tokens.ts and design-tokens.ts are most often colours and spacing.
 * It counts next to a word that makes it a credential: accessToken.ts, api-token.js, refresh_tokens.ts.
 */
const KEY_PATH = /secret|credential|service[-_. ]?account|private[-_. ]?key|(?:access|api|auth|bearer|refresh|session|bot)[-_. ]?tokens?/i;
/** "id" next to "token", as a word of its own: id-token.ts, idToken.ts, userIdToken.ts. Never valid-tokens.ts or gridTokens.ts. */
const ID_TOKEN = /(?:^|[^a-zA-Z])(?:id[-_. ]?[Tt]okens?|ID[-_. ]?TOKENS?)|[a-z]Id[-_. ]?[Tt]okens?/;
/** File names that are a key or a settings file by their start, whatever ending follows: .env.local.ts, id_ed25519.js. */
const KEY_FILE = /^(?:\.env(?:\.|$)|id_(?:rsa|dsa|ecdsa|ed25519)(?:\.|_|-|$))/i;

/** Text that is a key or looks like a well known one. Each needs its full length, so a short look-alike in code is not caught. */
const KEY_TEXT: RegExp[] = [
  /-{5}BEGIN [A-Z0-9 ]*PRIVATE KEY(?: BLOCK)?-{5}/,
  /\b(?:AKIA|ASIA)[0-9A-Z]{16}\b/,
  /\bgh[pousr]_[A-Za-z0-9]{36,}/,
  /\bgithub_pat_[A-Za-z0-9_]{22,}/,
  /\bglpat-[A-Za-z0-9_-]{20,}/,
  /\bnpm_[A-Za-z0-9]{36}/,
  /\bAT(?:ATT|CTT|STT)[A-Za-z0-9_\-=]{20,}/,
  /\bxox[abeoprs]-[A-Za-z0-9-]{10,}/,
  /\bAIza[0-9A-Za-z_-]{35}/,
  /\b[sr]k_(?:live|test)_[0-9A-Za-z]{16,}/,
  /\bsk-(?=[A-Za-z0-9_-]*\d)[A-Za-z0-9_-]{20,}/,
  /\bSG\.[A-Za-z0-9_-]{16,}\.[A-Za-z0-9_-]{16,}/,
  /\beyJ[A-Za-z0-9_-]{10,}\.eyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}/,
];

/** A long text given to a name that says secret, password, apiKey or token. It is a key only if it also looks random. */
const GIVEN = /(?:secret|passw(?:or)?d|api[-_]?key|token)[A-Za-z0-9_]*["']?\s*[:=]\s*["'`]([A-Za-z0-9+/=_-]{20,})["'`]/gi;
const looksRandom = (text: string): boolean => (text.match(/\d/g)?.length ?? 0) >= 3 && (text.match(/[A-Za-z]/g)?.length ?? 0) >= 6;

export const isCode = (path: string): boolean => CODE_ENDINGS.some((ending) => path.toLowerCase().endsWith(ending));

/** Why a file stays behind, judged by its path and size alone. Nothing when it may be opened and looked at. */
/** A README, a picture or a lock file. Leaving it out loses nothing, so the page does not count it as skipped. */
export const NOT_CODE = 'Not code we read';

/** How many of these files held code that we did not read. package.json and the manifest are opened for facts,
 * never as code, so the engine's "we read JavaScript and TypeScript only" for them is not a miss. */
export const missed = (files: readonly { path: string; why: string }[]): number =>
  files.filter(({ path, why }) => why !== NOT_CODE && isCode(path)).length;

/** How many of these files may hold the maker's own code that we did not read. Only these keep the page from saying
 * the app is fine: a tool folder or built code is someone else's code, so it is counted as skipped but never here. */
export const unread = (files: readonly { path: string; why: string }[]): number =>
  files.filter(({ path, why }) => why !== NOT_CODE && why !== TOOL_FOLDER && why !== BUILT_CODE && isCode(path)).length;

export function whyNotByName(path: string, size: number): string | undefined {
  const parts = path.split(/[\\/]/);
  const name = (parts.at(-1) ?? '').toLowerCase();
  if (!isCode(name) && !ALSO_READ.includes(name)) return NOT_CODE;
  if (parts.slice(0, -1).some((part) => TOOL_FOLDERS.has(part))) return TOOL_FOLDER;
  if (BUILT.some((ending) => name.endsWith(ending))) return BUILT_CODE;
  if (KEY_FILE.test(name) || KEY_PATH.test(path) || ID_TOKEN.test(parts.at(-1) ?? '')) return KEY_REASON;
  if (size > FILE_LIMIT_BYTES) return 'Over 200 KB';
  return undefined;
}

/** Why a file stays behind, judged by what is in it. Nothing when it may be sent. */
export function whyNotByText(text: string): string | undefined {
  if (KEY_TEXT.some((pattern) => pattern.test(text))) return KEY_REASON;
  for (const [, given] of text.matchAll(GIVEN)) if (looksRandom(given ?? '')) return KEY_REASON;
  return undefined;
}
