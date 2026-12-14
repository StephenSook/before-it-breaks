import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { fileURLToPath } from 'node:url';
import { beforeAll, describe, expect, it, vi } from 'vitest';
import { shapes, verdicts } from '../../../tests/reference/golden-files.ts';
import { runInBox } from '../../sandbox/src/index.ts';
import { mockDoor } from '../../../tests/mock-jira/index.ts';
import { canonical, runFiles, untag } from '../../../tests/reference/index.mjs';
import { loadEngine, openEngine } from '../src/index.ts';

const root = fileURLToPath(new URL('../../../', import.meta.url));
const built = new URL('../dist/bib.wasm', import.meta.url);

// The tests always run the engine that the Rust source makes today, never an old file.
beforeAll(() => {
  execFileSync(process.execPath, ['scripts/build-app.mjs', '--only', 'engine'], { cwd: root, stdio: 'pipe' });
}, 600_000);

describe('the engine in WebAssembly', () => {
  it('gives the version that Cargo.toml says', async () => {
    const said = /^\[workspace\.package\][^[]*?^version = "([^"]+)"/ms.exec(readFileSync(`${root}Cargo.toml`, 'utf8'))?.[1];
    expect(said).toMatch(/^\d+\.\d+\.\d+$/);
    expect((await loadEngine()).version()).toBe(said);
  });

  it('gives the same answer every time, from one engine and from a new one', () => {
    const bytes = readFileSync(built);
    const engine = openEngine(bytes);
    const answers = Array.from({ length: 500 }, () => engine.version());
    expect(new Set([...answers, openEngine(bytes).version()])).toEqual(new Set(['0.1.0']));
  });

  it('links exactly the unused compiler functions and calls none of them', async () => {
    const imports = WebAssembly.Module.imports(new WebAssembly.Module(readFileSync(built)));
    const functions = (module: string, names: string[]) => names.map((name) => ({ module, name, kind: 'function' }));
    expect(imports).toHaveLength(7);
    expect(imports).toEqual(expect.arrayContaining([
      ...functions('__wbindgen_externref_xform__', [
        '__wbindgen_externref_statics_end', '__wbindgen_externref_table_grow', '__wbindgen_externref_table_set_null',
      ]),
      ...functions('__wbindgen_placeholder__', [
        '__wbindgen_object_drop_ref', '__wbindgen_describe', '__wbg___wbindgen_jspi_spawn_poll_30cbea9b93b9cd24',
        '__wbg___wbindgen_throw_4c88d8bf264fd984',
      ]),
    ]));
    const engine = await loadEngine();
    expect(engine.version()).toBe('0.1.0');
    for (const row of shapes) {
      const { files } = row;
      const report = engine.scan(files);
      expect(report.calls).toHaveLength(1);
      const id = report.calls[0]!.id;
      expect(report.entries[id]).toEqual(row.entry);
      expect(engine.swapOnly(files, id)).toEqual(row.swap);
      expect(engine.toJs(files).some((file) => file.path === row.entry.file)).toBe(true);
      if (['S08', 'S10', 'S12', 'S14', 'S11'].includes(row.id)) continue;
      expect(engine.offer(files, id)).toEqual(row.offer);
      expect(engine.repair(files, id)).toMatchObject({ kind: 'patched', files: row[row.offer[0]!] });
    }
    expect(verdicts.length).toBeGreaterThan(0);
    for (const v of verdicts) expect(engine.verdict(v.pins, v.needs, v.runs, v.walk)).toMatchObject(v.want);
    for (const tagged of ['["o",[["\uD83D\uDE00",["z"]],["\uFF5E",["u"]]]]', '["n","1"]', '["n","1e-12"]', '["n","1.0"]', '["n","1e21"]', 'bad']) {
      const expected = canonical(tagged);
      const answer = engine.canonical(tagged);
      if (expected.ok) expect(answer).toEqual(expected);
      else expect(answer).toEqual({ ok: false, why: expect.any(String) });
    }
  });

  it('follows short pages up to the cap and stops on a missing token', async () => {
    const engine = await loadEngine();
    const loops = shapes.filter(({ recipe }) => recipe === 'A4');
    expect(loops.map(({ id }) => id)).toEqual(['S04', 'S05', 'S06', 'S07', 'S13']);
    for (const { id, files, entry, args, mock } of loops) {
      const call = engine.scan(files).calls[0]!;
      const patch = engine.repair(files, call.id, 'cheap');
      if (patch.kind !== 'patched') throw new Error(id + ' refused');
      for (const pageSize of [70, 90]) {
        const options = { ...mock, items: 400, pageSize };
        const input = { files: patch.files, entry, args };
        const good = await runFiles({ ...input, door: mockDoor(options) });
        if (good.state !== 'ok') throw new Error(good.error);
        const answer = untag(JSON.parse(good.tagged)) as { rows?: unknown[] };
        expect(answer.rows ?? answer).toHaveLength(id === 'S07' ? 300 : 400);
        const lost = await runFiles({ ...input, door: mockDoor({ ...options, mode: 'lost-token', afterCalls: 1 }) });
        expect(lost).toMatchObject({ state: 'threw', error: 'Error: Jira stopped before the last page' });
      }
    }
  });

  it('runs two linked TypeScript files including TSX in the box', async () => {
    const engine = await loadEngine();
    const files = engine.toJs([
      { path: 'main.tsx', text: "import { add } from './add'; export const run = (): number => add(2, 3);" },
      { path: 'add.ts', text: 'export const add = (a: number, b: number) => a + b;' },
    ]);
    expect(files).toHaveLength(2);
    const result = await runInBox({
      files, entry: { file: 'main.tsx', fn: 'run', params: [], exported: true },
      args: [], seed: 1, now: 0, door: async () => { throw new Error('Unexpected call'); },
    });
    expect(result).toMatchObject({ state: 'ok', tagged: '["n","5"]' });
  }, 30_000);

  it('discards the instance that trapped and opens another on the next call', () => {
    const trap = new WebAssembly.RuntimeError('unreachable');
    const instances = vi.spyOn(WebAssembly.Instance.prototype, 'exports', 'get');
    try {
      instances.mockReturnValueOnce({ version() { throw trap; } });
      const engine = openEngine(readFileSync(built));
      expect(() => engine.version()).toThrow(trap);
      expect(instances).toHaveBeenCalledTimes(1);
      expect(engine.version()).toBe('0.1.0');
      expect(instances).toHaveBeenCalledTimes(2);
    } finally {
      instances.mockRestore();
    }
  });

  it('holds no folder name from the computer that built it', () => {
    const text = readFileSync(built).toString('latin1');
    expect(text).toContain('0.1.0');
    expect(text).not.toContain(homedir());
    expect(text.replaceAll('\\', '/')).not.toContain(homedir().replaceAll('\\', '/'));
  });

  it('refuses a damaged file instead of running it', () => {
    const bytes = new Uint8Array(readFileSync(built));
    expect(() => openEngine(bytes)).not.toThrow();
    bytes[0] = 1;
    expect(() => openEngine(bytes)).toThrow(WebAssembly.CompileError);
  });
});
