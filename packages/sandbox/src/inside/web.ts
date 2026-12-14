/// <reference lib="es2024.string" />
// This file runs INSIDE the box. See tagger.ts for the rules: each function is turned into text and stands on its own.

/** `URLSearchParams` written from the URL standard. The engine's own copy drops values it was given as an object. */
export function addUrls(globals: Record<string, unknown>): void {
  type Pair = [string, string];
  type UrlLike = { search: string; href: string };
  const clean = (value: unknown): string => String(value).toWellFormed();

  const decode = (text: string): string => {
    const spaced = text.replaceAll('+', ' ');
    if (!spaced.includes('%')) return spaced;
    try {
      return decodeURIComponent(spaced);
    } catch {
      // A broken code is kept as it is, and bytes that are no letter become the sign for that.
      const bytes: number[] = [];
      for (const part of spaced.split(/(%[0-9a-f]{2})/i)) {
        if (/^%[0-9a-f]{2}$/i.test(part)) bytes.push(parseInt(part.slice(1), 16));
        else bytes.push(...new TextEncoder().encode(part));
      }
      return new TextDecoder('utf-8', { ignoreBOM: true }).decode(new Uint8Array(bytes));
    }
  };
  const encode = (text: string): string =>
    encodeURIComponent(text)
      .replace(/[!'()~]/g, (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`)
      .replaceAll('%20', '+');
  const read = (text: string): Pair[] =>
    text
      .split('&')
      .filter((part) => part !== '')
      .map((part) => {
        const at = part.indexOf('=');
        return at < 0 ? [decode(part), ''] : [decode(part.slice(0, at)), decode(part.slice(at + 1))];
      });
  const need = (given: number, wanted: number): void => {
    if (given < wanted) throw new TypeError(wanted === 1 ? 'The "name" argument must be specified' : 'The "name" and "value" arguments must be specified');
  };

  class URLSearchParams {
    #pairs: Pair[] = [];
    #url: UrlLike | undefined;

    constructor(init?: unknown) {
      if (init === undefined) return;
      if ((typeof init === 'object' && init !== null) || typeof init === 'function') {
        const source = init as Record<string | symbol, unknown>;
        const iterator = source[Symbol.iterator];
        if (iterator !== undefined && iterator !== null) {
          if (typeof iterator !== 'function') throw new TypeError('Query pairs must be iterable');
          for (const pair of init as Iterable<unknown>) {
            if (pair === null || (typeof pair !== 'object' && typeof pair !== 'function') || !(Symbol.iterator in pair)) {
              throw new TypeError('Each query pair must be an iterable [name, value] tuple');
            }
            const parts = [...(pair as Iterable<unknown>)];
            if (parts.length !== 2) throw new TypeError('Each query pair must be an iterable [name, value] tuple');
            this.#pairs.push([clean(parts[0]), clean(parts[1])]);
          }
          return;
        }
        for (const key of Reflect.ownKeys(source)) {
          if (!Reflect.getOwnPropertyDescriptor(source, key)?.enumerable) continue;
          if (typeof key === 'symbol') throw new TypeError('Cannot convert a Symbol value to a string');
          const name = clean(key);
          const value = clean(source[key]);
          const same = this.#pairs.find((pair) => pair[0] === name);
          if (same) same[1] = value;
          else this.#pairs.push([name, value]);
        }
        return;
      }
      const text = clean(init);
      this.#pairs = read(text.startsWith('?') ? text.slice(1) : text);
    }

    static of(url: UrlLike): URLSearchParams {
      const params = new URLSearchParams(url.search);
      params.#url = url;
      return params;
    }
    static refresh(params: URLSearchParams, search: string): void {
      params.#pairs = read(search.startsWith('?') ? search.slice(1) : search);
    }
    #changed(): void {
      if (this.#url) setSearch(this.#url, this.toString());
    }

    get size(): number {
      return this.#pairs.length;
    }
    append(name: unknown, value: unknown): void {
      need(arguments.length, 2);
      this.#pairs.push([clean(name), clean(value)]);
      this.#changed();
    }
    delete(name: unknown, value?: unknown): void {
      need(arguments.length, 1);
      const [n, v] = [clean(name), value === undefined ? undefined : clean(value)];
      this.#pairs = this.#pairs.filter((pair) => pair[0] !== n || (v !== undefined && pair[1] !== v));
      this.#changed();
    }
    get(name: unknown): string | null {
      need(arguments.length, 1);
      const n = clean(name);
      return this.#pairs.find((pair) => pair[0] === n)?.[1] ?? null;
    }
    getAll(name: unknown): string[] {
      need(arguments.length, 1);
      const n = clean(name);
      return this.#pairs.filter((pair) => pair[0] === n).map((pair) => pair[1]);
    }
    has(name: unknown, value?: unknown): boolean {
      need(arguments.length, 1);
      const [n, v] = [clean(name), value === undefined ? undefined : clean(value)];
      return this.#pairs.some((pair) => pair[0] === n && (v === undefined || pair[1] === v));
    }
    set(name: unknown, value: unknown): void {
      need(arguments.length, 2);
      const [n, v] = [clean(name), clean(value)];
      const at = this.#pairs.findIndex((pair) => pair[0] === n);
      if (at < 0) this.#pairs.push([n, v]);
      else this.#pairs = this.#pairs.filter((pair, i) => i <= at || pair[0] !== n).map((pair, i) => (i === at ? [n, v] : pair));
      this.#changed();
    }
    sort(): void {
      this.#pairs.sort((a, b) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0));
      this.#changed();
    }
    forEach(callback: (value: string, name: string, params: URLSearchParams) => void, self?: unknown): void {
      if (typeof callback !== 'function') throw new TypeError('The "callback" argument must be of type function.');
      for (let i = 0; i < this.#pairs.length; i++) {
        const [name, value] = this.#pairs[i] as Pair;
        callback.call(self, value, name, this);
      }
    }
    *entries(): Generator<Pair> {
      for (let i = 0; i < this.#pairs.length; i++) yield [...(this.#pairs[i] as Pair)];
    }
    *keys(): Generator<string> {
      for (let i = 0; i < this.#pairs.length; i++) yield (this.#pairs[i] as Pair)[0];
    }
    *values(): Generator<string> {
      for (let i = 0; i < this.#pairs.length; i++) yield (this.#pairs[i] as Pair)[1];
    }
    [Symbol.iterator](): Generator<Pair> {
      return this.entries();
    }
    toString(): string {
      return this.#pairs.map(([name, value]) => `${encode(name)}=${encode(value)}`).join('&');
    }
    get [Symbol.toStringTag](): string {
      return 'URLSearchParams';
    }
  }

  // One `searchParams` for each address, kept in step with it in both directions.
  const { of, refresh } = URLSearchParams;
  Reflect.deleteProperty(URLSearchParams, 'of');
  Reflect.deleteProperty(URLSearchParams, 'refresh');
  const url = (globals.URL as { prototype: object }).prototype;
  const linked = new WeakMap<object, URLSearchParams>();
  const accessor = (name: string): { get: (this: unknown) => string; set: (this: unknown, value: string) => void } =>
    Reflect.getOwnPropertyDescriptor(url, name) as never;
  const search = accessor('search');
  const href = accessor('href');
  const setSearch = (target: UrlLike, text: string): void => search.set.call(target, text);
  for (const [name, own] of [['search', search], ['href', href]] as const) {
    Object.defineProperty(url, name, {
      configurable: true,
      enumerable: true,
      get(this: object) {
        return own.get.call(this);
      },
      set(this: object, value: string) {
        own.set.call(this, value);
        const params = linked.get(this);
        if (params) refresh(params, search.get.call(this));
      },
    });
  }
  Object.defineProperty(url, 'searchParams', {
    configurable: true,
    enumerable: true,
    get(this: UrlLike) {
      let params = linked.get(this);
      if (!params) linked.set(this, (params = of(this)));
      return params;
    },
  });
  globals.URLSearchParams = URLSearchParams;
}

/** The languages of the world: the engine has none of them, so the host's own `Intl` answers, one plain question at a time. */
export function addLanguages(
  globals: Record<string, unknown>,
  ask: (job: string) => string,
  compareText: (collator: string, a: string, b: string) => number,
  missing: (what: string) => unknown,
  refuser: (what: string) => () => never,
  maxText: number,
): void {
  const { parse, stringify } = JSON;
  const optionNames = ['localeMatcher', 'calendar', 'numberingSystem', 'hour12', 'hourCycle', 'timeZone', 'weekday', 'era', 'year', 'month', 'day',
    'dayPeriod', 'hour', 'minute', 'second', 'fractionalSecondDigits', 'timeZoneName', 'formatMatcher', 'dateStyle', 'timeStyle', 'style', 'currency',
    'currencyDisplay', 'currencySign', 'unit', 'unitDisplay', 'notation', 'compactDisplay', 'useGrouping', 'signDisplay', 'minimumIntegerDigits',
    'minimumFractionDigits', 'maximumFractionDigits', 'minimumSignificantDigits', 'maximumSignificantDigits', 'roundingIncrement', 'roundingMode',
    'roundingPriority', 'trailingZeroDisplay', 'numeric', 'caseFirst', 'usage', 'sensitivity', 'ignorePunctuation', 'collation', 'type'];

  const locale = (given: unknown): string[] => {
    if (given === undefined) return [];
    if (given === null) throw new TypeError('Cannot convert undefined or null to object');
    const all = typeof given === 'string' ? [given] : Array.from(given as ArrayLike<unknown>, (one) => String(one));
    for (const one of all) if (one.length > 100) throw new RangeError('Incorrect locale information provided');
    return all;
  };
  const options = (given: unknown): Record<string, unknown> => {
    const out: Record<string, unknown> = { __proto__: null };
    if (given === undefined) return out;
    if (given === null) throw new TypeError('Cannot convert undefined or null to object');
    for (const name of optionNames) {
      const value = (given as Record<string, unknown>)[name];
      if (value === undefined) continue;
      const plain = typeof value === 'number' || typeof value === 'boolean' ? value : String(value);
      // No real value is this long, and Node throws the same kind of error for a value that is not real.
      if (typeof plain === 'string' && plain.length > 100) throw new RangeError(`Value out of range for Intl options property ${name}`);
      out[name] = plain;
    }
    return out;
  };
  const noBigInt = refuser('Intl with a BigInt');
  /** Numbers go over as text, so -0, NaN and Infinity arrive as they are. */
  const number = (value: unknown): string => {
    if (typeof value === 'bigint') return noBigInt();
    const n = Number(value);
    return n === 0 && 1 / n < 0 ? '-0' : String(n);
  };
  const tooLong = refuser(`Intl with more than ${maxText} characters`);
  const measure = (args: string[]): void => {
    let size = args.length;
    for (let i = 0; i < args.length; i++) size += (args[i] as string).length;
    if (size > maxText) tooLong();
  };
  const call = (type: string, method: string, locales: string[], settings: Record<string, unknown>, args: string[]): unknown => {
    measure(args);
    const reply = parse(ask(stringify({ __proto__: null, type, method, locales, options: settings, args }))) as { value?: unknown; error?: string; message?: string };
    if (reply.error !== undefined) throw reply.error === 'RangeError' ? new RangeError(reply.message) : new TypeError(reply.message);
    return reply.value;
  };
  const time = (value: unknown): string => number(value === undefined ? Date.now() : value);

  /** Sorting asks this thousands of times, so it skips the long way. The host answers NaN when something is wrong with the question. */
  const compare = (a: string, b: string, locales: string[], settings: Record<string, unknown> | undefined): number => {
    const collator = settings === undefined && locales.length === 0 ? '' : stringify([locales, settings ?? {}]);
    measure([a, b]);
    const order = compareText(collator, a, b);
    return order === order ? order : (call('Collator', 'compare', locales, settings ?? {}, [a, b]) as number);
  };

  type Method = (call: (method: string, args: string[]) => unknown) => (...args: unknown[]) => unknown;
  const define = (type: string, newless: boolean, methods: Record<string, Method>): unknown => {
    const maker = function (this: unknown, given?: unknown, settings?: unknown): object {
      if (new.target === undefined && !newless) throw new TypeError(`Constructor Intl.${type} requires 'new'`);
      const [l, o] = [locale(given), options(settings)];
      // Asked now, so a wrong option fails here, as it does in Node.
      call(type, 'resolvedOptions', l, o, []);
      const self = Object.create(new.target === undefined ? maker.prototype : (new.target as { prototype: object }).prototype) as Record<string, unknown>;
      for (const [name, method] of Object.entries(methods)) {
        Object.defineProperty(self, name, { value: method((n, args) => (n === 'compare' ? compare(args[0] as string, args[1] as string, l, o) : call(type, n, l, o, args))), writable: true, configurable: true });
      }
      return self;
    };
    Object.defineProperty(maker, 'name', { value: type });
    return maker;
  };
  const resolved: Method = (go) => () => go('resolvedOptions', []);
  const Intl: Record<string, unknown> = {
    DateTimeFormat: define('DateTimeFormat', true, {
      format: (go) => (date) => go('format', [time(date)]),
      formatToParts: (go) => (date) => go('formatToParts', [time(date)]),
      resolvedOptions: resolved,
    }),
    NumberFormat: define('NumberFormat', true, {
      format: (go) => (n) => go('format', [number(n)]),
      formatToParts: (go) => (n) => go('formatToParts', [number(n)]),
      resolvedOptions: resolved,
    }),
    Collator: define('Collator', true, {
      compare: (go) => (a, b) => go('compare', [String(a), String(b)]),
      resolvedOptions: resolved,
    }),
    PluralRules: define('PluralRules', false, { select: (go) => (n) => go('select', [number(n)]), resolvedOptions: resolved }),
    RelativeTimeFormat: define('RelativeTimeFormat', false, {
      format: (go) => (n, unit) => go('format', [number(n), String(unit)]),
      resolvedOptions: resolved,
    }),
    ListFormat: define('ListFormat', false, {
      format: (go) => (list) => {
        const words = list === undefined ? [] : [...(list as Iterable<unknown>)];
        if (words.some((word) => typeof word !== 'string')) throw new TypeError('Iterable yielded a value that is not a string');
        return go('format', words as string[]);
      },
      resolvedOptions: resolved,
    }),
  };
  for (const name of ['Segmenter', 'DisplayNames', 'Locale', 'DurationFormat', 'getCanonicalLocales', 'supportedValuesOf']) {
    Object.defineProperty(Intl, name, { configurable: true, get: () => missing(`Intl.${name}`) });
  }
  for (const name of ['DateTimeFormat', 'NumberFormat', 'Collator', 'PluralRules', 'RelativeTimeFormat', 'ListFormat']) {
    Object.defineProperty(Intl[name], 'supportedLocalesOf', { configurable: true, get: () => missing(`Intl.${name}.supportedLocalesOf`) });
  }
  Object.defineProperty(Intl, Symbol.toStringTag, { value: 'Intl', configurable: true });
  Object.defineProperty(globals, 'Intl', { value: Intl, writable: true, configurable: true });

  // Without these the engine answers in the wrong order or the wrong format and says nothing.
  const own = (proto: object, name: string, fn: (this: unknown, ...args: never[]) => unknown): void => {
    Object.defineProperty(fn, 'name', { value: name });
    Object.defineProperty(proto, name, { value: fn, writable: true, configurable: true });
  };
  const getTime = Date.prototype.getTime;
  for (const name of ['toLocaleString', 'toLocaleDateString', 'toLocaleTimeString']) {
    own(Date.prototype, name, function (this: unknown, given?: unknown, settings?: unknown) {
      return call('Date', name, locale(given), options(settings), [number(getTime.call(this as Date))]);
    });
  }
  // Forge runs in UTC, and there a date in words ends with the name of its zone. The engine leaves the name out.
  for (const name of ['toString', 'toTimeString'] as const) {
    const plain = Date.prototype[name];
    own(Date.prototype, name, function (this: unknown) {
      const words = plain.call(this as Date);
      return words.endsWith(' GMT+0000') ? `${words} (Coordinated Universal Time)` : words;
    });
  }
  // `Date()` without `new` gives the same words.
  const RealDate = Date;
  // A handler with no prototype: a trap that the maker's code puts on every object must not become a trap here.
  const NewDate = new Proxy(RealDate, { __proto__: null, apply: () => new RealDate().toString() } as ProxyHandler<DateConstructor>);
  Object.defineProperty(RealDate.prototype, 'constructor', { value: NewDate, writable: true, configurable: true });
  Object.defineProperty(globals, 'Date', { value: NewDate, writable: true, configurable: true });
  const valueOf = Number.prototype.valueOf;
  own(Number.prototype, 'toLocaleString', function (this: unknown, given?: unknown, settings?: unknown) {
    return call('NumberFormat', 'format', locale(given), options(settings), [number(valueOf.call(this))]);
  });
  own(BigInt.prototype, 'toLocaleString', refuser('BigInt.toLocaleString'));
  const textOf = (self: unknown, name: string): string => {
    if (self === undefined || self === null) throw new TypeError(`String.prototype.${name} called on null or undefined`);
    return String(self);
  };
  own(String.prototype, 'localeCompare', function (this: unknown, that?: unknown, given?: unknown, settings?: unknown) {
    return compare(textOf(this, 'localeCompare'), String(that), locale(given), settings === undefined ? undefined : options(settings));
  });
  for (const name of ['toLocaleUpperCase', 'toLocaleLowerCase']) {
    own(String.prototype, name, function (this: unknown, given?: unknown) {
      return call('String', name, locale(given), options(undefined), [textOf(this, name)]);
    });
  }
}
