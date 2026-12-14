// Plain facts about the repo the checks run in.
import fs from 'node:fs';
import path from 'node:path';
import { git } from './run.mjs';

/** Reads the state once, so every check talks about the same commit. */
export async function readRepo(cwd, { heavy, base }) {
  const root = path.resolve((await git(cwd, ['rev-parse', '--show-toplevel'])).trim());
  const sha = (await git(root, ['rev-parse', 'HEAD'])).trim();
  const named = (await git(root, ['rev-parse', '--abbrev-ref', 'HEAD'])).trim();
  const branch = named === 'HEAD' ? process.env.GITHUB_HEAD_REF || process.env.GITHUB_REF_NAME || '' : named;
  let commits;
  return {
    root,
    sha,
    branch,
    changed: () => uncommitted(root),
    /** Heavy reads every commit. Light reads the ones main doesn't have, or the newest one when there are none. */
    commits: () => (commits ??= readCommits(root, { heavy, base })),
    files: () => listFiles(root),
  };
}

async function uncommitted(root) {
  const text = await git(root, ['status', '--porcelain', '-z', '--untracked-files=all']);
  return text.split('\0').filter(Boolean);
}

async function readCommits(root, { heavy, base }) {
  if ((await git(root, ['rev-parse', '--is-shallow-repository'])).trim() === 'true') {
    throw new Error('could not run: this is a shallow copy, so old commits are missing. Fetch the full history');
  }
  let range = ['HEAD'];
  if (!heavy) {
    try {
      await git(root, ['rev-parse', '--verify', '--quiet', `${base}^{commit}`]);
    } catch {
      throw new Error(`could not run: ${base} is missing. Run git fetch origin`);
    }
    const ahead = Number((await git(root, ['rev-list', '--count', `${base}..HEAD`])).trim());
    range = ahead > 0 ? [`${base}..HEAD`] : ['-1', 'HEAD'];
  }
  const text = await git(root, ['log', '-z', '--format=%H%n%ae%n%ce%n%B', ...range]);
  const list = text
    .split('\0')
    .filter(Boolean)
    .map((entry) => {
      const [sha, author, committer, ...message] = entry.split('\n');
      return { sha, author, committer, message: message.join('\n') };
    });
  if (list.length === 0) throw new Error('could not run: no commit was read');
  return { range, list };
}

/** Every file Git knows or would add. New files count, ignored ones don't. */
async function listFiles(root) {
  const text = await git(root, ['ls-files', '-z', '--cached', '--others', '--exclude-standard']);
  const files = [];
  for (const name of new Set(text.split('\0').filter(Boolean))) {
    const full = path.join(root, name);
    const info = fs.lstatSync(full, { throwIfNoEntry: false });
    if (!info || info.isDirectory()) continue; // deleted but not committed yet, or another repo inside this one
    const bytes = info.isSymbolicLink() ? Buffer.from(fs.readlinkSync(full)) : fs.readFileSync(full);
    const binary = bytes.subarray(0, 8000).includes(0);
    files.push({ name, binary, text: bytes.toString(binary ? 'latin1' : 'utf8') });
  }
  if (files.length === 0) throw new Error('could not run: no file was read');
  return files;
}
