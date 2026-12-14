import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { fileURLToPath } from 'node:url';
import { beforeAll, describe, expect, it } from 'vitest';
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

  it('asks nothing of the host', () => {
    expect(WebAssembly.Module.imports(new WebAssembly.Module(readFileSync(built)))).toEqual([]);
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
