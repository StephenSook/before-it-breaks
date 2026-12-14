import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { createGunzip } from 'node:zlib';
import { FILE_LIMIT_BYTES } from '../../../ui/src/sendable.ts';
import { InputError } from './errors.ts';
import { validPath } from './paths.ts';

export const PACKED = 10_000_000;
const EXPANDED = 40_000_000;
const BLOCK = 512;
const zero = Buffer.alloc(BLOCK);
const utf8 = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true });
type Visit = (path: string, data: Uint8Array | undefined, size: number, link: boolean) => void;

/** Count all bytes before interpreting any names, sizes or end markers. */
async function* blocks(source: AsyncIterable<Buffer>) {
  let total = 0;
  let rest: Buffer = Buffer.alloc(0);
  for await (const bytes of source) {
    total += bytes.length;
    if (total > EXPANDED) throw new InputError('too-big');
    const chunk = rest.length ? Buffer.concat([rest, bytes]) : bytes;
    let offset = 0;
    for (; offset + BLOCK <= chunk.length; offset += BLOCK) {
      yield chunk.subarray(offset, offset + BLOCK);
    }
    rest = chunk.subarray(offset);
  }
  if (rest.length) throw new InputError('broken');
}

function octal(field: Buffer): number {
  const value = field.toString('latin1');
  if (!/^ *[0-7]+[\0 ]*$/.test(value)) throw new InputError('broken');
  return Number.parseInt(value, 8);
}

function checkHeader(h: Buffer) {
  // The checksum treats its own eight bytes as spaces.
  let sum = 0;
  for (let i = 0; i < BLOCK; i++) sum += i >= 148 && i < 156 ? 32 : h.readUInt8(i);
  if (sum !== octal(h.subarray(148, 156))) throw new InputError('broken');
}

function name(field: Buffer): string {
  const end = field.indexOf(0);
  if (end < 0) return utf8.decode(field);
  if (field.subarray(end).some(Boolean)) throw new InputError('broken');
  return utf8.decode(field.subarray(0, end));
}

function headerPath(h: Buffer): string {
  const prefix = h.toString('latin1', 257, 263) === 'ustar\0' ? name(h.subarray(345, 500)) : '';
  return (prefix ? prefix + '/' : '') + name(h.subarray(0, 100));
}

interface Overrides {
  path?: string;
  size?: number;
  link?: boolean;
}

/** Each PAX length includes its own digits and newline, in bytes. */
function pax(data: Buffer, fields: Overrides, global: boolean) {
  let at = 0;
  while (at < data.length) {
    const space = data.indexOf(32, at);
    const digits = data.toString('latin1', at, space);
    if (space < 0 || !/^[0-9]+$/.test(digits)) throw new InputError('broken');
    const end = at + Number(digits);
    if (end <= space + 1 || end > data.length || data[end - 1] !== 10) throw new InputError('broken');
    const line = utf8.decode(data.subarray(space + 1, end - 1));
    const split = line.indexOf('=');
    if (split <= 0 || line.includes('\0')) throw new InputError('broken');
    const key = line.slice(0, split);
    const value = line.slice(split + 1);
    if (key === 'path') fields.path = value;
    if (key === 'linkpath') fields.link = true;
    if (key === 'size') {
      if (!/^[0-9]+$/.test(value)) throw new InputError('broken');
      fields.size = Number(value);
    }
    if (key.startsWith('GNU.sparse.') || (global && Object.keys(fields).length)) throw new InputError('broken');
    at = end;
  }
}

async function body(input: AsyncGenerator<Buffer>, size: number, keep: boolean) {
  if (size > EXPANDED) throw new InputError('too-big');
  const data = keep ? Buffer.alloc(size) : undefined;
  for (let at = 0; at < size; at += BLOCK) {
    const block = await input.next();
    if (block.done) throw new InputError('broken');
    const count = Math.min(BLOCK, size - at);
    if (block.value.subarray(count).some(Boolean)) throw new InputError('broken');
    if (data) block.value.copy(data, at, 0, count);
  }
  return data;
}

async function readTar(source: AsyncIterable<Buffer>, visit: Visit, signal: AbortSignal, include: (path: string) => boolean) {
  const input = blocks(source);
  let root: string | undefined;
  let next: Overrides | undefined;
  let ending = 0;
  let nameBytes = 0;
  for await (const h of input) {
    signal.throwIfAborted();
    if (h.equals(zero)) {
      ending++;
      continue;
    }
    if (ending) throw new InputError('broken');
    checkHeader(h);
    const type = h.toString('latin1', 156, 157);
    const declared = octal(h.subarray(124, 136));
    if (['g', 'x', 'L', 'K'].includes(type)) {
      if (!declared) throw new InputError('broken');
      const data = await body(input, declared, declared <= FILE_LIMIT_BYTES);
      if (!data) throw new InputError('too-big');
      if (type === 'g') pax(data, {}, true);
      else {
        next ??= {};
        if (type === 'x') pax(data, next, false);
        else if (type === 'L') next.path = name(data);
        else next.link = true;
      }
      continue;
    }
    const directory = type === '5';
    const link = type === '1' || type === '2';
    const size = next?.size ?? declared;
    if (declared && size !== declared) throw new InputError('broken');
    if (!directory && !link && type !== '0' && type !== '\0') throw new InputError('broken');
    if ((directory && size) || (next?.link && !link)) throw new InputError('broken');
    const path = next?.path ?? headerPath(h);
    next = undefined;
    const raw = directory && path.endsWith('/') ? path.slice(0, -1) : path;
    if (!validPath(raw)) throw new InputError('broken');
    const slash = raw.indexOf('/');
    const folder = slash < 0 ? raw : raw.slice(0, slash);
    root ??= folder;
    if (root !== folder || (slash < 0 && !directory)) throw new InputError('broken');
    if (directory) continue;
    const relative = raw.slice(slash + 1);
    const selected = include(relative);
    const data = await body(input, size, selected && !link && size <= FILE_LIMIT_BYTES);
    signal.throwIfAborted();
    if (selected) {
      // Slices may retain the archive root too. Reserve two bytes per code
      // unit, leaving room for 10 MB packed, 2 MB decoded and the open entry.
      nameBytes += 2 * raw.length;
      if (nameBytes > 24_000_000) throw new InputError('too-big');
      visit(relative, data, size, link);
    }
  }
  if (next || ending < 2) throw new InputError('broken');
}

/** Visit one file at a time. The caller may use the result only after the whole stream passes. */
export async function unpack(source: AsyncIterable<Uint8Array> | Iterable<Uint8Array>, visit: Visit,
  signal: AbortSignal, include: (path: string) => boolean = () => true): Promise<void> {
  let total = 0;
  // Closing the iterator can make pipeline report a premature close before it
  // reports the refusal. Pass the original error out of either end directly.
  let refuse!: (error: unknown) => void;
  const failure = new Promise<never>((_, reject) => { refuse = reject; });
  const stop = () => refuse(signal.reason);
  async function* packed() {
    try {
      for await (const bytes of source) {
        signal.throwIfAborted();
        total += bytes.length;
        if (total > PACKED) throw new InputError('too-big');
        yield bytes;
      }
    } catch (error) {
      refuse(error);
      throw error;
    }
  }
  try {
    signal.throwIfAborted();
    signal.addEventListener('abort', stop, { once: true });
    const gzip = createGunzip();
    const reading = pipeline(
      Readable.from(packed(), { objectMode: false }),
      gzip,
      async stream => readTar(stream, visit, signal, include).catch(error => {
        refuse(error);
        throw error;
      }),
      { signal },
    );
    await Promise.race([reading, failure]);
    if (gzip.bytesWritten !== total) throw new InputError('broken');
  } catch (error) {
    if (error instanceof InputError) throw error;
    if (signal.reason instanceof InputError) throw signal.reason;
    throw new InputError(signal.aborted ? 'timeout' : 'broken');
  } finally {
    signal.removeEventListener('abort', stop);
  }
}
