// Print the SECURITY.md table from the repository keys or a downloaded copy of keys.json.
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';

const file = process.argv[2] ?? new URL('../web/keys.json', import.meta.url);
const keys = JSON.parse(readFileSync(file, 'utf8'));
const rows = Object.entries(keys).map(([id, encoded]) => {
  const bytes = Buffer.from(encoded, 'base64url');
  if (bytes.length !== 32 || bytes.toString('base64url') !== encoded) {
    throw new Error(`Expected an unpadded base64url Ed25519 public key for ${id}.`);
  }
  const hash = createHash('sha256').update(bytes).digest('hex');
  return `| \`${id}\` | \`${hash}\` |`;
});
if (!rows.length) throw new Error('No receipt keys found.');

console.log(['| Key ID | SHA-256 of the decoded public key |', '| --- | --- |', ...rows].join('\n'));
