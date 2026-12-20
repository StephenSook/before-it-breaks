import { mkdtempSync, readFileSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, join } from 'node:path';
import { build } from 'vite';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { loadGolden } from '../dev/golden.ts';

const ui = join(import.meta.dirname, '..');
const files = (folder: string): string[] => readdirSync(folder, { withFileTypes: true }).flatMap((entry) => (entry.isDirectory() ? files(join(folder, entry.name)) : [join(folder, entry.name)]));
const textOf = (folder: string): string => files(folder).map((file) => readFileSync(file, 'utf8')).join('\n');

/** Marks that only the pretend backend and its golden rows carry. */
const golden = loadGolden();
const MARKS = ['pretend', 'virtual:golden', 'Demo board backlog', 'pretendSaw', golden.rows[0]?.name ?? '', golden.rows[0]?.reads[0]?.run.who ?? '', '4,641', '4641'];

let out = '';
beforeAll(async () => {
  out = mkdtempSync(join(tmpdir(), 'bib-page-'));
  // The test runner sets its own mode. The page is built the way the real build does it.
  const mode = process.env.NODE_ENV;
  process.env.NODE_ENV = 'production';
  try {
    await build({ root: ui, mode: 'production', logLevel: 'silent', build: { outDir: out, emptyOutDir: true } });
  } finally {
    process.env.NODE_ENV = mode;
  }
}, 120_000);
afterAll(() => rmSync(out, { recursive: true, force: true }));

describe('the built page', () => {
  it('holds nothing of the pretend backend and no fixed result', () => {
    const built = textOf(out);
    expect(built.length).toBeGreaterThan(50_000);
    for (const mark of MARKS) expect(built.includes(mark), `"${mark}" is in the built page`).toBe(false);
    // The same search does find every mark where the pretend backend lives.
    const dev = `${textOf(join(ui, 'dev'))}\n${JSON.stringify(golden)}\n4,641`;
    for (const mark of MARKS) expect(dev.includes(mark), `"${mark}" should be findable`).toBe(true);
  });

  it('holds the data of the catalogue and none of its own code, which needs fields that the page leaves out', () => {
    const built = textOf(out);
    // The code that looks a call up reads the path of every entry as it loads. The page has no such field any more,
    // so that code in the page would stop it before the first screen. These marks are in that code and in no data.
    const LOOKUP = ['${...}', 'wiki\\/api\\/v2'];
    const code = readFileSync(join(ui, '..', 'packages', 'catalogue', 'src', 'index.ts'), 'utf8');
    for (const mark of LOOKUP) {
      expect(code.includes(mark), `"${mark}" should be in the catalogue's code`).toBe(true);
      expect(built.includes(mark), `"${mark}" of the catalogue's code is in the built page`).toBe(false);
    }
    // The entries themselves are there: an address of a call that stops, and a day it stops on.
    expect(built).toContain('/rest/agile/1.0/board/{boardId}/backlog');
    expect(built).toContain('2027-01-30');
    // What the build leaves out of each entry is not there under its own name.
    for (const field of ['countCall', 'replacements', 'builtAt']) expect(built.includes(`${field}:`) || built.includes(`"${field}"`), field).toBe(false);
  });

  it('is one page with no script or style written into it, and only relative addresses', () => {
    const pages = files(out).filter((file) => file.endsWith('.html'));
    expect(pages.map((file) => file.slice(out.length + 1))).toEqual(['index.html']);
    const page = readFileSync(pages[0] as string, 'utf8');
    const scripts = [...page.matchAll(/<script\b([^>]*)>([\s\S]*?)<\/script>/g)];
    expect(scripts.length).toBeGreaterThan(0);
    for (const [, attributes, body] of scripts) {
      expect(attributes).toMatch(/\ssrc="\.\//);
      expect(body?.trim()).toBe('');
    }
    expect(page).not.toMatch(/<style|\sstyle=|\son[a-z]+=/i);
    const addresses = [...page.matchAll(/\s(?:src|href)="([^"]+)"/g)].map(([, address]) => address);
    expect(addresses.length).toBeGreaterThan(1);
    for (const address of addresses) expect(address).toMatch(/^\.\//);
  });

  it('ships one file of styles', () => {
    expect(files(out).filter((file) => file.endsWith('.css'))).toHaveLength(1);
  });

  it('ships the two local typefaces with their licenses inside the page budget', () => {
    const shipped = files(out);
    expect(shipped.length).toBeLessThan(25);
    const fonts = shipped.filter((file) => file.endsWith('.woff2'));
    expect(fonts).toHaveLength(2);
    const css = readFileSync(shipped.find((file) => file.endsWith('.css'))!, 'utf8');
    for (const font of fonts) {
      expect(readFileSync(font).subarray(0, 4).toString()).toBe('wOF2');
      expect(css).toContain(font.split(/[\\/]/).pop());
    }
    for (const family of ['archivo', 'geist-mono']) {
      const license = readFileSync(join(out, 'LICENSE-' + family + '.txt'), 'utf8');
      expect(license).toContain('Copyright');
      expect(license).toContain('SIL OPEN FONT LICENSE Version 1.1');
      expect(license).toContain('OTHER DEALINGS IN THE FONT SOFTWARE');
    }
  });

  it('retains the animation license in the compressed script', () => {
    const scripts = files(out).filter((file) => file.endsWith('.js')).map((file) => readFileSync(file, 'utf8')).join('');
    expect(scripts.includes('GSAP 3.15.1')).toBe(true);
    expect(scripts.includes('@gsap/react 2.1.2')).toBe(true);
    expect(scripts.includes('gsap.com/standard-license')).toBe(true);
  });

  it('keeps the first script under 160 KB when packed', async () => {
    const { gzipSync } = await import('node:zlib');
    const size = (list: string[]): number => list.reduce((sum, file) => sum + gzipSync(readFileSync(file)).length, 0);
    const scripts = files(out).filter((file) => file.endsWith('.js'));
    // What the page names itself loads at once: its own script and the ones it asks for ahead of time.
    const page = readFileSync(join(out, 'index.html'), 'utf8');
    const first = scripts.filter((file) => page.includes(basename(file)));
    expect(first.length).toBeGreaterThan(0);
    const initial = size(first);
    const all = size(scripts);
    console.info(`Gzip bytes: first ${initial} / 160000, all scripts ${all} / 186000`);
    expect(initial).toBeGreaterThan(10_000);
    expect(initial).toBeLessThan(160_000);
    // Raised from 180 KB on 20 December to make room for the receipts list, the agent button and the after-the-date line.
    // The first script, which a person waits for, keeps its 160 KB limit.
    expect(all).toBeLessThan(186_000);
  });
});
