import { fetch } from '@forge/api';
import { InputError } from './errors.ts';

export type Host = 'github.com' | 'bitbucket.org';
const hosts = new Set(['github.com', 'api.github.com', 'codeload.github.com', 'bitbucket.org']);
const redirects = new Set([301, 302, 303, 307, 308]);

export interface RetryAdvice {
  limited: boolean;
  retryAt?: Date;
}

export class GitHubBusy extends InputError {
  constructor(readonly retry: RetryAdvice) { super('github-busy'); }
}

/** A reset header can appear even when GitHub has requests left. */
export function retryAdvice(status: number, headers: Pick<Headers, 'get'>): RetryAdvice | undefined {
  const wait = headers.get('retry-after');
  const limited = status === 429 || (status === 403 && (wait !== null || headers.get('x-ratelimit-remaining') === '0'));
  if (!limited && status < 500) return undefined;
  // A date must include a clock. Date.parse also accepts invalid delays like "-1" as dates.
  const seconds = wait && /^\d+$/.test(wait);
  if (wait && (seconds || wait.includes(':'))) {
    const retryAt = new Date(seconds ? Date.now() + Number(wait) * 1000 : Date.parse(wait));
    if (Number.isFinite(retryAt.getTime())) return { limited, retryAt };
  }
  const reset = limited && headers.get('x-ratelimit-reset');
  if (reset && /^\d+$/.test(reset)) {
    const retryAt = new Date(Number(reset) * 1000);
    if (Number.isFinite(retryAt.getTime())) return { limited, retryAt };
  }
  return { limited };
}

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
    if (status >= 500 && host === 'github.com' && !commit) throw new InputError('broken');
    const retry = retryAdvice(status, headers);
    if (retry) throw host === 'bitbucket.org' ? new InputError('bitbucket-busy') : new GitHubBusy(retry);
    if (status === 403) throw new InputError('blocked');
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
