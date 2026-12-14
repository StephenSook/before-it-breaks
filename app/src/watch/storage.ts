import { isDeepStrictEqual } from 'node:util';
import { gunzipSync } from 'node:zlib';
import { encode, fitChanges, OPEN_LIMIT } from './size.ts';
import { forgeKv } from '../store/forge.ts';
import { lock } from '../store/pack.ts';
import baseline from './baseline.json' with { type: 'json' };
import { hash } from './sources.ts';
import type { WatchState } from './daily.ts';

export function initialState(): WatchState {
  return { sources: structuredClone(baseline), changes: [] };
}

// Publish the index and the pending changes together. A failed write leaves the previous pair intact.
export function pack(state: WatchState) {
  const encoded = encode(fitChanges(state));
  if (!encoded) throw Error('The watch is too large to save.');
  return encoded;
}

export function unpack(value: string): WatchState {
  const state: WatchState = JSON.parse(gunzipSync(Buffer.from(value, 'base64'), { maxOutputLength: OPEN_LIMIT }).toString());
  if (!Array.isArray(state.changes) || Object.keys(baseline).some(key => !Object.hasOwn(state.sources, key))) {
    throw Error('Incomplete watch state.');
  }
  return state;
}

const STATE = 'watch:state';
const TIMES = 'watch:times';
const top = ['lastScheduled', 'lastManual', 'lastAttempt'] as const;
type Source = NonNullable<WatchState['sources']['feed']>;
/** When each page was read. It changes every day, also when nothing is new. `of` names the state that it belongs to. */
type Times = { of: string; sources: Record<string, Omit<Source, 'index'>> } & Pick<WatchState, (typeof top)[number]>;

const eachSource = <T>(state: WatchState, part: (source: Source) => T) =>
  Object.fromEntries(Object.entries(state.sources).map(([name, source]) => [name, part(source)]));

const topOf = (from: Pick<WatchState, (typeof top)[number]>) =>
  Object.fromEntries(top.flatMap(name => from[name] === undefined ? [] : [[name, from[name]]]));

function timesOf(state: WatchState, of: string): Times {
  return { of, ...topOf(state), sources: eachSource(state, source => ({ ...source, index: undefined })) };
}

/** Everything but the times: the indexes and the changes. */
function newsOf(state: WatchState) {
  const rest: Partial<WatchState> = { ...state };
  for (const name of top) delete rest[name];
  return { ...rest, sources: eachSource(state, ({ index }) => index) };
}

async function load(): Promise<{ state: WatchState; value?: string }> {
  const { kvs } = await import('@forge/kvs');
  const [value, times] = await Promise.all([kvs.get<string>(STATE), kvs.get<Times>(TIMES)]);
  if (value === undefined) return { state: initialState() };
  const state = unpack(value);
  // Times of an older state are over. The state itself has newer ones then.
  if (times?.of !== hash(value)) return { state, value };
  const read = Object.fromEntries(Object.entries(state.sources).map(([name, { index }]) => [name, { ...times.sources[name], index }]));
  return { state: { ...state, ...topOf(times), sources: read as WatchState['sources'] }, value };
}

export const loadWatch = async (): Promise<WatchState> => (await load()).state;

/** The state takes about 150 KB and the times take 1. On most days only the times are new, so then only they are written. */
async function save(state: WatchState, before?: string): Promise<void> {
  const { kvs } = await import('@forge/kvs');
  if (before !== undefined && isDeepStrictEqual(newsOf(state), newsOf(unpack(before)))) await kvs.set(TIMES, timesOf(state, hash(before)));
  else await kvs.set(STATE, pack(state));
}

/** Another run is reading or saving the watch of this site right now. */
export class Busy extends Error {
  constructor() {
    super('The watch is running.');
    this.name = 'Busy';
  }
}

// Forge scopes keys to one installation. Exclude concurrent runs and acknowledgements.
// A stopped invocation cannot outlive the lease (the function's limit is five minutes).
export async function updateWatch(change: (state: WatchState) => Promise<WatchState | null>, scheduledAt?: string) {
  const claim = () => lock(forgeKv, 'watch:running', { ttlMs: 6 * 60_000, now: Date.now() });
  let handBack = await claim();
  const retry = !handBack && scheduledAt;
  if (retry) {
    // A page may be saving an acknowledgement. Leave time for it to finish.
    await new Promise(resolve => setTimeout(resolve, 1000));
    handBack = await claim();
  }
  if (!handBack) throw new Busy();
  try {
    const { state: current, value } = await load();
    // If another scheduled read just finished, its result already covers this event.
    if (retry && current.lastAttempt && Date.parse(current.lastAttempt) >= Date.parse(retry) - 1000) return false;
    const state = await change(current);
    if (!state) return false;
    await save(state, value);
    return true;
  } finally {
    await handBack();
  }
}
