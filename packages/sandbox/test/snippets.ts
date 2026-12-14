// Small pieces of ordinary JavaScript, made with a fixed seed. The box and plain Node must give the same answer for each.

export interface Snippet {
  kind: string;
  code: string;
}

/** The same numbers every time, so a failure can be run again. */
export function dice(seed: number) {
  let state = seed >>> 0;
  const next = (): number => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 2 ** 32;
  };
  const whole = (low: number, high: number): number => low + Math.floor(next() * (high - low + 1));
  const pick = <T>(all: readonly T[]): T => all[whole(0, all.length - 1)] as T;
  const some = <T>(all: readonly T[], low: number, high: number): T[] => Array.from({ length: whole(low, high) }, () => pick(all));
  return { next, whole, pick, some };
}

const q = (value: unknown): string => JSON.stringify(value);
const PIECES = ['a', 'B', 'z', 'Z', ' ', '-', '_', '0', '9', '10', 'é', 'ß', 'İ', 'ı', 'ø', 'ñ', '漢', '👍', '👨‍👩‍👧', '́', 'ﬀ', '&', '=', '+', '%', '%20', '%zz', '/', '?', '#', '"', "'", '\\', '\n', '\t', '.', ',', ';', '$&', '$1', '<', '>', '(', ')', '~', '*', '!', 'ABC-123', 'true', 'null'];
const JIRA_DATES = ['2026-12-13T10:00:00.000+0000', '2026-12-13T10:00:00.000-0500', '2026-12-13', '2026-12-13T10:00', '2026-12-13T10:00:00Z', '2026-02-30', '2024-02-29T23:59:59.999Z', 'Dec 13, 2026', '13 Dec 2026 10:00 GMT', 'Sun, 13 Dec 2026 10:00:00 GMT', 'December 13, 2026 10:00:00', '2026-13-45', 'not a date', '', '0', '2026', '+010000-01-01T00:00:00Z', '1969-12-31T23:59:59.999Z', 'Sat, 30 Jan 2027 00:00:00 GMT'];
const ZONES = ['UTC', 'America/New_York', 'Europe/Berlin', 'Asia/Tokyo', 'Australia/Lord_Howe', 'Asia/Kolkata'];
const PLACES = ['en-US', 'en-GB', 'de-DE', 'fr-FR', 'ja-JP', 'sv-SE', 'pt-BR'];

export function makeSnippets(seed: number, each: number): Snippet[] {
  const { next, whole, pick, some } = dice(seed);
  const text = (low = 0, high = 6) => some(PIECES, low, high).join('');
  const number = () => pick([() => whole(-1000, 1000), () => next() * 10 ** whole(-8, 20), () => -next(), () => 0, () => 0.1 + 0.2, () => whole(0, 1e9) / 1e3, () => 2 ** whole(-40, 52)])();
  const time = () => whole(-2e12, 4e12);
  const words = () => q(Array.from({ length: whole(2, 9) }, () => text(1, 3)));
  const items = () => q(Array.from({ length: whole(3, 12) }, (_, i) => ({ key: `DEMO-${whole(1, 30)}`, rank: whole(1, 4), name: text(1, 3), i })));
  const query = () => pick([() => q(text(0, 8)), () => q(Object.fromEntries(Array.from({ length: whole(0, 4) }, () => [text(0, 2), text(0, 3)]))), () => q(Array.from({ length: whole(0, 4) }, () => [text(0, 2), text(0, 3)]))])();
  const address = () => {
    const hostName = pick(['a.example', 'A.Example', 'a.example:443', 'a.example:8080', 'xn--bcher-kva.example', 'bücher.example', '127.0.0.1', '[::1]', 'a b.example', '']);
    return `${pick(['https://', 'http://', 'HTTPS://', 'ftp://', '//', '/', ''])}${hostName}/${some(['a', '..', '.', 'é', '%2e', ' ', 'b c', '%zz', ''], 0, 5).join('/')}${pick(['', `?${text(0, 4)}`])}${pick(['', `#${text(0, 2)}`])}`;
  };

  const makers: Record<string, (() => string)[]> = {
    text: [
      () => `((s) => [s.length, [...s].length, s.toUpperCase(), s.toLowerCase(), s.trim(), s.at(-1), s.split('').length])(${q(text())})`,
      () => `${q(text())}.replaceAll(${q(pick(PIECES))}, ${q(text(0, 2))})`,
      () => `${q(text(2, 8))}.replace(${q(pick(PIECES))}, '[$&$\`$\\'$$]')`,
      () => `${q(text(1, 4))}.padStart(${whole(0, 20)}, ${q(text(1, 2))}) + ${q(text(1, 3))}.padEnd(${whole(0, 12)})`,
      () => `((s) => [s.slice(${whole(-5, 5)}, ${whole(-5, 9)}), s.substring(${whole(-2, 6)}, ${whole(-2, 6)}), s.indexOf(${q(pick(PIECES))}), s.lastIndexOf(${q(pick(PIECES))})])(${q(text(0, 8))})`,
      () => `${q(text())}.normalize(${q(pick(['NFC', 'NFD', 'NFKC', 'NFKD']))})`,
      () => `[encodeURIComponent(${q(text())}), encodeURI(${q(text())}), escape(${q(text())})]`,
      () => `decodeURIComponent(${q(text())})`,
      () => `new TextDecoder().decode(new TextEncoder().encode(${q(text())}))`,
      () => `atob(btoa(${q(some(['a', 'b', '1', ' ', 'ÿ'], 0, 9).join(''))}))`,
      () => `\`\${${number()}}|\${[1, [2, ${q(text(0, 2))}]]}|\${{}}|\${null}\``,
      () => `${q(text(0, 8))}.codePointAt(${whole(0, 3)}) ?? 'none'`,
    ],
    numbers: [
      () => `[${number()}, ${number()}, ${number()} * ${number()}, ${number()} % ${whole(1, 9)}]`,
      () => `(${Math.abs(number())}).toFixed(${whole(0, 8)})`,
      () => `(${number()}).toPrecision(${whole(1, 15)})`,
      () => `(${number()}).toExponential(${whole(0, 10)})`,
      () => `(${number()}).toString(${whole(2, 36)})`,
      () => `[parseInt(${q(text(0, 3))}), parseFloat(${q(`${number()}x`)}), Number(${q(pick(['0x1f', ' 12 ', '', '1e3', '1_000', '0b11', '-0', 'Infinity', '.5', '5.', '+7']))}), +${q(text(0, 2))}]`,
      () => `[Math.round(${number()}), Math.floor(${number()}), Math.trunc(${number()}), Math.sign(${number()}), Math.max(${whole(0, 9)}, ${whole(0, 9)}), Math.hypot(3, 4)]`,
      () => `[${whole(-9e8, 9e8)} | 0, ${whole(-9e8, 9e8)} >>> ${whole(0, 31)}, ${whole(-9e8, 9e8)} << ${whole(0, 31)}, ~${whole(0, 1e6)}, ${whole(0, 1e6)} ^ ${whole(0, 1e6)}]`,
      () => `String(${whole(1, 99)}n ** ${whole(1, 40)}n / ${whole(1, 999)}n)`,
      () => `[Math.sqrt(${Math.abs(number())}), Math.cbrt(${number()}), Math.fround(${number()})]`,
      () => `(${number()}).toLocaleString(${q(pick(PLACES))}, { maximumFractionDigits: ${whole(0, 5)} })`,
      () => `new Intl.NumberFormat(${q(pick(PLACES))}, { style: 'percent', minimumFractionDigits: ${whole(0, 2)} }).format(${number()})`,
    ],
    dates: [
      () => `new Date(${time()}).toISOString()`,
      () => `((t) => (Number.isNaN(t) ? 'none' : t))(Date.parse(${q(pick(JIRA_DATES))}))`,
      () => `((d) => [d.getFullYear(), d.getMonth(), d.getDate(), d.getDay(), d.getHours(), d.getMinutes(), d.getTimezoneOffset()])(new Date(${time()}))`,
      () => `new Date(${whole(1970, 2060)}, ${whole(-3, 15)}, ${whole(-5, 40)}, ${whole(0, 30)}).getTime()`,
      () => `((d) => { d.setMonth(d.getMonth() + ${whole(-14, 14)}); d.setDate(${whole(-40, 60)}); return d; })(new Date(${time()}))`,
      () => `[String(new Date(${time()})), new Date(${time()}).toUTCString(), new Date(${time()}).toDateString(), JSON.stringify({ d: new Date(${time()}) })]`,
      () => `new Date(${time()}).toLocaleDateString(${q(pick(PLACES))}, { timeZone: ${q(pick(ZONES))}, weekday: 'short', year: 'numeric', month: ${q(pick(['short', 'long', '2-digit']))}, day: 'numeric' })`,
      () => `new Date(${time()}).toLocaleString(${q(pick(PLACES))}${pick(['', `, { timeZone: ${q(pick(ZONES))} }`])})`,
      () => `new Date(${time()}).toLocaleTimeString(${pick(['', "'en-US'", "'de-DE', { hour: '2-digit', minute: '2-digit' }"])})`,
      () => `new Intl.DateTimeFormat(${q(pick(PLACES))}, { dateStyle: ${q(pick(['short', 'medium', 'full']))}, timeZone: ${q(pick(ZONES))} }).format(new Date(${time()}))`,
      () => `[typeof Date(), Date().length, Date.name, new Date(${time()}).toTimeString(), \`\${new Date(${time()})}\`, new Date(0).constructor === Date, class extends Date {}.now === Date.now]`,
      () => `Date.UTC(${whole(1970, 2100)}, ${whole(0, 11)}, ${whole(1, 28)}) / 864e5`,
    ],
    sorting: [
      () => `${words()}.sort()`,
      () => `${words()}.sort((a, b) => a.localeCompare(b))`,
      () => `${words()}.sort((a, b) => a.localeCompare(b, ${q(pick(PLACES))}, { numeric: ${pick(['true', 'false'])}, sensitivity: ${q(pick(['base', 'accent', 'variant']))} }))`,
      () => `${items()}.sort((a, b) => a.rank - b.rank).map((x) => x.i)`,
      () => `${items()}.toSorted((a, b) => b.rank - a.rank || a.key.localeCompare(b.key, undefined, { numeric: true })).map((x) => x.key)`,
      () => `${words()}.sort(new Intl.Collator(${q(pick(PLACES))}).compare).reverse()`,
      () => `[${Array.from({ length: whole(3, 12) }, number).join(', ')}].sort((a, b) => a - b)`,
      () => `[${Array.from({ length: whole(3, 12) }, number).join(', ')}, undefined, null].sort()`,
      () => `Object.keys(${q(Object.fromEntries(Array.from({ length: 6 }, () => [pick([text(1, 2), String(whole(0, 20))]), 1])))})`,
    ],
    lists: [
      () => `${items()}.reduce((all, x) => ({ ...all, [x.key]: (all[x.key] ?? 0) + 1 }), {})`,
      () => `Object.entries(Object.groupBy(${items()}, (x) => x.rank)).map(([k, v]) => k + v.length)`,
      () => `[...new Set(${items()}.map((x) => x.key))]`,
      () => `[...new Map(${items()}.map((x) => [x.key, x.i])).entries()]`,
      () => `[1, [2, [3, [4]]]].flat(${whole(0, 4)}).concat(${items()}.flatMap((x) => [x.i, x.rank]))`,
      () => `((a) => { a.splice(${whole(-3, 5)}, ${whole(0, 3)}, 'x', 'y'); a.copyWithin(0, ${whole(0, 3)}); return [a, a.findLast((x) => typeof x === 'object')?.i, a.at(-2)]; })(${items()})`,
      () => `(({ a, b: { c = 5, ...rest } = {}, ...others }) => [a, c, rest, others])(${q({ a: text(0, 2), b: { d: whole(0, 9), e: null }, f: [1] })})`,
      () => `JSON.parse(JSON.stringify(${items()}, (k, v) => (k === 'name' ? undefined : v), ${whole(0, 4)}))`,
      () => `JSON.stringify(${q({ [text(0, 2)]: text(0, 4), n: whole(0, 99) })}, null, ${whole(0, 3)})`,
      () => `structuredClone({ a: new Date(${time()}), b: [${number()}] })`,
      () => `Array.from(new Uint8Array([${some([0, 1, 255, 256, -1, 300], 1, 6).join(', ')}]))`,
    ],
    patterns: [
      () => `${q(text(1, 9))}.match(/\\p{L}+/gu)`,
      () => `[...${q(`a=1&b=${whole(0, 99)}&c=${text(0, 2)}`)}.matchAll(/(?<name>\\w+)=(?<value>[^&]*)/g)].map((m) => [m.index, m.groups.name, m.groups.value])`,
      () => `${q(text(1, 9))}.split(/[\\s,;-]+/)`,
      () => `${q(`DEMO-${whole(1, 999)} and X-${whole(1, 9)}`)}.replace(/([A-Z]+)-(\\d+)/g, (all, p, n, at) => [n, p, at].join('|'))`,
      () => `/^(?!.*--)(?=.{1,20}$)[a-z0-9-]+(?<!-)$/i.test(${q(text(1, 4))})`,
      () => `${q(text(1, 8))}.search(/${pick(['[^a-z]', '\\\\d', '\\\\W', '.$', '(?<=a).'])}/iu)`,
      () => `((r) => [r.exec(${q(text(2, 8))})?.index, r.lastIndex, r.flags, r.source])(/${pick(['a', '\\\\s', '[A-Z]'])}/${pick(['g', 'y', 'giu', 'gs'])})`,
      () => `${q(`${text(1, 3)}\n${text(1, 3)}`)}.replace(/^/gm, '> ')`,
    ],
    addresses: [
      () => `((u) => [u.href, u.origin, u.host, u.pathname, u.search, u.hash, [...u.searchParams]])(new URL(${q(address())}, 'https://base.example/x/y?z=1'))`,
      () => `((u) => { u.searchParams.set(${q(text(1, 2))}, ${q(text(0, 3))}); u.searchParams.append('b', ${q(text(0, 3))}); return u.toString(); })(new URL('https://a.example/p?${pick(['', 'a=1', 'b=%20&b=2', 'x'])}'))`,
      () => `((u) => { const p = u.searchParams; u.search = ${q(`?${text(0, 4)}`)}; u.pathname = ${q(text(0, 3))}; u.hash = ${q(text(0, 2))}; return [u.href, p.toString(), p.size]; })(new URL('https://a.example/p?a=1'))`,
      () => `URL.canParse(${q(address())})`,
    ],
    queries: [
      () => `new URLSearchParams(${query()}).toString()`,
      () => `[...new URLSearchParams(${query()})]`,
      () => `((p) => { p.append('b', ${q(text(0, 2))}); p.set('a', ${q(text(0, 3))}); p.delete('c'); p.sort(); return [p.toString(), p.get('a'), p.getAll('b'), p.has('c'), p.size]; })(new URLSearchParams(${query()}))`,
      () => `Object.fromEntries(new URLSearchParams(${q(`a=1&b=${encodeURIComponent(text(0, 3))}&a=2&c`)}))`,
      () => `((p) => { const all = []; p.forEach((v, k, me) => all.push(k + v + (me === p))); return [all, [...p.keys()], [...p.values()], String(p)]; })(new URLSearchParams(${query()}))`,
    ],
    promises: [
      () => `await Promise.all([${some(['1', 'Promise.resolve(2)', '(async () => 3)()', 'null'], 1, 5).join(', ')}])`,
      () => `(await Promise.allSettled([${some(['1', "Promise.reject(new TypeError('no'))", 'Promise.resolve()'], 1, 4).join(', ')}])).map((r) => [r.status, r.value, r.reason?.name])`,
      () => `await (async () => { const seen = []; setTimeout(() => seen.push('t${whole(1, 9)}'), ${whole(5, 9)}); setTimeout(() => seen.push('first'), 1); queueMicrotask(() => seen.push('micro')); await null; seen.push('after'); await new Promise((r) => setTimeout(r, 30)); return seen; })()`,
      () => `await (async () => { const out = []; for await (const x of (async function* () { yield ${whole(0, 9)}; yield Promise.resolve(${whole(0, 9)}); })()) out.push(x); return out; })()`,
      () => `await Promise.race([new Promise((r) => setTimeout(() => r('slow'), 40)), Promise.resolve('fast')])`,
      () => `await Promise.any([Promise.reject(1), Promise.resolve(${whole(0, 9)})]).finally(() => 5)`,
      () => `await (async () => { try { await Promise.reject(new RangeError(${q(text(0, 2))})); } catch (e) { return [e.name, e.message, e instanceof RangeError]; } finally { await 0; } })()`,
    ],
    classes: [
      () => `(() => { class A { #x = ${whole(0, 9)}; static n = 1; get x() { return this.#x; } set x(v) { this.#x = v * 2; } up() { return ++this.#x + A.n; } } class B extends A { up() { return super.up() * 10; } } const b = new B(); b.x = ${whole(1, 9)}; return [b.up(), b.x, b instanceof A, B.name, Object.keys(b)]; })()`,
      () => `(() => { class List { constructor(a) { this.a = a; } *[Symbol.iterator]() { yield* this.a; } get [Symbol.toStringTag]() { return 'List'; } } const l = new List(${words()}); return [[...l].length, String(l), Math.max(...new List([1, ${whole(0, 9)}]))]; })()`,
      () => `(() => { const o = { a: 1, get b() { return this.a + 1; }, ['c' + ${whole(0, 9)}]() { return super.toString === Object.prototype.toString; } }; return [o.b, Object.keys(o), { ...o }.b]; })()`,
      () => `(() => { class Mine extends Error { name = 'Mine'; constructor(m, o) { super(m, o); this.code = ${whole(0, 9)}; } } try { throw new Mine(${q(text(0, 2))}, { cause: 'c' }); } catch (e) { return [String(e), e.code, e.cause, e instanceof Mine]; } })()`,
      () => `(() => { function* count(n) { let i = 0; while (i < n) { const r = yield i++; if (r) return r; } } const g = count(5); return [g.next().value, g.next().value, g.next('stop'), g.next()]; })()`,
      () => `(() => { label: for (let i = 0; i < 5; i++) { for (let j = 0; j < 5; j++) { if (i * j === ${whole(0, 12)}) break label; if (j > i) continue label; } } let x = null; x ??= 5; x &&= x + 1; return [x, x?.y?.z, typeof x, void 0]; })()`,
      () => `(() => { const log = []; const p = new Proxy({ a: 1 }, { get: (t, k) => (log.push(String(k)), t[k] ?? 'none') }); return [p.a, p.b, 'a' in p, log]; })()`,
    ],
  };

  const snippets: Snippet[] = [];
  for (const [kind, all] of Object.entries(makers)) {
    // Every maker at least once, then more by chance.
    for (let i = 0; i < Math.max(each, all.length); i++) snippets.push({ kind, code: (all[i] ?? pick(all))() });
  }
  return snippets;
}
