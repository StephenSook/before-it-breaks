import { gzipSync } from 'node:zlib';
import { describe, expect, it } from 'vitest';
import { unpack } from '../src/input/archive.ts';
import { InputError } from '../src/input/errors.ts';

const end = Buffer.alloc(1024);
const signal = new AbortController().signal;

function header(path: string, size: number | string, type = '0', prefix = '') {
  const h = Buffer.alloc(512);
  h.write(path, 0, 100);
  h.write(typeof size === 'string' ? size : size.toString(8).padStart(11, '0'), 124, 12);
  h.fill(32, 148, 156);
  h.write(type, 156, 1);
  h.write('ustar', 257);
  h.write(prefix, 345, 155);
  const sum = h.reduce((a, b) => a + b, 0);
  h.write(sum.toString(8).padStart(6, '0') + '\0 ', 148);
  return h;
}

function entry(path: string, data: string | Buffer = '', type = '0', prefix = '') {
  const bytes = Buffer.from(data);
  const padding = Buffer.alloc((512 - bytes.length % 512) % 512);
  return Buffer.concat([header(path, bytes.length, type, prefix), bytes, padding]);
}

function pax(record: string) {
  const text = ' ' + record + '\n';
  const size = Buffer.byteLength(text);
  let length = size + 1;
  while (length !== size + String(length).length) length = size + String(length).length;
  return String(length) + text;
}

async function* chunks(input: Uint8Array, step = input.length) {
  for (let i = 0; i < input.length; i += step) yield input.subarray(i, i + step);
}

async function files(tar: Buffer, step?: number) {
  const rows: [string, string | undefined, number, boolean][] = [];
  await unpack(chunks(gzipSync(tar), step), (name, data, size, link) => {
    rows.push([name, data && Buffer.from(data).toString(), size, link]);
  }, signal);
  return rows;
}

describe('repository archives', () => {
  const good = entry('root/a.ts', 'abc');
  const tar = Buffer.concat([good, end]);
  const deep = 'parts/'.repeat(18) + 'file.ts';

  it('reads one provider root through one-byte input chunks and keeps file bytes', async () => {
    const contents = '\uFEFFexport {}\r\n';
    const data = Buffer.concat([
      entry('pax_global_header', pax('comment=revision'), 'g'),
      entry('root/', '', '5'),
      entry('root/src/', '', '5'),
      entry('root/src/empty.ts', '', '\0'),
      entry('root/src/file.ts', contents),
      end, end,
    ]);
    expect(await files(data, 1)).toEqual([
      ['src/empty.ts', '', 0, false],
      ['src/file.ts', contents, Buffer.byteLength(contents), false],
    ]);
  });

  it('uses complete ustar, PAX and GNU paths only for their own entries', async () => {
    const data = Buffer.concat([
      entry('file.ts', 'a', '0', 'root/' + 'parts/'.repeat(17) + 'parts'),
      entry('pax', pax('mtime=0') + pax('path=root/é/' + deep), 'x'),
      entry('placeholder', 'b'),
      entry('././@LongLink', 'root/src/' + deep + '\0', 'L'),
      entry('placeholder', 'c'),
      good, end,
    ]);
    expect(await files(data)).toEqual([
      [deep, 'a', 1, false], ['é/' + deep, 'b', 1, false],
      ['src/' + deep, 'c', 1, false], ['a.ts', 'abc', 3, false],
    ]);
  });

  it('keeps the exact file limit and counts larger entries and links without their data', async () => {
    const kept = 'x'.repeat(200_000);
    const data = Buffer.concat([
      entry('root/ok.ts', kept), entry('root/big.ts', kept + 'x'),
      entry('root/hard.ts', '', '1'), entry('root/soft.ts', '', '2'),
      good, end,
    ]);
    expect(await files(data, 31)).toEqual([
      ['ok.ts', kept, 200_000, false], ['big.ts', undefined, 200_001, false],
      ['hard.ts', undefined, 0, true], ['soft.ts', undefined, 0, true], ['a.ts', 'abc', 3, false],
    ]);
  });

  it.each([
    ['absolute', entry('/root/a.ts')],
    ['root traversal', entry('../a.ts')],
    ['nested traversal', entry('root/../a.ts')],
    ['PAX traversal', Buffer.concat([entry('pax', pax('path=root/../x'), 'x'), good])],
    ['GNU traversal', Buffer.concat([entry('././@LongLink', '../root/a.ts\0', 'L'), good])],
    ['different roots', Buffer.concat([good, entry('other/a.ts')])],
    ['missing root', entry('file.ts')],
    ['missing PAX target', entry('pax', pax('path=root/a.ts'), 'x')],
    ['bad PAX length', entry('pax', '50 path=root/x\n', 'x')],
    ['bad PAX size', Buffer.concat([entry('pax', pax('size=1x'), 'x'), good])],
    ['PAX size that extends a stated file into padding', Buffer.concat([entry('pax', pax('size=4'), 'x'), good])],
    ['bad octal size', header('root/x', '0028')],
    ['special entry', header('root/x', 0, '3')],
    ['nonzero padding', Buffer.concat([header('root/x', 1), Buffer.alloc(512, 1)])],
    ['bad checksum', Buffer.from(good).fill(0, 148, 156)],
    ['data after end', Buffer.concat([end, good])],
  ])('refuses %s', async (_, invalid) => {
    await expect(files(Buffer.concat([invalid, end]))).rejects.toMatchObject({ code: 'broken' });
  });

  it('rejects an incomplete header, body, padding, end or gzip trailer', async () => {
    for (const cut of [511, 514, 1023, 1024, 1536, tar.length - 1]) {
      await expect(files(tar.subarray(0, cut))).rejects.toMatchObject({ code: 'broken' });
    }
    const packed = gzipSync(tar);
    for (const bytes of [tar, packed.subarray(0, -1), Buffer.from(packed).fill(0, packed.length - 8)]) {
      await expect(unpack(chunks(bytes), () => {}, signal)).rejects.toMatchObject({ code: 'broken' });
    }
    expect(await files(tar)).toEqual([['a.ts', 'abc', 3, false]]);
  });

  it('counts compressed bytes across chunks and all expanded bytes, including unused padding', async () => {
    const packed = gzipSync(tar);
    async function* over() {
      yield packed;
      yield Buffer.alloc(10_000_001 - packed.length);
    }
    await expect(unpack(over(), () => {}, signal)).rejects.toMatchObject({ code: 'too-big' });
    const expanded = Buffer.alloc(40_000_512);
    tar.copy(expanded);
    await expect(files(expanded)).rejects.toMatchObject({ code: 'too-big' });
    await expect(files(Buffer.concat([header('root/large', 40_000_001), end])))
      .rejects.toMatchObject({ code: 'too-big' });
  });

  it('rejects trailing bytes even when a zero byte follows a complete gzip member', async () => {
    const data = Buffer.concat([gzipSync(tar), Buffer.from([0, 1])]);
    await expect(unpack(chunks(data), () => {}, signal)).rejects.toMatchObject({ code: 'broken' });
  });

  it('returns on cancellation even while the source is still waiting for data', async () => {
    const stop = new AbortController();
    let release!: () => void;
    const pause = new Promise<void>(resolve => { release = resolve; });
    async function* stalled() {
      yield gzipSync(tar).subarray(0, 8);
      stop.abort();
      await pause;
    }
    const pending = unpack(stalled(), () => {}, stop.signal);
    try {
      const nextTurn = new Promise<void>(resolve => setImmediate(resolve));
      await expect(Promise.race([pending, nextTurn])).rejects.toMatchObject({ code: 'timeout' });
    } finally {
      release();
    }
  });

  it('keeps the visitor refusal when the download still has bytes to send', async () => {
    const data = Buffer.concat([good, entry('root/later.ts', 'x'.repeat(120_000)), end]);
    const packed = gzipSync(data, { level: 0 });
    const error = new InputError('too-big');
    let sent = 0;
    async function* download() {
      for await (const chunk of chunks(packed, 2048)) {
        sent += chunk.length;
        yield chunk;
      }
    }
    let at = 0;
    await expect(unpack(download(), () => {
      at = sent;
      throw error;
    }, signal)).rejects.toBe(error);
    expect(at).toBeGreaterThan(0);
    expect(at).toBeLessThan(packed.length);
    expect((await files(data)).map(([path]) => path)).toEqual(['a.ts', 'later.ts']);
  });

  it('preserves a refusal from either side of the stream and honors cancellation', async () => {
    const error = new InputError('too-big');
    async function* failed() {
      yield gzipSync(tar).subarray(0, 8);
      throw error;
    }
    await expect(unpack(failed(), () => {}, signal)).rejects.toBe(error);
    await expect(unpack(chunks(gzipSync(tar)), () => { throw error; }, signal)).rejects.toBe(error);
    const stop = new AbortController();
    stop.abort(error);
    await expect(unpack(chunks(gzipSync(tar)), () => {}, stop.signal)).rejects.toBe(error);
    const timed = new AbortController();
    await expect(unpack(chunks(gzipSync(tar)), () => timed.abort(), timed.signal))
      .rejects.toMatchObject({ code: 'timeout' });
  });
});
