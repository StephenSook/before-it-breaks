// Also runnable as a standalone check after a clean clone.
import { execFileSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

execFileSync(process.execPath, [createRequire(import.meta.url).resolve('@playwright/test/cli'), 'test'], {
  cwd: fileURLToPath(new URL('..', import.meta.url)), stdio: 'inherit',
});
