import assert from 'node:assert/strict';
import { runInNewContext } from 'node:vm';
import bundle from '../scripts/bundle.js';
import { checkerHtml, parseSquare } from '../src/square.ts';

const script = bundle();

// Run the exact program sent to the WebView, with only its local input and message port.
export function scan(text) {
  const square = parseSquare(text);
  if (!square) return null;
  const html = checkerHtml(script, square.receipts);
  const [, data, program] = html.match(/type="application\/json">([^<]*)<\/script><script>([^]*?)<\/script>$/);
  const messages = [];
  runInNewContext(program, {
    TextDecoder, TextEncoder, atob,
    document: { getElementById: id => id === 'receipts' && { textContent: data } },
    ReactNativeWebView: { postMessage: value => messages.push(value) },
  });
  assert.equal(messages.length, 1);
  assert.notEqual(messages[0], 'error');
  return JSON.parse(messages[0]);
}
