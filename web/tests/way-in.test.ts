import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

// The public page and the app have one way in. The app's uses a motion library and the page's does not, so the steps
// are written twice. These tests fail when the two stop saying the same thing.
const read = (file: string) => readFileSync(new URL('../../' + file, import.meta.url), 'utf8');
const app = read('ui/src/start.tsx');
const page = read('web/way-in.ts');
const html = read('web/index.html');
const sheet = read('web/style.css');
const all = (text: string, pattern: RegExp) => [...new Set([...text.matchAll(pattern)].map(match => match[1]!))].sort();

/** The way in as the page's HTML has it. */
const cover = html.slice(html.indexOf('<div class="loader way-in"'), html.indexOf('<main'));
/** The way in as the app draws it. */
const loader = app.slice(app.indexOf('<div className="loader"'), app.indexOf('/** The question needs'));

describe('the way in of the public page and of the app', () => {
  it('take every time from the same style sheet, under the same names', () => {
    const times = all(app, /'(--time-[a-z]+)'/g);
    expect(times).toEqual(['--time-first', '--time-grow', '--time-limit', '--time-open', '--time-out', '--time-pause', '--time-run']);
    expect(all(page, /'(--time-[a-z]+)'/g)).toEqual(times);
    // One style sheet holds them, and the page's own sheet is built on it.
    expect(sheet.startsWith("@import '../ui/src/tokens.css';\n@import '../ui/src/page.css';")).toBe(true);
    const tokens = read('ui/src/tokens.css');
    for (const time of times) expect(tokens, time).toMatch(new RegExp(time + ': \\d+ms;'));
  });

  it('move on the same curves and open the frame to the same first step', () => {
    const curves = all(app, /ease: '(power\d\.[a-zA-Z]+)'/g);
    expect(curves).toEqual(['power1.in', 'power3.out']);
    expect(all(page, /'(power\d\.[a-zA-Z]+)': \(t: number\)/g)).toEqual(curves);
    const step = all(app, /width: '(\d+)%', height: '\1%', duration: seconds\('--time-open'\)/g);
    expect(step).toEqual(['35']);
    expect(all(page, /(\d+) \* eases\['power3\.out'\]\(part\(now, opens, time\.open\)\)/g)).toEqual(step);
    expect(all(page, /(\d+) \* eases\['power3\.out'\]\(part\(now, grows, time\.grow\)\)/g)).toEqual([String(100 - Number(step[0]))]);
  });

  it('are made of the same parts, with the same words', () => {
    const parts = all(loader, /className="([^"]+)"/g).flatMap(names => names.split(' ')).sort();
    expect(parts).toEqual(['act', 'aperture', 'aperture-track', 'blocks', 'corners', 'frame', 'loader', 'loading-line', 'percent']);
    const here = all(cover, /class="([^"]+)"/g).flatMap(names => names.split(' ')).filter(name => name !== 'way-in').sort();
    expect(here).toEqual(parts);
    const blocks = Number(/Array\.from\(\{ length: (\d+) \}/.exec(loader)?.[1]);
    expect(blocks).toBe(24);
    expect(cover.match(/<i><\/i>/g)).toHaveLength(blocks);
    for (const words of ['<span>Before It Breaks</span>', '>Skip</button>', '>0%</span>']) {
      expect(loader, words).toContain(words);
      expect(cover, words).toContain(words);
    }
  });

  it('share one check of the first visit and one way to draw the bar', () => {
    expect(app).toMatch(/import \{[^}]*\bfirstVisit\b[^}]*\bpaintBar\b[^}]*\} from '\.\/wayin\.ts';/);
    expect(read('web/first.ts')).toMatch(/import \{[^}]*\bfirstVisit\b[^}]*\} from '\.\.\/ui\/src\/wayin\.ts';/);
    expect(page).toMatch(/import \{[^}]*\bpaintBar\b[^}]*\} from '\.\.\/ui\/src\/wayin\.ts';/);
  });

  it('wait for the same two typefaces, for the same time at most', () => {
    const asked = (text: string) => all(text, /document\.fonts\.load\(('[^']+')\)/g);
    expect(asked(app)).toEqual(["'450 1em \"Geist Mono\"'", "'800 1em Archivo'"]);
    // The page asks twice: before the first paint, to hold itself back, and in the way in, for the bar.
    for (const file of ['web/fonts.ts', 'web/home.ts']) expect(asked(read(file)), file).toEqual(asked(app));
    const limit = /setTimeout\(\w+, milliseconds\(getComputedStyle\(\w+\)\.getPropertyValue\('--time-limit'\)\)\)/;
    expect(app).toMatch(limit);
    expect(read('web/fonts.ts')).toMatch(limit);
    // The home page holds itself back with the same lines as every other page: its first script brings them along.
    expect(read('web/first.ts')).toContain("import './fonts.ts';");
  });

  it('stay off the receipt page, which a phone camera opens to show one check at once', () => {
    // The home page has it, so this search can find it.
    for (const mark of ['way-in', '/first.js']) expect(html, mark).toContain(mark);
    for (const file of ['web/receipt.html', 'web/check.ts']) {
      for (const mark of ['way-in', 'first.js', 'wayin']) expect(read(file), file + ' ' + mark).not.toContain(mark);
    }
  });

  it('every other page waits for our typefaces too, with one script before its first paint', () => {
    for (const file of ['web/receipt.html', 'web/privacy.html', 'web/terms.html']) {
      const head = read(file).split('</head>')[0]!;
      // Not a module and not deferred, so it runs before anything is drawn.
      expect(head, file).toContain('<script src="/fonts.js"></script>');
      for (const face of ['archivo-62-800.woff2', 'geist-mono-var.woff2']) {
        expect(head, file).toContain(`<link rel="preload" href="/${face}" as="font" type="font/woff2" crossorigin />`);
      }
    }
    // The home page does not load the wait a second time.
    expect(html).not.toContain('/fonts.js');
  });

  it('give the page no colour, time or size of its own for it', () => {
    const rules = sheet.slice(sheet.indexOf('.way-in { display: none; }'), sheet.indexOf('.home { display: flex;'));
    expect(rules.length).toBeGreaterThan(300);
    expect(rules).not.toMatch(/#[0-9a-f]{3,8}\b|\d(?:ms|px|rem)\b|rgb|\d+s\b(?! calc)/i);
    expect(rules).toContain('var(--time-limit)');
    expect(rules).toContain('var(--page)');
  });
});
