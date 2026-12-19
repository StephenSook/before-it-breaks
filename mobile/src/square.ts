import { CHECKER_URL, MAX_RECEIPT_LENGTH } from '../../packages/contracts/src/index.ts';

const maxSites = 5;

export function parseSquare(text: string) {
  const fragment = text.startsWith(CHECKER_URL) ? text.slice(CHECKER_URL.length) : text;
  if (!fragment || fragment.length > maxSites * (MAX_RECEIPT_LENGTH + 1) - 1) return null;
  // Do not decode, normalize or navigate to a scanned URL. Keep empty sites for setProblems.
  if (/[^A-Za-z0-9_~-]/.test(fragment)) return null;
  const receipts = fragment.split('~', maxSites + 1);
  if (receipts.length > maxSites || receipts.some(value => value.length > MAX_RECEIPT_LENGTH)) return null;
  if (!receipts.some(Boolean)) return null;
  return { receipts, link: CHECKER_URL + fragment };
}

export type Square = NonNullable<ReturnType<typeof parseSquare>>;

export function checkerHtml(script: string, receipts: string[]) {
  // Scanned text is inert JSON. It cannot close its container or form part of the program.
  const data = JSON.stringify(receipts).replaceAll('<', '\\u003c');
  return `<!doctype html><meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; script-src 'unsafe-inline' 'wasm-unsafe-eval'; base-uri 'none'; form-action 'none'">
<script id="receipts" type="application/json">${data}</script><script>${script}</script>`;
}
