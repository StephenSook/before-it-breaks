import { createHash } from 'node:crypto';
import { Plain } from '../plain.ts';
import { connect, GitFailure, type GitHub } from './github-app.ts';
import { moved, type Checked, type destination } from './pull-check.ts';

type Ref = { ref: string; object: { type: string; sha: string } };
type Entry = { type: string; path: string; sha: string; mode: string };
type Commit = { sha: string; tree: { sha: string }; parents: { sha: string }[] };
type Repo = { id: number; full_name: string };
type Side = { ref: string; sha: string; repo: Repo | null };
export type Pull = {
  number: number; state: string; merged?: boolean; body: string | null;
  head: Side; base: Side; user: { login: string }; html_url: string;
};
export type Target = { project: string; repoId: number; base: string; parent: string; branch: string };
const sha = (id: string) => typeof id === 'string' && /^[a-f0-9]{40}$/.test(id);
const blobId = (text: string) => createHash('sha1').update('blob ' + Buffer.byteLength(text) + '\0').update(text).digest('hex');
const regular = (file?: Entry) => file?.type === 'blob' && ['100644', '100755'].includes(file.mode);
const sameRepo = (git: GitHub, repo: Repo | null) =>
  repo?.id === git.repoId && repo.full_name.toLowerCase() === git.project.toLowerCase();
const invalid = () => new Plain('Could not check the GitHub reply. Check the branch before trying again.');

// The bundled sample omits these two files. The test server reads the originals from sample/.
// Refresh these with git hash-object sample/README.md sample/package.json when either changes.
const sampleExtras = new Map([
  ['README.md', '303b3d3ad0a47d8849dc58275583658be5af0c4a'],
  ['package.json', '7490d2731e8e869d2446c9688d62fe9ad0e72180'],
]);

export async function head(git: GitHub, branch: string) {
  const path = '/git/ref/heads/' + branch.split('/').map(encodeURIComponent).join('/');
  try {
    const ref = await git.get<Ref>(path);
    if (ref.ref !== 'refs/heads/' + branch || ref.object.type !== 'commit' || !sha(ref.object.sha)) throw invalid();
    return ref.object.sha;
  } catch (error) {
    if (error instanceof GitFailure && error.status === 404) return undefined;
    throw error;
  }
}

export async function inspect(dest: Awaited<ReturnType<typeof destination>>, change: Checked, branch: string) {
  const git = await connect(dest.project);
  const meta = await git.get<Repo & { default_branch: string; private: boolean }>('');
  if (!sameRepo(git, meta) || meta.private !== false) throw invalid();
  const base = dest.ref === 'HEAD' ? meta.default_branch : dest.ref;
  if (dest.sample && base !== meta.default_branch) throw moved();
  if (!/^[\w\p{L}\p{N}][\w\p{L}\p{N}./+@-]*$/u.test(base) || base.includes('..') || base === branch) throw invalid();
  const parent = await head(git, base);
  if (!parent || (dest.commit && dest.commit !== parent)) throw moved();
  const commit = await git.get<Commit>('/git/commits/' + parent);
  if (commit.sha !== parent || !sha(commit.tree.sha)) throw invalid();
  const tree = await git.get<{ sha: string; tree: Entry[]; truncated: boolean }>('/git/trees/' + commit.tree.sha + '?recursive=1');
  if (tree.sha !== commit.tree.sha || tree.truncated !== false) throw invalid();
  const entries = new Map(tree.tree.map(file => [file.path, file]));
  if (entries.size !== tree.tree.length) throw invalid();
  if (dest.sample) {
    const expected = new Set([...sampleExtras.keys(), ...change.files.map(file => file.path)]);
    if (tree.tree.some(file => file.type !== 'tree' && !expected.has(file.path))) throw moved();
    for (const [path, hash] of sampleExtras) {
      const entry = entries.get(path);
      if (!regular(entry) || entry?.sha !== hash) throw moved();
    }
  }
  for (const { path, text } of change.files) {
    const entry = entries.get(path);
    if (!regular(entry) || entry?.sha !== blobId(text)) throw moved();
  }
  if (!dest.sample) {
    const marker = entries.get('.before-it-breaks');
    // Compare Git blob ids. The site address never has to leave Forge.
    if (!dest.site || !regular(marker) || !['', '\n', '\r\n'].some(end => marker?.sha === blobId(dest.site + end))) {
      throw new Plain("Add .before-it-breaks at the branch root with only this Jira site's address on one line, then scan again.");
    }
  }
  const target: Target = { project: git.project, repoId: git.repoId, base, parent, branch };
  const edits = change.patch.changed.map(({ path, text }) => ({
    path, text, mode: entries.get(path)!.mode, sha: blobId(text), type: 'blob',
  }));
  return { git, target, tree: tree.sha, edits, sample: dest.sample };
}

type Ready = Awaited<ReturnType<typeof inspect>>;

export async function stage({ git, target, tree, edits }: Ready, title: string) {
  const entries = await Promise.all(edits.map(async ({ text, ...file }) => {
    const blob = await git.post<{ sha: string }>('/git/blobs', { content: Buffer.from(text).toString('base64'), encoding: 'base64' });
    if (blob.sha !== file.sha) throw invalid();
    return file;
  }));
  const next = await git.post<{ sha: string }>('/git/trees', { base_tree: tree, tree: entries });
  if (!sha(next.sha) || next.sha === tree) throw invalid();
  const commit = await git.post<Commit>('/git/commits', { tree: next.sha, message: title, parents: [target.parent] });
  if (!sha(commit.sha) || commit.tree.sha !== next.sha || commit.parents.length !== 1 || commit.parents[0]?.sha !== target.parent) throw invalid();
  return commit.sha;
}

const branchName = /^bib\/[a-f0-9]{12}-[a-f0-9]{4}$/;
const full = () => new Plain('The sample has 20 requests open or in progress. Your patch file is ready.');

async function list(git: GitHub, query: string) {
  const rows: Pull[] = [];
  for (let page = 1; page <= 10; page++) {
    const result = await git.get<Pull[]>('/pulls?' + query + '&per_page=50&page=' + page);
    if (!Array.isArray(result)) throw invalid();
    for (const row of result) {
      if (row.state !== 'open' && row.state !== 'closed') throw invalid();
      if (sameRepo(git, row.head.repo) && sameRepo(git, row.base.repo) && row.user.login === git.bot) rows.push(row);
    }
    if (result.length < 50) return rows;
  }
  throw invalid();
}

export async function available(git: GitHub, sample: boolean, marker: string) {
  const active = await list(git, 'state=open');
  if (active.some(row => row.body?.includes(marker))) {
    throw new Plain('This site already has an open pull request for this patch. Your patch file is ready.');
  }
  if (sample && active.length >= 20) throw full();
}

/** Each new branch reserves a place before its POST. Include simultaneous opens from other Forge installs. */
async function capacity(git: GitHub, branch: string) {
  const refs = await git.get<Ref[]>('/git/matching-refs/heads/bib/');
  const pending = new Set(refs.map(r => r.ref.slice('refs/heads/'.length)).filter(name => branchName.test(name)));
  if (!pending.has(branch)) throw moved();
  const active = await list(git, 'state=open');
  if (active.length >= 20) throw full();
  for (const row of active) pending.delete(row.head.ref);
  if (pending.size + active.length <= 20) return;
  // Closed requests can leave a branch behind. They do not use a place.
  for (const row of await list(git, 'state=closed')) pending.delete(row.head.ref);
  // An invocation ends in 25 seconds. A branch without a request after a minute
  // can no longer have a writer. Never delete a branch to release its place.
  const cutoff = Date.now() - 60_000;
  for (const ref of refs) {
    if (pending.size + active.length <= 20) return;
    const name = ref.ref.slice('refs/heads/'.length);
    if (!pending.has(name) || name === branch) continue;
    if (!sha(ref.object.sha)) throw invalid();
    const commit = await git.get<Commit & { committer: { date: string } }>('/git/commits/' + ref.object.sha);
    if (commit.sha !== ref.object.sha) throw invalid();
    if (Date.parse(commit.committer.date) < cutoff) pending.delete(name);
  }
  if (pending.size + active.length > 20) throw full();
}

export function verifyPull(git: GitHub, row: Pull, target: Target, commit: string, number?: number) {
  if (git.repoId !== target.repoId || !sameRepo(git, row.head.repo) || !sameRepo(git, row.base.repo) ||
      row.head.ref !== target.branch || row.base.ref !== target.base || (number === undefined && row.head.sha !== commit) ||
      row.user.login !== git.bot || !Number.isSafeInteger(row.number) || row.number < 1 ||
      (number !== undefined && row.number !== number) || !['open', 'closed'].includes(row.state) ||
      row.html_url.toLowerCase() !== ('https://github.com/' + git.project + '/pull/' + row.number).toLowerCase()) throw invalid();
  return row;
}

export async function findPull(git: GitHub, target: Target, commit: string) {
  const filter = encodeURIComponent(git.project.split('/')[0] + ':' + target.branch);
  const rows = await list(git, 'state=all&head=' + filter);
  const found = rows.filter(r => r.head.ref === target.branch);
  if (found.length > 1) throw invalid();
  return found[0] ? verifyPull(git, found[0], target, commit) : undefined;
}

function uncertain(error: unknown) {
  return error instanceof GitFailure && (error.status === 0 || error.status >= 500 || error.status === 422);
}

export async function createBranch({ git, target }: Ready, commit: string, checkTime: () => void) {
  const { branch, base, parent } = target;
  if (await head(git, base) !== parent) throw moved();
  checkTime();
  try {
    await git.post('/git/refs', { ref: 'refs/heads/' + branch, sha: commit });
  } catch (error) {
    if (!uncertain(error) || (error instanceof GitFailure && error.status === 422)) throw error;
  }
}

export async function publish({ git, target, sample }: Ready, commit: string, { title, body }: Checked, claim: () => Promise<void>) {
  const { branch, base, parent } = target;
  // Even a successful reply is not authority to use an edited branch.
  if (await head(git, branch) !== commit) throw moved();
  const earlier = await findPull(git, target, commit);
  if (earlier) return earlier;
  if (sample) await capacity(git, branch);
  const [tip, current] = await Promise.all([head(git, branch), head(git, base)]);
  if (tip !== commit || current !== parent) throw moved();
  await claim();
  try {
    const result = await git.post<Pull>('/pulls', { title, body, head: branch, base });
    if (result.base.sha !== parent) throw moved();
    return verifyPull(git, result, target, commit);
  } catch (error) {
    if (!uncertain(error)) throw error;
    const found = await findPull(git, target, commit);
    if (!found) throw error;
    return found;
  }
}
