import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

/**
 * Runs once before all tests, also on a computer that has never built anything. Many tests use the engine, and they
 * must never meet a missing file or one that an older source made.
 */
export function setup() {
  execFileSync(process.execPath, ['scripts/build-app.mjs', '--only', 'engine'], { cwd: fileURLToPath(new URL('..', import.meta.url)), stdio: 'inherit' });
}
