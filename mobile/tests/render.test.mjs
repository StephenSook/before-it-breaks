import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { test } from 'node:test';
import { buildSync } from 'esbuild';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { RECORDED, RECORDED_SET } from '../../web/recorded.ts';
import { parseSquare } from '../src/square.ts';
import { scan } from './scan.mjs';

// Render the native component with web host views. No camera or mobile runtime is needed.
buildSync({
  entryPoints: ['src/Result.tsx'],
  bundle: true,
  platform: 'node',
  alias: { 'react-native': 'react-native-web' },
  packages: 'external',
  loader: { '.png': 'dataurl' },
  outfile: '.generated/result.cjs',
});
const { Result } = createRequire(import.meta.url)('../.generated/result.cjs');
function render(text) {
  const sites = scan(text);
  const square = parseSquare(text);
  return renderToStaticMarkup(createElement(Result, { sites, square, reset() {} }));
}

test('signed count labels, caution and actions appear in the checked receipt', () => {
  const html = render(RECORDED);
  assert.match(html, /aria-label="Privacy policy, opens in your browser"/);
  assert.match(html, /role="link"/);
  assert.match(html, />Privacy</);
  for (const line of ['SAME ANSWER', 'App today', 'Repaired', 'Counted one by one', '4,641', 'Unnamed app',
    '16 December 2026', 'Atlassian calls the repaired count approximate.', 'Checked on this phone. Nothing was sent.',
    'aria-label="Scan another"', 'aria-label="Open the full receipt"']) assert.ok(html.includes(line), line);
});

test('a refused receipt explains the failure without showing signed data', () => {
  const html = render(RECORDED.slice(0, -2) + 'A' + RECORDED.at(-1));
  assert.match(html, /CHANGED AFTER SIGNING/);
  assert.match(html, /The signature does not match this receipt\./);
  assert.doesNotMatch(html, /App today|4,641|16 December|Signed by our app/);
});

test('a repeat site prevents a set from claiming a match', () => {
  const html = render(RECORDED_SET + '~' + RECORDED_SET.split('~')[0]);
  assert.match(html, /Set not proven/);
  assert.match(html, /Site 4/);
  assert.match(html, /Receipt 4 repeats the site in receipt 1\./);
});
