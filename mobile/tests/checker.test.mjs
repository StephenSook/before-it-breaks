import { execFileSync } from 'node:child_process';
import { test } from 'node:test';

test('the shipped checker, public keys and SHA-256 manifest match a fresh build', () => {
  // Always compare, including on CI. A missing compiler, target or input fails the test.
  execFileSync(process.execPath, ['scripts/sync-checker.mjs', '--check'], { stdio: 'inherit' });
});
