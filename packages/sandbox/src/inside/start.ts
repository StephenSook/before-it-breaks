// This file runs INSIDE the box. See tagger.ts for the rules: each function is turned into text and stands on its own.
import type { Limits, Refusal } from '@bib/contracts';
import type { makeStandIns } from './forge.ts';
import type { makeTagger } from './tagger.ts';
import type { addLanguages, addUrls } from './web.ts';

/** The only functions of ours that the box can call. The maker's code never holds one: they live in this function only. */
export interface Hands {
  line(text: string): void;
  refuse(reason: Refusal['reason'], detail: string, method: string, path: string): void;
  stop(limit: keyof Limits): void;
  ask(id: number, method: string, path: string, as: 'user' | 'app', body: string | null): void;
  done(state: 'ok' | 'threw', text: string, message: string): void;
  kind(value: object): string;
  intl(job: string): string;
  compare(collator: string, a: string, b: string): number;
}

export interface Setup {
  seed: number;
  factory: boolean;
  limits: Limits;
  maxPath: number;
  maxMethod: number;
  /** The headers of an answer that get through to here. */
  answerHeaders: readonly string[];
  maxText: number;
}

export interface Parts {
  makeTagger: typeof makeTagger;
  makeStandIns: typeof makeStandIns;
  addUrls: typeof addUrls;
  addLanguages: typeof addLanguages;
}

/** What the host holds. It calls these and nothing else. */
export interface Controls {
  standIns: Record<string, Record<string, unknown>>;
  /** The names of every stand-in, as JSON. */
  names(): string;
  run(namespace: object, name: string, args: string): void;
  answer(id: number, kind: 'ok' | 'refused' | 'failed', status: number, headers: string, body: string): void;
  /** Runs the timer that is due first. False when there is none. */
  tick(): boolean;
  /** Writes down every refusal that is still owed. It comes last, whatever ended the run. */
  settle(): void;
  describe(error: unknown): string;
}

export function start(hands: Hands, setup: Setup, parts: Parts): Controls {
  const globals = globalThis as unknown as Record<string, unknown>;
  const { limits } = setup;
  // Taken now, before any of the maker's code has run.
  const { parse, stringify } = JSON;
  const { apply, getOwnPropertyDescriptor: describeOwn } = Reflect;
  const { defineProperty, hasOwn, keys, entries, create } = Object;
  const text = String;
  const later = Promise;
  const slice = (value: string, length: number): string => (value.length > length ? apply(cut, value, [0, length]) + '...' : value);
  const cut = String.prototype.slice as (...args: unknown[]) => string;
  const small = String.prototype.toLowerCase as (...args: unknown[]) => string;

  /** Ends the run. The engine stops this loop at its next check, and no code can catch that. */
  const halt = (limit: keyof Limits): never => {
    hands.stop(limit);
    for (;;);
  };

  class NotInTheBox extends Error {
    override name = 'NotInTheBox';
  }
  // Every refusal is written down, whatever the maker's code does to stop it. Reading a detail can run that code, so each
  // detail is read inside a try. And the code can call us when there is hardly any stack left, and catch the error. So
  // every function of ours that it can call is behind `guard`: what is owed goes up first, under its own reason, and comes
  // down only when the call did its work or a record was made. `settle` writes down what is left, when the run ends.
  type Owed = 'other-site' | 'bad-path' | 'storage' | 'missing-part';
  const owed = { __proto__: null, 'other-site': 0, 'bad-path': 0, storage: 0, 'missing-part': 0 } as unknown as Record<Owed, number>;
  let recorded = 0;
  const guard = <A extends unknown[], R>(reason: Owed, fn: (...args: A) => R) =>
    (...args: A): R => {
      owed[reason]++;
      const before = recorded;
      try {
        const out = apply(fn, undefined, args) as R;
        owed[reason]--;
        return out;
      } catch (error) {
        if (recorded !== before) owed[reason]--;
        throw error;
      }
    };
  const settle = (): void => {
    for (const reason in owed) {
      if (owed[reason as Owed] === 0) continue;
      owed[reason as Owed] = 0;
      record(reason as Owed, 'a call that was made with no stack left', '', '');
    }
  };
  const record = (reason: Refusal['reason'], detail: string, method: string, path: string): void => {
    hands.refuse(reason, slice(detail, 300), slice(method, 20), slice(path, 300));
    recorded++;
  };
  const tell = (read: () => unknown): string => {
    try {
      return text(read());
    } catch {
      return 'unreadable';
    }
  };
  const note = (reason: Refusal['reason'], what: string): void => record(reason, what, '', '');
  const refuse = (reason: Refusal['reason'], what: string): never => {
    note(reason, what);
    throw new NotInTheBox(`${slice(what, 300)} is not in the sealed box`);
  };
  /** Writes down a call that does not go out. */
  const refuseCall = (reason: 'other-site' | 'bad-path', detail: string, address: () => unknown, options: unknown): void => {
    const method = tell(() => {
      const wanted = (options as { method?: unknown } | null | undefined)?.method;
      return wanted === undefined ? 'GET' : wanted;
    });
    record(reason, detail, method, tell(address));
  };
  const notJira = (address: () => unknown, options: unknown): never => {
    refuseCall('other-site', 'Only calls to Jira go out.', address, options);
    throw new NotInTheBox('A call to anything but Jira is not in the sealed box');
  };
  const badPath = (address: () => unknown, options: unknown): void => refuseCall('bad-path', 'The address was not made with the route tag.', address, options);
  const missing = (what: string): unknown => {
    const no = (name?: string | symbol): never => refuse('missing-part', name === undefined ? what : `${what}.${text(name)}`);
    const named = guard('missing-part', (_: object, name: string | symbol): never => no(name));
    const whole = guard('missing-part', (): never => no());
    // Every way to use a value. Only `typeof` and passing it on say nothing. The handlers here have no prototype: a trap
    // that the maker's code puts on every object must not become a trap of ours.
    return new Proxy(function () {}, {
      __proto__: null,
      apply: whole, construct: whole, get: named, set: named, has: named, deleteProperty: named, defineProperty: named, getOwnPropertyDescriptor: named,
      ownKeys: whole, getPrototypeOf: whole, setPrototypeOf: whole, isExtensible: whole, preventExtensions: whole,
    } as ProxyHandler<() => void>);
  };
  /** A global that Node has and the box has not. It names itself as soon as somebody looks, also with `typeof`. */
  const missingGlobal = (name: string): void => {
    defineProperty(globals, name, {
      configurable: true,
      get: guard('missing-part', () => refuse('missing-part', name)),
      set: (value: unknown) => defineProperty(globals, name, { value, writable: true, configurable: true }),
    });
  };
  const give = (name: string, value: unknown): void => {
    defineProperty(globals, name, { value, writable: true, configurable: true });
  };

  // --- What the maker's code prints ---------------------------------------------------------------------------------
  const printable = (value: unknown): string => {
    if (typeof value === 'string') return value;
    if (typeof value === 'function') return '[function]';
    return typeof value === 'object' && value !== null ? `[${hands.kind(value)}]` : text(value);
  };
  const print = (level: string) =>
    (...values: unknown[]): void => {
      let line = `${level}:`;
      for (let i = 0; i < values.length && line.length < 1000; i++) line += ` ${slice(printable(values[i]), 400)}`;
      hands.line(slice(line, 1000));
    };
  const quiet = (): void => {};
  give('console', {
    log: print('log'), info: print('info'), warn: print('warn'), error: print('error'), debug: print('debug'), trace: print('trace'), dir: print('dir'),
    table: print('table'), group: print('group'), groupCollapsed: print('group'), groupEnd: quiet, time: quiet, timeEnd: quiet, timeLog: quiet,
    count: quiet, countReset: quiet,
    assert: (ok: unknown, ...values: unknown[]) => {
      if (!ok) apply(print('assert'), undefined, values);
    },
  });

  // --- Time that stands still, and chance that is always the same ---------------------------------------------------
  // The clock never moves, so a timer is due as soon as the code has nothing else to do, in the order of its wait.
  interface Timer {
    id: number;
    due: number;
    turn: number;
    every: boolean;
    ms: number;
    callback: (...args: unknown[]) => unknown;
    args: unknown[];
  }
  const timers = create(null) as Record<number, Timer>;
  let [timerId, turn, clock] = [0, 0, 0];
  const wait = (ms: unknown): number => {
    const n = Number(ms);
    return n >= 1 && n <= 2 ** 31 - 1 ? n : 1;
  };
  const arm = (timer: Timer): void => {
    if (++turn > limits.maxTimers) halt('maxTimers');
    timer.turn = turn;
    timers[timer.id] = timer;
  };
  class Timeout {
    #timer: Timer;
    constructor(timer: Timer) {
      this.#timer = timer;
    }
    ref(): this {
      return this;
    }
    unref(): this {
      return this;
    }
    hasRef(): boolean {
      return true;
    }
    refresh(): this {
      const timer = this.#timer;
      timer.due = clock + timer.ms;
      arm(timer);
      return this;
    }
    close(): this {
      delete timers[this.#timer.id];
      return this;
    }
    [Symbol.toPrimitive](): number {
      return this.#timer.id;
    }
  }
  const set = (callback: unknown, ms: number, every: boolean, args: unknown[]): Timeout => {
    if (typeof callback !== 'function') throw new TypeError('The "callback" argument must be of type function.');
    const timer: Timer = { id: ++timerId, due: clock + ms, turn: 0, every, ms, callback: callback as Timer['callback'], args };
    arm(timer);
    return new Timeout(timer);
  };
  const clear = (timer: unknown): void => {
    if (timer === undefined || timer === null) return;
    const id = Number(timer);
    if (hasOwn(timers, id)) delete timers[id];
  };
  give('setTimeout', (callback: unknown, ms?: unknown, ...args: unknown[]) => set(callback, wait(ms), false, args));
  give('setInterval', (callback: unknown, ms?: unknown, ...args: unknown[]) => set(callback, wait(ms), true, args));
  give('setImmediate', (callback: unknown, ...args: unknown[]) => set(callback, 0, false, args));
  give('clearTimeout', clear);
  give('clearInterval', clear);
  give('clearImmediate', clear);
  const tick = (): boolean => {
    let next: Timer | undefined;
    for (const id in timers) {
      const timer = timers[id] as Timer;
      if (next === undefined || timer.due < next.due || (timer.due === next.due && timer.turn < next.turn)) next = timer;
    }
    if (next === undefined) return false;
    delete timers[next.id];
    clock = next.due;
    if (next.every) {
      next.due = clock + next.ms;
      arm(next);
    }
    apply(next.callback, undefined, next.args);
    return true;
  };

  // sfc32: small, well spread, and the same numbers for the same seed on every machine.
  const { floor } = Math;
  let [a, b, c, d] = [0x9e3779b9, 0x243f6a88, 0xb7e15162, setup.seed | 0];
  // The upper half of a large seed counts too.
  b ^= floor(setup.seed / 2 ** 32) | 0;
  const next32 = (): number => {
    const t = (((a + b) | 0) + d) | 0;
    d = (d + 1) | 0;
    a = b ^ (b >>> 9);
    b = (c + (c << 3)) | 0;
    c = (c << 21) | (c >>> 11);
    c = (c + t) | 0;
    return t >>> 0;
  };
  for (let i = 0; i < 15; i++) next32();
  const random = { random: () => (next32() * 2 ** 21 + (next32() >>> 11)) / 2 ** 53 }.random;
  defineProperty(Math, 'random', { value: random, writable: true, configurable: true });

  // --- The outside, as far as the box has one -----------------------------------------------------------------------
  // We don't know the app's own settings, so reading one is written down. Asking for it still gives `undefined`, as Node does.
  type Settings = Record<string | symbol, string>;
  const env = new Proxy({ NODE_ENV: 'production' } as Settings, {
    __proto__: null,
    get: guard('missing-part', (target: Settings, name: string | symbol) => {
      if (typeof name === 'symbol' || hasOwn(target, name)) return target[name];
      note('missing-part', `process.env.${name}`);
      return undefined;
    }),
    has: guard('missing-part', (target: Settings, name: string | symbol) => {
      if (typeof name === 'string' && !hasOwn(target, name)) note('missing-part', `process.env.${name}`);
      return hasOwn(target, name);
    }),
    getOwnPropertyDescriptor: guard('missing-part', (target: Settings, name: string | symbol) => {
      if (typeof name === 'string' && !hasOwn(target, name)) note('missing-part', `process.env.${name}`);
      return describeOwn(target, name);
    }),
    ownKeys: guard('missing-part', () => refuse('missing-part', 'the list of process.env')),
  } as ProxyHandler<Settings>);
  // Code asks for this name to see if it runs in Node.
  type Process = Record<string | symbol, unknown>;
  give('process', new Proxy({ env, [Symbol.toStringTag]: 'process' } as Process, {
    __proto__: null,
    get: guard('missing-part', (target: Process, name: string | symbol) => (typeof name === 'symbol' || hasOwn(target, name) ? target[name] : refuse('missing-part', `process.${name}`))),
    getOwnPropertyDescriptor: guard('missing-part', (target: Process, name: string | symbol) =>
      typeof name === 'symbol' || hasOwn(target, name) ? describeOwn(target, name) : refuse('missing-part', `process.${name}`)),
    has: guard('missing-part', (target: Process, name: string | symbol) => typeof name === 'string' && (hasOwn(target, name) || refuse('missing-part', `process.${name}`))),
    set: guard('missing-part', (_: Process, name: string | symbol) => refuse('missing-part', `setting process.${text(name)}`)),
    defineProperty: guard('missing-part', (_: Process, name: string | symbol) => refuse('missing-part', `setting process.${text(name)}`)),
    ownKeys: guard('missing-part', () => refuse('missing-part', 'the list of process')),
  } as ProxyHandler<Process>));
  give('global', globalThis);
  for (const name of [
    'AbortController', 'AbortSignal', 'Atomics', 'Blob', 'BroadcastChannel', 'Buffer', 'ByteLengthQueuingStrategy', 'CloseEvent', 'CompressionStream',
    'CountQueuingStrategy', 'Crypto', 'CryptoKey', 'CustomEvent', 'DecompressionStream', 'Event', 'EventTarget', 'File', 'FormData', 'Headers', 'MessageChannel',
    'MessageEvent', 'MessagePort', 'Navigator', 'Performance', 'PerformanceEntry', 'PerformanceMark', 'PerformanceMeasure', 'PerformanceObserver',
    'PerformanceObserverEntryList', 'PerformanceResourceTiming', 'ReadableByteStreamController', 'ReadableStream', 'ReadableStreamBYOBReader',
    'ReadableStreamBYOBRequest', 'ReadableStreamDefaultController', 'ReadableStreamDefaultReader', 'Request', 'Response', 'SubtleCrypto', 'TextDecoderStream',
    'TextEncoderStream', 'TransformStream', 'TransformStreamDefaultController', 'URLPattern', 'WebAssembly', 'WebSocket', 'WritableStream',
    'WritableStreamDefaultController', 'WritableStreamDefaultWriter', 'crypto', 'navigator',
    // Not globals in a module, but code that was written for another loader looks for them.
    'require', 'module', 'exports', '__filename', '__dirname',
  ]) missingGlobal(name);
  give('fetch', guard('other-site', (address: unknown, options: unknown) => {
    const before = recorded;
    try {
      return notJira(() => address, options);
    } catch (error) {
      if (recorded === before) throw error;
      return later.reject(error);
    }
  }));
  parts.addUrls(globals);
  parts.addLanguages(globals, hands.intl, hands.compare, missing, (what) => guard('missing-part', () => refuse('missing-part', what)), setup.maxText);

  // --- Asking Jira --------------------------------------------------------------------------------------------------
  const known = create(null) as Record<string, unknown>;
  for (const name of setup.answerHeaders) known[name] = true;
  /** Only a few headers get here. Code that looks for another one would go on without knowing that it was there. */
  const askHeader = guard('missing-part', (name: unknown): string => {
    const lower = apply(small, text(name), []) as string;
    if (!(lower in known)) note('missing-part', `the answer header ${lower}`);
    return lower;
  });
  const askHeaders = guard('missing-part', () => note('missing-part', 'the list of answer headers'));
  class Headers {
    #all: Record<string, string> = create(null) as Record<string, string>;
    constructor(all: Record<string, string>) {
      for (const [name, value] of entries(all)) this.#all[name.toLowerCase()] = value;
    }
    get(name: unknown): string | null {
      return this.#all[askHeader(name)] ?? null;
    }
    has(name: unknown): boolean {
      return askHeader(name) in this.#all;
    }
    forEach(callback: (value: string, name: string, headers: Headers) => void, self?: unknown): void {
      askHeaders();
      for (const name of keys(this.#all).sort()) callback.call(self, this.#all[name] as string, name, this);
    }
    entries(): Generator<[string, string]> {
      askHeaders();
      return this.#walk();
    }
    *#walk(): Generator<[string, string]> {
      for (const name of keys(this.#all).sort()) yield [name, this.#all[name] as string];
    }
    *keys(): Generator<string> {
      for (const [name] of this.entries()) yield name;
    }
    *values(): Generator<string> {
      for (const [, value] of this.entries()) yield value;
    }
    [Symbol.iterator](): Generator<[string, string]> {
      return this.entries();
    }
  }
  class Answer {
    readonly status: number;
    readonly ok: boolean;
    readonly statusText = '';
    readonly headers: Headers;
    #raw: { headers: string; body: string };
    #used = false;
    constructor(status: number, headers: string, body: string) {
      this.status = status;
      this.ok = status >= 200 && status < 300;
      this.headers = new Headers(parse(headers) as Record<string, string>);
      this.#raw = { headers, body };
    }
    /** For us, after the maker's function has ended: the text of an answer that nobody has read yet. */
    static rest(value: object): string | null {
      return #raw in value && !value.#used ? value.#take() : null;
    }
    get bodyUsed(): boolean {
      return this.#used;
    }
    #take(): string {
      if (this.#used) throw new TypeError('Body is unusable: Body has already been read');
      this.#used = true;
      return this.#raw.body;
    }
    async text(): Promise<string> {
      return this.#take();
    }
    async json(): Promise<unknown> {
      return parse(this.#take());
    }
    clone(): Answer {
      if (this.#used) throw new TypeError('Response.clone: Body has already been consumed.');
      return new Answer(this.status, this.#raw.headers, this.#raw.body);
    }
  }
  for (const name of ['arrayBuffer', 'blob', 'body', 'bytes', 'formData', 'redirected', 'type', 'url']) {
    defineProperty(Answer.prototype, name, { configurable: true, get: guard('missing-part', () => refuse('missing-part', `${name} of an answer`)) });
  }

  // These say nothing that changes what Jira answers us. The door sends its own.
  const plainHeaders: Record<string, unknown> = {
    __proto__: null, accept: 1, 'accept-encoding': 1, 'cache-control': 1, connection: 1, 'content-length': 1, 'content-type': 1, pragma: 1,
    'user-agent': 1, 'x-atlassian-token': 1,
  };
  // Only three shapes, each walked by us. Anything else could say one thing to us and mean another, so it is refused. From
  // here to the question itself we use only what was taken at the start. Code that has changed `includes` or the list
  // iterator can't make us miss a header or an option.
  const iterator: typeof Symbol.iterator = Symbol.iterator;
  const { getPrototypeOf, ownKeys } = Reflect;
  const { prototype: objectProto } = Object;
  const { prototype: listProto } = Array;
  const { prototype: mapProto } = Map;
  const eachOf = mapProto.forEach as (...args: unknown[]) => void;
  const checkHeader = (name: unknown, value: unknown): void => {
    const lower = apply(small, text(name), []) as string;
    if (value !== undefined && !(lower in plainHeaders)) refuse('missing-part', `the header ${lower}`);
  };
  const strange = (): never => refuse('missing-part', 'headers that are not a plain object, a Map or a list of pairs');
  /** A real list, with no way of its own to walk. */
  const isPlainList = (value: unknown): value is unknown[] =>
    typeof value === 'object' && value !== null && hands.kind(value) === 'Array' && getPrototypeOf(value) === listProto && !hasOwn(value, iterator);
  const checkHeaders = (headers: unknown): void => {
    if (headers === undefined || headers === null) return;
    if (typeof headers !== 'object') return strange();
    const kind = hands.kind(headers);
    if (kind === 'Map' && getPrototypeOf(headers) === mapProto && ownKeys(headers).length === 0) {
      apply(eachOf, headers, [(value: unknown, name: unknown) => checkHeader(name, value)]);
    } else if (isPlainList(headers)) {
      for (let i = 0; i < headers.length; i++) {
        const pair = headers[i];
        if (!isPlainList(pair)) return strange();
        // A list can hold a getter, so each place is read once.
        const name = pair[0];
        checkHeader(name, pair[1]);
      }
    } else if (kind === 'Object' && (getPrototypeOf(headers) === objectProto || getPrototypeOf(headers) === null) && !hasOwn(headers, iterator)) {
      const names = keys(headers);
      for (let i = 0; i < names.length; i++) checkHeader(names[i], (headers as Record<string, unknown>)[names[i] as string]);
    } else {
      strange();
    }
  };
  type Waiting = { resolve: (answer: Answer) => void; reject: (error: unknown) => void };
  const waiting = create(null) as Record<number, Waiting>;
  let asked = 0;
  /** Reads the maker's request. Each of these lines can run the maker's code, and that may throw. */
  const readRequest = (given: unknown) => {
    const options = (given ?? {}) as Record<string, unknown>;
    // Each part is read once, so a value that changes when it is read twice gains nothing.
    const { method, headers, body, ...rest } = options;
    const others = keys(rest);
    for (let i = 0; i < others.length; i++) if (rest[others[i] as string] !== undefined) refuse('missing-part', `the request option ${others[i]}`);
    checkHeaders(headers);
    if (body !== undefined && body !== null && typeof body !== 'string') refuse('missing-part', 'a request body that is not text');
    return { verb: method === undefined ? 'GET' : `${method as string}`, content: (body ?? null) as string | null };
  };
  const request = (as: 'user' | 'app', address: string, given: unknown): Promise<unknown> => {
    const before = recorded;
    let read: ReturnType<typeof readRequest>;
    try {
      read = readRequest(given);
    } catch (error) {
      // Our own refusals are written down already. Anything else came from the maker's code.
      if (recorded === before) note('missing-part', 'a request that we could not read');
      return later.reject(recorded === before + 1 && error instanceof NotInTheBox ? error : new NotInTheBox('A request that we could not read'));
    }
    const { verb, content } = read;
    if (verb.length + address.length + (content === null ? 0 : content.length) > limits.maxRequestBytes) halt('maxRequestBytes');
    if (++asked > limits.maxCalls) halt('maxCalls');
    const id = asked;
    let sent = false;
    const answered = new later((resolve, reject) => {
      waiting[id] = { resolve, reject };
      // One character more than is allowed is enough for the host to see that it is too long.
      hands.ask(id, apply(cut, verb, [0, setup.maxMethod + 1]) as string, apply(cut, address, [0, setup.maxPath + 1]) as string, as, content);
      sent = true;
    });
    // A promise keeps an error to itself, so a question that did not leave is told here.
    if (!sent) throw new NotInTheBox('A request that we could not send');
    return answered;
  };
  const answer: Controls['answer'] = (id, kind, status, headers, body) => {
    const { resolve, reject } = waiting[id] as Waiting;
    delete waiting[id];
    if (kind === 'ok') resolve(new Answer(status, headers, body));
    else if (kind === 'refused') reject(new NotInTheBox(body));
    else reject(new Error(body));
  };

  // --- Running the maker's function ---------------------------------------------------------------------------------
  const tag = parts.makeTagger(hands.kind, limits.maxResultBytes, () => halt('maxResultBytes'));
  const describe = (error: unknown): string => {
    const read = (name: 'name' | 'message'): string => {
      try {
        const value = (error as Record<string, unknown>)[name];
        return value === undefined || value === null ? '' : text(value);
      } catch {
        return '';
      }
    };
    const whole = (): string => {
      try {
        return text(error);
      } catch {
        return 'something that is not text';
      }
    };
    const isObject = typeof error === 'object' && error !== null;
    // Each text on its own: a list would ask the maker's code for a `toJSON`.
    return `[${stringify(slice((isObject && read('name')) || 'Error', 100))},${stringify(slice(isObject ? read('message') || whole() : whole(), 600))}]`;
  };
  /**
   * Many apps have a small function that gives back Jira's answer itself, and its callers read it. So we read it here, in
   * the same way for the old and the repaired code, and the whole body is compared. Repair A11 gives back a plain object
   * with the parts of such an answer. Anything else goes on as it is.
   */
  const opened = async (given: unknown): Promise<unknown> => {
    if (typeof given !== 'object' || given === null) return given;
    let body = Answer.rest(given);
    const { ok, status, text: say } = given as { ok: unknown; status: unknown; text: unknown };
    const parts = ['ok', 'status', 'statusText', 'headers', 'json', 'text'];
    if (body === null) {
      if (hands.kind(given) !== 'Object' || getPrototypeOf(given) !== objectProto) return given;
      const names = ownKeys(given);
      if (names.length !== parts.length) return given;
      for (let i = 0; i < parts.length; i++) if (names[i] !== parts[i]) return given;
      if (typeof say !== 'function') return given;
      body = text(await apply(say as () => unknown, given, []));
    }
    try {
      return { ok, status, json: parse(body) };
    } catch {
      // Not JSON. Then the text itself is compared, under another name, so the two can never look the same.
      return { ok, status, text: body };
    }
  };
  const run = async (namespace: object, name: string, args: string): Promise<void> => {
    let out: string;
    try {
      const fn = (namespace as Record<string, unknown>)[name];
      if (typeof fn !== 'function') throw new NotInTheBox(`The function ${name}`);
      let answer: unknown = apply(fn as () => unknown, undefined, parse(args) as unknown[]);
      if (setup.factory) {
        // factory(args)() calls the return value immediately, before any await.
        if (typeof answer !== 'function') throw new NotInTheBox(`The function ${name} did not return a function.`);
        answer = apply(answer as () => unknown, undefined, []);
      }
      out = tag(await opened(await answer));
    } catch (error) {
      const told = parse(describe(error)) as [string, string];
      hands.done('threw', told[0], told[1]);
      return;
    }
    hands.done('ok', out, '');
  };
  const standIns = parts.makeStandIns({ request, notJira, badPath, refuse, note, missing, tell, guard });
  return { standIns, names: () => stringify(entries(standIns).map(([name, all]) => [name, keys(all)])), run, answer, tick, settle, describe };
}
