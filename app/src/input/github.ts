import { PACKED, unpack } from './archive.ts';
import { InputError } from './errors.ts';
import { FileList, type LoadedFiles } from './folder.ts';
import { bytes, request } from './http.ts';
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

export async function loadRepo(url: string, ref?: string): Promise<LoadedRepo> {
  const controller = new AbortController();
  const timeout = new InputError('timeout');
  const timer = setTimeout(() => controller.abort(timeout), 12_000);
  const deadline = new Promise<never>((_, reject) => {
    controller.signal.addEventListener('abort', () => reject(timeout), { once: true });
  });
  try {
    return await Promise.race([download(url, ref, controller.signal), deadline]);
  } catch (error) {
    if (error instanceof InputError) throw error;
    throw new InputError('broken');
  } finally {
    clearTimeout(timer);
    controller.abort();
  }
}
