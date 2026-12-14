// Plain facts about the repo the checks run in.
import fs from 'node:fs';
import path from 'node:path';
import { git, gitBytes } from './run.mjs';
import { readBytes } from './text.mjs';

/**
 * How to show a change. Every choice is written down, so nobody's Git settings
 * or a line in .gitattributes can hide a file from the checks.
 */
export const SHOW_ALL = [
  '--root', '--text', '--no-renames', '--no-relative', '--no-ext-diff', '--no-textconv',
  '--src-prefix=a/', '--dst-prefix=b/', '--diff-merges=first-parent',
];

/** Reads the state once, so every check talks about the same commit. */
export async function readRepo(cwd, { heavy, base, tags = [] }) {
  const root = path.resolve((await git(cwd, ['rev-parse', '--show-toplevel'])).trim());
  const sha = (await git(root, ['rev-parse', 'HEAD'])).trim();
  const named = (await git(root, ['rev-parse', '--abbrev-ref', 'HEAD'])).trim();
  const branch = named === 'HEAD' ? process.env.GITHUB_HEAD_REF || process.env.GITHUB_REF_NAME || '' : named;
  let commits;
  let history;
  let messages;
  const readAll = () => (commits ??= readCommits(root, { heavy, base }));
  return {
    root,
    sha,
    branch,
    changed: () => uncommitted(root),
    /** Heavy reads every commit. Light reads the ones main doesn't have, or the newest one when there are none. */
    commits: readAll,
    /** Everything with a message and a person's name on it: those commits, the tags in this push, and in heavy every tag. */
    messages: () =>
      (messages ??= Promise.all([readAll(), readTags(root, { heavy, tags })]).then(([{ list }, found]) => [
        ...list.map((commit) => ({ kind: 'commit', ...commit })),
        ...found,
      ])),
    /** In heavy, the names of all tags. They are public too. */
    tagNames: async () => (heavy ? (await git(root, ['for-each-ref', '--format=%(refname:short)', 'refs/tags'])).split('\n').filter(Boolean) : []),
    /** Every file as each of those commits left it. A page that was taken out again is still public. */
    history: () => (history ??= readAll().then(({ range, list }) => readHistory(root, range, list))),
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
  const text = await git(root, ['log', '-z', '--encoding=UTF-8', '--no-show-signature', '--format=%H%n%an <%ae>%n%cn <%ce>%n%B', ...range]);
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

/** A tag can hold a message and an email address of its own, and can point at another tag that does too. */
async function readTags(root, { heavy, tags }) {
  const queue = [...tags];
  if (heavy) {
    const all = await git(root, ['for-each-ref', '--format=%(objecttype) %(objectname)', 'refs/tags']);
    for (const line of all.split('\n')) if (line.startsWith('tag ')) queue.push(line.slice(4));
  }
  const found = new Map();
  while (queue.length) {
    const sha = queue.pop();
    if (found.has(sha)) continue;
    const message = await git(root, ['cat-file', 'tag', sha]);
    const [, object, type] = /^object (\S+)\ntype (\S+)\n/.exec(message) ?? [];
    if (type === 'tag') queue.push(object);
    else if (type !== 'commit') throw new Error(`could not run: tag ${sha.slice(0, 7)} does not point at a commit`);
    found.set(sha, { kind: 'tag', sha, author: /^tagger (.*>) \d+ [+-]\d+$/m.exec(message)?.[1], message });
  }
  return [...found.values()];
}

/** Stops when two lists of "commit file" don't match. Reading nothing must never look clean. */
export function checkAllRead(read, named) {
  const [have, want] = [new Set(read), new Set(named)];
  const missed = [...want].filter((entry) => !have.has(entry)).length + [...have].filter((entry) => !want.has(entry)).length;
  if (missed) throw new Error(`could not run to the end: the history of ${missed} file${missed === 1 ? '' : 's'} could not be read`);
}

/** Reads whole files straight from Git's storage, and checks the list against a second Git command. */
async function readHistory(root, range, commits) {
  const ids = `${commits.map((commit) => commit.sha).join('\n')}\n`;
  const raw = await git(root, ['diff-tree', '--stdin', '-r', '--raw', '-z', '--root', '--no-renames', '--diff-merges=first-parent'], ids);
  const found = [];
  const parts = raw.split('\0');
  let sha;
  for (let at = 0; at < parts.length; at += 1) {
    if (!parts[at].startsWith(':')) {
      sha = parts[at];
      continue;
    }
    const [, mode, , blob, status] = parts[at].split(' ');
    at += 1;
    found.push({ sha, name: parts[at], blob: status === 'D' || mode === '160000' ? undefined : blob });
  }

  const text = await git(root, ['-c', 'core.quotepath=off', 'log', '--name-only', '--format=%x00%H', ...SHOW_ALL, ...range]);
  const named = text.split('\0').filter(Boolean).flatMap((entry) => {
    const [commit, ...names] = entry.split('\n').filter(Boolean);
    return names.map((name) => `${commit} ${name}`);
  });
  checkAllRead(found.map((file) => `${file.sha} ${file.name}`), named);

  const blobs = await readBlobs(root, new Set(found.map((file) => file.blob).filter(Boolean)));
  return found.map((file) => ({ sha: file.sha, name: file.name, ...readBytes(file.blob ? blobs.get(file.blob) : Buffer.alloc(0)) }));
}

async function readBlobs(root, ids) {
  const blobs = new Map();
  if (ids.size === 0) return blobs;
  const bytes = await gitBytes(root, ['cat-file', '--batch'], `${[...ids].join('\n')}\n`);
  for (let at = 0; at < bytes.length; ) {
    const end = bytes.indexOf(10, at);
    const [id, type, size] = bytes.toString('latin1', at, end).split(' ');
    if (type !== 'blob') throw new Error(`could not run to the end: Git has no file ${id}`);
    blobs.set(id, bytes.subarray(end + 1, end + 1 + Number(size)));
    at = end + 1 + Number(size) + 1;
  }
  if (blobs.size !== ids.size) throw new Error(`could not run to the end: Git gave ${blobs.size} of ${ids.size} files`);
  return blobs;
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
    files.push({ name, ...readBytes(bytes) });
  }
  if (files.length === 0) throw new Error('could not run: no file was read');
  return files;
}
