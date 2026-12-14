// Puts the push hook in place. All worktrees of a repo share one hooks folder,
// so once is enough. Run: node scripts/install-hooks.mjs
import fs from 'node:fs';
import path from 'node:path';
import { git } from './lib/run.mjs';

const MARK = '# Installed by scripts/install-hooks.mjs';

/** The hook knows the repo it was made for. In any other repo it must not run that repo's script. */
const hookFor = (home) => `#!/bin/sh
${MARK}
# Runs the checks of the folder that pushes, not of the folder that installed this.
home='${home.replaceAll("'", "'\\''")}'
here=$(git rev-parse --path-format=absolute --git-common-dir) || exit 1
if [ "$here" != "$home" ]; then
  if [ "$0" -ef "$here/hooks/pre-push" ]; then
    echo "Push stopped: this repo moved. Run node scripts/install-hooks.mjs again." >&2
    exit 1
  fi
  exit 0
fi
top=$(git rev-parse --show-toplevel) || exit 1
if [ ! -f "$top/scripts/lib/pre-push.mjs" ]; then
  echo "Push stopped: this branch has no check script yet. Merge main into it first." >&2
  exit 1
fi
cd "$top" && exec node scripts/lib/pre-push.mjs "$@"
`;

const ask = async (...args) => (await git(process.cwd(), ['rev-parse', '--path-format=absolute', ...args])).trim();

async function install() {
  const home = await ask('--git-common-dir');
  const folder = path.join(home, 'hooks');
  const used = path.resolve(await ask('--git-path', 'hooks'));
  if (path.relative(folder, used) !== '') {
    throw new Error('core.hooksPath sends the hooks of this repo to another folder. Take that setting away first');
  }
  const file = path.join(folder, 'pre-push');
  if (fs.existsSync(file) && !fs.readFileSync(file, 'utf8').includes(MARK)) {
    throw new Error(`${file} is there already and is not ours. Move it away first`);
  }
  fs.mkdirSync(folder, { recursive: true });
  fs.writeFileSync(file, hookFor(home));
  fs.chmodSync(file, 0o755);
  console.log(`Push hook ready: ${file}`);
}

try {
  await install();
} catch (error) {
  console.error(`No hook installed: ${error.message}.`);
  process.exitCode = 1;
}
