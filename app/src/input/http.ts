import { fetch } from '@forge/api';
import { InputError } from './errors.ts';

export type Host = 'github.com' | 'bitbucket.org';
const hosts = new Set(['github.com', 'api.github.com', 'codeload.github.com', 'bitbucket.org']);
const redirects = new Set([301, 302, 303, 307, 308]);

/** Stop a sweep on either response, even if the rate headers were stripped. Keep the single-read messages. */
export class GitHubRefusal extends InputError {}

function destination(from: string, location: string, commit?: string): string {
  // URL normalizes away explicit :443 and empty user info. Check the original authority first.
  const authority = /^(?:https:)?\/\/([^/?#]*)/i.exec(location);
  if (/[\\\s\p{Cc}]/u.test(location) || (authority && !hosts.has(authority[1]!.toLowerCase()))) {
    throw new InputError('blocked');
  }
  const url = new URL(location, from);
  if (url.protocol !== 'https:' || !hosts.has(url.host) || url.username || url.password ||
    (commit && !url.pathname.endsWith('/' + commit) && !url.pathname.endsWith('/' + commit + '.tar.gz'))) {
    throw new InputError('blocked');
  }
  return url.href;
}

/** No account or site data leaves the app. Forge can return its own 403 for an unlisted host. */
export async function request(address: string, signal: AbortSignal, commit?: string, accept = 'application/vnd.github.sha'): Promise<ReadableStream<Uint8Array>> {
  let url = address;
  for (let hop = 0; hop <= 3; hop++) {
    signal.throwIfAborted();
    const host = new URL(url).hostname;
    if (!hosts.has(host)) throw new InputError('blocked');
    const response = await fetch(url, {
      redirect: 'manual', signal,
      headers: { 'User-Agent': 'before-it-breaks', Accept: host === 'api.github.com' ? accept : '*/*' },
    }).catch((error: unknown) => {
      if (error instanceof Error && /egress|not allowed|external fetch permissions/i.test(error.message)) {
        throw new InputError('blocked');
      }
      throw new InputError('broken');
    });
    const { status, headers } = response;
    // The Forge client returns a web stream but its Response type omits body.
    const body = 'body' in response && response.body instanceof ReadableStream ? response.body : undefined;
    if (status === 200 && body) {
      if (Number(headers.get('content-length')) > 10_000_000) {
        void body.cancel().catch(() => {});
        throw new InputError('too-big');
      }
      return body;
    }
    void body?.cancel().catch(() => {});
    const location = headers.get('location');
    if (redirects.has(status) && location) {
      url = destination(url, location, commit);
      continue;
    }
    if (status === 401 || status === 404) throw new InputError('not-found');
    const busy = host === 'bitbucket.org' ? 'bitbucket-busy' : 'github-busy';
    if (status === 403 || status === 429) {
      const blocked = status === 403 && headers.get('x-ratelimit-remaining') !== '0' && !headers.has('retry-after');
      const Refusal = host === 'bitbucket.org' ? InputError : GitHubRefusal;
      throw new Refusal(blocked ? 'blocked' : busy);
    }
    if (status >= 500 && host === 'github.com' && !commit) throw new InputError('broken');
    if (status >= 500) throw new InputError(busy);
    throw new InputError('broken');
  }
  throw new InputError('broken');
}

export async function* bytes(body: ReadableStream<Uint8Array>, signal: AbortSignal) {
  const reader = body.getReader();
  const cancel = () => { void reader.cancel().catch(() => {}); };
  signal.addEventListener('abort', cancel, { once: true });
  try {
    for (;;) {
      signal.throwIfAborted();
      const part = await reader.read();
      if (part.done) return;
      yield part.value;
    }
  } catch (error) {
    signal.throwIfAborted();
    if (error instanceof InputError) throw error;
    throw new InputError('broken');
  } finally {
    signal.removeEventListener('abort', cancel);
    cancel();
    reader.releaseLock();
  }
}

/** Only collect the small revision response. The archive streams into gunzip. */
export async function metadata(address: string, signal: AbortSignal, accept?: string) {
  const reply = await request(address, signal, undefined, accept);
  const chunks: Uint8Array[] = [];
  let size = 0;
  for await (const chunk of bytes(reply, signal)) {
    size += chunk.length;
    if (size > 10_000_000) throw new InputError('too-big');
    chunks.push(chunk);
  }
  return Buffer.concat(chunks);
}
