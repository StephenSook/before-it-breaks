import { gzipSync, gunzipSync } from 'node:zlib';
import baseline from './baseline.json' with { type: 'json' };
import type { WatchState } from './daily.ts';

export function initialState(): WatchState {
  return { sources: structuredClone(baseline), changes: [] };
}

// Publish the index and the pending changes together. A failed write leaves the previous pair intact.
export function pack(state: WatchState) {
  const encoded = gzipSync(JSON.stringify(state)).toString('base64');
  if (encoded.length > 220 * 1024) throw Error('The watch is too large to save.');
  return encoded;
}

export function unpack(value: string): WatchState {
  const state: WatchState = JSON.parse(gunzipSync(Buffer.from(value, 'base64'), { maxOutputLength: 8 * 1024 * 1024 }).toString());
  if (!Array.isArray(state.changes) || Object.keys(baseline).some(key => !Object.hasOwn(state.sources, key))) {
    throw Error('Incomplete watch state.');
  }
  return state;
}

export async function loadWatch(): Promise<WatchState> {
  const { kvs } = await import('@forge/kvs');
  const value = await kvs.get<string>('watch:state');
  return value === undefined ? initialState() : unpack(value);
}

/** Another run is reading or saving the watch of this site right now. */
export class Busy extends Error {
  constructor() {
    super('The watch is busy.');
    this.name = 'Busy';
  }
}

// Forge scopes keys to one installation. Exclude concurrent runs and acknowledgements.
// A stopped invocation cannot outlive the lease (the function's limit is five minutes).
export async function updateWatch(change: (state: WatchState) => Promise<WatchState | null>) {
  const { kvs } = await import('@forge/kvs');
  try {
    await kvs.set('watch:running', true, { keyPolicy: 'FAIL_IF_EXISTS', ttl: { unit: 'MINUTES', value: 6 } });
  } catch (error) {
    // Another run holds the lock when it is there now. Anything else is a real failure.
    if (await kvs.get('watch:running') !== undefined) throw new Busy();
    throw error;
  }
  try {
    const state = await change(await loadWatch());
    if (!state) return false;
    await kvs.set('watch:state', pack(state));
    return true;
  } finally {
    await kvs.delete('watch:running');
  }
}
