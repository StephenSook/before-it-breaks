import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { CHECKER_URL } from '@bib/contracts';
import publicKeys from '../../../web/keys.json' with { type: 'json' };
import { appName, checker, pullLabel, type Report } from '../../../web/verify.ts';

const base = CHECKER_URL.slice(0, -1);
const open = { displayName: 'Open the receipt to check it', description: 'The link needs the full receipt.' };
const day = new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' });

// Keep a signed name out of the result. Omit it entirely if it could pose as a second result.
function label(receipt: string) {
  const name = [...appName(receipt).normalize('NFKC').replace(/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/gu, '').trim()].slice(0, 24).join('');
  if (!/^[\p{L}\p{N} ._-]+$/u.test(name) ||
      /same|different|proven|changed|sign|answer|checked/i.test(name.replace(/[ ._-]/g, ''))) return '';
  return 'App name: "' + name + '".';
}

function describe(receipt: string, { word, message, madeAt, shown, scope, cautions, pullRequest }: Report) {
  if (madeAt === undefined || !shown) {
    const description = word === 'CHANGED AFTER SIGNING' ? 'The signature does not match this receipt.' :
      word === 'NOT SIGNED BY US' ? 'We do not know the signing key.' : message ?? 'We could not check this receipt.';
    return { displayName: word, description };
  }
  const date = 'Checked ' + day.format(madeAt) + '.';
  // A card in a line of text has little room. Only a same answer may be written as an equation.
  const [before, after] = [shown.old, shown.new].map(n => n?.toLocaleString('en-US'));
  const counts = before === undefined || after === undefined ? ''
    : before === after && word === 'SAME ANSWER' ? before + ' = ' + after : before + ' before, ' + after + ' after.';
  const title = counts ? word + ': ' + counts : word + '. ' + date;
  const compact = pullRequest ? word + ', PR ' + pullLabel(pullRequest) : title;
  const displayName = compact.length < 50 ? compact : word;
  const description = [
    pullRequest && 'Pull request ' + pullLabel(pullRequest) + '.',
    (counts || pullRequest) && date, title !== displayName && counts,
    cautions.includes('asked-as-you-not-as-the-app') && 'Asked as you: ' + word + '. Asked as the app: NOT PROVEN.',
    scope === 'call' && 'Call only.', cautions.includes('count-is-approximate') && 'The count is approximate.',
    label(receipt),
  ].filter(Boolean).join(' ');
  return { displayName, description: description || 'Open the receipt for details.' };
}

interface Request { type?: string; payload?: { urls?: string[] } }

/** The app module exports the same Rust check as the small public module. It needs no host calls. */
function checkerOf(bytes: Uint8Array, keys: Record<string, string>) {
  const module = new WebAssembly.Module(new Uint8Array(bytes));
  const imports: WebAssembly.Imports = Object.create(null);
  for (const { module: space, name } of WebAssembly.Module.imports(module)) {
    (imports[space] ??= Object.create(null))[name] = () => { throw Error('Unexpected host call.'); };
  }
  return checker(new WebAssembly.Instance(module, imports), keys);
}

const VERDICTS = new Set(['SAME ANSWER', 'DIFFERENT ANSWER', 'NOT PROVEN']);

/**
 * The result word that a receipt link carries, only when its signature matches one of our keys. A title in Jira is
 * free text that anyone who can link work items can write. The signed receipt is not.
 */
export function makeWordCheck(bytes: Uint8Array, keys: Record<string, string>) {
  const check = checkerOf(bytes, keys);
  return (url: string): string | undefined => {
    if (!url.startsWith(CHECKER_URL)) return undefined;
    const receipt = url.slice(CHECKER_URL.length);
    if (!receipt) return undefined;
    try {
      // A receipt that can not be read is also called NOT PROVEN, but it has no signed day and no counts.
      const { word, madeAt, shown } = check(receipt, false);
      return VERDICTS.has(word) && madeAt !== undefined && shown ? word : undefined;
    } catch {
      return undefined;
    }
  };
}

/** The Rust receipt check with the given public keys. */
export const makeReceiptCheck = (bytes: Uint8Array, keys: Record<string, string>) => checkerOf(bytes, keys);

let shared: ReturnType<typeof checkerOf> | undefined;
/** The Rust receipt check with our public keys, made once. */
export function receiptCheck() {
  shared ??= checkerOf(readFileSync('assets/bib.wasm'), publicKeys);
  return shared;
}

let signedWord: ReturnType<typeof makeWordCheck> | undefined;
export function receiptWord(url: string): string | undefined {
  signedWord ??= makeWordCheck(readFileSync('assets/bib.wasm'), publicKeys);
  return signedWord(url);
}

export function makeResolver(bytes: Uint8Array, keys: Record<string, string>) {
  const check = checkerOf(bytes, keys);
  return (request: Request) => {
    const urls = request?.type === 'resolve' && request.payload?.urls;
    if (!Array.isArray(urls)) return { entities: [] };
    const entities = urls.map(url => {
      const identifier = { url };
      if (typeof url !== 'string' || (url !== base && !url.startsWith(CHECKER_URL))) {
        return { identifier, meta: { access: 'not_found', visibility: 'not_found' } };
      }
      const receipt = url.slice(CHECKER_URL.length);
      const now = Date.now();
      try {
        const report = receipt ? check(receipt, false) : undefined;
        const text = report ? describe(receipt, report) : open;
        console.log(JSON.stringify({ length: receipt.length, word: report?.word ?? null }));
        return {
          identifier, meta: { access: 'granted', visibility: 'public' },
          entity: {
            id: createHash('sha256').update(url).digest('hex'), url, ...text,
            updateSequenceNumber: now, createdAt: new Date(report?.madeAt ?? now).toISOString(),
            'atlassian:remote-link': { type: 'test' },
          },
        };
      } catch {
        return { identifier, meta: { access: 'not_found', visibility: 'not_found' } };
      }
    });
    return { entities };
  };
}

let resolve: ReturnType<typeof makeResolver> | undefined;
export async function receiptCard(request: Request) {
  resolve ??= makeResolver(readFileSync('assets/bib.wasm'), publicKeys);
  return resolve(request);
}
