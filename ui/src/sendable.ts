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

const TOOL_FOLDERS = new Set(['node_modules', 'dist', 'build', 'out', 'target', 'coverage', '.next', '.git', '.turbo', '.cache', '.vercel', '.forge']);
const BUILT = ['.min.js', '.bundle.js', '.chunk.js'];
/**
 * Any form of these words in a file's path: secrets.ts, aws-credentials.js, serviceAccount.ts, private_key.mjs.
 * The word "token" is not one of them: tokens.ts is most often colours and spacing, and the text check finds real keys.
 */
const KEY_PATH = /secret|credential|service[-_. ]?account|private[-_. ]?key/i;
/** File names that are a key or a settings file by their start, whatever ending follows: .env.local.ts, id_ed25519.js. */
const KEY_FILE = /^(?:\.env(?:\.|$)|id_(?:rsa|dsa|ecdsa|ed25519)(?:\.|_|-|$))/i;

/** Text that is a key or looks like a well known one. Each needs its full length, so a short look-alike in code is not caught. */
const KEY_TEXT: RegExp[] = [
  /-{5}BEGIN [A-Z0-9 ]*PRIVATE KEY(?: BLOCK)?-{5}/,
  /\b(?:AKIA|ASIA)[0-9A-Z]{16}\b/,
  /\bgh[pousr]_[A-Za-z0-9]{36,}/,
  /\bgithub_pat_[A-Za-z0-9_]{22,}/,
  /\bAT(?:ATT|CTT|STT)[A-Za-z0-9_\-=]{20,}/,
  /\bxox[abeoprs]-[A-Za-z0-9-]{10,}/,
  /\bAIza[0-9A-Za-z_-]{35}/,
  /\b[sr]k_(?:live|test)_[0-9A-Za-z]{16,}/,
  /\beyJ[A-Za-z0-9_-]{10,}\.eyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}/,
];

export const isCode = (path: string): boolean => CODE_ENDINGS.some((ending) => path.toLowerCase().endsWith(ending));

/** Why a file stays behind, judged by its path and size alone. Nothing when it may be opened and looked at. */
export function whyNotByName(path: string, size: number): string | undefined {
  const parts = path.split(/[\\/]/);
  const name = (parts.at(-1) ?? '').toLowerCase();
  if (!isCode(name) && !ALSO_READ.includes(name)) return 'Not code we read';
  if (parts.slice(0, -1).some((part) => TOOL_FOLDERS.has(part))) return 'A tool folder';
  if (BUILT.some((ending) => name.endsWith(ending))) return 'Built code';
  if (KEY_FILE.test(name) || KEY_PATH.test(path)) return KEY_REASON;
  if (size > FILE_LIMIT_BYTES) return 'Over 200 KB';
  return undefined;
}

/** Why a file stays behind, judged by what is in it. Nothing when it may be sent. */
export function whyNotByText(text: string): string | undefined {
  return KEY_TEXT.some((pattern) => pattern.test(text)) ? KEY_REASON : undefined;
}
