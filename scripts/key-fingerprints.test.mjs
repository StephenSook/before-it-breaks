import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { expect, test } from 'vitest';

const script = fileURLToPath(new URL('./key-fingerprints.mjs', import.meta.url));
const table = (...args) => execFileSync(process.execPath, [script, ...args], { encoding: 'utf8' }).trim();

test('SECURITY.md lists exactly the receipt key fingerprints from web/keys.json', () => {
  const doc = readFileSync(new URL('../SECURITY.md', import.meta.url), 'utf8').replaceAll('\r\n', '\n');
  const sections = doc.split(/^## /m).filter(section => section.startsWith('Receipt key fingerprints\n'));
  expect(sections).toHaveLength(1);
  const published = sections[0].split('\n').filter(line => line.startsWith('|')).join('\n');
  expect(published).toBe(table());
});

test('a saved key file uses only its own keys and hashes the decoded bytes', () => {
  const keys = JSON.parse(readFileSync(new URL('../web/keys.json', import.meta.url), 'utf8'));
  const [id, key] = Object.entries(keys)[0];
  const hash = createHash('sha256').update(key, 'base64url').digest('hex');
  const folder = mkdtempSync(join(tmpdir(), 'bib-keys-'));
  try {
    const file = join(folder, 'keys.json');
    writeFileSync(file, JSON.stringify({ [id]: key }));
    expect(table(file).split('\n').slice(2)).toEqual([`| \`${id}\` | \`${hash}\` |`]);
  } finally {
    rmSync(folder, { recursive: true, force: true });
  }
});
