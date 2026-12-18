import { connect, GitFailure } from '../deliver/github-app.ts';
import { PACKED, unpack } from './archive.ts';
import { InputError } from './errors.ts';
import { FileList, type LoadedFiles } from './folder.ts';
import { bytes, GitHubBusy, metadata, request } from './http.ts';
import { repository, resolveRevision } from './refs.ts';

export interface LoadedRepo extends LoadedFiles {
  commit: string;
  ref?: string;
  label: string;
}

async function download(url: string, ref: string | undefined, signal: AbortSignal): Promise<LoadedRepo> {
  const repo = repository(url, ref);
  const { commit, ref: version, prefix } = await resolveRevision(repo, signal);
  const address = repo.host === 'github.com'
    ? 'https://codeload.github.com/' + repo.project + '/tar.gz/' + commit
    : 'https://bitbucket.org/' + repo.project + '/get/' + commit + '.tar.gz';

  const reply = await request(address, signal, commit);
  const list = new FileList(prefix);
  // Keep the compressed bytes only. Both passes use the same archive limits and deadline.
  const packed = Buffer.alloc(PACKED);
  let used = 0;
  async function* record() {
    for await (const chunk of bytes(reply, signal)) {
      if (used + chunk.byteLength > packed.length) throw new InputError('too-big');
      packed.set(chunk, used);
      const start = used;
      used += chunk.byteLength;
      yield packed.subarray(start, used);
    }
  }
  await unpack(record(), list.add.bind(list), signal, path => path.startsWith(prefix));
  if (repo.link === 'blob' && !list.has(prefix + repo.ref.slice(repo.ref.lastIndexOf('/') + 1))) {
    throw new InputError('not-found');
  }
  const label = repo.host + '/' + repo.project + '@' + version + (prefix ? '/' + prefix : '');
  const route = repo.host === 'github.com' ? '/tree/' : '/src/';
  const selected = list.narrow('https://' + repo.host + '/' + repo.project + route + commit + '/');
  if (selected) await unpack([packed.subarray(0, used)], selected.visit, signal, selected.include);
  return { ...list.finish(), commit, ref: version, label };
}

async function withinDeadline<T>(read: (signal: AbortSignal) => Promise<T>): Promise<T> {
  const controller = new AbortController();
  const timeout = new InputError('timeout');
  const timer = setTimeout(() => controller.abort(timeout), 12_000);
  const deadline = new Promise<never>((_, reject) => {
    controller.signal.addEventListener('abort', () => reject(timeout), { once: true });
  });
  try {
    return await Promise.race([read(controller.signal), deadline]);
  } catch (error) {
    if (error instanceof InputError) throw error;
    throw new InputError('broken');
  } finally {
    clearTimeout(timer);
    controller.abort();
  }
}

export function loadRepo(url: string, ref?: string): Promise<LoadedRepo> {
  return withinDeadline(signal => download(url, ref, signal));
}

/** Only a full GitHub name, never a URL, a version or a path inside the repository. */
export function githubProject(value: unknown): value is string {
  return typeof value === 'string' && /^[a-z0-9][a-z0-9_-]{0,38}\/[\w.-]{1,100}$/i.test(value)
    && /[\w-]/.test(value.split('/')[1]!) && !/\.git$/i.test(value);
}

/** GitHub lists public repositories for both people and organizations on this route. */
export async function publicRepositories(owner: string, page: number) {
  const address = 'https://api.github.com/users/' + owner + '/repos?type=owner&sort=pushed&direction=desc&per_page=100&page=' + page;
  return withinDeadline(async signal => {
    const data = await metadata(address, signal, 'application/vnd.github+json');
    const rows: unknown = JSON.parse(data.toString('utf8'));
    if (!Array.isArray(rows) || rows.length > 100) throw new InputError('broken');
    const projects: string[] = [];
    let skipped = 0;
    for (const row of rows) {
      if (row?.private !== false || !githubProject(row.full_name) || !row.full_name.toLowerCase().startsWith(owner.toLowerCase() + '/')) continue;
      if (row.archived || row.fork) skipped++;
      else if (row.archived === false && row.fork === false) projects.push(row.full_name);
    }
    return { projects, skipped, more: rows.length === 100 };
  });
}

interface Side {
  sha: string;
  repo: { full_name: string; private: boolean } | null;
}

type Pull = { number: number; base: Side; head: Side };

async function pullDetails(project: string, number: string, signal: AbortSignal): Promise<Pull> {
  const path = '/pulls/' + number;
  // Public repositories need no installation. Keep any grant inside the client, away from archive requests.
  const client = await connect(project, signal).catch((error: unknown) => {
    if (error instanceof GitFailure && error.retry?.limited) throw new GitHubBusy(error.retry);
    return null;
  });
  signal.throwIfAborted();
  if (client) {
    try {
      return await client.get<Pull>(path);
    } catch (error) {
      if (error instanceof GitFailure && error.retry) throw new GitHubBusy(error.retry);
      if (!(error instanceof GitFailure && error.status === 401)) throw error;
    }
  }
  const data = await metadata('https://api.github.com/repos/' + project + path, signal, 'application/vnd.github+json');
  return JSON.parse(data.toString('utf8')) as Pull;
}

const github = 'https://github.com/';
const missing = () => new InputError('not-found', 'We could not read this pull request. Check the link and make sure both repositories are public.');

function pinned(side: Side) {
  const project = side?.repo?.full_name;
  if (side?.repo?.private !== false || typeof project !== 'string' || !/^[\w.-]+\/[\w.-]+$/.test(project) ||
      typeof side.sha !== 'string' || !/^[a-f0-9]{40}$/.test(side.sha)) throw missing();
  const url = github + project;
  if (repository(url).project !== project) throw missing();
  return { url, sha: side.sha };
}

/** Read the pair once. Both downloads share the same deadline, including a fork's own archive. */
export async function loadPullRequest(address: string, load = download) {
  const url = address.trim().replace(/\/$/, '');
  const match = /^https:\/\/github\.com\/([\w.-]+\/[\w.-]+)\/pull\/([1-9]\d*)$/.exec(url);
  if (!match || url.length > github.length + 179 || !match[1]!.split('/').every(part => /[\w-]/.test(part))) {
    throw new InputError('bad-address', 'Paste a public GitHub pull request link ending in /pull/ and its number.');
  }
  const [, project, number] = match;
  try {
    return await withinDeadline(async signal => {
      const pull = await pullDetails(project!, number!, signal);
      const before = pinned(pull.base);
      const after = pinned(pull.head);
      if (String(pull.number) !== number || before.url.toLowerCase() !== (github + project).toLowerCase()) throw missing();
      const [base, head] = await Promise.all([
        load(before.url, before.sha, signal),
        load(after.url, after.sha, signal).catch((error: unknown) => {
          // Deleting the last source file is a result for every base call.
          if (!(error instanceof InputError) || error.code !== 'no-code') throw error;
          return { files: [], skipped: [], found: 0, commit: after.sha };
        }),
      ]);
      if (base.commit !== before.sha || head.commit !== after.sha) throw missing();
      return { url, base, head };
    });
  } catch (error) {
    if (error instanceof GitHubBusy) {
      const { limited, retryAt } = error.retry;
      const why = limited ? 'GitHub is limiting requests' : 'GitHub is busy';
      // Round up to the next whole minute, so a retry at the time shown is never still limited.
      const minute = retryAt && new Date(Math.ceil(retryAt.getTime() / 60_000) * 60_000);
      const advice = minute
        ? 'Try again after ' + minute.toISOString().slice(11, 16) + ' UTC.'
        : 'Try this pull request again in a few minutes.';
      throw new InputError('github-busy', why + ' right now. ' + advice);
    }
    if (error instanceof InputError && !['not-found', 'broken', 'bad-address', 'blocked'].includes(error.code)) throw error;
    throw missing();
  }
}
