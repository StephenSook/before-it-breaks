import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, it } from 'vitest';

// The light checks run without a browser installed. Exercise both screenshot modes.
const browser = `
  import { readFileSync, writeFileSync } from 'node:fs';
  export const chromium = { launch: () => ({
    close() {},
    newPage: () => ({
      on() {}, close() {},
      goto(url) {
        const html = readFileSync(new URL(url), 'utf8');
        globalThis.document = {
          images: html.includes('broken') ? [{ complete: false, src: 'missing.png' }] : [],
          fonts: ['Archivo', 'Geist Mono'].map(family => ({ family, status: 'loaded' })),
          querySelector: () => true,
        };
      },
      evaluate(fn) { return fn(); },
      screenshot({ path }) {
        if (path) writeFileSync(path, 'new image');
        return Buffer.from('new image');
      },
    }),
  }) };
`;

it('keeps all images if a later board is empty or missing a picture', () => {
  const folder = mkdtempSync(join(tmpdir(), 'boards-'));
  try {
    const kit = join(folder, 'tools/writeup');
    const out = join(folder, 'docs/images/writeup');
    mkdirSync(kit, { recursive: true });
    mkdirSync(out, { recursive: true });
    const source = readFileSync(new URL('../tools/writeup/render.mjs', import.meta.url), 'utf8');
    const script = join(kit, 'render.mjs');
    writeFileSync(script, source.replace("'@playwright/test'", "'./browser.mjs'"));
    writeFileSync(join(kit, 'browser.mjs'), browser);
    const run = () => spawnSync(process.execPath, [script], { cwd: folder, encoding: 'utf8' });
    const images = ['a.png', 'b.png'].map(name => join(out, name));
    for (const image of images) writeFileSync(image, 'old image');
    const kept = () => {
      expect(run().status).toBe(1);
      for (const image of images) expect(readFileSync(image, 'utf8')).toBe('old image');
    };
    kept();
    mkdirSync(join(kit, 'boards'));
    kept();
    const html = '<meta name="size" content="64x48">';
    writeFileSync(join(kit, 'boards/a.html'), html);
    const second = join(kit, 'boards/b.html');
    for (const input of ['', html + 'broken']) {
      writeFileSync(second, input);
      kept();
    }
    writeFileSync(second, html);
    const result = run();
    expect(result.status, result.stderr).toBe(0);
    for (const image of images) expect(readFileSync(image, 'utf8')).toBe('new image');
  } finally {
    rmSync(folder, { recursive: true, force: true });
  }
});
