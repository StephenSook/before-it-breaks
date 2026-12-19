import { expect, test, type Page } from '@playwright/test';
import { CASES } from '../dev/cases.ts';
import { press, toPick, toVerdict } from './helpers.ts';

/** The frame a real Jira page gave us, and the laptop sizes of the plan. */
const LAPTOPS = [
  { width: 1120, height: 714 },
  { width: 960, height: 749 },
  { width: 960, height: 744 },
  { width: 1120, height: 844 },
] as const;

test('the whole board name fits in the result header at each Jira size', async ({ page }) => {
  await toVerdict(page, 'film');
  await page.evaluate(() => document.fonts.ready);
  const label = page.locator('.mast .board-label');
  await expect(label).toHaveText('Demo board backlog, Atlassian sample data');
  for (const [width, height] of [[960, 681], [1120, 714], [1280, 805]] as const) {
    await page.setViewportSize({ width, height });
    const fits = await label.evaluate((node) =>
      node.clientWidth > 0 && node.scrollWidth <= node.clientWidth && node.scrollHeight <= node.clientHeight &&
      node.getBoundingClientRect().right <= window.innerWidth);
    expect.soft(fits, `${width}x${height}`).toBe(true);
  }
});

test('a hidden board name leaves the verdict above the buttons on narrow screens', async ({ page }) => {
  for (const [width, height] of [[700, 744], [390, 844]] as const) {
    await page.setViewportSize({ width, height });
    for (const play of ['film', 'not-pinned'] as const) {
      await toVerdict(page, play, '&now=2026-12-19T12:00:00Z');
      await page.evaluate(() => document.fonts.ready);
      await expect(page.locator('.mast .board-label')).toBeHidden();
      const verdict = (await page.locator('.verdict').boundingBox())!;
      const actions = (await page.locator('.acts').boundingBox())!;
      expect.soft(verdict.y + verdict.height, `${play} at ${width}x${height}`).toBeLessThanOrEqual(actions.y);
    }
  }
});

test('unread locations fit above the buttons and stay in full under Details', async ({ page }) => {
  const short = Array.from({ length: 12 }, (_, i) => `src/backlog.ts:${30 + i}`);
  const long = CASES['unread-long-12'].callUnread;
  expect(long).toHaveLength(12);
  expect(long.every((name) => name.length >= 35 && name.length <= 45)).toBe(true);
  for (const [play, locations] of [['unread-6', short.slice(0, 6)], ['unread-12', short], ['unread-long-12', long]] as const) {
    await toVerdict(page, play);
    await page.evaluate(() => document.fonts.ready);
    const reason = page.locator('.verdict .say');
    expect.soft(await reason.textContent()).toBe(`Some code was unreadable. Review ${locations[0]} and ${locations.length - 1} more.`);
    for (const [width, height] of [[960, 681], [1120, 714], [1280, 805], [700, 744], [768, 744], [600, 744], [390, 800], [390, 844]] as const) {
      await page.setViewportSize({ width, height });
      const sentence = (await reason.boundingBox())!;
      const actions = (await page.locator('.acts').boundingBox())!;
      expect.soft(sentence.y + sentence.height, `${play} at ${width}x${height}`).toBeLessThanOrEqual(actions.y);
    }
    await press(page, 'Details');
    const list = page.locator('.more .fact').filter({ hasText: 'Review' }).locator('li');
    expect.soft(await list.allTextContents()).toEqual(locations);
  }
});

test('a tall verdict stays above the buttons and the page scrolls to them', async ({ page }) => {
  for (const width of [700, 600]) {
    const height = 744;
    const at = `${width}x${height}`;
    await page.setViewportSize({ width, height });
    await toVerdict(page, 'unread-long-12');
    await page.evaluate(() => document.fonts.ready);
    // Force overflow even when the local fonts fit more words on a line.
    await page.locator('.verdict .say').evaluate((node) => {
      node.textContent = `${node.textContent} `.repeat(40);
    });

    const actions = page.locator('.acts');
    const top = (await actions.boundingBox())!.y;
    const verdict = (await page.locator('.verdict').boundingBox())!;
    const sentence = (await page.locator('.verdict .say').boundingBox())!;
    expect(verdict.height, at).toBeGreaterThan(height);
    expect.soft(verdict.y + verdict.height, at).toBeLessThanOrEqual(top);
    expect.soft(sentence.y + sentence.height, at).toBeLessThanOrEqual(top);
    expect.soft(top, at).toBeGreaterThanOrEqual(height);

    const scrolled = await page.locator('#root').evaluate((root) => {
      root.scrollTop = root.scrollHeight;
      return root.scrollTop;
    });
    expect(scrolled, at).toBeGreaterThan(0);
    const buttons = actions.getByRole('button');
    await expect(buttons.first(), at).toBeVisible();
    for (const button of await buttons.all()) await expect(button, at).toBeInViewport({ ratio: 1 });
    await press(page, 'Details');
    await expect(page.locator('.more')).toContainText(CASES['unread-long-12'].callUnread[0]!);
  }
});

test('long board names leave the verdict above the buttons', async ({ page }) => {
  for (const length of [200, 255] as const) {
    await toVerdict(page, `board-${length}`, '&now=2026-12-19T12:00:00Z');
    await page.evaluate(() => document.fonts.ready);
    const label = page.locator('.mast .board-label');
    const name = await label.textContent();
    expect(name).toHaveLength(length);
    for (const [width, height] of [[960, 681], [1120, 714], [1280, 805]] as const) {
      await page.setViewportSize({ width, height });
      const at = `${length} characters at ${width}x${height}`;
      const lines = await label.evaluate((node) => node.clientHeight / parseFloat(getComputedStyle(node).lineHeight));
      expect.soft(lines, at).toBeGreaterThan(0);
      expect.soft(lines, at).toBeLessThanOrEqual(2.05);
      const mark = (await page.locator('.verdict .mark').boundingBox())!;
      const actions = (await page.locator('.acts').boundingBox())!;
      expect.soft(mark.y + mark.height, at).toBeLessThanOrEqual(actions.y);
      const calendar = (await page.locator('.verdict .early').boundingBox())!;
      expect.soft(calendar.y + calendar.height, at).toBeLessThanOrEqual(actions.y);
    }
    await press(page, 'Details');
    await expect(page.locator('.more')).toContainText(name!);
  }
});

interface Drawn {
  /** Pixels of each colour in the picture, most first. A blurred picture has many colours, a sharp one a few. */
  colours: [string, number][];
  lit: string;
  read: string;
  dim: string;
  mark: string;
}

/** What is really drawn in one frame, read from its own pixels. */
const drawn = (page: Page, which: string): Promise<Drawn> =>
  page.locator(`[data-which="${which}"] .plot > canvas`).evaluate((canvas: HTMLCanvasElement) => {
    const { data } = canvas.getContext('2d')!.getImageData(0, 0, canvas.width, canvas.height);
    const seen = new Map<string, number>();
    for (let i = 0; i < data.length; i += 4) {
      const key = data[i + 3] === 0 ? 'none' : `rgb(${data[i]}, ${data[i + 1]}, ${data[i + 2]})`;
      seen.set(key, (seen.get(key) ?? 0) + 1);
    }
    // The browser's own reading of each colour name, so the test knows which pixels are lit, dark and the mark.
    const probe = document.createElement('i');
    canvas.parentElement!.append(probe);
    const look = getComputedStyle(canvas);
    const as = (colour: string): string => ((probe.style.color = colour), getComputedStyle(probe).color);
    const names = { lit: look.color, read: as(look.getPropertyValue('--row-ink')), dim: as(look.getPropertyValue('--square-dim')), mark: as(look.getPropertyValue('--square-mark')) };
    probe.remove();
    return { colours: [...seen].sort((a, b) => b[1] - a[1]), ...names };
  });

/** How many colours the middle of one frame's picture has in a still of the screen. Sharp squares on black give two. */
async function coloursOnScreen(page: Page, which: string): Promise<number> {
  const box = (await page.locator(`[data-which="${which}"] canvas`).boundingBox())!;
  const clip = { x: Math.ceil(box.x + box.width * 0.2), y: Math.ceil(box.y + box.height * 0.2), width: Math.floor(box.width * 0.6), height: Math.floor(box.height * 0.5) };
  const still = (await page.screenshot({ clip })).toString('base64');
  return page.evaluate(async (data) => {
    const image = new Image();
    image.src = `data:image/png;base64,${data}`;
    await image.decode();
    const canvas = document.createElement('canvas');
    canvas.width = image.width;
    canvas.height = image.height;
    const paper = canvas.getContext('2d')!;
    paper.drawImage(image, 0, 0);
    const pixels = paper.getImageData(0, 0, image.width, image.height).data;
    const seen = new Set<number>();
    for (let i = 0; i < pixels.length; i += 4) seen.add((pixels[i]! << 16) | (pixels[i + 1]! << 8) | pixels[i + 2]!);
    return seen.size;
  }, still);
}

const count = (picture: Drawn, colour: string): number => picture.colours.find(([key]) => key === colour)?.[1] ?? 0;
const totalOf = async (page: Page): Promise<number> => Number((await page.locator('[data-which="old"] .num').innerText()).replace(/\D/g, ''));

/** Count enclosed empty centres independently of the layout, including outlines with a shared edge. */
async function holes(page: Page) {
  return page.locator('[data-which="swap"] canvas').evaluate((node: HTMLCanvasElement) => {
    const { width, height } = node;
    const data = node.getContext('2d')!.getImageData(0, 0, width, height).data;
    const ink = (i: number) => data[4 * i + 3];
    let count = 0;
    for (let y = 1; y < height - 1; y++) for (let x = 1; x < width - 1; x++) {
      const i = y * width + x;
      if (ink(i) || !ink(i - 1) || !ink(i - width)) continue;
      let size = 1;
      while (x + size < width && !ink(i + size)) size++;
      if (x + size < width && y + size < height && ink(i + size * width)) count++;
    }
    return count;
  });
}

test('missing items have empty centres, including in a dense Jira frame', async ({ page }) => {
  await page.setViewportSize({ width: 960, height: 737 });
  await toVerdict(page, 'film');
  expect(await holes(page)).toBe(4641 - 50);
  await expect(page.getByText('Your app would show 50 of 4,641.')).toBeVisible();
  await toVerdict(page, 'small-board');
  expect(await holes(page)).toBe(10);
  await expect(page.getByText('Your app would show 50 of 60.')).toBeVisible();
});

test('one square is one item in all four frames, sharp, at every laptop size', async ({ page }) => {
  await toVerdict(page, 'film');
  const total = await totalOf(page);
  expect(total).toBeGreaterThan(4000);
  for (const size of LAPTOPS) {
    await page.setViewportSize(size);
    const at = `${size.width}x${size.height}`;
    // The key to the picture is always there: a drawn square and what it stands for, and the same in words to be read out.
    await expect(page.locator('.aside .key'), at).toHaveText('= 1');
    await expect(page.locator('.aside .sr'), at).toHaveText('1 square, 1 item');
    const old = await drawn(page, 'old');
    const area = count(old, old.lit) / total;
    expect([1, 4]).toContain(area);
    for (const which of ['old', 'new', 'walk']) {
      const picture = await drawn(page, which);
      // Page gutters may leave room for one pixel rather than four. Check every item.
      const read = which === 'new' ? 50 : 0;
      expect(count(picture, picture.read), at).toBe(read * area);
      expect(count(picture, picture.lit), at).toBe((total - read) * area);
      expect(picture.colours, `${which} at ${at}`).toHaveLength(read ? 3 : 2);
    }
    // And on the screen itself the squares are not stretched or smeared: light and black, nothing between.
    for (const which of ['old', 'new', 'walk']) expect(await coloursOnScreen(page, which), `${which} on screen at ${at}`).toBe(2);
    const swap = await drawn(page, 'swap');
    expect(swap.colours.map(([key]) => key).sort(), at).toEqual(['none', swap.read, swap.dim].sort());
    expect(count(swap, swap.read), at).toBe(50 * area);
    expect(await holes(page), at).toBe(total - 50);
  }
});

for (const ratio of [1.25, 1.5, 2]) {
  test(`the squares stay whole and one to one on a screen with ${ratio} pixels to the point`, async ({ browser }) => {
    const context = await browser.newContext({ viewport: { width: 1120, height: 714 }, deviceScaleFactor: ratio });
    const page = await context.newPage();
    await toVerdict(page, 'film');
    const total = await totalOf(page);
    await expect(page.locator('.aside .sr')).toHaveText('1 square, 1 item');
    const picture = await drawn(page, 'old');
    expect(picture.colours).toHaveLength(2);
    const side = Math.sqrt(count(picture, picture.lit) / total);
    expect(Number.isInteger(side), `a square is ${side} screen pixels wide`).toBe(true);
    // Each picture starts and ends on a whole screen pixel and has exactly that many of its own, so it is never stretched.
    // A browser keeps places to the 64th of a page pixel, which is up to 0.05 of a screen pixel at these sizes.
    for (const which of ['old', 'swap', 'new', 'walk']) {
      const off = await page.locator(`[data-which="${which}"] canvas`).evaluate((canvas: HTMLCanvasElement) => {
        const box = canvas.getBoundingClientRect();
        const scale = window.devicePixelRatio;
        const edges = [box.left, box.top, box.right, box.bottom].map((edge) => Math.abs(edge * scale - Math.round(edge * scale)));
        return [...edges, Math.abs(box.width * scale - canvas.width), Math.abs(box.height * scale - canvas.height)].map((miss) => miss < 0.05);
      });
      expect(off, which).toEqual([true, true, true, true, true, true]);
    }
    // The test browser lays a page out in page pixels, so only a whole number of screen pixels to the point can be
    // checked on its screen. A real screen at 1.25 or 1.5 lays out in its own pixels.
    if (Number.isInteger(ratio)) for (const which of ['old', 'new', 'walk']) expect(await coloursOnScreen(page, which), `${which} on screen`).toBe(2);
    await context.close();
  });
}

test('the missing row is the first square of the first page, and the lower count is the last square', async ({ page }) => {
  await toVerdict(page, 'film');
  /** Where the dark squares are in the repaired answer's picture, as parts of its width and height. */
  const darkAt = (): Promise<{ x: number; y: number; n: number }> =>
    page.locator('[data-which="new"] .plot > canvas').evaluate((canvas: HTMLCanvasElement) => {
      const probe = document.createElement('i');
      canvas.parentElement!.append(probe);
      probe.style.color = getComputedStyle(canvas).getPropertyValue('--square-dim');
      const [r, g, b] = (getComputedStyle(probe).color.match(/\d+/g) ?? []).map(Number);
      probe.remove();
      const { data, width, height } = canvas.getContext('2d')!.getImageData(0, 0, canvas.width, canvas.height);
      let n = 0;
      let x = 0;
      let y = 0;
      for (let i = 0; i < data.length; i += 4) {
        if (data[i] !== r || data[i + 1] !== g || data[i + 2] !== b || data[i + 3] !== 255) continue;
        n += 1;
        x += ((i / 4) % width) / width;
        y += Math.floor(i / 4 / width) / height;
      }
      return { x: x / n, y: y / n, n };
    });
  await press(page, 'Test it: hide one item');
  await expect(page.locator('.verdict')).toContainText('We hid DEMO-1.');
  const row = await darkAt();
  expect([1, 4]).toContain(row.n);
  expect(row.x).toBeLessThan(0.1);
  expect(row.y).toBeLessThan(0.1);
  await press(page, 'Test it: lower the count');
  await expect(page.locator('.verdict')).toContainText('one lower.');
  const last = await darkAt();
  expect(last.n).toBe(row.n);
  expect(last.y).toBeGreaterThan(0.9);
});

test('hiding one item puts out exactly one square and marks its place', async ({ page }) => {
  await toVerdict(page, 'film');
  const total = await totalOf(page);
  const before = await drawn(page, 'new');
  expect(count(before, before.dim)).toBe(0);
  const area = count(before, before.read) / 50;
  expect([1, 4]).toContain(area);
  expect(count(before, before.mark) + count(before, before.read)).toBe(total * area);
  await press(page, 'Test it: hide one item');
  await expect(page.locator('.verdict')).toContainText('Caught.');
  const hidden = await drawn(page, 'new');
  // One square is dark. The line around it is drawn over a few of its neighbours and takes none of them away.
  expect(count(hidden, hidden.dim)).toBe(area);
  const line = count(hidden, hidden.mark);
  expect(line).toBeGreaterThanOrEqual(80);
  expect(line).toBeLessThan(160);
  const lit = count(hidden, hidden.lit);
  expect(lit).toBeLessThanOrEqual((total - 1) * area);
  expect(lit).toBeGreaterThan((total - 1) * area - line);
  expect(hidden.colours).toHaveLength(4);
  await press(page, 'Put it back');
  expect((await drawn(page, 'new')).colours).toEqual(before.colours);
});

test('a board too big for one square each says so, from the numbers', async ({ page }) => {
  await toVerdict(page, 'big-board');
  const total = await totalOf(page);
  const said = await page.locator('.aside .sr').innerText();
  // The key on the screen says the same number as the words that are read out.
  await expect(page.locator('.aside .key')).toHaveText('≤ ' + /([\d,]+) items$/.exec(said)?.[1]);
  const each = Number(/^1 square, up to ([\d,]+) items$/.exec(said)?.[1]?.replace(/,/g, ''));
  expect(each).toBeGreaterThan(1);
  const picture = await drawn(page, 'old');
  const read = 50;
  const repaired = await drawn(page, 'new');
  const area = count(repaired, repaired.read) / read;
  expect([1, 4]).toContain(area);
  const squares = count(picture, picture.lit) / area;
  expect(squares).toBe(read + Math.ceil((total - read) / each));
  expect(read + Math.ceil((total - read) / (each - 1))).toBeGreaterThan(squares);
});

test('a small board gets big squares, and the ones that did not come back are outlines', async ({ page }) => {
  await toVerdict(page, 'small-board');
  expect(await totalOf(page)).toBe(60);
  await expect(page.locator('.aside .sr')).toHaveText('1 square, 1 item');
  const old = await drawn(page, 'old');
  const side = Math.sqrt(count(old, old.lit) / 60);
  expect(Number.isInteger(side)).toBe(true);
  expect(side).toBeGreaterThanOrEqual(12);
  const swap = await drawn(page, 'swap');
  expect(count(swap, swap.read)).toBe(50 * side * side);
  expect(swap.colours.map(([key]) => key)).toHaveLength(3);
  // Ten outlines of one pixel, each around an empty middle.
  expect(swap.colours.find(([key]) => key !== 'none' && key !== swap.read)?.[1]).toBe(10 * (side * 4 - 4));
});

test('a phone says how many items one square stands for, and keeps the note in its own room', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await toVerdict(page, 'film');
  await expect(page.locator('.aside .sr')).toHaveText(/^1 square, up to \d+ items$/);
  await expect(page.locator('.aside .key')).toHaveText(/^≤ \d+$/);
  const [note, first] = await Promise.all([page.locator('.aside').boundingBox(), page.locator('.answer-box').first().boundingBox()]);
  expect(note!.y + note!.height).toBeLessThanOrEqual(first!.y);
});

/** Where the name, the count and the picture of each answer stand, from the top of the page. */
const orderOf = (page: Page): Promise<{ name: number; count: number; countEnd: number; picture: number }[]> =>
  page.locator('.answer-box').evaluateAll((boxes) =>
    boxes.map((box) => {
      const top = (selector: string): DOMRect => box.querySelector(selector)!.getBoundingClientRect();
      return { name: top('figcaption').bottom, count: top('.value').top, countEnd: top('.value').bottom, picture: top('.plot').top };
    }),
  );

test('on a laptop each count stands under its name and over its picture, so the count is read first', async ({ page }) => {
  await toVerdict(page, 'film');
  // The key shows a square in the ink of a lit square, as big as a corner square, before its number.
  const mark = await page.locator('.aside .key').evaluate((key) => {
    const drawn = getComputedStyle(key, '::before');
    return [drawn.backgroundColor, drawn.width, drawn.height, getComputedStyle(document.querySelector('[data-which="old"] .plot')!).color];
  });
  expect(mark).toEqual(['rgb(245, 236, 232)', '8px', '8px', 'rgb(245, 236, 232)']);
  for (const size of LAPTOPS) {
    await page.setViewportSize(size);
    const at = `${size.width}x${size.height}`;
    const order = await orderOf(page);
    expect(order, at).toHaveLength(4);
    for (const { name, count, countEnd, picture } of order) {
      expect(count, at).toBeGreaterThanOrEqual(name);
      expect(picture, at).toBeGreaterThanOrEqual(countEnd);
    }
    // The count is the biggest thing in its frame after the picture, and it is the lightest ink on the page.
    const num = page.locator('[data-which="old"] .num');
    expect(await num.evaluate((node) => getComputedStyle(node).color), at).toBe('rgb(245, 236, 232)');
    expect((await num.boundingBox())!.height, at).toBeGreaterThanOrEqual(48);
  }
  await press(page, 'Test it: hide one item');
  await expect(page.locator('.verdict')).toContainText('Caught.');
  for (const { count, countEnd, picture } of await orderOf(page)) expect(picture).toBeGreaterThanOrEqual(countEnd > count ? countEnd : count);
});

test('on a phone the board keeps its two rows, each picture over its count', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await toVerdict(page, 'film');
  for (const { count, picture } of await orderOf(page)) expect(count).toBeGreaterThan(picture);
});

test('before the check the board is drawn with a square for each item and none of them lit', async ({ page }) => {
  await toPick(page, 'film');
  const seen = await page.locator('.plot-ahead canvas').evaluate((canvas: HTMLCanvasElement) => {
    const { data } = canvas.getContext('2d')!.getImageData(0, 0, canvas.width, canvas.height);
    const colours = new Map<string, number>();
    for (let i = 0; i < data.length; i += 4) if (data[i + 3] !== 0) colours.set(`${data[i]},${data[i + 1]},${data[i + 2]}`, (colours.get(`${data[i]},${data[i + 1]},${data[i + 2]}`) ?? 0) + 1);
    const box = canvas.getBoundingClientRect();
    return { colours: [...colours], height: box.height, width: box.width };
  });
  // One colour only: every square is dark. Each is a whole number of pixels, so their count comes out even.
  expect(seen.colours).toHaveLength(1);
  const [colour, pixels] = seen.colours[0]!;
  expect(colour).toBe('58,51,49');
  const sides = [2, 3, 4, 5, 6, 7, 8].filter((side) => pixels === 4641 * side * side);
  expect(sides).toHaveLength(1);
  // The picture fills the lower half of the screen and the screen does not scroll.
  expect(seen.height).toBeGreaterThan(150);
  for (const size of LAPTOPS) {
    await page.setViewportSize(size);
    expect(await page.locator('#root').evaluate((root) => root.scrollHeight - root.clientHeight), `${size.width}x${size.height}`).toBe(0);
    await expect(page.locator('.plot-ahead')).toBeInViewport({ ratio: 1 });
  }
});
