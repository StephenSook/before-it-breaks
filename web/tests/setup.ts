import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

export default function setup() {
  const cwd = fileURLToPath(new URL('../../', import.meta.url));
  execFileSync(process.execPath, ['scripts/build-app.mjs', '--only', 'engine'], { cwd, stdio: 'inherit' });
  execFileSync(process.execPath, ['web/build.mjs'], { cwd, stdio: 'inherit' });
}
