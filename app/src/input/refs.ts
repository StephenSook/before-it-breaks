import { InputError } from './errors.ts';
import { metadata, type Host } from './http.ts';

interface Repo {
  host: Host;
  project: string;
  ref: string;
}

const hash = /^[0-9a-f]{40}$/i;

export function repository(url: string, ref = 'HEAD'): Repo {
  const match = typeof url === 'string' && /^https:\/\/([a-z0-9.-]+)\/([\w.-]+)\/([\w.-]+)\/?$/i.exec(url);
  if (!match || typeof ref !== 'string') throw new InputError('bad-address');
  const host = match[1]!.toLowerCase();
  if (host !== 'github.com' && host !== 'bitbucket.org') throw new InputError('blocked');
  const owner = match[2]!;
  const name = match[3]!.replace(/\.git$/i, '');
  if (![owner, name].every(part => /[\w-]/.test(part)) || ref.length > 1024 || ref.includes('..') ||
    (ref.startsWith('refs/') && !/^refs\/(heads|tags)\//.test(ref)) ||
    !ref.split('/').every(part => /^[\p{L}\p{N}_+@.-]+$/u.test(part) && !part.startsWith('.') && !part.endsWith('.') && !part.endsWith('.lock'))) {
    throw new InputError('bad-address');
  }
  return { host, project: owner + '/' + name, ref };
}

// Git frames each line with its length in bytes, including four hex digits.
// The service line on Bitbucket has no trailing newline. Tags can have a second, peeled line.
function advertised(data: Buffer, ref: string): string {
  const explicit = ref === 'HEAD' || ref.startsWith('refs/');
  const branch = explicit ? ref : 'refs/heads/' + ref;
  const tag = explicit ? ref : 'refs/tags/' + ref;
  let tip: string | undefined;
  let tagged: string | undefined;
  let peeled: string | undefined;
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
    const name = line.slice(41);
    const sha = line.slice(0, 40).toLowerCase();
    if (name === branch && !name.startsWith('refs/tags/')) tip = sha;
    if (name === tag && name.startsWith('refs/tags/')) tagged = sha;
    if (name === tag + '^{}') peeled = sha;
  }
  if (!flushed) throw new InputError('broken');
  const tagCommit = peeled ?? tagged;
  if (tip && tagCommit && tip !== tagCommit) throw new InputError('ambiguous');
  const commit = tip ?? tagCommit;
  if (!commit) throw new InputError('not-found');
  return commit;
}

export async function resolveCommit({ host, project, ref }: Repo, signal: AbortSignal): Promise<string> {
  if (hash.test(ref)) return ref.toLowerCase();
  try {
    const refs = await metadata('https://' + host + '/' + project + '.git/info/refs?service=git-upload-pack', signal);
    return advertised(refs, ref);
  } catch (error) {
    if (host !== 'github.com' || signal.aborted || !(error instanceof InputError) || error.code !== 'broken') throw error;
    // A GitHub commit response can be just the SHA. No extra requests for tags or archive links.
    const data = await metadata('https://api.github.com/repos/' + project + '/commits/' + encodeURIComponent(ref), signal);
    const commit = data.toString('utf8').trim();
    if (!hash.test(commit)) throw new InputError('broken');
    return commit.toLowerCase();
  }
}
