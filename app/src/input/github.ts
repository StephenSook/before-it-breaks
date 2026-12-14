import { unpack } from './archive.ts';
import { InputError } from './errors.ts';
import { FileList, type LoadedFiles } from './folder.ts';
import { bytes, request } from './http.ts';
import { repository, resolveRevision } from './refs.ts';

export interface LoadedRepo extends LoadedFiles {
  commit: string;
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
  await unpack(bytes(reply, signal), (path, data, size, link) => {
    if (path.startsWith(prefix)) list.add(path, data, size, link);
  }, signal);
  const label = repo.host + '/' + repo.project + '@' + version + (prefix ? '/' + prefix : '');
  return { ...list.finish(), commit, label };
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
  }
}
