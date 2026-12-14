import { gzipSync } from 'node:zlib';
import type { WatchState } from './daily.ts';

export const OPEN_LIMIT = 8 * 1024 * 1024;
const SAVED_LIMIT = 220 * 1024;
export const WAITING = 200; // The watch page shows at most this many. The size limit below can leave fewer.

// Test the actual bytes in both directions. Leave room for timestamps when admitting a source.
export function encode(state: WatchState, reserve = 0) {
  const json = JSON.stringify(state);
  if (Buffer.byteLength(json) > OPEN_LIMIT - reserve) return null;
  const encoded = gzipSync(json).toString('base64');
  return encoded.length <= SAVED_LIMIT - reserve ? encoded : null;
}

export function fitIndex(sources: WatchState['sources']) {
  if (encode({ sources, changes: [] }, 4096)) return sources;
  // Keep the comparison hashes and displayed excerpts even if the full feed no longer fits.
  if (!sources.feed) return null;
  const feed = structuredClone(sources.feed);
  for (const item of Object.values(feed.index.items)) {
    delete item.text;
    if (!item.retiring) item.words = item.words.slice(0, 460);
  }
  const smaller = { ...sources, feed };
  return encode({ sources: smaller, changes: [] }, 4096) ? smaller : null;
}

// Daily reads append in observation order. Keep recent seen rows if there is space.
export function fitChanges(state: WatchState) {
  const all = state.changes;
  let waiting = 0;
  const keep = all.slice().reverse().filter(c => c.status === 'seen' || ++waiting <= WAITING).reverse();
  function newest(skip: number) {
    const dropped = (state.dropped ?? 0) + all.length - keep.length + skip;
    return { ...state, changes: keep.slice(skip), ...(dropped ? { dropped } : {}) };
  }
  let low = 0;
  let high = keep.length;
  if (encode(newest(0))) return newest(0);
  while (low < high) {
    const mid = Math.floor((low + high) / 2);
    if (encode(newest(mid))) high = mid;
    else low = mid + 1;
  }
  return newest(low);
}
