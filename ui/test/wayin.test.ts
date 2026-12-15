import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { transform } from 'esbuild';
import { describe, expect, it } from 'vitest';
import { milliseconds } from '../src/wayin.ts';

const ui = join(import.meta.dirname, '..');
const tokens = readFileSync(join(ui, 'src', 'tokens.css'), 'utf8');
const timesOf = (css: string): Map<string, string> => new Map([...css.matchAll(/(--time-[a-z]+):\s*([^;}]+)/g)].map(([, name, value]) => [name!, value!.trim()]));

describe('a time from the style sheet', () => {
  it('is read with its unit', () => {
    expect(milliseconds('1200ms')).toBe(1200);
    expect(milliseconds(' 40ms ')).toBe(40);
    expect(milliseconds('1.2s')).toBe(1200);
    expect(milliseconds(' .24s')).toBe(240);
    expect(milliseconds('2s')).toBe(2000);
    expect(milliseconds('')).toBeNaN();
  });

  it('is the same before and after a build has made the style sheet small', async () => {
    const written = timesOf(tokens);
    const built = timesOf((await transform(tokens, { loader: 'css', minify: true })).code);
    expect(written.size).toBeGreaterThanOrEqual(11);
    expect([...built.keys()]).toEqual([...written.keys()]);
    // The build does rewrite some of them, from milliseconds to seconds. Without that this test would prove nothing.
    expect(written.get('--time-limit')).toBe('1200ms');
    expect(built.get('--time-limit')).toBe('1.2s');
    for (const [name, value] of written) {
      expect(value, name).toMatch(/^\d+ms$/);
      expect(milliseconds(built.get(name)!), name).toBe(Number.parseInt(value, 10));
    }
  });

  it('is never read as a bare number', () => {
    const sources = [join(ui, 'src'), join(ui, '..', 'web')].flatMap((folder) =>
      readdirSync(folder).filter((name) => /\.tsx?$/.test(name)).map((name) => join(folder, name)));
    const readers = sources.filter((file) => readFileSync(file, 'utf8').includes('--time-'));
    // The app's way in and its board read times, and so does the public page.
    expect(readers.length).toBeGreaterThanOrEqual(2);
    for (const file of readers) {
      const text = readFileSync(file, 'utf8');
      expect(text, file).toContain('milliseconds(');
      expect(text, file).not.toMatch(/parseFloat\([^;\n]*(?:--time-|getPropertyValue\(name\))/);
    }
  });
});
