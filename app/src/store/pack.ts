import { createHash } from 'node:crypto';
import { gunzipSync, gzipSync } from 'node:zlib';
import type { Kv } from './kv.ts';

// Large values, kept small. A value is turned into compressed plain letters and cut into parts that fit in storage.
// Plain letters take one byte each, so a cut can never fall inside a character.

/** Characters in one part. The limit of Forge is 240 KiB for one value. */
const PART = 200_000;
/** Nothing that we keep is larger than this when it is opened again. */
const MAX_OPEN_BYTES = 8_000_000;

interface Head {
  /** When this value is no longer ours to read, in milliseconds. */
  until: number;
  parts: number;
  sha256: string;
  text: string;
}

const hash = (text: string): string => createHash('sha256').update(text).digest('hex');
const partKey = (key: string, n: number): string => `${key}:part:${n}`;

/** The value as compressed text. */
export const squeeze = (value: unknown): string => gzipSync(JSON.stringify(value)).toString('base64');

export interface Kept {
  ttlMs: number;
  now: number;
  /** A value that is there already stays. */
  once?: boolean;
}

/** Saves a value that `squeeze` made. Gives false when `once` is set and the key was there. */
export async function putSqueezed(kv: Kv, key: string, squeezed: string, { ttlMs, now, once = false }: Kept): Promise<boolean> {
  const slices: string[] = [];
  for (let at = 0; at < squeezed.length; at += PART) slices.push(squeezed.slice(at, at + PART));
  if (once && slices.length > 1) throw new Error('A value that is written once must fit in one part.');
  // The first part goes last, so nobody can find a value that is only half there.
  await Promise.all(slices.slice(1).map((slice, n) => kv.set(partKey(key, n + 1), slice, { ttlMs })));
  const head: Head = { until: now + ttlMs, parts: slices.length, sha256: hash(squeezed), text: slices[0] ?? '' };
  return kv.set(key, head, { ttlMs, once });
}

export const put = (kv: Kv, key: string, value: unknown, kept: Kept): Promise<boolean> => putSqueezed(kv, key, squeeze(value), kept);

/** The value, or undefined when it is not there, when its time is up, or when its parts do not belong together. */
export async function take(kv: Kv, key: string, now: number): Promise<unknown> {
  const head = (await kv.get(key)) as Head | undefined;
  // Forge can give an old value for up to two days, so its own time is written inside.
  if (head === undefined || head.until <= now) return undefined;
  const rest = await Promise.all(Array.from({ length: head.parts - 1 }, (_, n) => kv.get(partKey(key, n + 1))));
  const text = head.text + rest.join('');
  if (hash(text) !== head.sha256) return undefined;
  return JSON.parse(gunzipSync(Buffer.from(text, 'base64'), { maxOutputLength: MAX_OPEN_BYTES }).toString('utf8')) as unknown;
}

export async function drop(kv: Kv, key: string): Promise<void> {
  const head = (await kv.get(key)) as Head | undefined;
  if (head === undefined) return;
  await kv.delete(key);
  await Promise.all(Array.from({ length: head.parts - 1 }, (_, n) => kv.delete(partKey(key, n + 1))));
}
