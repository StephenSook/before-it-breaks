// Puts the push hook in place. All worktrees of a repo share one hooks folder,
// so once is enough. Run: node scripts/install-hooks.mjs
import fs from 'node:fs';
import path from 'node:path';
import { git } from './lib/run.mjs';

const MARK = '# Installed by scripts/install-hooks.mjs';
const HOOK = `#!/bin/sh
${MARK}
# Runs the checks of the folder that pushes, not of the folder that installed this.
top=$(git rev-parse --show-toplevel) || exit 1
if [ ! -f "$top/scripts/lib/pre-push.mjs" ]; then
  echo "Push stopped: this branch has no check script yet. Merge main into it first." >&2
  exit 1
fi
cd "$top" && exec node scripts/lib/pre-push.mjs "$@"
`;

const folder = path.resolve((await git(process.cwd(), ['rev-parse', '--git-path', 'hooks'])).trim());
const file = path.join(folder, 'pre-push');
if (fs.existsSync(file) && !fs.readFileSync(file, 'utf8').includes(MARK)) {
  console.error(`Stopped: ${file} is there already and is not ours. Move it away, then run this again.`);
  process.exitCode = 1;
} else {
  fs.mkdirSync(folder, { recursive: true });
  fs.writeFileSync(file, HOOK);
  fs.chmodSync(file, 0o755);
  console.log(`Push hook ready: ${file}`);
}
