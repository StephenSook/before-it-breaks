import { compare, feedIndex, feedUrl, hash, object, specIndex, specifications } from './sources.ts';
import { fitChanges, fitIndex } from './size.ts';
import type { Change, Index, Source } from './sources.ts';

interface Reading {
  index: Index;
  lastRead: string;
  failedAt?: string;
  etag?: string;
  bodyHash?: string;
}
export interface WatchState {
  sources: Partial<Record<Source, Reading>>;
  changes: Change[];
  dropped?: number;
  /** When the daily read last found a change. It stays when a change that was seen leaves after 30 days. */
  lastChange?: string;
  lastScheduled?: string;
  lastManual?: string;
  lastAttempt?: string;
}
interface PublicResponse {
  status: number;
  headers: { get(name: string): string | null | undefined };
  arrayBuffer(): Promise<ArrayBuffer>;
}
export type RequestPublic = (url: string, init: {
  headers: Record<string, string>; signal: AbortSignal; redirect: 'error';
}) => Promise<PublicResponse>;

const day = 86400000;
const names = (state: WatchState) => Object.keys(state.sources) as Source[];

export function page(state: WatchState, now = new Date().toISOString()) {
  const age = (then: string) => Date.parse(now) - Date.parse(then);
  return {
    lastScheduled: state.lastScheduled ?? null,
    lastManual: state.lastManual ?? null,
    missed: !!state.lastScheduled && age(state.lastScheduled) > day,
    changes: state.changes,
    dropped: state.dropped ?? 0,
    // Since when nothing is new. A state from before this was kept holds only its changes.
    since: state.lastChange ?? state.changes.map(change => change.observedAt).sort().at(-1) ?? null,
    sources: names(state).map(name => {
      const { lastRead, failedAt } = state.sources[name]!;
      const stale = age(lastRead) >= 2 * day;
      return { name, lastRead, failedAt: failedAt ?? null, stale,
        say: (stale ? 'This source is old. ' : '') + 'Last read ' + lastRead.slice(0, 10) + '.' };
    }),
  };
}

export function markSeen(state: WatchState, id: string) {
  const found = state.changes.find(change => change.id === id);
  if (!found) return false;
  found.status = 'seen';
  return true;
}

// Forge exposes arrayBuffer. Check both the advertised size and the decoded byte count.
async function readBody(response: PublicResponse, limit: number) {
  if (response.status !== 200 || Number(response.headers.get('content-length')) > limit) {
    throw Error('Could not read source.');
  }
  const bytes = await response.arrayBuffer();
  if (bytes.byteLength > limit) throw Error('Source too large.');
  return new TextDecoder('utf-8', { fatal: true }).decode(bytes);
}

// A source advances only after its entire read succeeds. Nothing from a partial feed is published.
export async function daily(old: WatchState, request: RequestPublic, at = new Date().toISOString(),
  mode: 'scheduled' | 'manual' = 'scheduled', clock = Date.now) {
  const start = clock();
  let requests = 0;
  if (old.lastAttempt && Date.parse(at) < Date.parse(old.lastAttempt)) return { state: old, requests };
  const state: WatchState = { ...old, lastAttempt: at, sources: { ...old.sources },
    changes: old.changes.filter(c => c.status !== 'seen' || Date.parse(at) - Date.parse(c.observedAt) < 30 * day) };
  const expired = old.changes.length - state.changes.length;
  if (expired) state.dropped = (old.dropped ?? 0) + expired;
  const fetchPublic = async (url: string, etag?: string) => {
    // Leave time for processing and storage before Forge stops the function at 300 seconds.
    if (requests >= 90 || clock() - start >= 250000) throw Error('Daily read limit reached.');
    requests++;
    const headers: Record<string, string> = { Accept: 'application/json' };
    if (etag) headers['If-None-Match'] = etag;
    return request(url, { headers, signal: AbortSignal.timeout(20000), redirect: 'error' });
  };
  async function feed(): Promise<Reading> {
    let total: number | undefined;
    const index: Index = { count: 0, items: {} };
    do {
      const response = await fetchPublic(feedUrl + index.count);
      const data = object(JSON.parse(await readBody(response, 1024 * 1024)));
      if (typeof data.totalCount !== 'number' || !Number.isSafeInteger(data.totalCount) ||
        (total !== undefined && data.totalCount !== total) || data.offset !== index.count ||
        !Array.isArray(data.changes) || !data.changes.length || data.changes.length > 50) {
        throw Error('Incomplete feed.');
      }
      total = data.totalCount;
      const part = feedIndex(data.changes);
      for (const [key, value] of Object.entries(part.items)) {
        if (index.items[key]) throw Error('Repeated page.');
        index.items[key] = value;
      }
      index.count += part.count;
    } while (index.count < total);
    if (index.count !== total) throw Error('Invalid feed count.');
    return { index, lastRead: at };
  }
  async function spec(name: keyof typeof specifications, previous: Reading): Promise<Reading> {
    const response = await fetchPublic(specifications[name], previous.etag);
    if (response.status === 304 && previous.etag && previous.bodyHash) {
      return { index: previous.index, lastRead: at, etag: previous.etag, bodyHash: previous.bodyHash };
    }
    const text = await readBody(response, 6 * 1024 * 1024);
    const bodyHash = hash(text);
    const index = bodyHash === previous.bodyHash ? previous.index : specIndex(JSON.parse(text));
    const etag = response.headers.get('etag');
    return { index, lastRead: at, bodyHash, ...(etag ? { etag } : {}) };
  }

  let complete = true;
  // A long paged feed cannot take the request allowance from the single reads.
  for (const name of names(old).sort((a, b) => Number(a === 'feed') - Number(b === 'feed'))) {
    const previous = old.sources[name]!;
    try {
      const next = name === 'feed' ? await feed() : await spec(name, previous);
      if (next.index.count * 10 <= previous.index.count * 9) throw Error('Source shrank.');
      const sources = fitIndex({ ...state.sources, [name]: next });
      if (!sources) throw Error('Source too large to save.');
      const found = compare(name, previous.index, next.index, at);
      if (found.length) state.lastChange = at;
      state.changes.push(...found);
      state.sources = sources;
    } catch {
      complete = false;
      state.sources[name] = { ...previous, failedAt: at };
    }
  }
  if (complete && names(old).length) state[mode === 'scheduled' ? 'lastScheduled' : 'lastManual'] = at;
  return { state: fitChanges(state), requests };
}
