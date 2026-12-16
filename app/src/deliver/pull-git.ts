import { createHash } from 'node:crypto';
import { isCode } from '../../../ui/src/sendable.ts';
import { Plain } from '../plain.ts';
import { connect, GitFailure, type GitHub } from './github-app.ts';
import { moved, type Checked, type destination } from './pull-check.ts';

type Ref = { ref: string; object: { type: string; sha: string } };
type Entry = { type: string; path: string; sha: string; mode: string };
type Commit = { sha: string; tree: { sha: string }; parents: { sha: string }[] };
type Repo = { id: number; full_name: string };
type Side = { ref: string; sha: string; repo: Repo | null };
export type Pull = {
  number: number; state: string; merged?: boolean; merge_commit_sha?: string | null; body: string | null;
  head: Side; base: Side; user: { login: string }; html_url: string; created_at: string;
};
export type Target = { project: string; repoId: number; base: string; parent: string; branch: string };
const sha = (id: string) => typeof id === 'string' && /^[a-f0-9]{40}$/.test(id);
const blobId = (text: string) => createHash('sha1').update('blob ' + Buffer.byteLength(text) + '\0').update(text).digest('hex');
const regular = (file?: Entry) => file?.type === 'blob' && ['100644', '100755'].includes(file.mode);
const sameRepo = (git: GitHub, repo: Repo | null) =>
  repo?.id === git.repoId && repo.full_name.toLowerCase() === git.project.toLowerCase();
const invalid = () => new Plain('Could not check the GitHub reply. Check the branch before trying again.');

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
    // Words, a license and settings may differ. A source file that we never checked may not be there.
    const checked = new Set(change.files.map(file => file.path));
    if (tree.tree.some(file => file.type !== 'tree' && file.path !== 'package.json' && isCode(file.path) && !checked.has(file.path))) throw moved();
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
const sampleLimit = 20;
const sampleAgeHours = 24;
const pageSize = 50;
const retireAt = Date.parse('2027-02-16T00:00:00Z');
const closingNote = 'Closed after one day, so the example has room for the next person. The repair and the receipt above still check.';
const full = () => new Plain('The sample has 20 requests open or in progress. Your patch file is ready.');

async function capacityRead<T>(git: GitHub, path: string) {
  try { return await git.get<T>(path, { retry: false }); }
  catch { throw full(); }
}

async function list(git: GitHub, query: string, { forCapacity = false, pages = 10 } = {}) {
  const rows: Pull[] = [];
  for (let page = 1; page <= pages; page++) {
    const path = '/pulls?' + query + '&per_page=' + pageSize + '&page=' + page;
    const result = forCapacity ? await capacityRead<Pull[]>(git, path) : await git.get<Pull[]>(path);
    if (!Array.isArray(result)) throw invalid();
    for (const row of result) {
      if (row.state !== 'open' && row.state !== 'closed') throw invalid();
      if (sameRepo(git, row.head.repo) && sameRepo(git, row.base.repo) && row.user.login === git.bot) rows.push(row);
    }
    if (result.length < pageSize) return rows;
  }
  // Closed rows only release reservations. Unmatched branches still need the age check below.
  if (query === 'state=closed') return rows;
  throw invalid();
}

function oldEnough(row: Pull, cutoff: number) {
  const value = row.created_at;
  if (typeof value !== 'string' || !/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d+)?Z$/.test(value)) return false;
  const time = Date.parse(value);
  // Date.parse can roll an impossible day into the next month.
  return time < cutoff && new Date(time).toISOString().slice(0, 19) === value.slice(0, 19);
}

/** Preview may offer a place that can be freed, but only publication may close a request. */
export async function available(git: GitHub, sample: boolean, marker: string) {
  const active = (await list(git, 'state=open', { forCapacity: sample })).filter(row => row.state === 'open');
  if (active.some(row => row.body?.includes(marker))) {
    throw new Plain('This site already has an open pull request for this patch. Your patch file is ready.');
  }
  if (!sample || active.length < sampleLimit) return { active, oldest: undefined };
  const now = Date.now();
  if (now >= retireAt) throw full();
  const cutoff = now - sampleAgeHours * 3_600_000;
  const oldest = active.filter(row => oldEnough(row, cutoff))
    .sort((a, b) => Date.parse(a.created_at) - Date.parse(b.created_at) || a.number - b.number)[0];
  if (!oldest || !Number.isSafeInteger(oldest.number) || oldest.number < 1) throw full();
  return { active, oldest };
}

async function makeRoom(git: GitHub, marker: string) {
  let room = await available(git, true, marker);
  // Bound the whole invocation by the initial shortfall. Another writer may also free a place.
  const limit = Math.min(5, room.active.length - sampleLimit + 1);
  for (let i = 0; i < limit && room.oldest; i++) {
    const { number } = room.oldest;
    try {
      await git.post('/issues/' + number + '/comments', { body: closingNote });
      const closed = await git.patch<Pull>('/pulls/' + number, { state: 'closed' });
      if (closed.number !== number || closed.state !== 'closed') throw full();
      room = await available(git, true, marker);
      if (room.active.some(row => row.number === number)) throw full();
    } catch {
      throw full();
    }
  }
  if (room.active.length >= sampleLimit) throw full();
  return room.active;
}

/** Each new branch reserves a place before its POST. Include simultaneous opens from other Forge installs. */
async function capacity(git: GitHub, branch: string, marker: string) {
  const refs = await capacityRead<Ref[]>(git, '/git/matching-refs/heads/bib/');
  const pending = new Set(refs.map(r => r.ref.slice('refs/heads/'.length)).filter(name => branchName.test(name)));
  if (!pending.has(branch)) throw moved();
  const active = await makeRoom(git, marker);
  for (const row of active) pending.delete(row.head.ref);
  if (pending.size + active.length <= sampleLimit) return;
  // Cover retained branches in pages so a long history does not force one commit read per branch.
  const pages = Math.max(10, Math.ceil(pending.size / pageSize));
  for (const row of await list(git, 'state=closed', { forCapacity: true, pages })) pending.delete(row.head.ref);
  // An invocation ends in 25 seconds. A branch without a request after a minute
  // can no longer have a writer. Never delete a branch to release its place.
  const cutoff = Date.now() - 60_000;
  for (const ref of refs) {
    if (pending.size + active.length <= sampleLimit) return;
    const name = ref.ref.slice('refs/heads/'.length);
    if (!pending.has(name) || name === branch) continue;
    if (!sha(ref.object.sha)) throw invalid();
    const commit = await capacityRead<Commit & { committer: { date: string } }>(git, '/git/commits/' + ref.object.sha);
    if (commit.sha !== ref.object.sha) throw invalid();
    if (Date.parse(commit.committer.date) < cutoff) pending.delete(name);
  }
  if (pending.size + active.length > sampleLimit) throw full();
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

export async function publish({ git, target, sample }: Ready, commit: string, { title, body, marker }: Checked, claim: () => Promise<void>) {
  const { branch, base, parent } = target;
  // Even a successful reply is not authority to use an edited branch.
  if (await head(git, branch) !== commit) throw moved();
  const earlier = await findPull(git, target, commit);
  if (earlier) return earlier;
  if (sample) await capacity(git, branch, marker);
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
