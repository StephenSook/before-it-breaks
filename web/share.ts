import { badgeText, badgeUrl } from './badge.ts';
import { checker } from './verify.ts';

// Both functions get the browser's exact checker and key list at build time.
declare const CHECK_WASM: string;
declare const PUBLIC_KEYS: Record<string, string>;
declare const PREVIEW: boolean;
const module = new WebAssembly.Module(Buffer.from(CHECK_WASM, 'base64'));

// The words come from a fixed set today. Escape them anyway, so a later word can never become markup.
function escape(text: string) {
  return text.replace(/[&<>"']/g, c => '&#' + c.charCodeAt(0) + ';');
}

function badge(text: string) {
  const label = 'before it breaks';
  const left = label.length * 7 + 14;
  const right = text.length * 7 + 14;
  const color = text.startsWith('SAME ANSWER') ? '#f5ece8'
    : text.startsWith('NOT PROVEN') ? '#ffc454'
    : text === 'NOT A RECEIPT' ? '#b3a39e' : '#ff1207';
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${left + right}" height="22" role="img" aria-label="${label}: ${text}">
<rect width="${left}" height="22" fill="#000"/>
<rect x="${left}" width="${right}" height="22" fill="${color}"/>
<g font-family="Consolas,monospace" font-size="11" text-anchor="middle">
<text x="${left / 2}" y="15" fill="#f5ece8">${label}</text>
<text x="${left + right / 2}" y="15" fill="#000">${text}</text>
</g></svg>`;
}

function preview(text: string, receipt: string) {
  return `<!doctype html>
<html lang="en"><head>
<meta charset="utf-8">
<meta name="robots" content="noindex">
<meta name="referrer" content="no-referrer">
<title>${text} | Before It Breaks</title>
<meta property="og:type" content="website">
<meta property="og:title" content="${text} | Before It Breaks">
<meta property="og:description" content="Open the receipt to check the signature in your browser.">
<meta property="og:image" content="${badgeUrl(receipt)}">
<meta property="og:image:type" content="image/svg+xml">
<meta property="og:image:alt" content="${text}">
<meta http-equiv="refresh" content="0;url=/r#${receipt}">
</head><body><a href="/r#${receipt}">Open receipt</a></body></html>`;
}

export default {
  fetch(request: Request) {
    const headers = new Headers({ 'Cache-Control': 'private, no-store, max-age=0' });
    if (request.method !== 'GET' && request.method !== 'HEAD') {
      headers.set('Allow', 'GET, HEAD');
      return new Response(null, { status: 405, headers });
    }
    // Only a single base64url fragment may go back into a link. No receipt field supplies markup.
    const values = new URL(request.url).searchParams.getAll('r');
    const receipt = values.length === 1 && /^[A-Za-z0-9_-]{1,534}$/.test(values[0]!) ? values[0]! : '';
    // Reuse compiled code, never a previous request's memory.
    const check = checker(new WebAssembly.Instance(module), PUBLIC_KEYS);
    const text = escape(badgeText(check(receipt, false)));
    headers.set('Content-Type', (PREVIEW ? 'text/html' : 'image/svg+xml') + '; charset=utf-8');
    const body = PREVIEW ? preview(text, receipt) : badge(text);
    return new Response(request.method === 'HEAD' ? null : body, { headers });
  },
};
