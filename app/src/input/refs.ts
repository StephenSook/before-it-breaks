import { InputError } from './errors.ts';
import { metadata, type Host } from './http.ts';
import { validPath } from './paths.ts';

interface Repo {
  host: Host;
  project: string;
  ref: string;
  link?: 'tree' | 'blob' | 'src';
  pin?: string;
}

interface Revision {
  commit: string;
  ref: string;
  prefix: string;
}

const hash = /^[0-9a-f]{40}$/i;

function validRef(ref: string): boolean {
  return ref.length <= 1024 && !ref.includes('..') &&
    (!ref.startsWith('refs/') || /^refs\/(heads|tags)\//.test(ref)) &&
    ref.split('/').every(part => /^[\p{L}\p{N}_+@.-]+$/u.test(part) && !part.startsWith('.') && !part.endsWith('.') && !part.endsWith('.lock'));
}

// Decode once per segment. A slash in an encoded name must never move the ref boundary.
function decodePath(path: string): string {
  let parts: string[];
  try {
    parts = path.split('/').map(decodeURIComponent);
  } catch {
    throw new InputError('bad-address');
  }
  if (parts.length < 2 || !validRef(parts[0]!) || !parts.every(part => !part.includes('/') && validPath(part))) {
    throw new InputError('bad-address');
  }
  return parts.join('/');
}

export function repository(url: string, ref = 'HEAD'): Repo {
  const match = typeof url === 'string' && /^https:\/\/([a-z0-9.-]+)\/([\w.-]+)\/([\w.-]+)(?:\/(\w+)\/([^\s?#]+?))?\/?$/i.exec(url);
  if (!match || typeof ref !== 'string' || !validRef(ref)) throw new InputError('bad-address');
  const host = match[1]!.toLowerCase();
  if (host !== 'github.com' && host !== 'bitbucket.org') throw new InputError('blocked');
  const owner = match[2]!;
  const name = match[3]!.replace(/\.git$/i, '');
  if (![owner, name].every(part => /[\w-]/.test(part))) throw new InputError('bad-address');
  const project = owner + '/' + name;
  const link = match[4];
  if (!link) return { host, project, ref };
  if ((link !== 'tree' && link !== 'blob' && link !== 'src') || (host === 'bitbucket.org') !== (link === 'src') ||
    (link === 'blob' && url.endsWith('/')) || (ref !== 'HEAD' && !hash.test(ref))) {
    throw new InputError('bad-address');
  }
  const repo: Repo = { host, project, ref: decodePath(match[5]!), link };
  if (hash.test(ref)) repo.pin = ref.toLowerCase();
  return repo;
}

// Git frames each line with its length in bytes, including four hex digits.
// The service line on Bitbucket has no trailing newline. Tags can have a second, peeled line.
function* advertised(data: Buffer) {
  let at = 0;
  let flushed = false;
  while (at < data.length) {
    const prefix = data.toString('latin1', at, at + 4);
    if (!/^[\da-f]{4}$/i.test(prefix)) throw new InputError('broken');
    const size = Number.parseInt(prefix, 16);
    flushed = size === 0;
    if (flushed) {
      at += 4;
      continue;
    }
    if (size < 5 || at + size > data.length) throw new InputError('broken');
    const line = data.toString('utf8', at + 4, at + size).split('\0', 1)[0]!.trimEnd();
    at += size;
    if (line === '# service=git-upload-pack') continue;
    if (!hash.test(line.slice(0, 40)) || line[40] !== ' ') throw new InputError('broken');
    yield { name: line.slice(41), sha: line.slice(0, 40).toLowerCase() };
  }
  if (!flushed) throw new InputError('broken');
}

function revision(repo: Repo, ref: string, commit: string): Revision {
  const path = repo.ref.slice(ref.length + 1);
  if (repo.link && !path) throw new InputError('bad-address');
  const prefix = repo.link === 'blob' ? path.slice(0, path.lastIndexOf('/') + 1) : path ? path + '/' : '';
  return { commit: repo.pin ?? commit, ref: repo.pin ?? ref, prefix };
}

// The page may put both branch and folder in ref. Keep only whole matches as the refs arrive.
function split(repo: Repo, data: Buffer): Revision {
  const text = repo.ref;
  const qualified = text.startsWith('refs/');
  let match: string | undefined;
  let tip: string | undefined;
  let tagged: string | undefined;
  let peeled: string | undefined;
  let missingPath = false;
  let hasRefs = false;
  for (const { name, sha } of advertised(data)) {
    // An empty repository can advertise capabilities with an all-zero object id.
    if (/^0{40}$/.test(sha)) continue;
    hasRefs = true;
    const tag = name.startsWith('refs/tags/');
    if (!tag && !name.startsWith('refs/heads/') && name !== 'HEAD') continue;
    const peel = tag && name.endsWith('^{}');
    const full = peel ? name.slice(0, -3) : name;
    const ref = qualified || name === 'HEAD' ? full : full.slice(tag ? 'refs/tags/'.length : 'refs/heads/'.length);
    if (ref === 'HEAD' && name !== 'HEAD') continue;
    if (ref === text && repo.link === 'blob') {
      missingPath = true;
      continue;
    }
    if (ref !== text && ((qualified && !repo.link) || !text.startsWith(ref + '/'))) continue;
    if (match && ref !== match) throw new InputError('ambiguous');
    if (!validRef(ref)) throw new InputError('bad-address');
    match = ref;
    if (peel) peeled = sha;
    else if (tag) tagged = sha;
    else tip = sha;
  }
  if (!hasRefs && text === 'HEAD' && !repo.link) throw new InputError('empty-repo');
  const tagCommit = peeled ?? tagged;
  const commit = tip ?? tagCommit;
  if (!match || !commit) throw new InputError(missingPath ? 'bad-address' : 'not-found');
  if (tip && tagCommit && (tip !== tagCommit || match !== text)) throw new InputError('ambiguous');
  return revision(repo, match, commit);
}

export async function resolveRevision(repo: Repo, signal: AbortSignal): Promise<Revision> {
  const { host, project, ref } = repo;
  const first = ref.split('/', 1)[0]!;
  if (hash.test(first)) {
    if (repo.pin && repo.pin !== first.toLowerCase()) throw new InputError('bad-address');
    return revision(repo, first, first.toLowerCase());
  }
  try {
    const refs = await metadata('https://' + host + '/' + project + '.git/info/refs?service=git-upload-pack', signal);
    return split(repo, refs);
  } catch (error) {
    if (repo.link || host !== 'github.com' || signal.aborted || !(error instanceof InputError) || error.code !== 'broken') throw error;
    // A GitHub commit response can be just the SHA. No extra requests for tags or archive links.
    const data = await metadata('https://api.github.com/repos/' + project + '/commits/' + encodeURIComponent(ref), signal);
    const commit = data.toString('utf8').trim();
    if (!hash.test(commit)) throw new InputError('broken');
    return revision(repo, ref, commit.toLowerCase());
  }
}
