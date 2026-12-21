import { execFileSync, spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { gunzipSync } from 'node:zlib';
import { beforeAll, expect, test, vi } from 'vitest';
import { engine, samples } from './samples.ts';
import { CHECKER_URL, MAX_RECEIPT_LENGTH, type Check, type Receipt } from '../../packages/contracts/src/index.ts';
import { RECORDED_SET } from '../recorded.ts';
import { badgeText } from '../badge.ts';
import { checker, readReceipt } from '../verify.ts';
import { agentTests } from './agent.ts';

let data: ReturnType<typeof samples>;
beforeAll(() => {
  mkdirSync('web/dist/api', { recursive: true });
  const old = mkdtempSync('web/dist/api/old-');
  writeFileSync(join(old, 'stale.mjs'), '');
  execFileSync(process.execPath, ['web/build.mjs'], { stdio: 'inherit' });
  // Hold the check time fixed so the signed samples and their ages stay reproducible.
  const clock = vi.spyOn(Date, 'now').mockReturnValue(Date.UTC(2026, 11, 16, 12));
  data = samples();
  return () => { clock.mockRestore(); };
}, 240_000);

agentTests(() => data);

test('a rebuild removes stale functions and leaves only the five routes', () => {
  expect(readdirSync('web/dist/api').sort()).toEqual(['agent.mjs', 'badge.mjs', 'installed.mjs', 'old-call.mjs', 'p.mjs']);
});

test('the built old call route reports only the monitor result, status and UTC time for one hour', async () => {
  const config = JSON.parse(readFileSync('web/dist/vercel.json', 'utf8'));
  const route = config.rewrites.find((rule: { source: string }) => rule.source === '/old-call');
  expect(route?.destination).toBe('/api/old-call');
  const handler = (await import(new URL('../dist' + route.destination + '.mjs', import.meta.url).href)).default;
  const request = new Request('https://example.org/old-call', { headers: { cookie: 'private' } });
  const ask = vi.fn<typeof fetch>();
  vi.stubGlobal('fetch', ask);
  try {
    // A query string never reaches Atlassian, so it cannot be used to skip the cache.
    const queried: Response = await handler.fetch(new Request('https://example.org/old-call?url=ignored'));
    expect(queried.status).toBe(404);
    expect(ask).not.toHaveBeenCalled();
    const message = 'Client must be authenticated to access this resource.';
    for (const [status, body, state] of [
      [401, JSON.stringify({ errorMessages: [message] }), 'still-there'],
      [410, 'private upstream text', 'gone'],
      [401, 'other refusal', 'unknown'],
      [404, message, 'unknown'],
      [200, 'private upstream text', 'unknown'],
      [null, 'timeout', 'unknown'],
    ] as const) {
      ask.mockClear();
      if (status === null) ask.mockRejectedValueOnce(new Error(body));
      else ask.mockResolvedValueOnce(new Response(body, { status }));
      const reply: Response = await handler.fetch(request);
      expect(ask).toHaveBeenCalledTimes(1);
      expect(ask).toHaveBeenCalledWith('https://ecosystem.atlassian.net/rest/agile/1.0/board/1/backlog?maxResults=1',
        { redirect: 'error', signal: expect.any(AbortSignal) });
      expect(reply.status).toBe(200);
      expect(reply.headers.get('cache-control')).toBe(state === 'unknown' ? 'public, s-maxage=60' : 'public, s-maxage=3600, stale-while-revalidate=300');
      expect(await reply.json()).toEqual({ state, status, checkedAt: new Date(Date.now()).toISOString() });
    }
  } finally {
    vi.unstubAllGlobals();
  }
});

test('the printed phone app links stay fixed while their targets can change', () => {
  const config = JSON.parse(readFileSync('web/dist/vercel.json', 'utf8'));
  const links = Object.fromEntries((config.redirects ?? []).map((rule: { source: string }) => [rule.source, rule]));
  expect(links['/get/android']).toEqual({ source: '/get/android', destination: 'https://github.com/StephenSook/before-it-breaks/releases/tag/v3.13.0', permanent: false });
  expect(links['/get/ios']?.permanent).toBe(false);
  expect(links['/get/ios']?.destination).toMatch(/^https:\/\/(github\.com\/StephenSook\/before-it-breaks|apps\.apple\.com\/app\/id6849323468|testflight\.apple\.com\/join\/\w+)/);
});

test('the card icon is the same mark Jira uses for the app', () => {
  expect(readFileSync('web/dist/icon.svg')).toEqual(readFileSync('app/icons/icon.svg'));
});

const countConflict = 'The counts in this receipt do not support its answer.';

test('the public checker rejects signed answers that conflict with their counts', () => {
  const module = new WebAssembly.Module(readFileSync('web/dist/check.wasm'));
  const check = checker(new WebAssembly.Instance(module), data.keys);
  const read = (changes: Partial<Receipt>) => readReceipt(check, data.signed(changes));
  const shown = { old: 7, new: 7, counted: 7 };
  expect(read({ shown }).record).toMatchObject({ word: 'SAME ANSWER', shown });
  const different = { result: 'DIFFERENT', reason: 'different-twice', new: 'cc'.repeat(12) } as const;
  expect(read({ ...different, shown }).record.word).toBe('DIFFERENT ANSWER');
  for (const changes of [
    { shown: { ...shown, new: 6 } },
    { shown: { ...shown, counted: 6 } },
    { ...different, shown: { ...shown, counted: 6 } },
    { result: 'NOT PROVEN', reason: 'control-not-caught', control: 'not-caught', shown: { ...shown, new: 6 } },
  ] as const) {
    const rejected = read(changes);
    expect(rejected.record).toEqual({ word: 'NOT PROVEN', message: countConflict, cautions: [] });
    expect(rejected.fields).toBeUndefined();
  }
});

test('the public checker verifies the pull request and commit, and still reads older receipts', () => {
  const module = new WebAssembly.Module(readFileSync('web/dist/check.wasm'));
  const check = checker(new WebAssembly.Instance(module), data.keys);
  const pullRequest = { url: 'https://github.com/acme/board/pull/17', headSha: 'abcdef12'.repeat(5) };
  const token = data.signed({ app: data.original.app, pullRequest });
  expect(token.length).toBeGreaterThan(534);
  const { record, fields } = readReceipt(check, token);
  expect(record).toMatchObject({ word: 'SAME ANSWER', pullRequest });
  expect(fields?.app).toBe(data.original.app);
  expect(badgeText(record)).toContain('PR #17 AT ABCDEF12');
  const decoded = data.call<Receipt>('short_decode', token);
  for (const change of [{ url: pullRequest.url + '0' }, { headSha: 'aa'.repeat(20) }]) {
    const edited = data.call<string>('short_encode', { ...decoded, pullRequest: { ...pullRequest, ...change } });
    const result = readReceipt(check, edited);
    expect(result.record.word).toBe('CHANGED AFTER SIGNING');
    expect(result.record.pullRequest).toBeUndefined();
    expect(result.fields).toBeUndefined();
  }
  const old = readReceipt(check, data.cases[0][1]);
  expect(old.record.word).toBe('SAME ANSWER');
  expect(old.record.pullRequest).toBeUndefined();
});

test('badge text includes the signed UTC day for zero and missing counts', () => {
  const module = new WebAssembly.Module(readFileSync('web/dist/check.wasm'));
  const check = checker(new WebAssembly.Instance(module), { ...JSON.parse(readFileSync('web/keys.json', 'utf8')), ...data.keys });
  const text = (receipt: string) => badgeText(check(receipt, false));
  expect(RECORDED_SET.split('~').map(text)).toEqual([
    'SAME ANSWER, ABOUT 4,641, 16 DEC 2026', 'SAME ANSWER, ABOUT 60, 16 DEC 2026', 'SAME ANSWER, ABOUT 63, 18 DEC 2026',
  ]);
  expect(text(data.signed({
    result: 'DIFFERENT', reason: 'different-twice', new: 'cc'.repeat(12), shown: { old: 4641, new: 50, counted: 4641 },
  }))).toBe('DIFFERENT ANSWER 50, 16 DEC 2026');
  expect(text(data.signed({
    result: 'NOT PROVEN', reason: 'read-failed', shown: { old: 0, new: null, counted: null },
  }))).toBe('NOT PROVEN 0, 16 DEC 2026');
  expect(text(data.signed({ shown: { old: null, new: null, counted: null } }))).toBe('SAME ANSWER, 16 DEC 2026');
  expect(text(data.signed({ madeAt: Date.UTC(2026, 11, 15) }))).toBe('SAME ANSWER 4,641, 15 DEC 2026, 1 DAY OLD');
  expect(text(data.signed({ cautions: ['asked-as-you-not-as-the-app'] }))).toBe('NOT PROVEN AS APP, 4,641 AS YOU, 16 DEC 2026');
  expect(text(data.signed({
    result: 'NOT PROVEN', reason: 'read-failed', shown: { old: 50, new: null, counted: null }, cautions: ['count-is-approximate'],
  }))).toBe('NOT PROVEN, REPAIRED COUNT APPROXIMATE, 16 DEC 2026');
  expect(text(data.cases[1][1])).toBe('CHANGED AFTER SIGNING');
  expect(text(data.cases[2][1])).toBe('NOT SIGNED BY US');
  expect(text(data.cases[4][1])).toBe('NOT PROVEN');
  expect(text('garbage')).toBe('NOT PROVEN');
});

test('every signed sample gives the badge its checked text and background colour', async () => {
  const expected = {
    good: ['SAME ANSWER 4,641, 16 DEC 2026', '#f5ece8'],
    edited: ['CHANGED AFTER SIGNING', '#ff1207'],
    other: ['NOT SIGNED BY US', '#ff1207'],
    old: ['SAME ANSWER 4,641, 29 FEB 2024, 1021 DAYS OLD', '#ffc454'],
    conflict: ['NOT PROVEN', '#ffc454'],
    different: ['DIFFERENT ANSWER 4,641, 16 DEC 2026', '#ff1207'],
    partial: ['NOT PROVEN 4,641, 16 DEC 2026', '#ffc454'],
    cautions: ['NOT PROVEN AS APP, ABOUT 4,641 AS YOU, ONE CALL, 16 DEC 2026', '#ffc454'],
    call: ['SAME ANSWER 4,641, ONE CALL, 16 DEC 2026', '#ffc454'],
  } as const;
  // Exercise the SVG handler with the temporary public key only in this test.
  vi.stubGlobal('CHECK_WASM', readFileSync('web/dist/check.wasm').toString('base64'));
  vi.stubGlobal('PUBLIC_KEYS', data.keys);
  vi.stubGlobal('PREVIEW', false);
  try {
    const handler = (await import('../share.ts')).default;
    const pullRequest = { url: 'https://github.com/acme/board/pull/17', headSha: 'abcdef12'.repeat(5) };
    const token = data.signed({ app: data.original.app, pullRequest });
    const badge = handler.fetch(new Request(new URL('/badge.svg?r=' + token, CHECKER_URL)));
    expect(await badge.text()).toContain('PR #17 AT ABCDEF12');
    for (const [label, receipt] of data.cases) {
      const [text, color] = expected[label];
      const svg = await handler.fetch(new Request(new URL('/badge.svg?r=' + receipt, CHECKER_URL))).text();
      expect(svg, label).toContain('>' + text + '</text>');
      expect(svg, label).toContain('aria-label="before it breaks: ' + text + '"');
      expect(svg.match(/<rect x="[^"]+"[^>]+fill="([^"]+)"/)?.[1], label).toBe(color);
    }
  } finally {
    vi.unstubAllGlobals();
  }
});

test('the built routes serve the badge and preview with the published checker and keys', async () => {
  const config = JSON.parse(readFileSync('web/dist/vercel.json', 'utf8'));
  const load = async (path: string) => {
    const route = config.rewrites.find((rule: { source: string }) => rule.source === path);
    expect(route?.destination).toMatch(/^\/api\/\w+$/);
    const file = new URL('../dist' + route.destination + '.mjs', import.meta.url);
    const handler = (await import(file.href)).default;
    return (query: string, method = 'GET'): Response => handler.fetch(new Request(new URL(path + query, CHECKER_URL), { method }));
  };
  const badge = await load('/badge.svg');
  const preview = await load('/p');
  const [first, second] = RECORDED_SET.split('~');
  const original = data.call<Receipt>('short_decode', first);
  const forged = data.call<string>('short_encode', { ...original, shown: { ...original.shown, new: original.shown.new! - 1 } });
  for (const route of [badge, preview]) {
    expect(route('?r=' + first, 'POST').status).toBe(405);
    expect(route('?r=' + first, 'HEAD').body).toBeNull();
  }
  for (const [fragment, text] of [
    [first!, 'SAME ANSWER, ABOUT 4,641, 16 DEC 2026'], [second!, 'SAME ANSWER, ABOUT 60, 16 DEC 2026'],
    [forged, 'CHANGED AFTER SIGNING'],
    ['garbage', 'NOT PROVEN'], [data.cases[0][1], 'NOT SIGNED BY US'],
  ] as const) {
    const query = '?r=' + fragment;
    const image = badge(query);
    const page = preview(query);
    for (const result of [image, page]) {
      expect(result.status).toBe(200);
      expect(result.headers.get('cache-control')).toContain('no-store');
    }
    expect(image.headers.get('content-type')).toMatch(/^image\/svg\+xml/);
    const svg = await image.text();
    expect(svg).toContain('>before it breaks</text>');
    expect(svg).toContain('>' + text + '</text>');
    expect(svg).not.toContain(fragment);
    expect(svg).not.toContain(original.app);
    if (fragment === forged) expect(svg).toContain('fill="#ff1207"');
    if (fragment === 'garbage' || fragment === first || fragment === second) {
      expect(svg).toMatch(/<rect x="[^"]+"[^>]+fill="#ffc454"/);
    }
    expect(page.headers.get('content-type')).toMatch(/^text\/html/);
    const html = await page.text();
    expect(html).not.toContain(original.app);
    expect(html).toContain('<title>' + text + ' | Before It Breaks</title>');
    expect(html).toContain('property="og:title" content="' + text + ' | Before It Breaks"');
    expect(html).toContain('property="og:description" content="');
    expect(html).toContain('property="og:image" content="https://beforeitbreaks.vercel.app/badge.svg' + query + '"');
    expect(html).toContain('http-equiv="refresh" content="0;url=/r#' + fragment + '"');
  }
  for (const query of ['', '?r=' + first + '&r=' + second, '?r=' + 'A'.repeat(MAX_RECEIPT_LENGTH + 1), '?r=%22%3E%3Cscript%3E']) {
    expect(await badge(query).text()).toContain('>NOT PROVEN</text>');
    const html = await preview(query).text();
    expect(html).toContain('<title>NOT PROVEN | Before It Breaks</title>');
    expect(html).not.toContain('<script>');
  }
});

test('the download restores every byte of the same Rust engine', () => {
  const packed = readFileSync('web/dist/engine.bin');
  const app = readFileSync('app/assets/bib.wasm');
  expect(packed.length).toBeLessThan(app.length);
  expect(gunzipSync(packed).equals(app)).toBe(true);
});

test('signs the exact exported body with a host key', () => {
  const { call, cases, original } = data;
  const short = cases[0][1];
  expect(Buffer.from(short, 'base64url')).toHaveLength(400);
  expect(call('short_decode', short)).toEqual(original);
  expect(call('build_body', original)).toEqual([...Buffer.from(short, 'base64url').subarray(0, -64)]);
});

test('checks good, edited, unknown, dated and conflicting receipts', () => {
  const { call, cases, keys, now } = data;
  for (const [label, receipt, word] of cases) {
    const result = call<Check & { message?: string }>('check', { receipt, keys, now });
    expect(result.word, label).toBe(word);
    if (label === 'conflict') expect(result.message).toBe('this receipt does not add up');
    if (label === 'old') expect(result.madeAt).toBe(Date.UTC(2024, 1, 29));
  }
});

test('the small module agrees with the app and can change a copy of one number', () => {
  const wasm = readFileSync('web/dist/check.wasm');
  const module = new WebAssembly.Module(wasm);
  expect(WebAssembly.Module.imports(module)).toEqual([]);
  expect(WebAssembly.Module.exports(module).filter(e => e.kind === 'function').map(e => e.name).sort())
    .toEqual(['bib_alloc', 'bib_free', 'check']);
  const check = engine(wasm);
  const { call, cases, keys, now } = data;
  for (const [label, receipt] of cases) {
    const args = { receipt, keys, now };
    expect(check('check', args), label).toEqual(call('check', args));
  }
  const args = { receipt: cases[0][1], keys, now };
  expect(check('check', { ...args, changeNumber: true })).toEqual({ word: 'CHANGED AFTER SIGNING', cautions: [] });
  expect(check('check', args)).toMatchObject({ word: 'SAME ANSWER' });
}, 240_000);

test('bib verify checks the same bytes offline, with only the pinned key', () => {
  execFileSync('cargo', ['build', '--locked', '-p', 'bib-cli'], { stdio: 'inherit' });
  const bib = join(process.env.CARGO_TARGET_DIR ?? 'target', 'debug', process.platform === 'win32' ? 'bib.exe' : 'bib');
  const run = (...args: string[]) => {
    const result = spawnSync(bib, ['verify', ...args], { encoding: 'utf8' });
    expect(result.error).toBeUndefined();
    return { status: result.status, word: JSON.parse(result.stdout).word };
  };
  const { cases, keys } = data;
  const pin = ['--trusted-key', 'test-1=' + keys['test-1']];
  for (const [label, receipt, word] of cases) {
    expect(run(receipt, ...pin), label).toEqual({ status: ['good', 'old', 'different', 'cautions', 'partial', 'call'].includes(label) ? 0 : 1, word });
  }
  const conflict = data.signed({ shown: { old: 7, new: 6, counted: 7 } });
  const rejected = spawnSync(bib, ['verify', conflict, ...pin], { encoding: 'utf8' });
  expect(rejected.status).toBe(1);
  expect(JSON.parse(rejected.stdout)).toMatchObject({ word: 'NOT PROVEN', message: countConflict });
  const good = cases[0][1];
  expect(run(CHECKER_URL + good, ...pin)).toEqual({ status: 0, word: 'SAME ANSWER' });
  expect(run(good, '--trusted-key', 'test-1=' + samples().keys['test-1'])).toEqual({ status: 1, word: 'CHANGED AFTER SIGNING' });
  const dir = mkdtempSync(join(tmpdir(), 'bib-'));
  try {
    const file = join(dir, 'receipt.bin');
    const bytes = Buffer.from(good, 'base64url');
    for (const content of [bytes, bytes.subarray(1), bytes]) {
      writeFileSync(file, content);
      expect(run('--file', file, ...pin)).toEqual(content === bytes
        ? { status: 0, word: 'SAME ANSWER' }
        : { status: 1, word: 'NOT PROVEN' });
    }
  } finally {
    rmSync(dir, { recursive: true });
  }
}, 240_000);

test('refuses alternative base64 spellings and malformed inputs', () => {
  const { call, cases, original, keys, now } = data;
  const good = cases[0][1];
  expect(call<Check>('check', { receipt: good, keys, now }).word).toBe('SAME ANSWER');
  const alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_';
  const alias = good.slice(0, -1) + alphabet[alphabet.indexOf(good.at(-1)!) + 1];
  expect(Buffer.from(alias, 'base64url')).toEqual(Buffer.from(good, 'base64url'));
  for (const receipt of [alias, good + '=', good + '==', good + '\n', good.slice(0, -1), 'a'.repeat(MAX_RECEIPT_LENGTH + 1), '']) {
    expect(call('short_decode', receipt)).toHaveProperty('error');
    expect(call('check', { receipt, keys, now })).toMatchObject({ word: 'NOT PROVEN', message: expect.stringContaining('broken') });
  }
  for (const change of [{ v: 2 }, { reason: '?' }, { result: '?' }, { cautions: ['?'] }, { title: 'private title' }]) {
    expect(call('sign_text', { ...original, ...change })).toHaveProperty('error');
  }
});
